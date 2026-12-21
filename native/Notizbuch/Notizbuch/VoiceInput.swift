import AVFoundation
import Speech
import UIKit

/// Ask per Sprache (Wunsch 19.12.: „1 is good“, dazu ein Lasso auch um eine leere Stelle oder nur um gedruckten Text):
/// Er umkreist eine Stelle, tippt auf das Mikrofon und spricht; das Gerät macht daraus Text, der mit der Stelle als
/// Frage oder Auftrag an Claude geht (CanvasController.sendSpotAsk).
///
/// Aufnahme und Erkennung am Gerät: ab iOS 26 mit SpeechAnalyzer (AnalyzerEngine), sonst und auf Geräten, die das nicht
/// können (iPad mini 5, das alte 12,9″ mit iPadOS 18), mit SFSpeechRecognizer (LegacyEngine). Deutsch oder Englisch;
/// die Wahl bleibt für das nächste Mal. Umschalten erkennt die ganze Aufnahme in der anderen Sprache neu, darum bleibt
/// sie im Speicher (AudioFeed), bis er sendet, neu anfängt oder abbricht. Mikrofon aus (sein Knopf, die App geht in den
/// Hintergrund, ein Anruf) hält nur an: Danach geht es weiter, das Gesagte bleibt
@MainActor
final class VoiceInput {
    enum Phase: Equatable {
        /// Erlaubnis, Mikrofon und Erkenner werden vorbereitet (beim ersten Mal lädt iOS vielleicht das Sprachmodell)
        case starting
        case listening
        /// Mikrofon aus; was gesagt ist, bleibt
        case paused
        /// Er hat gewählt: Das Letzte wird noch fertig erkannt
        case finishing
        /// Geht nicht (keine Erlaubnis, kein Erkenner, kein Mikrofon); `note` sagt warum
        case failed
        /// Gesendet oder abgebrochen
        case ended
    }

    /// Etwas hat sich geändert: Text, Phase, Hinweis, Lautstärke
    var onChange: (() -> Void)?
    private(set) var phase: Phase = .starting
    /// Hinweis fürs Feld (warum es nicht geht, die 3 Minuten sind um); nil: keiner
    private(set) var note: String?
    /// Was der Erkenner gerade ansagt (lädt das Sprachmodell, der ältere hört solange zu); gehört zu ihm und geht mit ihm
    /// (andere Sprache, neuer Erkenner). Das Feld zeigt es nur, solange das Mikrofon an ist (Simulator-Runde 21.12.: beim
    /// Anhalten stand dort noch „… listens for now“, nach einem Sprachwechsel noch das Laden der anderen Sprache)
    private(set) var engineNote: String?
    private(set) var language: SpeechLanguage
    /// Wie laut es gerade ist, 0…1 (für den Ausschlag am Mikrofon)
    private(set) var level: Float = 0
    /// Erkannt: der feste Teil und der noch unsichere Rest
    private var fixed = ""
    private var pending = ""

    /// Was bisher verstanden wurde
    var text: String {
        let (f, p) = parts
        return f + p
    }
    /// Der feste Teil und der unsichere Rest getrennt (der Rest grau im Feld)
    var parts: (fixed: String, pending: String) {
        let f = Self.tidy(fixed), p = Self.tidy(pending)
        return (f, f.isEmpty || p.isEmpty ? p : " " + p)
    }

    private let audio = AVAudioEngine()
    private let feed = AudioFeed()
    private var engine: SpeechEngine?
    /// Zählt die Erkenner: Ergebnisse eines früheren kommen nicht mehr an
    private var generation = 0
    private var micRunning = false
    /// Der Hintergrund oder ein Anruf hat das Mikrofon angehalten: danach von selbst weiter
    private var pausedByApp = false
    /// Spracherkennung erlaubt (sonst nur SpeechAnalyzer, falls der ohne geht)
    private var speechAllowed = false
    /// Wie oft ein Erkenner dieser Aufnahme aufgab (ein neuer bekommt dann die ganze Aufnahme)
    private var failures = 0
    private let observers = Observers()
    #if DEBUG
    /// Für den Simulator (debug/voice?script): kein Mikrofon, der Text kommt von debugSay
    private let scripted: Bool
    static var debugScripted = false
    /// Für den Simulator (debug/voice?model=fast|slow|stall|fail): tut so, als lade ein Sprachmodell (je Sprache ab dem
    /// ersten Mal, wie das Laden im Hintergrund), damit sich Warten, Ansage und das Einspringen des älteren Erkenners
    /// prüfen lassen; der Simulator hat weder SpeechAnalyzer noch einen Erkenner. `debugFallback`: ob der ältere
    /// einspringen kann, `debugStall`: Sekunden ohne Fortschritt bis zum Aufgeben (sonst 90)
    static var debugModel: String?
    static var debugFallback = true
    static var debugStall: Double?
    private static var debugModelStart: [String: Date] = [:]
    #endif

    /// Zuletzt gewählte Sprache. Vorgabe: bei Mathias Deutsch, bei Walter die Sprache seines iPads (Deutsch, sonst
    /// Englisch; Fund 21.12.: seine App lud beim ersten Mal das deutsche Modell)
    private static var savedLanguage: SpeechLanguage {
        get {
            UserDefaults.standard.string(forKey: "sprache.sprache").flatMap(SpeechLanguage.init(rawValue:))
                ?? (Edition.isWalter ? .device : .german)
        }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "sprache.sprache") }
    }

    /// Fehlt das Sprachmodell und kann der ältere Erkenner einspringen: so lange ab dem Beginn des Ladens darauf warten
    /// (dann hört der ältere zu, das Modell lädt im Hintergrund weiter; beim nächsten Öffnen wird nicht mehr gewartet,
    /// solange es lädt). Ohne den älteren: höchstens `longWait`. Ohne Fortschritt: höchstens `stallLimit`
    private static let shortWait: Double = 3
    private static let longWait: Double = 20 * 60
    private static var stallLimit: Double {
        #if DEBUG
        return debugStall ?? 90
        #else
        return 90
        #endif
    }

    init() {
        language = VoiceInput.savedLanguage
        #if DEBUG
        scripted = VoiceInput.debugScripted
        #endif
        feed.onLevel = { [weak self] level in
            guard let self, self.phase == .listening else { return }
            self.level = level
            self.changed()
        }
        feed.onFull = { [weak self] in
            guard let self, self.phase == .listening else { return }
            self.pause()
            self.note = "That's 3 minutes. Send it, or start over."
            self.changed()
        }
        watchApp()
    }

    // MARK: Bedienen

    /// Erlaubnis holen (beim ersten Mal fragt iOS), Mikrofon an, Erkenner dazu
    func start() {
        Task { await begin() }
    }

    private func begin() async {
        guard phase == .starting || phase == .failed || phase == .ended else { return }
        phase = .starting
        note = nil
        changed()
        #if DEBUG
        if scripted {
            phase = .listening
            changed()
            if Self.debugModel != nil { await attachEngine() }
            return
        }
        #endif
        if let why = await askPermissions() { return fail(why) }
        guard phase == .starting else { return }
        do {
            try startMic()
        } catch {
            return fail("The microphone doesn't start: \(error.localizedDescription)")
        }
        phase = .listening
        changed()
        await attachEngine()
    }

    /// Mikrofon aus, das Gesagte bleibt
    func pause() {
        guard phase == .listening || phase == .starting else { return }
        stopMic()
        level = 0
        phase = .paused
        changed()
    }

    /// Mikrofon wieder an
    func resume() {
        if phase == .failed || phase == .ended { return start() }
        guard phase == .paused else { return }
        note = nil
        #if DEBUG
        if scripted {
            phase = .listening
            changed()
            return
        }
        #endif
        do {
            try startMic()
        } catch {
            return fail("The microphone doesn't start: \(error.localizedDescription)")
        }
        phase = .listening
        changed()
        if engine == nil { Task { await attachEngine() } }
    }

    /// Andere Sprache: Ein neuer Erkenner bekommt die ganze Aufnahme noch einmal
    func setLanguage(_ new: SpeechLanguage) {
        guard new != language else { return }
        language = new
        Self.savedLanguage = new
        #if DEBUG
        if scripted && Self.debugModel == nil { return changed() }
        #endif
        dropEngine()
        fixed = ""
        pending = ""
        failures = 0
        // Ging es nicht (etwa: das Modell der Sprache lädt noch, die Meldung rät zur anderen): in der neuen von vorn,
        // mit der ganzen Aufnahme bisher (Simulator-Runde 21.12.: der Wechsel tat dann nichts)
        if phase == .failed { return start() }
        changed()
        guard phase == .listening || phase == .paused || phase == .starting else { return }
        Task { await attachEngine() }
    }

    /// Alles Gesagte verwerfen und neu anfangen (nach dem Senden ohne Text auch: wieder zuhören)
    func startOver() {
        #if DEBUG
        if scripted {
            fixed = ""
            pending = ""
            note = nil
            if phase != .paused { phase = .listening }
            return changed()
        }
        #endif
        dropEngine()
        feed.reset()
        fixed = ""
        pending = ""
        note = nil
        failures = 0
        switch phase {
        case .listening:
            changed()
            Task { await attachEngine() }
        case .paused:
            resume()
        default:
            phase = .ended
            start()
        }
    }

    /// Er hat gewählt: Mikrofon aus, das Letzte fertig erkennen (höchstens gut 4 s), dann der ganze Text
    func finish() async -> String {
        #if DEBUG
        // Mit nachgespieltem Sprachmodell (debug/voice?model=…) der ganze Weg, sonst gleich der Text von debugSay
        if scripted && Self.debugModel == nil {
            phase = .ended
            changed()
            return text
        }
        #endif
        guard phase != .ended else { return text }
        phase = .finishing
        changed()
        stopMic()
        // Hört noch keiner zu (beim ersten Mal wartet der neue bis zu 3 s aufs Sprachmodell): Der ältere erkennt die
        // Aufnahme jetzt gleich (RC-Nachprüfung 21.12.: sonst ging eine kurze Frage in diesen Sekunden verloren, „Nothing
        // was understood“). Das Warten aufs Modell endet damit, sein Laden geht weiter
        if engine == nil, legacyPossible() {
            generation += 1
            let (update, failed) = callbacks(generation: generation)
            if let standIn = makeLegacy(update: update, failed: failed) {
                engine = standIn
                feed.attach(standIn)
                #if DEBUG
                NSLog("Sprache: beim Senden springt %@ ein (%@)", debugEngineName, language.rawValue)
                #endif
            }
        }
        var heard: String?
        if let engine {
            await feed.drain()
            feed.detach()
            heard = await Self.within(4) { await engine.finish() }
            #if DEBUG
            if heard == nil { NSLog("Sprache: Erkenner nach 4 s nicht fertig, der Text bis dahin gilt") }
            #endif
        }
        // Liefert der Erkenner am Ende nichts, gilt, was bis dahin im Feld stand
        let said = heard.map(Self.tidy) ?? ""
        let result = said.isEmpty ? text : said
        dropEngine()
        feed.reset()
        fixed = result
        pending = ""
        phase = .ended
        changed()
        return result
    }

    /// Abbrechen: Mikrofon aus, Aufnahme und Text weg
    func cancel() {
        guard phase != .ended else { return }
        stopMic()
        dropEngine()
        feed.reset()
        phase = .ended
        changed()
    }

    #if DEBUG
    /// debug/voice?say=…: als hätte er das gesagt (ohne Mikrofon)
    func debugSay(_ said: String, pending more: String = "") {
        fixed = said
        pending = more
        changed()
    }
    #endif

    // MARK: Erlaubnis, Mikrofon

    /// Mikrofon und Spracherkennung (beim ersten Mal fragt iOS). nil: Es kann losgehen, sonst warum nicht
    private func askPermissions() async -> String? {
        guard await AVAudioApplication.requestRecordPermission() else {
            return "Microphone access is off: Settings › Apps › \(Edition.appName) › Microphone."
        }
        var status = SFSpeechRecognizer.authorizationStatus()
        if status == .notDetermined { status = await Self.requestSpeechAuthorization() }
        speechAllowed = status == .authorized
        return nil
    }

    /// Außerhalb des Hauptakteurs: iOS meldet die Antwort auf irgendeiner Warteschlange
    nonisolated private static func requestSpeechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { done in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
        }
    }

    private func startMic() throws {
        guard !micRunning else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
        try session.setActive(true, options: .notifyOthersOnDeactivation)
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw NSError(domain: "Sprache", code: 1, userInfo: [NSLocalizedDescriptionKey: "no microphone"])
        }
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 4096, format: format, block: feed.tapBlock())
        audio.prepare()
        do {
            try audio.start()
        } catch {
            input.removeTap(onBus: 0)
            throw error
        }
        micRunning = true
    }

    private func stopMic() {
        guard micRunning else { return }
        micRunning = false
        audio.inputNode.removeTap(onBus: 0)
        audio.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: Erkenner

    /// Ein Erkenner für die Sprache: bekommt die ganze Aufnahme bisher, dann alles Weitere
    private func attachEngine() async {
        generation += 1
        let g = generation
        if engineNote != nil {
            engineNote = nil
            changed()
        }
        let (made, why) = await makeEngine(generation: g)
        guard g == generation, phase == .listening || phase == .paused || phase == .starting else {
            made?.cancel()
            return
        }
        guard let made else {
            return fail(why ?? (speechAllowed ? "Speech recognition isn't available for this language here."
                        : "Speech recognition is off: Settings › Apps › \(Edition.appName) › Speech Recognition."))
        }
        engine = made
        feed.attach(made)
        #if DEBUG
        NSLog("Sprache: Erkenner %@ (%@)", debugEngineName, language.rawValue)
        #endif
    }

    /// Ein Erkenner für die Sprache, sonst warum keiner (nil: der übliche Satz). Ab iOS 26 der neue; fehlt dessen
    /// Sprachmodell noch, hört nach kurzem Warten der ältere zu, während es im Hintergrund weiterlädt (Fund 21.12.: Walters
    /// App wartete ewig darauf, und solange erschien nichts)
    private func makeEngine(generation g: Int) async -> (SpeechEngine?, String?) {
        let (update, failed) = callbacks(generation: g)
        let status: @Sendable (String?) -> Void = { [weak self] said in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, g == self.generation else { return }
                    self.engineNote = said
                    self.changed()
                }
            }
        }
        // Erst `self` festhalten, dann auf den Hauptakteur (sonst warnt der Compiler: die schwache Variable selbst im
        // nebenläufigen Code)
        let wanted: @Sendable () async -> Bool = { [weak self] in
            guard let self else { return false }
            return await self.isCurrent(g)
        }
        let fallback = legacyPossible()
        let wait = fallback ? Self.shortWait : Self.longWait
        switch await makeModern(wait: wait, status: status, wanted: wanted, update: update, failed: failed) {
        case .ready(let engine):
            return (engine, nil)
        case .loading(let fraction):
            guard g == generation else { return (nil, nil) }
            if fallback, let legacy = makeLegacy(update: update, failed: failed) {
                engineNote = "\(language.name) model still loading\(percentText(fraction)) – the standard recognizer "
                    + "listens for now"
                changed()
                return (legacy, nil)
            }
            // Kurz, damit es auch in Walters schmalerem Feld ganz zu lesen ist (dort 440 pt breit); „try again“ = das
            // Mikrofon, die andere Sprache fängt gleich neu an (setLanguage)
            return (nil, "\(language.name) model still loading\(percentText(fraction)) – try again later or tap "
                    + language.other.label)
        case .unavailable:
            guard g == generation else { return (nil, nil) }
            return (makeLegacy(update: update, failed: failed), nil)
        }
    }

    /// Ob `g` noch der gewünschte Erkenner ist (sonst wartet niemand mehr auf ihn)
    private func isCurrent(_ g: Int) -> Bool {
        g == generation
    }

    /// Wohin der Erkenner `g` liefert (Text, Aufgeben); bei einem späteren kommt nichts mehr an
    private func callbacks(generation g: Int) -> (SpeechUpdate, SpeechFailure) {
        let update: SpeechUpdate = { [weak self] fixed, pending in
            DispatchQueue.main.async {
                MainActor.assumeIsolated { self?.received(fixed, pending, generation: g) }
            }
        }
        let failed: SpeechFailure = { [weak self] why in
            DispatchQueue.main.async {
                MainActor.assumeIsolated { self?.engineFailed(why, generation: g) }
            }
        }
        return (update, failed)
    }

    /// Der Erkenner ab iOS 26 (SpeechAnalyzer)
    private func makeModern(wait: Double, status: @escaping @Sendable (String?) -> Void,
                            wanted: @escaping @Sendable () async -> Bool, update: @escaping SpeechUpdate,
                            failed: @escaping SpeechFailure) async -> ModelOutcome {
        #if DEBUG
        if let mode = Self.debugModel { return await debugModern(mode, wait: wait, status: status, wanted: wanted) }
        #endif
        guard #available(iOS 26.0, *) else { return .unavailable }
        return await AnalyzerEngine.make(language, wait: wait, stall: Self.stallLimit, status: status, wanted: wanted,
                                         update: update, failed: failed)
    }

    /// Ob der ältere Erkenner (SFSpeechRecognizer) für die Sprache einspringen kann
    private func legacyPossible() -> Bool {
        #if DEBUG
        if Self.debugModel != nil { return Self.debugFallback }
        #endif
        return speechAllowed && LegacyEngine.available(language)
    }

    private func makeLegacy(update: @escaping SpeechUpdate, failed: @escaping SpeechFailure) -> SpeechEngine? {
        #if DEBUG
        if Self.debugModel != nil { return Self.debugFallback ? DebugEngine("legacy") : nil }
        #endif
        guard speechAllowed else { return nil }
        return LegacyEngine.make(language, update: update, failed: failed)
    }

    #if DEBUG
    /// Das Laden eines Sprachmodells nachgespielt (siehe debugModel): fast = fertig nach 2 s, slow = 2 min, stall = bleibt
    /// bei 25 %, fail = geht nicht
    private func debugModern(_ mode: String, wait: Double, status: @escaping @Sendable (String?) -> Void,
                             wanted: @escaping @Sendable () async -> Bool) async -> ModelOutcome {
        let key = language.rawValue
        let start = Self.debugModelStart[key] ?? Date()
        Self.debugModelStart[key] = start
        let state: @Sendable () -> SpeechModelState? = {
            let t = Date().timeIntervalSince(start)
            switch mode {
            case "fast": return t >= 2 ? .installed : .loading(t / 2)
            case "slow": return .loading(min(t / 120, 0.99))
            case "stall": return .loading(0.25)
            default: return .failed("debug")
            }
        }
        switch await waitForModel(language, since: start, wait: wait, stall: Self.stallLimit, state: state,
                                  status: status, wanted: wanted) {
        case .installed: return .ready(DebugEngine("analyzer"))
        case .loading(let fraction): return .loading(fraction)
        case .failed: return .unavailable
        }
    }

    /// Fürs Protokoll: welcher Erkenner zuhört
    var debugEngineName: String {
        guard let engine else { return "keiner" }
        return (engine as? DebugEngine).map { "DebugEngine(\($0.kind))" } ?? "\(type(of: engine))"
    }

    /// debug/voice?model=…: alles Nachgespielte von vorn (je Sprache)
    static func debugResetModels() {
        debugModelStart = [:]
    }
    #endif

    private func received(_ newFixed: String, _ newPending: String, generation g: Int) {
        guard g == generation, phase != .ended else { return }
        fixed = newFixed
        pending = newPending
        changed()
    }

    /// Ein Erkenner gab auf: einmal mit einem neuen versuchen (er bekommt die ganze Aufnahme), dann aufgeben
    private func engineFailed(_ why: String, generation g: Int) {
        guard g == generation, phase != .ended, phase != .finishing else { return }
        dropEngine()
        failures += 1
        if failures <= 1 {
            changed()
            Task { await attachEngine() }
        } else {
            fail(why)
        }
    }

    private func dropEngine() {
        generation += 1
        feed.detach()
        engine?.cancel()
        engine = nil
        engineNote = nil
    }

    private func fail(_ why: String) {
        stopMic()
        dropEngine()
        level = 0
        note = why
        phase = .failed
        changed()
    }

    private func changed() {
        onChange?()
    }

    // MARK: Hintergrund, Anrufe

    private func watchApp() {
        let center = NotificationCenter.default
        func on(_ name: Notification.Name, _ object: Any?,
                _ act: @escaping @MainActor @Sendable (VoiceInput, Notification) -> Void) {
            observers.add(center.addObserver(forName: name, object: object, queue: .main) { [weak self] note in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    act(self, note)
                }
            })
        }
        on(UIApplication.didEnterBackgroundNotification, nil) { me, _ in me.pauseForApp() }
        on(UIApplication.didBecomeActiveNotification, nil) { me, _ in me.resumeAfterApp() }
        on(AVAudioSession.interruptionNotification, AVAudioSession.sharedInstance()) { me, note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            switch raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) {
            case .began?:
                me.pauseForApp()
            case .ended?:
                me.resumeAfterApp()
            default:
                break
            }
        }
        // Kopfhörer an oder ab: Das Mikrofon hält an, also neu starten
        on(.AVAudioEngineConfigurationChange, audio) { me, _ in
            guard me.phase == .listening, me.micRunning else { return }
            me.micRunning = false
            me.audio.inputNode.removeTap(onBus: 0)
            do {
                try me.startMic()
            } catch {
                me.fail("The microphone stopped: \(error.localizedDescription)")
            }
        }
    }

    private func pauseForApp() {
        guard phase == .listening else { return }
        pause()
        pausedByApp = true
    }

    private func resumeAfterApp() {
        guard pausedByApp else { return }
        pausedByApp = false
        resume()
    }

    // MARK: Hilfen

    /// Eine Zeile, ohne doppelte Leerzeichen
    private static func tidy(_ text: String) -> String {
        text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// Wartet auf `work`, höchstens `seconds`; nil, wenn es länger dauert
    private static func within<T: Sendable>(_ seconds: Double, _ work: @escaping @Sendable () async -> T) async -> T? {
        await withCheckedContinuation { (done: CheckedContinuation<T?, Never>) in
            let once = Once(done)
            Task { once.resume(await work()) }
            Task {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                once.resume(nil)
            }
        }
    }

    /// Die Beobachter der Mitteilungen: gehen mit dem Feld weg
    private final class Observers: @unchecked Sendable {
        private var tokens: [NSObjectProtocol] = []

        func add(_ token: NSObjectProtocol) {
            tokens.append(token)
        }

        deinit {
            for token in tokens { NotificationCenter.default.removeObserver(token) }
        }
    }

    /// Setzt eine Fortsetzung genau einmal fort (das Erste, was ankommt)
    private final class Once<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<T?, Never>?

        init(_ continuation: CheckedContinuation<T?, Never>) {
            self.continuation = continuation
        }

        func resume(_ value: T?) {
            lock.lock()
            let waiting = continuation
            continuation = nil
            lock.unlock()
            waiting?.resume(returning: value)
        }
    }
}

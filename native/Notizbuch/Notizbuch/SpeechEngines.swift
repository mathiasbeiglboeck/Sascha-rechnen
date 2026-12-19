import AVFoundation
import Foundation
import Speech

// Ask per Sprache (Wunsch 19.12.): Aufnahme und Erkenner, ohne UIKit (so lässt sich das auch am Mac prüfen, siehe
// test/sprache/analyzer-probe.swift). Wer sie benutzt: VoiceInput

/// Die Sprache, in der er spricht. Umschalten erkennt das schon Gesagte neu (VoiceInput.setLanguage)
enum SpeechLanguage: String {
    case german = "de", english = "en"

    /// Wie die Sprache im Feld heißt
    var label: String { self == .german ? "DE" : "EN" }

    /// Erst die gewünschte Form, dann was es sonst gibt (Wien: österreichisches Deutsch, sonst das aus Deutschland)
    var locales: [Locale] {
        switch self {
        case .german: return ["de-AT", "de-DE"].map { Locale(identifier: $0) }
        case .english: return ["en-US", "en-GB"].map { Locale(identifier: $0) }
        }
    }
}

/// Was ein Erkenner bisher hat: der feste Teil und der noch unsichere Rest (der sich noch ändern kann). Kommt von
/// irgendeiner Warteschlange
typealias SpeechUpdate = @Sendable (_ fixed: String, _ pending: String) -> Void
/// Der Erkenner geht nicht mehr (warum, auf Englisch für das Feld). Kommt von irgendeiner Warteschlange
typealias SpeechFailure = @Sendable (_ why: String) -> Void

/// Ein Erkenner für die ganze Aufnahme in einer Sprache. `feed` kommt von der Warteschlange der Aufnahme (AudioFeed), in
/// der Reihenfolge der Aufnahme
protocol SpeechEngine: AnyObject, Sendable {
    /// Ein Stück Aufnahme (gehört dem Erkenner nicht allein: dieselben Stücke bekommt nach einem Sprachwechsel auch der
    /// nächste)
    func feed(_ buffer: AVAudioPCMBuffer)
    /// Kein Audio mehr: das Letzte fertig erkennen; liefert den ganzen Text
    func finish() async -> String
    /// Aufhören, ohne auf das Letzte zu warten
    func cancel()
}

// MARK: Aufnahme

/// Die Aufnahme: kopiert jedes Stück vom Mikrofon, hebt alle auf (ein neuer Erkenner, etwa nach einem Sprachwechsel,
/// bekommt die ganze Aufnahme noch einmal) und gibt sie dem Erkenner weiter, alles auf einer eigenen Warteschlange in
/// der Reihenfolge der Aufnahme. Die Lautstärke jedes Stücks geht an `onLevel`. Höchstens `limit` Sekunden, dann
/// meldet `onFull` einmal und weiteres fällt weg. Nur im Speicher, bis `reset`
final class AudioFeed: @unchecked Sendable {
    /// Lautstärke eines Stücks, 0…1 (auf der Hauptwarteschlange)
    var onLevel: (@MainActor (Float) -> Void)?
    /// Die Aufnahme ist so lang wie `limit` (auf der Hauptwarteschlange)
    var onFull: (@MainActor () -> Void)?
    /// Höchstens so viele Sekunden: Mit dem Mikrofon in voller Rate sind das gut 30 MB im Speicher
    let limit: Double

    private let queue = DispatchQueue(label: "de.beiglboeck.notizbuch.sprache")
    // Nur auf `queue`
    private var buffers: [AVAudioPCMBuffer] = []
    private var seconds: Double = 0
    private var full = false
    private var sink: SpeechEngine?

    init(limit: Double = 180) {
        self.limit = limit
    }

    /// Für AVAudioNode.installTap: läuft auf dem Audio-Thread, kopiert nur und reicht weiter
    func tapBlock() -> AVAudioNodeTapBlock {
        { [weak self] buffer, _ in self?.append(buffer) }
    }

    /// Ein Stück Aufnahme (vom Mikrofon oder, zum Prüfen, aus einer Datei): Es gehört danach nicht mehr dem Aufrufer
    func append(_ buffer: AVAudioPCMBuffer) {
        guard let copy = Self.copy(buffer) else { return }
        let level = Self.level(copy)
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.onLevel?(level) }
        }
        queue.async { [weak self] in
            guard let self, !self.full else { return }
            self.buffers.append(copy)
            self.seconds += Double(copy.frameLength) / max(copy.format.sampleRate, 1)
            self.sink?.feed(copy)
            if self.seconds >= self.limit {
                self.full = true
                DispatchQueue.main.async { [weak self] in
                    MainActor.assumeIsolated { self?.onFull?() }
                }
            }
        }
    }

    /// Ab jetzt bekommt `engine` alles: erst die ganze Aufnahme bisher, dann jedes neue Stück
    func attach(_ engine: SpeechEngine) {
        queue.async { [weak self] in
            guard let self else { return }
            self.sink = engine
            for buffer in self.buffers { engine.feed(buffer) }
        }
    }

    /// Der Erkenner bekommt nichts mehr (die Aufnahme bleibt)
    func detach() {
        queue.async { [weak self] in self?.sink = nil }
    }

    /// Aufnahme verwerfen (Neuanfang, Ende)
    func reset() {
        queue.async { [weak self] in
            guard let self else { return }
            self.buffers = []
            self.seconds = 0
            self.full = false
            self.sink = nil
        }
    }

    /// Wartet, bis alles bisher Aufgenommene beim Erkenner ist
    func drain() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            queue.async { done.resume() }
        }
    }

    /// Wie viele Sekunden aufgenommen sind (fürs Protokoll)
    func duration() async -> Double {
        await withCheckedContinuation { (done: CheckedContinuation<Double, Never>) in
            queue.async { [weak self] in done.resume(returning: self?.seconds ?? 0) }
        }
    }

    /// Eine Kopie: Das Mikrofon verwendet seine Puffer wieder
    private static func copy(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard buffer.frameLength > 0,
              let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else { return nil }
        copy.frameLength = buffer.frameLength
        let from = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: buffer.audioBufferList))
        let to = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
        for (source, target) in zip(from, to) {
            guard let src = source.mData, let dst = target.mData else { continue }
            memcpy(dst, src, Int(min(source.mDataByteSize, target.mDataByteSize)))
        }
        return copy
    }

    /// Lautstärke 0…1 aus dem Mittel der Quadrate des ersten Kanals: −55 dB und leiser 0, −10 dB und lauter 1
    private static func level(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let channels = buffer.floatChannelData, buffer.frameLength > 0 else { return 0 }
        let samples = channels[0]
        let n = Int(buffer.frameLength)
        var sum: Float = 0
        for i in 0..<n { sum += samples[i] * samples[i] }
        let db = 20 * log10(max((sum / Float(n)).squareRoot(), 1e-7))
        return min(max((db + 55) / 45, 0), 1)
    }
}

// MARK: Erkenner ab iOS 26 (SpeechAnalyzer)

/// Ab iOS 26 auf Geräten, die es können (SpeechTranscriber.isAvailable; nicht das iPad mini 5, nicht der Simulator):
/// ganz am Gerät, auch lange Aufnahmen. Das Sprachmodell lädt iOS beim ersten Mal (status sagt es an), danach liegt
/// es am Gerät. Liefert nil, wenn es hier nicht geht (dann LegacyEngine)
@available(iOS 26.0, macOS 26.0, *)
final class AnalyzerEngine: SpeechEngine, @unchecked Sendable {
    private let analyzer: SpeechAnalyzer
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let format: AVAudioFormat
    private let lock = NSLock()
    // Unter `lock`
    private var fixed = ""
    private var pending = ""
    // Nur auf der Warteschlange der Aufnahme
    private var converter: AVAudioConverter?
    private var results: Task<Void, Never>?

    private init(analyzer: SpeechAnalyzer, input: AsyncStream<AnalyzerInput>.Continuation, format: AVAudioFormat) {
        self.analyzer = analyzer
        self.input = input
        self.format = format
    }

    /// `status`: Hinweis fürs Feld, solange das Sprachmodell lädt (nil: fertig)
    static func make(_ language: SpeechLanguage, status: @escaping @Sendable (String?) -> Void,
                     update: @escaping SpeechUpdate, failed: @escaping SpeechFailure) async -> AnalyzerEngine? {
        // `await` zur Sicherheit: In manchen SDKs ist die Abfrage asynchron (sonst nur eine Warnung)
        guard await SpeechTranscriber.isAvailable else { return nil }
        var locale: Locale?
        for wanted in language.locales {
            if let supported = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) {
                locale = supported
                break
            }
        }
        guard let locale else { return nil }
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                            reportingOptions: [.volatileResults], attributeOptions: [])
        var made: AnalyzerEngine?
        do {
            // Liegt das Modell schon am Gerät, gibt es keine Anfrage
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                status(language == .german ? "Loading the German speech model …" : "Loading the English speech model …")
                try await request.downloadAndInstall()
                status(nil)
            }
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
                return nil
            }
            let analyzer = SpeechAnalyzer(modules: [transcriber], options: nil)
            let (stream, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
            let engine = AnalyzerEngine(analyzer: analyzer, input: input, format: format)
            made = engine
            engine.results = Task { [weak engine] in
                do {
                    for try await result in transcriber.results {
                        guard let engine else { return }
                        let piece = String(result.text.characters)
                        let (fixed, pending) = engine.received(piece, isFinal: result.isFinal)
                        update(fixed, pending)
                    }
                } catch is CancellationError {
                } catch {
                    failed("Speech recognition stopped: \(error.localizedDescription)")
                }
            }
            try await analyzer.start(inputSequence: stream)
            return engine
        } catch {
            status(nil)
            made?.results?.cancel()
            made?.input.finish()
            return nil
        }
    }

    /// Ein Ergebnis: endgültige Stücke kommen dazu, ein vorläufiges ersetzt das vorige vorläufige
    private func received(_ piece: String, isFinal: Bool) -> (String, String) {
        lock.lock()
        defer { lock.unlock() }
        if isFinal {
            fixed += piece
            pending = ""
        } else {
            pending = piece
        }
        return (fixed, pending)
    }

    func feed(_ buffer: AVAudioPCMBuffer) {
        guard let converted = convert(buffer) else { return }
        input.yield(AnalyzerInput(buffer: converted))
    }

    func finish() async -> String {
        input.finish()
        try? await analyzer.finalizeAndFinishThroughEndOfInput()
        _ = await results?.value
        return heard()
    }

    /// Alles bisher Erkannte (nicht in einer async-Funktion sperren)
    private func heard() -> String {
        lock.lock()
        defer { lock.unlock() }
        return joinedText(fixed, pending)
    }

    func cancel() {
        input.finish()
        results?.cancel()
        let analyzer = self.analyzer
        Task { await analyzer.cancelAndFinishNow() }
    }

    /// In das Format, das der Erkenner will (meist 16 kHz, ein Kanal). Wie Apples Beispiel: jedes Stück einmal geben, der
    /// Umrechner behält, was er für das nächste braucht
    private func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buffer.format == format { return buffer }
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
            converter?.primeMethod = .none
        }
        guard let converter else { return nil }
        let ratio = format.sampleRate / max(buffer.format.sampleRate, 1)
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var given = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, inputStatus in
            if given {
                inputStatus.pointee = .noDataNow
                return nil
            }
            given = true
            inputStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, out.frameLength > 0 else { return nil }
        return out
    }
}

// MARK: Erkenner vor iOS 26 und auf älteren Geräten (SFSpeechRecognizer)

/// Der ältere Erkenner: am Gerät, wo die Sprache es dort kann (sonst über Apples Server, dann höchstens etwa eine Minute
/// am Stück). Endet seine Aufgabe von selbst (etwa nach langer Stille), geht es mit einer neuen weiter, der Text davor
/// bleibt. Liefert nil, wenn es keinen gibt
final class LegacyEngine: SpeechEngine, @unchecked Sendable {
    private let recognizer: SFSpeechRecognizer
    private let onDevice: Bool
    private let update: SpeechUpdate
    private let failed: SpeechFailure
    private let lock = NSLock()
    // Unter `lock`
    private var request: SFSpeechAudioBufferRecognitionRequest
    private var task: SFSpeechRecognitionTask?
    /// Text früherer Aufgaben
    private var prefix = ""
    private var latest = ""
    private var finishing = false
    private var ended = false
    private var done: CheckedContinuation<String, Never>?
    /// Wann Aufgaben von selbst endeten (zu viele kurz hintereinander: Er geht nicht)
    private var restarts: [Date] = []

    static func make(_ language: SpeechLanguage, update: @escaping SpeechUpdate,
                     failed: @escaping SpeechFailure) -> LegacyEngine? {
        let recognizers = language.locales.compactMap { SFSpeechRecognizer(locale: $0) }.filter(\.isAvailable)
        guard let recognizer = recognizers.first(where: \.supportsOnDeviceRecognition) ?? recognizers.first else {
            return nil
        }
        return LegacyEngine(recognizer, update: update, failed: failed)
    }

    private init(_ recognizer: SFSpeechRecognizer, update: @escaping SpeechUpdate, failed: @escaping SpeechFailure) {
        let onDevice = recognizer.supportsOnDeviceRecognition
        self.recognizer = recognizer
        self.onDevice = onDevice
        self.update = update
        self.failed = failed
        request = LegacyEngine.makeRequest(onDevice: onDevice)
        lock.lock()
        startTask()
        lock.unlock()
    }

    private static func makeRequest(onDevice: Bool) -> SFSpeechAudioBufferRecognitionRequest {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = onDevice
        request.addsPunctuation = true
        request.taskHint = .dictation
        return request
    }

    /// Unter `lock`
    private func startTask() {
        let request = self.request
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            self?.handle(result, error, from: request)
        }
    }

    private func handle(_ result: SFSpeechRecognitionResult?, _ error: Error?, from request: SFSpeechAudioBufferRecognitionRequest) {
        lock.lock()
        // Ergebnis einer früheren Aufgabe
        guard request === self.request, !ended else {
            lock.unlock()
            return
        }
        if let result { latest = result.bestTranscription.formattedString }
        let text = joinedText(prefix, latest)
        let over = result?.isFinal == true || error != nil
        var resume: CheckedContinuation<String, Never>?
        var why: String?
        if over {
            if finishing {
                ended = true
                resume = done
                done = nil
            } else {
                // Von selbst zu Ende (lange Stille, „nichts gehört“): mit einer neuen Aufgabe weiter
                let now = Date()
                restarts = restarts.filter { now.timeIntervalSince($0) < 10 } + [now]
                if restarts.count > 5 {
                    ended = true
                    why = "Speech recognition stopped" + (error.map { ": \($0.localizedDescription)" } ?? "")
                } else {
                    prefix = text
                    latest = ""
                    self.request = Self.makeRequest(onDevice: onDevice)
                    startTask()
                }
            }
        }
        lock.unlock()
        update(text, "")
        resume?.resume(returning: text)
        if let why { failed(why) }
    }

    func feed(_ buffer: AVAudioPCMBuffer) {
        lock.lock()
        let request = self.request
        let open = !ended && !finishing
        lock.unlock()
        if open { request.append(buffer) }
    }

    func finish() async -> String {
        await withCheckedContinuation { (finished: CheckedContinuation<String, Never>) in
            lock.lock()
            if ended {
                let text = joinedText(prefix, latest)
                lock.unlock()
                finished.resume(returning: text)
                return
            }
            finishing = true
            done = finished
            let request = self.request
            lock.unlock()
            request.endAudio()
        }
    }

    func cancel() {
        lock.lock()
        ended = true
        let waiting = done
        done = nil
        let task = self.task
        let text = joinedText(prefix, latest)
        lock.unlock()
        task?.cancel()
        waiting?.resume(returning: text)
    }

}

/// Zwei Stücke Text mit genau einem Leerzeichen dazwischen (keins, wenn eins leer ist)
func joinedText(_ a: String, _ b: String) -> String {
    let a = a.trimmingCharacters(in: .whitespacesAndNewlines), b = b.trimmingCharacters(in: .whitespacesAndNewlines)
    return a.isEmpty ? b : b.isEmpty ? a : a + " " + b
}

import Foundation

/// Countdown für die offenen Fragen an Claude (Mathias' Wunsch 19.12.: „Does Claude come with rough measurements about
/// the expected future thinking time? … include a small countdown on the side of the menu, which is displaying the
/// expected time until the last question is resolved.“). Claude selbst sagt nicht voraus, wie lange es brauchen wird.
/// Der Helfer am Mac schätzt es aus den Dauern früherer Antworten derselben Art und seiner Warteschlange
/// (claude-fragen/prognose.mjs) und meldet es dem Server; die App holt es (GET /api/asks/prognose) für alle offenen
/// Fragen dieses Kontos, gleich in welchem Dokument (ohne Lernwörter und Vokabelfotos). Die eigene Zeile am iPad zeigt
/// links von WLAN und Akku, wann die letzte voraussichtlich fertig ist (StatusLine). Seit 19.12. abends auch in Walters
/// App (Mathias: „I would not leave out voice, the countdown, and the talk mode for him“): Sein Konto bekommt die
/// Prognose seiner eigenen Fragen, ein Server von davor antwortet ihm 403
@MainActor
final class ClaudeCountdown: ObservableObject {
    struct Entry: Decodable {
        let id: String
        let doc: String
        let status: String
        /// Wann sie voraussichtlich fertig ist (Sekunden seit 1970, Uhr des Servers); nil: noch nicht geschätzt
        let eta: Double?
    }

    struct Response: Decodable {
        /// Uhr des Servers beim Antworten
        let now: Double
        /// Der Helfer am Mac ist verbunden
        let helper: Bool
        let asks: [Entry]
    }

    /// Offene Fragen (auch die, an denen Claude gerade arbeitet)
    @Published private(set) var count = 0
    /// Wann die letzte voraussichtlich fertig ist (Uhr dieses Geräts); nil, solange eine noch nicht geschätzt ist
    @Published private(set) var last: Date?
    /// Der Helfer am Mac ist nicht verbunden (Mac zu, schläft, kein Netz): Niemand arbeitet an den Fragen
    @Published private(set) var macOffline = false

    private unowned let sync: SyncEngine
    private var task: Task<Void, Never>?
    private var again = false
    private var lastFetch = Date.distantPast
    /// Server ohne Prognose (vor dem 19.12.; für Konten wie Walters vor dem 20.12.): bis dahin nicht fragen
    private var unsupportedUntil = Date.distantPast

    init(sync: SyncEngine) {
        self.sync = sync
    }

    /// In beiden Ausgaben (Walters seit 19.12. abends)
    static var enabled: Bool { true }

    /// Den Stand holen. force: auf einen Hinweis hin (neue Prognose, Fragen geändert, eigene Frage hochgeladen, die
    /// App kommt nach vorn); sonst höchstens alle 10 s (mehrere Zeilen sehen regelmäßig nach)
    func refresh(force: Bool = false) {
        guard Self.enabled, sync.isConfigured, Date() >= unsupportedUntil else { return }
        if task != nil {
            if force { again = true }
            return
        }
        guard force || Date().timeIntervalSince(lastFetch) > 10 else { return }
        task = Task { [weak self] in
            guard let self else { return }
            repeat {
                self.again = false
                await self.fetch()
            } while self.again
            self.task = nil
        }
    }

    private func fetch() async {
        let sent = Date()
        do {
            let r = try await sync.fetchPrognose()
            let received = Date()
            lastFetch = received
            // Uhr des Servers → Uhr dieses Geräts (Mitte zwischen Anfrage und Antwort)
            let mid = sent.addingTimeInterval(received.timeIntervalSince(sent) / 2).timeIntervalSince1970
            apply(r, skew: r.now - mid)
        } catch SyncError.http(let code, _) where code == 404 || code == 403 {
            // Ein Server ohne Prognose (404) oder einer, der sie Konten noch nicht gibt (403): nichts zeigen, in 10 Minuten
            // wieder fragen (nach einem Server-Update kommt sie so bald von selbst)
            lastFetch = Date()
            unsupportedUntil = Date().addingTimeInterval(600)
            apply(Response(now: 0, helper: true, asks: []), skew: 0)
        } catch {
            // Kein Netz: den Stand behalten, er zählt weiter herunter
            lastFetch = Date()
        }
    }

    private func apply(_ r: Response, skew: Double) {
        let etas = r.asks.compactMap(\.eta)
        let newLast = r.asks.isEmpty || etas.count < r.asks.count ? nil
            : etas.max().map { Date(timeIntervalSince1970: $0 - skew) }
        if count != r.asks.count { count = r.asks.count }
        if last != newLast { last = newLast }
        let offline = !r.helper && !r.asks.isEmpty
        if macOffline != offline { macOffline = offline }
    }

    /// Sieht regelmäßig nach, solange eine Zeile zu sehen ist (StatusLine, .task): alle 30 s, solange etwas offen ist,
    /// und kurz nach dem geschätzten Ende; sonst alle 2 Minuten (Fragen von anderen Geräten, wenn der Mac aus ist)
    func watch() async {
        refresh(force: true)
        while !Task.isCancelled {
            var wait: TimeInterval = count > 0 ? 30 : 120
            if count > 0, let last {
                let remaining = last.timeIntervalSinceNow
                if remaining > 0 { wait = min(wait, remaining + 3) }
            }
            try? await Task.sleep(for: .seconds(max(3, wait)))
            if Task.isCancelled { break }
            refresh()
        }
    }

    // MARK: Anzeige

    /// Was neben der Sanduhr steht: ganze Minuten („4 min“), in der letzten Minute in Schritten von 10 s („40 s“), ab
    /// einer Stunde „1:05 h“; „…“, solange noch geschätzt wird oder die Zeit schon um ist (Claude braucht länger als
    /// sonst); „Mac offline“, wenn der Helfer nicht verbunden ist
    func label(at now: Date) -> String {
        if macOffline { return "Mac offline" }
        return Self.label(remaining: last?.timeIntervalSince(now))
    }

    static func label(remaining: TimeInterval?) -> String {
        guard let remaining, remaining > 0 else { return "…" }
        if remaining <= 50 { return "\(Int((remaining / 10).rounded(.up)) * 10) s" }
        let minutes = Int((remaining / 60).rounded(.up))
        if minutes < 60 { return "\(minutes) min" }
        return String(format: "%ld:%02ld h", minutes / 60, minutes % 60)
    }

    /// Der Satz beim Antippen (und für VoiceOver)
    func summary(at now: Date) -> String {
        let questions = count == 1 ? "1 question open" : "\(count) questions open"
        if macOffline { return "\(questions) · the Mac is offline, nobody is working on them" }
        guard let remaining = last?.timeIntervalSince(now) else { return "\(questions) · estimating …" }
        if remaining <= 0 { return "\(questions) · taking a bit longer than usual" }
        return "\(questions) · \(count == 1 ? "answer" : "last answer") in about \(Self.label(remaining: remaining))"
    }

    /// Für Tests im Simulator (debug/countdown): der Stand in einer Zeile
    var debugDescription: String {
        let remaining = last.map { String(format: "%.0f s", $0.timeIntervalSinceNow) } ?? "-"
        return "offen \(count), letzte in \(remaining), Mac \(macOffline ? "offline" : "da"), Anzeige „\(label(at: Date()))“"
    }
}

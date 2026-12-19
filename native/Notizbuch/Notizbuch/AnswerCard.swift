import SwiftUI
import UIKit
import WebKit

/// Welche Frage die Karte zeigt. Am iPhone bleibt die Seite unter der halb hohen Karte bedienbar: Antippen einer
/// anderen Markierung tauscht nur die Frage aus
@MainActor
final class AnswerCardModel: ObservableObject {
    let doc: UUID
    let asks: AskStore
    @Published var askID: String
    /// Angetippt an einer Notiz von „Claude schreiben lassen“: diese Notiz (sie lässt sich dann einzeln entfernen)
    @Published var note: AskNote?
    /// Ein Dokument, das der Mac aus LaTeX setzt: Nur dort lassen sich Aufträge zurücknehmen („Undo Edit“, Wunsch 18.12.)
    var latex = false
    var onDelete: (String) -> Void = { _ in }
    var onDeleteNote: (String, AskNote) -> Void = { _, _ in }

    init(doc: UUID, askID: String, asks: AskStore) {
        self.doc = doc
        self.askID = askID
        self.asks = asks
    }
}

/// Die Karte mit der Antwort: am iPad als Sprechblase neben der Markierung, am iPhone von unten
final class AnswerCardController: UIHostingController<AnswerCard> {
    let model: AnswerCardModel
    /// Die Karte ist zu (weggetippt, weggewischt, gelöscht)
    var onClose: () -> Void = {}

    init(model: AnswerCardModel) {
        self.model = model
        super.init(rootView: AnswerCard(model: model, asks: model.asks))
        // Wie die ganze App immer hell (auch die Seite mit der Antwort ist für hellen Grund gemacht)
        overrideUserInterfaceStyle = .light
    }

    @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil { onClose() }
    }
}

struct AnswerCard: View {
    @ObservedObject var model: AnswerCardModel
    @ObservedObject var asks: AskStore
    @State private var copied = false
    /// „Undo Edit“: Die Bitte ist unterwegs zum Server (bis er sie hat, statt des Knopfs ein Kreisel)
    @State private var undoSending = false
    /// „Undo Edit“ ging nicht zum Server (kein Netz, alter Server …): der Hinweis über der Antwort
    @State private var undoProblem: String?

    var body: some View {
        let ask = asks.ask(model.doc, model.askID)
        VStack(alignment: .leading, spacing: 0) {
            header(ask)
            Divider()
            // Ask per Sprache (Wunsch 19.12.): was er gesagt hat, so wie das Gerät es verstanden hat
            if let said = ask?.gesprochen, !said.isEmpty {
                spoken(said)
                Divider()
            }
            content(ask)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .background(Color(uiColor: .systemBackground))
        .onAppear { markSeen(ask) }
        .onChange(of: ask?.status) { _, _ in markSeen(asks.ask(model.doc, model.askID)) }
        .onChange(of: model.askID) { _, _ in
            copied = false
            undoProblem = nil
            markSeen(asks.ask(model.doc, model.askID))
        }
    }

    private func header(_ ask: Ask?) -> some View {
        HStack(spacing: 10) {
            Image(systemName: symbol(ask))
                .font(.title3)
                .foregroundStyle(color(ask))
            VStack(alignment: .leading, spacing: 1) {
                Text("Claude").font(.headline)
                if let ask {
                    Text(subtitle(ask)).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let ask {
                // „Undo Edit“ (Wunsch 18.12.: „im Menü auch eine Edit rückgängig machen, Taste einfügen“): Der Mac nimmt
                // die Änderung an der Quelle zurück und holt die weggeräumten Striche wieder. Ein kleines Menü mit einem
                // Eintrag, damit ein versehentliches Antippen nichts zurücknimmt
                if undoSending {
                    ProgressView()
                        .frame(width: 44, height: 44)
                } else if model.latex && ask.canUndo {
                    Menu {
                        Button {
                            startUndo(ask)
                        } label: {
                            Label("Undo This Edit", systemImage: "arrow.uturn.backward")
                        }
                    } label: {
                        Image(systemName: "arrow.uturn.backward.circle")
                            .font(.title3)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Undo Edit")
                }
                let canCopy = ask.isAnswered && ask.answer != nil
                let ownNote = model.note.flatMap { note in ask.notes?.contains(where: { $0.wire == note.wire }) == true ? note : nil }
                if canCopy || ownNote != nil {
                Menu {
                    if canCopy, let answer = ask.answer {
                        Button {
                            UIPasteboard.general.string = answer
                            copied = true
                        } label: {
                            Label(copied ? "Copied" : "Copy Answer", systemImage: "doc.on.doc")
                        }
                    }
                    if let note = ownNote {
                        Button(role: .destructive) {
                            model.onDeleteNote(ask.id, note)
                        } label: {
                            Label("Remove This Note", systemImage: "eraser")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.title3)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("More")
                }
                // Markierung löschen mit einem Tipp, ohne Nachfrage (Wunsch 3.12.): auf allen Geräten, samt Antwort und
                // dem, was Claude ins Dokument geschrieben hat; eine wartende Frage wird zurückgezogen
                Button(role: .destructive) {
                    model.onDelete(model.askID)
                } label: {
                    Image(systemName: "trash")
                        .font(.title3)
                        .foregroundStyle(Color.paletteRed)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(ask.isWaiting ? "Withdraw Question" : "Delete Mark")
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 6)
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func content(_ ask: Ask?) -> some View {
        if let ask {
            switch ask.status {
            case "answered":
                VStack(alignment: .leading, spacing: 0) {
                    // „Undo Edit“ ging nicht: hier (nicht zum Server) oder am Mac (undoError); die Antwort gilt weiter
                    if let problem = undoProblem ?? ask.undoError {
                        Text("Undo didn't work: \(problem)")
                            .font(.callout)
                            .foregroundStyle(Color.paletteOrange)
                            .textSelection(.enabled)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                        Divider()
                    }
                    AnswerWebView(markdown: ask.answer ?? "")
                }
            case "failed":
                message(ask.note ?? "That didn't work.",
                        hint: "To try again, delete the mark and ask once more.", color: .paletteOrange)
            case "claimed" where ask.isUndoing:
                waiting("Undoing the edit …", note: nil, spinning: true)
            case "open" where ask.isUndoing:
                waiting("Waiting for the Mac to undo the edit …", note: ask.note, spinning: false)
            case "claimed":
                waiting("Claude is thinking …", note: nil, spinning: true)
            case "local":
                waiting("Sending …", note: ask.localNote, spinning: false)
            default:
                waiting("Waiting for the Mac …", note: ask.note, spinning: false)
            }
        } else {
            message("This mark no longer exists.", hint: nil, color: .secondary)
        }
    }

    private func spoken(_ said: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "mic.fill")
                .font(.callout)
                .foregroundStyle(Color.paletteBlue)
                .accessibilityHidden(true)
            Text("„\(said)“")
                .font(.callout)
                .foregroundStyle(.secondary)
                .lineLimit(4)
                .textSelection(.enabled)
                .accessibilityLabel("You said: \(said)")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func waiting(_ title: String, note: String?, spinning: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if spinning { ProgressView() }
                Text(title).font(.body)
            }
            if let note, !note.isEmpty {
                Text(note).font(.callout).foregroundStyle(.secondary)
            }
        }
        .padding(16)
    }

    private func message(_ text: String, hint: String?, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(text).font(.body).foregroundStyle(color).textSelection(.enabled)
            if let hint { Text(hint).font(.callout).foregroundStyle(.secondary) }
        }
        .padding(16)
    }

    private func subtitle(_ ask: Ask) -> String {
        let time = Date(timeIntervalSince1970: ask.created)
        let when = Calendar.current.isDateInToday(time)
            ? time.formatted(date: .omitted, time: .shortened)
            : time.formatted(date: .abbreviated, time: .shortened)
        let how = ask.isThorough ? " thoroughly" : ask.isFast ? " quickly" : ""
        let effort = (ask.isWrite ? "written" : ask.mode == "suggest" ? "suggested"
            : ask.mode == "fotos" ? (ask.vortrag != nil ? "talk photos sent" : "photos sent") : "asked") + how
        // Zurückgenommen („Undo Edit“): wann
        let undone = ask.undone.map { t -> String in
            let time = Date(timeIntervalSince1970: t)
            return " · undone " + (Calendar.current.isDateInToday(time)
                ? time.formatted(date: .omitted, time: .shortened) : time.formatted(date: .abbreviated, time: .shortened))
        } ?? ""
        return "\(effort) \(when)" + (ask.from.map { $0.isEmpty ? "" : " on \($0)" } ?? "") + undone
    }

    /// „Undo Edit“ zum Server schicken; die Karte zeigt danach „Undoing …“ (die Frage ist dort wieder offen)
    private func startUndo(_ ask: Ask) {
        undoProblem = nil
        undoSending = true
        let doc = model.doc, id = ask.id, store = asks
        Task { @MainActor in
            let problem = await store.undo(doc, id)
            undoSending = false
            undoProblem = problem
        }
    }

    private func symbol(_ ask: Ask?) -> String {
        if ask?.undone != nil { return "arrow.uturn.backward.circle.fill" }
        switch ask?.status {
        case "answered": return "text.bubble.fill"
        case "failed": return "exclamationmark.bubble.fill"
        case "claimed": return "ellipsis.bubble.fill"
        default: return "bubble.left.fill"
        }
    }

    private func color(_ ask: Ask?) -> Color {
        if ask?.undone != nil { return .paletteGray }
        switch ask?.status {
        case "answered": return .paletteBlue
        case "failed": return .paletteOrange
        default: return .paletteGray
        }
    }

    /// Eine angezeigte Antwort gilt als gelesen (nach dem Zeichnen, nicht mitten darin)
    private func markSeen(_ ask: Ask?) {
        guard let ask, ask.isAnswered, ask.seen != true else { return }
        let doc = model.doc, store = asks
        DispatchQueue.main.async { store.markSeen(doc, ask.id) }
    }
}

/// Die Antwort: Markdown mit Formeln, gesetzt von KaTeX in einer eingebauten Seite (Antwort.html, ohne Netz). Alle
/// Karten teilen sich eine Web-Ansicht, die schon lädt, sobald ein Dokument Markierungen hat: Beim ersten Mal startet
/// WebKit sonst erst seinen Prozess und lädt KaTeX, und die Karte bliebe Sekunden lang leer
struct AnswerWebView: UIViewRepresentable {
    let markdown: String

    func makeUIView(context: Context) -> UIView {
        let box = UIView()
        box.backgroundColor = .clear
        AnswerPage.shared.attach(to: box)
        return box
    }

    func updateUIView(_ box: UIView, context: Context) {
        // Eine andere Karte hat die Web-Ansicht inzwischen genommen: zurückholen
        AnswerPage.shared.attach(to: box)
        AnswerPage.shared.show(markdown)
    }

    static func dismantleUIView(_ box: UIView, coordinator: ()) {
        AnswerPage.shared.detach(from: box)
    }
}

/// Die eine Web-Ansicht für alle Antworten (nur vom Hauptthread benutzt, wie zuvor der Koordinator der Karte)
final class AnswerPage: NSObject, WKNavigationDelegate {
    static let shared = AnswerPage()

    /// Früh laden (ein Dokument mit Markierungen ist offen), damit die erste Karte sofort etwas zeigt
    static func prewarm() { _ = shared }

    let web: WKWebView
    private let page = Bundle.main.url(forResource: "Antwort", withExtension: "html")
    private var loaded = false
    /// Was die Karte zeigen soll, und was die Seite gerade zeigt
    private var wanted: String?
    private var shown: String?

    private override init() {
        let config = WKWebViewConfiguration()
        config.dataDetectorTypes = []
        // Nichts bleibt liegen (keine Cookies, kein Cache)
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.navigationDelegate = self
        load()
    }

    private func load() {
        loaded = false
        shown = nil
        if let page { web.loadFileURL(page, allowingReadAccessTo: page) }
    }

    func attach(to box: UIView) {
        guard web.superview !== box else { return }
        web.removeFromSuperview()
        web.frame = box.bounds
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        box.addSubview(web)
    }

    func detach(from box: UIView) {
        if web.superview === box { web.removeFromSuperview() }
    }

    func show(_ markdown: String) {
        wanted = markdown
        guard loaded, markdown != shown else { return }
        shown = markdown
        web.callAsyncJavaScript("render(md)", arguments: ["md": markdown], in: nil, in: .page) { [weak self] result in
            if case .failure = result, self?.shown == markdown { self?.shown = nil }
        }
    }

    /// Nach jedem Laden (auch dem Neuladen durch WebKit) die gewünschte Antwort zeigen
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        shown = nil
        if let wanted { show(wanted) }
    }

    /// WebKits Prozess wurde beendet (etwa wegen Speicher im Hintergrund): neu laden, die Antwort kommt wieder
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        load()
    }

    /// Nur die eingebaute Seite; Links (etwa die Quellen einer Websuche, nur http und https) öffnen im Browser
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        if navigationAction.navigationType == .linkActivated {
            if let url, ["http", "https"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(url?.isFileURL == true && url?.path == page?.path ? .allow : .cancel)
    }
}

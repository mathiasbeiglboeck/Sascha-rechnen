import Foundation

/// Stelle einer Frage: Seite (ab 0) und Rechteck der Frage auf dieser Seite, in Seitenpunkten (Seite 768 breit,
/// Ursprung oben links). So speichert sie auch der Server
struct AskAnchor: Codable, Equatable {
    var page: Int
    var x: Double
    var y: Double
    var w: Double
    var h: Double

    var rect: CGRect { CGRect(x: x, y: y, width: w, height: h) }
}

/// Eine Notiz, die Claude bei „Claude schreiben lassen“ ins Dokument schreibt: gedruckter Text (Markdown mit Formeln)
/// ohne Hintergrund auf einer Seite, dazu wahlweise ein Rahmen um eine Stelle. Lage als Anteil der Seite (0…1, Ursprung
/// oben links), so bleibt sie richtig, gleich wie hoch die Seite ist. So speichert sie auch der Server
struct AskNote: Codable, Equatable, Hashable {
    /// Seite ab 0; −1: Die Seite wurde gelöscht (Rückgängig noch möglich, nicht angezeigt)
    var page: Int
    var x: Double
    var y: Double
    var w: Double
    var text: String
    /// blue (Vorgabe), red, green, black, gray, orange (Palette der Leiste); purple aus alten Antworten erscheint blau
    var color: String?
    /// small, normal (Vorgabe), large
    var size: String?
    /// [x1, y1, x2, y2]: Rahmen um eine Stelle (etwa einen Fehler)
    var box: [Double]?
    /// Nur auf diesem Gerät: die Seite vor dem Löschen der Seite, für Rückgängig
    var parked: Int?

    /// Was der Server bekommt (ohne `parked`)
    var wire: AskNote {
        var n = self
        n.parked = nil
        return n
    }
}

/// Eine Frage an Claude, wie der Server sie liefert, dazu, was nur dieses Gerät über sie weiß.
///
/// Ablauf: local (nur hier, noch nicht am Server) → open (wartet auf den Mac) → claimed (der Mac arbeitet daran) →
/// answered oder failed. Am Nutzungslimit gibt der Mac sie zurück (wieder open, mit `note`).
struct Ask: Codable, Identifiable, Equatable {
    var id: String
    var status: String
    var anchor: AskAnchor
    /// Seitenstand des Dokuments (pagesVersion), auf den sich `anchor` bezieht
    var pv: Int
    /// "quick" (ohne Zeichen), "thorough" (+) oder "fast" (−, seit 9.12.; ein Server ohne "fast" macht daraus "quick")
    var effort: String
    /// Sekunden seit 1970
    var created: Double
    var updated: Double?
    /// Die Antwort in Markdown, Formeln in LaTeX
    var answer: String?
    /// Fehler (failed) oder warum sie noch wartet (etwa am Nutzungslimit)
    var note: String?
    /// Gerät, auf dem gefragt wurde
    var from: String?
    var v: Int?
    /// "write": Annotate („Claude schreiben lassen“), die Antwort kommt mit Notizen fürs Dokument; in LaTeX-Dokumenten
    /// Edit (die Quelle ändern, keine Notizen). "annotate": Annotate in LaTeX-Dokumenten. "suggest": Suggestion.
    /// "fotos": Text von Fotos von Papierzetteln an dieser Stelle einfügen (Walters Wunsch 15.12., PaperPhotos.swift)
    var mode: String?
    /// Notizen auf den Seiten (nur bei mode "write" oder "annotate", sobald beantwortet)
    var notes: [AskNote]?
    /// "typeset" an einer Lücke (Gaps.swift): deren Kennung. Der Mac schließt sie, sobald die Handschrift gesetzt ist
    var luecke: String?
    /// Vortragsmodus (mode "fotos" in Mathias' App, Wunsch 15.12.): Fotos von Tafel oder Folien an die Stelle ("stelle")
    /// oder ans Ende in den Abschnitt „Talk notes“ ("ende"). Ein Server ohne das Feld übergeht es (dann wie Walters
    /// Fotos an der Stelle, bei "ende" am Ende der letzten Seite)
    var vortrag: String?
    /// „Undo Edit“ (Wunsch 18.12.): "pending", solange der Mac die Änderung zurücknimmt (die Frage ist dann wieder open
    /// bzw. claimed, ihre alte Antwort steht noch); `undone`: wann sie zurückgenommen wurde (Sekunden seit 1970; die
    /// Antwort beginnt dann mit „Undone.“, die alte steht darunter); `undoError`: warum es nicht ging (die alte Antwort
    /// gilt weiter). Ein Server ohne „Undo Edit“ schickt keins davon
    var undo: String?
    var undone: Double?
    var undoError: String?
    /// Ask per Sprache (Wunsch 19.12.): was er zur Stelle gesagt hat, am Gerät in Text umgewandelt. Geht als Text an
    /// Claude (ein Server ohne das Feld übergeht es; der Text steht auch oben im Bild der Stelle)
    var gesprochen: String?

    // Nur auf diesem Gerät
    /// Die Antwort wurde hier schon angesehen
    var seen: Bool?
    /// Wird gelöscht, der Server weiß es noch nicht
    var deleting: Bool?
    /// Stelle hier verschoben (Seiten gelöscht oder eingefügt), der Server weiß es noch nicht
    var moved: Bool?
    /// Notizen hier gerückt, geparkt, zurückgeholt oder eine entfernt, der Server weiß es noch nicht: Nur dann gehen
    /// sie mit dem Verschieben hinauf (sonst nur die Stelle)
    var notesMoved: Bool?
    /// Ihre Seite wurde gelöscht: unsichtbar, bis die Seitenübersicht zu ist (Rückgängig bringt sie zurück)
    var hidden: Bool?
    /// Die Seite der Frage wurde gelöscht, die Markierung rückte zur ersten verbliebenen Notiz: ihre alte Stelle, für
    /// Rückgängig (bis die Übersicht zu ist)
    var parkedAnchor: AskAnchor?
    /// Ihre Seite wurde gelöscht, als der Mac schon schrieb: Notizen, die danach kommen, können noch die alten Seiten
    /// zählen (ein Server vor dem Update speichert sie so). Sie rücken dann beim Rückgängig nicht mit, und an ihnen
    /// bleibt die Frage nicht, wenn die Übersicht zugeht
    var claimedAtHide: Bool?
    /// Warum sie noch nicht hochging (etwa „Server-Update nötig“)
    var localNote: String?
    /// Die Sprechblase wurde hierher gezogen (Wunsch 13.12.): ihre Mitte, in Seitenpunkten von der Ecke rechts oben der
    /// Frage aus [dx, dy]. So wandert sie mit der Frage, wenn Seiten rücken. nil: an ihrem gewohnten Platz. Nur auf
    /// diesem Gerät (der Server kennt das Feld nicht, andere Geräte zeigen sie, wo sie war)
    var markAt: [Double]?
    /// Mit „Remove Claude's Marks“ weggeräumt (Wunsch 18.12.): hier unsichtbar, solange Rückgängig sie zurückholen kann;
    /// danach wird sie gelöscht wie mit dem Mülleimer (`AskStore.finishClearing`). Der Server weiß davon nichts
    var cleared: Bool?

    var isAnswered: Bool { status == "answered" }
    var isFailed: Bool { status == "failed" }
    var isWaiting: Bool { !isAnswered && !isFailed }
    var isThorough: Bool { effort == "thorough" }
    /// Eilig (Ask−, Edit−, Suggestion−, Annotate−)
    var isFast: Bool { effort == "fast" }
    var isWrite: Bool { mode == "write" || mode == "annotate" }
    /// Der Mac nimmt die Änderung gerade zurück (`undo`)
    var isUndoing: Bool { undo == "pending" && isWaiting }
    /// Aufträge, die in einem LaTeX-Dokument die Quelle ändern (wie der Server, UNDOABLE): Edit, Suggestion, Typeset,
    /// Text aus Fotos. Annotate und Ask ändern sie nicht
    static let undoableModes: Set<String> = ["write", "suggest", "approve", "discard", "typeset", "fotos"]
    /// Lässt sich zurücknehmen: fertig, ändert die Quelle, noch nicht zurückgenommen (nur in LaTeX-Dokumenten anbieten)
    var canUndo: Bool { isAnswered && undone == nil && undo == nil && Ask.undoableModes.contains(mode ?? "") && v != nil }
    /// Die Notizen, die auf den Seiten stehen (nicht mit ihrer Seite gelöscht)
    var shownNotes: [(index: Int, note: AskNote)] {
        guard isVisible, isAnswered else { return [] }
        return (notes ?? []).enumerated().filter { $0.element.page >= 0 }.map { ($0.offset, $0.element) }
    }
    /// Hier gestellt, nie am Server angekommen, und das bleibt so (abgelehnt, Bilder fehlen): Verschieben und Löschen
    /// gehen nur hier
    var failedHere: Bool { v == nil && status != "local" }
    /// Wird angezeigt: nicht gerade gelöscht oder weggeräumt (`cleared`), ihre Seite nicht gelöscht (hier: `hidden`; auf
    /// einem anderen Gerät: Seite −1 vom Server, bis dort Rückgängig sie zurückbringt oder sie mit der Seite verschwindet)
    var isVisible: Bool { deleting != true && cleared != true && hidden != true && anchor.page >= 0 }
}

/// Markierungen, die „Remove Claude's Marks“ eben weggeräumt hat (Ask.cleared), solange Rückgängig sie zurückholen kann.
/// Hängt am Schritt im Rückgängig-Stapel der Leinwand (CanvasController.removeClaudeMarks): Verschwindet er von dort,
/// ohne ausgeführt zu werden (Dokument zu, Tab-Wechsel, fremde Striche oder eine Seitenänderung räumen den Stapel ab),
/// löscht `deinit` sie endgültig, auf allen Geräten. Wird er ausgeführt (Rückgängig), sind sie wieder da: `settled`.
/// Geht die App in den Hintergrund, löscht `finish` sie gleich (ein späteres Rückgängig holt dann nichts mehr zurück).
/// Endet die App vorher, löscht sie der nächste Start (AskStore.asks)
final class MarkClearing {
    let doc: UUID
    let ids: [String]
    private weak var store: AskStore?
    /// Rückgängig hat sie zurückgeholt, oder sie sind schon gelöscht: nichts mehr zu tun
    var settled = false

    init(doc: UUID, ids: [String], store: AskStore) {
        self.doc = doc
        self.ids = ids
        self.store = store
    }

    /// Jetzt endgültig löschen, auf allen Geräten
    @MainActor func finish() {
        guard !settled else { return }
        settled = true
        store?.finishClearing(doc, ids)
    }

    deinit {
        guard !settled, !ids.isEmpty else { return }
        let doc = doc, ids = ids, store = store
        Task { @MainActor in store?.finishClearing(doc, ids) }
    }
}

/// Die Seiten um eine Frage, wie sie in der App aussehen (mit Handschrift): So versteht Claude auch „oben“ und „wie
/// vorhin“, und es weiß, welche Seiten leer sind. Liegen als pages.json und pages.pdf neben den Bildern der Frage, bis
/// sie oben ist (PageExport.writeContext)
struct AskContext: Codable, Equatable {
    /// Seitenstand und Seite der Frage, als die Seiten entstanden: Rücken die Seiten bis zum Hochladen, passen die
    /// Nummern nicht mehr, dann gehen sie nicht mit
    var pv: Int
    var page: Int
    /// Angesehener Bereich [erste, letzte] und die Seiten darin mit Tinte außer der Seite der Frage (ab 0), je eine
    /// Seite in pages.pdf. Ohne solche Seiten gibt es kein PDF, und Claude erfährt, dass die anderen leer sind
    var span: [Int]
    var pages: [Int]

    static let infoName = "pages.json"
    static let pdfName = "pages.pdf"
}

/// Fragen an Claude je Dokument: Zwischenspeicher in <Dokument>/asks.json, Abgleich mit dem Server.
///
/// Läuft ganz neben dem Abgleich der Striche: eigene Anfragen, nie in dessen Takt. Der Server bestimmt, welche
/// Fragen es gibt und was mit ihnen ist; was hier noch nicht oben ist (neue Fragen, Löschen, verschobene Stellen),
/// geht bei jedem Abgleich zuerst hinauf. Die Bilder einer neuen Frage liegen bis zum Hochladen in
/// <Dokument>/asks/<id>/.
@MainActor
final class AskStore: ObservableObject {
    /// Steigt je Dokument mit jeder Änderung seiner Fragen; die offene Leinwand zeichnet dann ihre Markierungen neu
    @Published private(set) var revisions: [UUID: Int] = [:]

    private let store: DocumentStore
    private unowned let sync: SyncEngine
    private var lists: [UUID: [Ask]] = [:]
    /// Version des Servers (über alle Dokumente), bis zu der die Liste vollständig ist
    private var versions: [UUID: Int] = [:]
    private var running = Set<UUID>()
    private var again = Set<UUID>()
    private var retries: [UUID: Task<Void, Never>] = [:]
    /// Fehlversuche in Folge je Dokument (für die Wartezeit bis zum nächsten)
    private var failures: [UUID: Int] = [:]
    /// Dokumente, in denen noch etwas hinauf muss, auch über einen Neustart hinweg: So geht eine Frage auch dann
    /// hinaus, wenn ihr Dokument zu ist (`flushAll`)
    private var pendingDocs = Set((UserDefaults.standard.stringArray(forKey: AskStore.pendingKey) ?? [])
        .compactMap(UUID.init(uuidString:)))
    private static let pendingKey = "askPendingDocs"
    /// Der Server kannte „Claude fragen“ beim letzten Versuch nicht: erst billig nachsehen, bevor wieder Bilder
    /// hinaufgehen
    private var serverTooOld = false
    /// Dokumente, deren letzter Versuch am Netz scheiterte (offline): Klappt der Abgleich der Bibliothek wieder, geht
    /// es gleich weiter statt erst nach der Wartezeit
    private var offline = Set<UUID>()
    /// Neue Fragen, deren Seiten ringsum noch entstehen (`add(_:_:preparing:)`): Bis dahin wartet ihr Hochladen
    private var preparing = Set<String>()
    /// Dokumente, in denen eben eine Frage samt den Seiten um sie hinaufgeht: Darauf wartet `waitIdle` nicht, es holt
    /// die Liste selbst
    private var uploadingPages = Set<UUID>()

    init(store: DocumentStore, sync: SyncEngine) {
        self.store = store
        self.sync = sync
    }

    private struct File: Codable {
        var v: Int
        var asks: [Ask]
        /// 2: Notizen gehen nur mit `notesMoved` hinauf. Fehlt (ältere App): Dort gingen mit jeder verschobenen Frage
        /// alle ihre Notizen mit
        var format: Int?
    }

    private func fileURL(_ doc: UUID) -> URL { store.folder(doc).appendingPathComponent("asks.json") }

    /// Bilder einer neuen Frage, bis sie am Server ist
    func imageFolder(_ doc: UUID, _ id: String) -> URL {
        store.folder(doc).appendingPathComponent("asks", isDirectory: true).appendingPathComponent(id, isDirectory: true)
    }

    // MARK: Lesen

    func asks(_ doc: UUID) -> [Ask] {
        if let list = lists[doc] { return list }
        var list: [Ask] = []
        var v = 0
        if let data = try? Data(contentsOf: fileURL(doc)), let file = try? JSONDecoder().decode(File.self, from: data) {
            list = file.asks
            v = file.v
            // Von einer älteren App gesichert: Dort gingen mit jeder verschobenen Frage alle ihre Notizen mit
            if file.format == nil {
                for i in list.indices where list[i].moved == true && list[i].isWrite && list[i].notes != nil {
                    list[i].notesMoved = true
                }
            }
        }
        for i in list.indices {
            // Seite gelöscht in einer früheren Sitzung: Rückgängig gibt es nicht mehr, die Frage geht mit ihrer Seite
            if list[i].hidden == true {
                list[i].hidden = nil
                list[i].deleting = true
            }
            // Ebenso mit „Remove Claude's Marks“ Weggeräumtes: Rückgängig gibt es nicht mehr
            if list[i].cleared == true {
                list[i].cleared = nil
                list[i].deleting = true
            }
            // Ebenso Notizen, die dieses Gerät mit ihrer Seite gelöscht hatte (Seite −1 eines anderen Geräts bleibt:
            // Dort ist Rückgängig vielleicht noch möglich)
            if let notes = list[i].notes, notes.contains(where: { $0.parked != nil }) {
                list[i].notes = notes.filter { $0.parked == nil }
                if list[i].v != nil, list[i].deleting != true {
                    list[i].moved = true
                    list[i].notesMoved = true
                }
            }
            // Die Markierung bleibt an der Notiz, zu der sie rückte
            list[i].parkedAnchor = nil
            list[i].claimedAtHide = nil
        }
        lists[doc] = list
        versions[doc] = v
        return list
    }

    func ask(_ doc: UUID, _ id: String) -> Ask? { asks(doc).first { $0.id == id } }

    // MARK: Ändern

    private func edit(_ doc: UUID, _ change: (inout [Ask]) -> Void) {
        var list = asks(doc)
        let before = list
        change(&list)
        guard list != before else { return }
        save(doc, list)
    }

    private func save(_ doc: UUID, _ list: [Ask]) {
        // Erst der Speicher, dann die Revision: Wer auf sie hört, liest gleich die neue Liste
        lists[doc] = list
        let data = try? JSONEncoder().encode(File(v: versions[doc] ?? 0, asks: list, format: 2))
        store.enqueueWrite(to: fileURL(doc)) { data }
        updatePending(doc)
        revisions[doc, default: 0] += 1
    }

    private func updatePending(_ doc: UUID) {
        // Auch mit Fragen, deren Seite eben gelöscht wurde (oder deren Markierung deshalb zu einer Notiz rückte, oder mit
        // Notizen auf gelöschten Seiten): Endet die App, bevor die Übersicht zu ist, räumt der nächste Start auf (das
        // Laden der Liste macht aus ihnen zu löschende und lässt diese Notizen fallen). Ebenso mit „Remove Claude's
        // Marks“ weggeräumte Fragen
        let pending = hasLocalWork(doc) || asks(doc).contains {
            $0.hidden == true || $0.cleared == true || $0.parkedAnchor != nil
                || ($0.notes ?? []).contains { $0.parked != nil }
        }
        guard pending != pendingDocs.contains(doc) else { return }
        if pending { pendingDocs.insert(doc) } else { pendingDocs.remove(doc) }
        UserDefaults.standard.set(pendingDocs.map(\.uuidString), forKey: Self.pendingKey)
    }

    /// Neue Frage; ihre Bilder liegen schon in `imageFolder(doc, ask.id)`. Mit `preparing` entstehen die Seiten um die
    /// Frage noch: Die Markierung erscheint gleich, hinauf geht die Frage erst nach `prepared` (spätestens nach 30 s,
    /// dann ohne die Seiten)
    func add(_ doc: UUID, _ ask: Ask, preparing: Bool = false) {
        guard preparing else {
            edit(doc) { $0.append(ask) }
            return refresh(doc)
        }
        self.preparing.insert(ask.id)
        edit(doc) { $0.append(ask) }
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            self?.prepared(doc, ask.id)
        }
    }

    /// Die Seiten um die Frage sind fertig (oder ließen sich nicht machen): Jetzt geht sie hinauf
    func prepared(_ doc: UUID, _ id: String) {
        guard preparing.remove(id) != nil else { return }
        refresh(doc)
    }

    /// Markierung löschen, auf allen Geräten (eine noch wartende Frage wird damit zurückgezogen)
    func delete(_ doc: UUID, _ id: String) {
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }) else { return }
            list[i].deleting = true
        }
        refresh(doc)
    }

    /// „Remove Claude's Marks“ (Wunsch 18.12.): alle fertigen Markierungen des Dokuments (beantwortet oder gescheitert)
    /// auf einmal wegräumen. Sie verschwinden hier gleich (`cleared`), samt ihren gedruckten Notizen; gelöscht werden
    /// sie erst mit `finishClearing`, bis dahin holt `restoreCleared` sie zurück (Rückgängig). Wartende bleiben: Ihr
    /// Löschen zöge die Frage zurück, an der der Mac vielleicht schon arbeitet. `only`: nur diese (Wiederholen). Gibt
    /// die IDs der weggeräumten zurück
    func clearMarks(_ doc: UUID, only: Set<String>? = nil) -> [String] {
        var ids: [String] = []
        edit(doc) { list in
            for i in list.indices where list[i].isVisible && !list[i].isWaiting {
                if let only, !only.contains(list[i].id) { continue }
                list[i].cleared = true
                ids.append(list[i].id)
            }
        }
        return ids
    }

    /// Rückgängig von „Remove Claude's Marks“: Die weggeräumten Markierungen sind wieder da (was inzwischen anderswo
    /// gelöscht wurde, bleibt weg)
    func restoreCleared(_ doc: UUID, _ ids: [String]) {
        let ids = Set(ids)
        edit(doc) { list in
            for i in list.indices where list[i].cleared == true && ids.contains(list[i].id) {
                list[i].cleared = nil
            }
        }
    }

    /// Kein Rückgängig mehr für „Remove Claude's Marks“: Die weggeräumten Markierungen werden gelöscht, auf allen
    /// Geräten, wie mit dem Mülleimer ihrer Karte
    func finishClearing(_ doc: UUID, _ ids: [String]) {
        let ids = Set(ids)
        edit(doc) { list in
            for i in list.indices where list[i].cleared == true && ids.contains(list[i].id) {
                list[i].cleared = nil
                list[i].deleting = true
            }
        }
        refresh(doc)
    }

    /// „Undo Edit“ (Wunsch 18.12.): Der Mac nimmt die Änderung dieses Auftrags an der Quelle zurück, setzt neu und holt
    /// die weggeräumten Striche wieder. Geht gleich zum Server, ohne Warteschlange (ohne Netz geht es ohnehin nicht).
    /// nil: angenommen (die Frage zeigt dann „Undoing …“); sonst, was nicht ging, für einen Hinweis
    func undo(_ doc: UUID, _ id: String) async -> String? {
        guard sync.isConfigured else { return "Set up the server first (gear icon in the library)." }
        do {
            let list = try await sync.undoAsk(doc, id)
            apply(doc, list)
            return nil
        } catch {
            guard let failure = error as? SyncError, case .http(let status, let body) = failure else {
                return "Undo didn't go through (no connection?). Please try again."
            }
            struct Body: Decodable { var code: String? }
            let code = (try? JSONDecoder().decode(Body.self, from: Data(body.utf8)))?.code
            switch (status, code) {
            case (404, .none): return "The server can't undo edits yet (server update needed)."
            case (404, .some): return "This mark no longer exists."
            case (400, .some("not-undoable")): return "Only edits that change the source can be undone."
            case (409, .some("not-answered")): return "This edit isn't finished yet."
            default: return "Undo didn't go through (error \(status)). Please try again."
            }
        }
    }

    /// Eine Notiz von „Claude schreiben lassen“ entfernen, auf allen Geräten (die Antwort bleibt)
    func deleteNote(_ doc: UUID, _ id: String, note: AskNote) {
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }), var notes = list[i].notes,
                  let index = notes.firstIndex(where: { $0.wire == note.wire })
            else { return }
            notes.remove(at: index)
            list[i].notes = notes
            if list[i].v != nil {
                list[i].moved = true
                list[i].notesMoved = true
            }
        }
        refresh(doc)
    }

    /// Die Sprechblase wurde gezogen (Wunsch 13.12.): ihre neue Mitte, in Seitenpunkten von der Ecke rechts oben der Frage
    /// aus (nil: zurück an den gewohnten Platz). Nur auf diesem Gerät, nichts geht zum Server
    func moveMark(_ doc: UUID, _ id: String, to offset: CGPoint?) {
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }) else { return }
            list[i].markAt = offset.map { [Double($0.x), Double($0.y)] }
        }
    }

    func markSeen(_ doc: UUID, _ id: String) {
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }), list[i].isAnswered, list[i].seen != true else { return }
            list[i].seen = true
        }
    }

    /// Seiten gelöscht oder eingefügt: Jede Frage rückt mit ihrer Seite, wie die Striche (`mapping`: alte Seite →
    /// neue, nil = gelöscht), und gilt für den neuen Seitenstand `pv`; ihre Notizen rücken mit ihren Seiten, auch die
    /// einer hier unsichtbaren Frage (nur das Rückgängig sieht solche). Fällt die Seite der Frage weg, rückt die
    /// Markierung einer beantworteten Frage von „Claude schreiben lassen“ zur ersten Notiz auf einer verbliebenen Seite
    /// (`place`: wo eine Notiz auf ihrer Seite steht, im neuen Layout; die alte Stelle bleibt für Rückgängig); sonst
    /// wird sie unsichtbar (die anderen Geräte bekommen Seite −1), bis Rückgängig sie zurückbringt oder `dropHidden`
    /// sie löscht. Gibt die IDs der Fragen zurück, die Rückgängig oder `dropHidden` brauchen. Fragen, die ein anderes
    /// Gerät eben so versteckt hat, bleiben, wie sie sind
    func remap(_ doc: UUID, pv: Int, mapping: (Int) -> Int?, place: @MainActor (AskNote) -> AskAnchor?) -> [String] {
        var touched: [String] = []
        edit(doc) { list in
            for i in list.indices where list[i].deleting != true {
                let hiddenHere = list[i].hidden == true
                // Fragen, die ein anderes Gerät eben versteckt hat (Seite −1), bleiben, wie sie sind
                guard hiddenHere || list[i].anchor.page >= 0 else { continue }
                // Notizen rücken mit ihrer Seite; die auf gelöschten Seiten warten mit Seite −1 auf Rückgängig
                var parked = false
                // Nicht die einer Frage, deren Seite gelöscht wurde, als der Mac schon schrieb: Ihre Notizen zählen
                // vielleicht noch die Seiten von damals, also schon die nach dem Rückgängig
                if var notes = list[i].notes, !notes.isEmpty, !(hiddenHere && list[i].claimedAtHide == true) {
                    var changed = false
                    for n in notes.indices where notes[n].page >= 0 {
                        if let j = mapping(notes[n].page) {
                            if max(j, 0) != notes[n].page {
                                notes[n].page = max(j, 0)
                                changed = true
                            }
                        } else {
                            notes[n].parked = notes[n].page
                            notes[n].page = -1
                            parked = true
                            changed = true
                        }
                    }
                    list[i].notes = notes
                    if changed, list[i].v != nil { list[i].notesMoved = true }
                }
                if parked { touched.append(list[i].id) }
                // Stelle, Seitenstand und hidden einer unsichtbaren Frage setzt unhide
                if hiddenHere { continue }
                list[i].pv = pv
                guard let j = mapping(list[i].anchor.page) else {
                    // Seite der Frage gelöscht. Stehen Notizen auf anderen Seiten, rückt die Markierung zur ersten davon
                    if let to = Self.reanchor(list[i], place: place) {
                        list[i].parkedAnchor = list[i].anchor
                        list[i].anchor = to
                        list[i].moved = list[i].failedHere ? nil : true
                    } else {
                        list[i].hidden = true
                        list[i].claimedAtHide = list[i].isWrite && list[i].status == "claimed" ? true : nil
                        // Noch nicht am Server: Sie geht erst hinauf, wenn Rückgängig sie zurückbringt
                        list[i].moved = list[i].v == nil ? nil : true
                    }
                    if touched.last != list[i].id { touched.append(list[i].id) }
                    continue
                }
                list[i].anchor.page = max(j, 0)
                list[i].moved = list[i].failedHere ? nil : true
            }
        }
        refresh(doc)
        return touched
    }

    /// Wohin die Markierung einer beantworteten Frage von „Claude schreiben lassen“ rückt, deren Seite gelöscht wurde:
    /// zur ersten Notiz auf einer verbliebenen Seite (nach Seite, dann von oben), die einen Platz hat. nil: keine
    static func reanchor(_ ask: Ask, place: @MainActor (AskNote) -> AskAnchor?) -> AskAnchor? {
        guard ask.isWrite, ask.isAnswered else { return nil }
        let notes = (ask.notes ?? []).filter { $0.page >= 0 && $0.parked == nil }
            .sorted { ($0.page, $0.y) < ($1.page, $1.y) }
        for n in notes {
            if let a = place(n) { return a }
        }
        return nil
    }

    /// Rückgängig einer Seitenänderung: Die unsichtbaren Fragen kommen an ihre alte Stelle zurück (ihre Seite ist
    /// wieder da, mit der alten Nummer), ebenso eine Markierung, die zu einer Notiz gerückt war
    func unhide(_ doc: UUID, _ ids: [String], pv: Int) {
        guard !ids.isEmpty else { return }
        edit(doc) { list in
            for i in list.indices where ids.contains(list[i].id) {
                // Notizen auf den gelöschten Seiten kommen an ihre alte Seite zurück
                if let notes = list[i].notes, notes.contains(where: { $0.parked != nil }) {
                    list[i].notes = notes.map { n in
                        guard let old = n.parked, n.page < 0 else { return n }
                        var m = n
                        m.page = old
                        m.parked = nil
                        return m
                    }
                    list[i].pv = pv
                    if list[i].v != nil {
                        list[i].moved = true
                        list[i].notesMoved = true
                    }
                }
                // Markierung rückte zu einer Notiz, weil die Seite der Frage gelöscht war: zurück an die Frage
                if let old = list[i].parkedAnchor {
                    list[i].anchor = old
                    list[i].parkedAnchor = nil
                    list[i].pv = pv
                    list[i].moved = list[i].failedHere ? nil : true
                }
                guard list[i].hidden == true else { continue }
                list[i].hidden = nil
                list[i].claimedAtHide = nil
                list[i].pv = pv
                list[i].moved = list[i].failedHere ? nil : true
            }
        }
        refresh(doc)
    }

    /// Kein Rückgängig mehr (Übersicht zu, nächste Seitenänderung): Fragen auf gelöschten Seiten endgültig löschen,
    /// außer es kamen inzwischen Notizen auf verbliebenen Seiten (dann rückt die Markierung zur ersten, `place` wie bei
    /// `remap`)
    func dropHidden(_ doc: UUID, _ ids: [String], place: @MainActor (AskNote) -> AskAnchor?) {
        guard !ids.isEmpty else { return }
        edit(doc) { list in
            for i in list.indices where ids.contains(list[i].id) {
                // Notizen, die dieses Gerät mit ihrer Seite gelöscht hat, gehen endgültig (Seite −1 eines anderen
                // Geräts bleibt: Dort ist Rückgängig vielleicht noch möglich)
                if let notes = list[i].notes, notes.contains(where: { $0.parked != nil }) {
                    list[i].notes = notes.filter { $0.parked == nil }
                    if list[i].v != nil, list[i].deleting != true {
                        list[i].moved = true
                        list[i].notesMoved = true
                    }
                }
                list[i].parkedAnchor = nil
                guard list[i].hidden == true else { continue }
                list[i].hidden = nil
                let claimed = list[i].claimedAtHide == true
                list[i].claimedAtHide = nil
                // Inzwischen kamen Notizen (die Antwort kam, als die Seite schon weg war): Die Frage bleibt, an ihrer
                // ersten Notiz. Nicht, wenn der Mac schon schrieb, als die Seite gelöscht wurde: Dann zählen die Notizen
                // vielleicht die alten Seiten
                if list[i].deleting != true, !claimed, let to = Self.reanchor(list[i], place: place) {
                    list[i].anchor = to
                    list[i].moved = list[i].failedHere ? nil : true
                    continue
                }
                list[i].deleting = true
            }
        }
        refresh(doc)
    }

    // MARK: Abgleich

    /// Hinweis des Servers: Fragen dieses Dokuments haben sich geändert (Version `v`)
    func hint(_ doc: UUID, v: Int?) {
        _ = asks(doc)
        if let v, v <= versions[doc] ?? 0 { return }
        refresh(doc)
    }

    /// Schickt hinauf, was hier neu ist, und holt die Liste vom Server. Läuft schon ein Abgleich dieses Dokuments,
    /// folgt gleich danach noch einer
    func refresh(_ doc: UUID) {
        guard sync.isConfigured else { return }
        _ = asks(doc)
        if running.contains(doc) {
            again.insert(doc)
            return
        }
        running.insert(doc)
        retries[doc]?.cancel()
        retries[doc] = nil
        // Hält die App wach, bis der Abgleich (samt Hochladen) fertig ist, auch wenn sie eben in den Hintergrund geht.
        // Hier und nicht erst in der Aufgabe angelegt: `prepared` ruft das, kurz bevor die Leinwand ihre eigene
        // Hintergrundzeit beendet, so bleibt keine Lücke
        let background = BackgroundWork("Fragen an Claude abgleichen")
        Task { [weak self] in
            defer { background.end() }
            guard let self else { return }
            repeat {
                self.again.remove(doc)
                await self.pass(doc)
            } while self.again.contains(doc)
            self.running.remove(doc)
        }
    }

    /// Wartet, bis der laufende Abgleich dieses Dokuments fertig ist, höchstens `seconds` Sekunden (vor einer
    /// Seitenänderung, damit eben anderswo gestellte Fragen mitrücken)
    func waitIdle(_ doc: UUID, upTo seconds: Double) async {
        let end = Date().addingTimeInterval(seconds)
        // In kleinen Schritten: Meist ist der Abgleich fast gleichzeitig mit dem der Striche fertig, und die
        // Seitenänderung soll danach nicht noch auf einen ganzen Schritt warten
        while running.contains(doc), Date() < end {
            // Geht eben eine Frage samt den Seiten um sie hinauf, nicht darauf warten (das dauert bei schlechtem Netz
            // Sekunden, und solange ruht der Abgleich der Striche), sondern die Liste selbst holen. Kommt die Frage erst
            // nach der Seitenänderung an, lehnt der Server ihre Stelle ab, und sie geht gleich mit der neuen Stelle
            // noch einmal hinauf (dann ohne die Seiten). Nie eine ältere Liste als die schon übernommene
            if uploadingPages.contains(doc) {
                if let list = await fetchList(doc, until: end), list.v >= versions[doc] ?? 0 { apply(doc, list) }
                return
            }
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    /// Die Liste der Fragen eines Dokuments vom Server, wenn sie bis `end` kommt
    private func fetchList(_ doc: UUID, until end: Date) async -> SyncEngine.AskList? {
        let fetch = Task { try? await sync.fetchAsks(doc) }
        let timeout = Task {
            try? await Task.sleep(for: .seconds(max(end.timeIntervalSinceNow, 0)))
            fetch.cancel()
        }
        defer { timeout.cancel() }
        return await fetch.value
    }

    /// Schickt hinauf, was in anderen (auch geschlossenen) Dokumenten noch wartet: aus der Schleife der Bibliothek
    /// und beim Zurückkommen in die App. Ohne Wartendes keine Anfrage. Nach einem Fehler gilt dessen Wartezeit, außer
    /// das Gerät war offline und der Abgleich der Bibliothek klappte eben wieder (`online`)
    func flushAll(online: Bool = false) {
        for doc in pendingDocs where !running.contains(doc) {
            if retries[doc] != nil, !(online && offline.contains(doc)) { continue }
            if hasLocalWork(doc) { refresh(doc) } else { updatePending(doc) }
        }
    }

    private func pass(_ doc: UUID) async {
        // Dokument hier gelöscht: Seine Fragen sind am Server mit ihm weg
        guard store.documents.contains(where: { $0.id == doc }) else { return drop(doc) }
        do {
            if serverTooOld {
                apply(doc, try await sync.fetchAsks(doc))
                serverTooOld = false
            }
            // Scheitert eine neue Frage (etwa ein großes Bild bei schlechtem Netz), kommen Antworten trotzdem herein
            let uploadError = try await flush(doc)
            apply(doc, try await sync.fetchAsks(doc))
            if let uploadError { throw uploadError }
            failures[doc] = nil
            offline.remove(doc)
        } catch {
            let problem = Self.classify(error)
            if case .notConfigured = problem { return }
            if error is URLError { offline.insert(doc) } else { offline.remove(doc) }
            if case .oldServer = problem {
                serverTooOld = true
                note(doc, "Server update needed")
            }
            // Später noch einmal, solange etwas hinauf muss oder das Dokument offen ist (bei der offenen Leinwand
            // holt sonst erst der nächste Hinweis des Servers): 20 s, dann länger, höchstens alle 5 Minuten
            let n = (failures[doc] ?? 0) + 1
            failures[doc] = n
            let open = sync.openController?.doc.id == doc
            guard hasLocalWork(doc) || open else { return }
            let wait: Double
            switch problem {
            case .oldServer: wait = 300
            // Am Mac stauen sich Fragen (aus oder am Nutzungslimit): seltener, jedes Mal gehen die Bilder mit
            case .tooMany: wait = min(120 * pow(2, Double(min(n - 1, 4))), 1800)
            default: wait = min(20 * pow(2, Double(min(n - 1, 4))), 300)
            }
            scheduleRetry(doc, after: wait)
        }
    }

    /// Muss etwas hinauf? (Eine neue Frage, deren Seite eben gelöscht wurde, wartet auf Rückgängig, nicht auf den Server)
    private func hasLocalWork(_ doc: UUID) -> Bool {
        asks(doc).contains {
            ($0.status == "local" && $0.hidden != true) || $0.deleting == true || ($0.moved == true && $0.v != nil)
        }
    }

    private func drop(_ doc: UUID) {
        lists[doc] = nil
        versions[doc] = nil
        failures[doc] = nil
        offline.remove(doc)
        retries[doc]?.cancel()
        retries[doc] = nil
        if pendingDocs.remove(doc) != nil {
            UserDefaults.standard.set(pendingDocs.map(\.uuidString), forKey: Self.pendingKey)
        }
    }

    private func scheduleRetry(_ doc: UUID, after seconds: Double) {
        retries[doc]?.cancel()
        retries[doc] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self else { return }
            self.retries[doc] = nil
            self.refresh(doc)
        }
    }

    /// Hinweis an allen noch nicht hochgeladenen Fragen (die Karte zeigt ihn)
    private func note(_ doc: UUID, _ text: String?) {
        edit(doc) { list in
            for i in list.indices where list[i].status == "local" { list[i].localNote = text }
        }
    }

    /// Erst Löschen, dann neue Fragen, dann verschobene Stellen. Netzfehler beim Löschen und Verschieben brechen ab
    /// (später noch einmal); scheitert eine neue Frage, geht der Rest trotzdem und ihr Fehler kommt zurück. Was nie
    /// gelingen kann, wird hier als gescheitert vermerkt
    private func flush(_ doc: UUID) async throws -> Error? {
        for ask in asks(doc) where ask.deleting == true {
            // Nie am Server angekommen und gescheitert: Löschen geht nur hier
            if ask.failedHere {
                forget(doc, ask.id)
                continue
            }
            do {
                let list = try await sync.deleteAsk(doc, ask.id)
                forget(doc, ask.id)
                apply(doc, list)
            } catch {
                switch Self.classify(error) {
                // Dokument am Server weg: seine Fragen mit
                case .noDoc: forget(doc, ask.id)
                // Älterer Server: Eine nie hochgeladene Frage ist damit erledigt, eine von ihm bekannte nicht
                case .oldServer where ask.v == nil: forget(doc, ask.id)
                default: throw error
                }
            }
        }

        var uploadError: Error?
        for id in asks(doc).filter({ $0.status == "local" }).map(\.id) {
            // Jedes Mal frisch gelesen: Während eine andere hochging, kann sich diese geändert haben (Seite gelöscht,
            // gelöscht, vom Server schon bekannt). Entstehen ihre Seiten ringsum noch, kommt sie mit `prepared`
            guard uploadError == nil, let ask = self.ask(doc, id), ask.status == "local", ask.deleting != true,
                  ask.hidden != true, !preparing.contains(id) else { continue }
            let folder = imageFolder(doc, ask.id)
            guard let question = questionImage(in: folder),
                  let page = try? Data(contentsOf: folder.appendingPathComponent("page.jpg")) else {
                fail(doc, ask.id, "The images of the question are missing. Please ask again.")
                continue
            }
            let context = Self.context(in: folder, for: ask)
            // Text von Fotos (Walters Wunsch 15.12.): die Fotos der Zettel daneben
            let fotos = ask.mode == "fotos" ? Self.photos(in: folder) : []
            if ask.mode == "fotos" && fotos.isEmpty {
                fail(doc, ask.id, "The photos are missing. Please take them again.")
                continue
            }
            let list: SyncEngine.AskList
            do {
                if context?.pdf != nil || !fotos.isEmpty { uploadingPages.insert(doc) }
                defer { uploadingPages.remove(doc) }
                list = try await upload(doc, ask, question: question, page: page, context: context, fotos: fotos)
            } catch {
                switch Self.classify(error) {
                case .tooMany:
                    note(doc, "Too many open questions, this one is waiting")
                    uploadError = error
                case .rejected(let message):
                    fail(doc, ask.id, message)
                case .stalePages:
                    // Hier inzwischen mitgerückt (die Seiten änderten sich, während sie hochging): gleich noch einmal
                    // mit der neuen Stelle. Fotos vom Vortrag: Der Mac setzte das Dokument inzwischen neu (meist mit dem
                    // vorigen Foto); sie gehen mit dem neuen Seitenstand hinauf, statt verloren zu gehen. Sonst ist die
                    // Stelle veraltet
                    if let now = self.ask(doc, ask.id), now.pv > ask.pv {
                        again.insert(doc)
                    } else if ask.mode == "fotos", ask.vortrag != nil, await catchUpPages(doc, ask.id, from: ask.pv) {
                        again.insert(doc)
                    } else {
                        fail(doc, ask.id, "The pages have changed in the meantime. Please ask again.")
                    }
                default:
                    uploadError = error
                }
                continue
            }
            try? FileManager.default.removeItem(at: folder)
            // Inzwischen auf einem anderen Gerät gelöscht (die Antwort aufs erste Hochladen ging verloren; der Server
            // merkt sich gelöschte Fragen): hier auch weg
            guard let server = list.asks.first(where: { $0.id == ask.id }) else {
                forget(doc, ask.id)
                apply(doc, list)
                continue
            }
            // Steht sie am Server anders als hier (inzwischen verschoben oder ihre Seite gelöscht, oder der Server hatte
            // sie schon von einem früheren Versuch), folgt das Verschieben gleich
            edit(doc) { l in
                guard let i = l.firstIndex(where: { $0.id == ask.id }) else { return }
                let same = server.anchor == l[i].anchor && server.pv == l[i].pv && l[i].hidden != true
                l[i].moved = same ? nil : true
                l[i].localNote = nil
            }
            apply(doc, list)
        }

        // Verschobene Stellen; eine Frage auf einer eben gelöschten Seite bekommt Seite −1 (unsichtbar, bis
        // Rückgängig sie zurückbringt). Ein älterer Server übergeht die −1, dann bleibt es wie bisher
        let moved = asks(doc).filter { $0.moved == true && $0.v != nil && $0.deleting != true }
        for (pv, group) in Dictionary(grouping: moved, by: \.pv) {
            let anchors = Dictionary(group.map { a -> (String, AskAnchor) in
                var anchor = a.anchor
                if a.hidden == true { anchor.page = -1 }
                return (a.id, anchor)
            }, uniquingKeysWith: { a, _ in a })
            // Notizen der Fragen von „Claude schreiben lassen“ nur, wo sie sich hier geändert haben (gerückt, geparkt,
            // zurück, eine entfernt; gelöschte Seite: −1)
            let notes = Dictionary(group.compactMap { a -> (String, [AskNote])? in
                guard a.isWrite, a.notesMoved == true, let n = a.notes else { return nil }
                return (a.id, n.map(\.wire))
            }, uniquingKeysWith: { a, _ in a })
            // Fragen, deren Notizen dieses Gerät beim Verschieben nicht kennt (noch offen, oder die Antwort kam erst
            // danach): Hat der Server welche, ordnet er sie der neuen Stelle zu
            let unknown = group.filter { $0.isWrite && $0.notes == nil }.map(\.id)
            let list = try await sync.moveAsks(doc, pv: pv, anchors: anchors, notes: notes, notesUnknown: unknown)
            edit(doc) { l in
                for a in group {
                    guard let i = l.firstIndex(where: { $0.id == a.id }), l[i].anchor == a.anchor, l[i].pv == a.pv,
                          l[i].hidden == a.hidden, l[i].notes == a.notes
                    else { continue }
                    l[i].moved = nil
                    l[i].notesMoved = nil
                }
            }
            apply(doc, list)
        }
        return uploadError
    }

    /// Fotos vom Vortrag, die der Server wegen eines älteren Seitenstands ablehnte: die Bibliothek abgleichen (sie bringt
    /// den neuen) und die Frage auf ihn umstellen, die Seite höchstens die letzte; ans Ende ("ende") immer die letzte.
    /// Die Stelle selbst bleibt: Für den Claude des Projekts zählt bei einer Stelle ihr Bild (question.jpg), und ans Ende
    /// braucht keine. false, wenn es keinen neueren Seitenstand gibt (oder die Frage sich inzwischen geändert hat)
    private func catchUpPages(_ doc: UUID, _ id: String, from pv: Int) async -> Bool {
        await sync.syncLibrary()
        guard let entry = store.documents.first(where: { $0.id == doc }), let now = entry.pagesVersion, now > pv
        else { return false }
        let last = entry.pageCount > 0 ? entry.pageCount - 1 : nil
        var changed = false
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }), list[i].status == "local", list[i].pv == pv,
                  list[i].deleting != true, list[i].hidden != true else { return }
            list[i].pv = now
            if let last {
                list[i].anchor.page = list[i].vortrag == "ende" ? last : min(list[i].anchor.page, last)
            }
            changed = true
        }
        return changed
    }

    /// Das Bild der Frage: question.png (mit dem Lasso markiert: nur die Striche) oder question.jpg (∞: die Stelle samt
    /// Hintergrund der Seite)
    private func questionImage(in folder: URL) -> Data? {
        for name in ["question.png", "question.jpg"] {
            if let data = try? Data(contentsOf: folder.appendingPathComponent(name)) { return data }
        }
        return nil
    }

    /// Die Fotos von Papierzetteln neben einer Frage mit mode "fotos": foto-1.jpg, foto-2.jpg … (der Reihe nach)
    private static func photos(in folder: URL) -> [Data] {
        var photos: [Data] = []
        while photos.count < PaperPhotos.maxCount,
              let data = try? Data(contentsOf: folder.appendingPathComponent("foto-\(photos.count + 1).jpg")) {
            photos.append(data)
        }
        return photos
    }

    /// Die Seiten um die Frage (pages.json, bei Tinte daneben auch pages.pdf), wenn sie noch zu ihrer Stelle passen:
    /// Rückten die Seiten seither, stimmen ihre Nummern nicht mehr, dann geht die Frage ohne sie
    private static func context(in folder: URL, for ask: Ask) -> SyncEngine.AskPages? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(AskContext.infoName)),
              let info = try? JSONDecoder().decode(AskContext.self, from: data),
              info.pv == ask.pv, info.page == ask.anchor.page, info.span.count == 2 else { return nil }
        guard !info.pages.isEmpty else { return SyncEngine.AskPages(info: info, pdf: nil) }
        guard let pdf = try? Data(contentsOf: folder.appendingPathComponent(AskContext.pdfName)) else { return nil }
        return SyncEngine.AskPages(info: info, pdf: pdf)
    }

    /// Eine neue Frage hinauf; ist ihr Dokument noch nicht am Server, erst die Bibliothek abgleichen
    private func upload(_ doc: UUID, _ ask: Ask, question: Data, page: Data,
                        context: SyncEngine.AskPages?, fotos: [Data]) async throws -> SyncEngine.AskList {
        let list: SyncEngine.AskList
        do {
            list = try await sync.uploadAsk(doc, ask, question: question, page: page, context: context, fotos: fotos)
        } catch {
            guard case .noDoc = Self.classify(error) else { throw error }
            await sync.syncLibrary()
            list = try await sync.uploadAsk(doc, ask, question: question, page: page, context: context, fotos: fotos)
        }
        // Der Countdown in der eigenen Zeile zählt die neue Frage gleich mit (der Mac schätzt sie gleich darauf)
        sync.countdown.refresh(force: true)
        return list
    }

    /// Übernimmt die Liste des Servers. Er bestimmt, welche Fragen es gibt und was mit ihnen ist; von hier bleiben
    /// noch nicht hochgeladene Fragen, ausstehendes Löschen, verschobene Stellen und was schon gelesen ist
    private func apply(_ doc: UUID, _ remote: SyncEngine.AskList) {
        let local = asks(doc)
        let mine = Dictionary(local.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let remoteIDs = Set(remote.asks.map(\.id))
        var merged: [Ask] = []
        for var r in remote.asks {
            if let l = mine[r.id] {
                if l.deleting == true {
                    merged.append(l)
                    continue
                }
                // Hier schon neuer als in dieser Liste (sie kam nach einer neueren an: Während eine Frage hinaufgeht,
                // holt eine Seitenänderung die Liste selbst, `waitIdle`): bleibt, wie sie ist
                if let lv = l.v, let rv = r.v, lv > rv {
                    merged.append(l)
                    continue
                }
                // Gelesen bleibt gelesen, solange die Antwort dieselbe ist
                if r.isAnswered, l.isAnswered, l.answer == r.answer { r.seen = l.seen }
                // Wohin die Sprechblase hier gezogen wurde, weiß nur dieses Gerät
                r.markAt = l.markAt
                // Was er gesagt hat: Ein Server ohne das Feld schickt es nicht zurück
                if r.gesprochen == nil { r.gesprochen = l.gesprochen }
                // Mit „Remove Claude's Marks“ weggeräumt, auch. Nicht, wenn sie inzwischen wieder wartet (etwa „Undo
                // Edit“ auf einem anderen Gerät): Dann ist sie wieder da und wird nicht gelöscht
                if l.cleared == true, !r.isWaiting { r.cleared = true }
                // Notizen auf gelöschten Seiten: Ihre alte Seite (für Rückgängig) kennt nur dieses Gerät
                if let local = l.notes, local.contains(where: { $0.parked != nil }), var notes = r.notes {
                    var parked = local.filter { $0.parked != nil }
                    for i in notes.indices where notes[i].page < 0 {
                        guard let j = parked.firstIndex(where: { $0.wire == notes[i].wire }) else { continue }
                        notes[i].parked = parked.remove(at: j).parked
                    }
                    r.notes = notes
                }
                // Hier noch nicht hochgeladen, am Server aber schon (die Antwort aufs Hochladen ging verloren): Die
                // Bilder braucht es nicht mehr
                if l.status == "local" { forgetImages(doc, l.id) }
                if l.moved == true || l.hidden == true {
                    // Seitenstand der Liste, bevor die Stelle von hier ihn ersetzt: In ihm zählen ihre Notizen
                    let serverPv = r.pv
                    r.anchor = l.anchor
                    r.pv = l.pv
                    r.hidden = l.hidden
                    if l.isWrite, l.notes != nil {
                        // Notizen hier verschoben oder entfernt: bleiben, bis der Server sie hat
                        r.notes = l.notes
                    } else if l.moved == true, serverPv != l.pv {
                        // Notizen, die dieses Gerät beim Verschieben nicht kannte, zählen die Seiten anders: erst nach
                        // dem Verschieben übernehmen (der Server ordnet sie zu, notesUnknown)
                        r.notes = nil
                    }
                    r.notesMoved = l.notesMoved
                    // Wurde sie hier verschoben oder ihre Seite gelöscht, bevor sie oben war, geht die Stelle gleich
                    // hinauf (gelöschte Seite: −1)
                    r.moved = l.status == "local" ? true : l.moved
                }
                // Die alte Stelle für Rückgängig kennt nur dieses Gerät (bis die Übersicht zu ist)
                r.parkedAnchor = l.parkedAnchor
                // Gab der Mac die Frage inzwischen zurück, zählt ein neuer Anlauf schon die neuen Seiten
                r.claimedAtHide = r.status == "open" ? nil : l.claimedAtHide
            }
            merged.append(r)
        }
        for l in local where !remoteIDs.contains(l.id) {
            // Hier gestellt und nie am Server angekommen (wartet oder scheiterte): bleibt, bis sie oben ist oder
            // gelöscht wird, ebenso, was sich erst nach dieser Liste geändert hat (ohne `v` zählt als neuer). Auch zum
            // Löschen vorgemerkt bleibt sie dann, bis `flush` das Löschen schickt: Ihr Hochladen kann noch unterwegs
            // sein, und der Server merkt sich das Löschen. Was der Server kannte und nicht mehr liefert, ist anderswo
            // gelöscht
            if l.v ?? Int.max > remote.v {
                merged.append(l)
            } else {
                forgetImages(doc, l.id)
            }
        }
        merged.sort { $0.created < $1.created }
        versions[doc] = remote.v
        if merged == local {
            // Nur die Version ist neu: trotzdem sichern, damit ein späterer Hinweis mit ihr nichts mehr holt
            let data = try? JSONEncoder().encode(File(v: remote.v, asks: merged, format: 2))
            store.enqueueWrite(to: fileURL(doc)) { data }
            return
        }
        save(doc, merged)
    }

    /// Eine Frage ist am Server erledigt (gelöscht): hier auch weg
    private func forget(_ doc: UUID, _ id: String) {
        edit(doc) { $0.removeAll { $0.id == id } }
        forgetImages(doc, id)
    }

    private func forgetImages(_ doc: UUID, _ id: String) {
        let folder = imageFolder(doc, id)
        if FileManager.default.fileExists(atPath: folder.path) { try? FileManager.default.removeItem(at: folder) }
    }

    /// Eine noch nicht hochgeladene Frage kann nie hinauf: als gescheitert zeigen (löschen geht wie sonst)
    private func fail(_ doc: UUID, _ id: String, _ message: String) {
        edit(doc) { list in
            guard let i = list.firstIndex(where: { $0.id == id }) else { return }
            list[i].status = "failed"
            list[i].note = message
            list[i].localNote = nil
        }
        forgetImages(doc, id)
    }

    // MARK: Fehler

    private enum Problem {
        case notConfigured
        /// Server ohne „Claude fragen“ (404 ohne Kennung)
        case oldServer
        /// Dokument (noch) nicht am Server
        case noDoc
        case tooMany
        /// Kann so nie gelingen (Bild zu groß, ungültig); mit dem Text für die Karte
        case rejected(String)
        /// Gefragt auf einem älteren Seitenstand, als der Server kennt: Die Stelle stimmt nicht mehr
        case stalePages
        /// Netz, Server gerade nicht erreichbar, falscher Schlüssel …: später noch einmal
        case transient
    }

    private static func classify(_ error: Error) -> Problem {
        guard let sync = error as? SyncError else { return .transient }
        switch sync {
        case .notConfigured:
            return .notConfigured
        case .http(let status, let body):
            struct Body: Decodable { var error: String?; var code: String? }
            let parsed = try? JSONDecoder().decode(Body.self, from: Data(body.utf8))
            switch (status, parsed?.code) {
            case (404, .some("no-doc")): return .noDoc
            case (404, .none): return .oldServer
            case (429, .some("too-many")): return .tooMany
            case (409, .some("stale-pages")): return .stalePages
            // Nur begründete Ablehnungen sind endgültig; ein 400 ohne Kennung ist ein Fehler am Server (etwa sein
            // Tageslimit) und geht später noch einmal
            case (400, .some), (413, _):
                return .rejected("The server does not accept the question: \(parsed?.error ?? "error \(status)")")
            default: return .transient
            }
        }
    }
}

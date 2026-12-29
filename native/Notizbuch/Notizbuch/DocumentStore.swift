import Foundation
import PencilKit
import PDFKit
import UIKit

enum DocKind: String, Codable {
    case notebook, pdf
}

/// Ein Notizbuch oder ein PDF mit Notizen. Liegt als Ordner in Dokumente/Notizbuch/<id>/:
/// meta.json, drawing.data (alle Striche über alle Seiten) und bei PDFs source.pdf.
struct NoteDocument: Codable, Identifiable, Hashable {
    var id: UUID
    var title: String
    var kind: DocKind
    var created: Date
    var modified: Date
    /// Seitenzahl eines Notizbuchs; bei PDFs bestimmt das PDF die Seiten
    var pageCount: Int
    /// Version des Seitenlayouts, mit dem die Striche gespeichert sind (fehlt = 1)
    var layoutVersion: Int?
    /// Ordner in der Übersicht (nil = oberste Ebene)
    var folder: String?
    /// Stand des PDFs selbst (Zeitpunkt in ms); ändert sich, wenn Seiten gelöscht oder eingefügt werden
    var pdfVersion: Int? = nil
    /// Zeitpunkt (ms) der letzten Seitenänderung (löschen, einfügen) auf irgendeinem Gerät. Seitenzahl und
    /// PDF-Version folgen der neuesten Seitenänderung, nicht der letzten Änderung am Dokument überhaupt
    var pagesVersion: Int? = nil
    /// Wann der Name zuletzt geändert wurde, auf irgendeinem Gerät (fehlt = seit dem Anlegen nicht). Beim Abgleich
    /// gewinnt der zuletzt vergebene Name, auch wenn danach auf einem anderen Gerät noch ins Dokument geschrieben
    /// wurde (das ändert nur `modified`)
    var titleSet: Date? = nil
    /// Wann das Dokument zuletzt in einen anderen Ordner kam; wie `titleSet`
    var folderSet: Date? = nil
    /// Eine Kopie (Wunsch 7.12.: dasselbe Dokument in zwei Ordnern): die ID des Dokuments, von dem sie stammt. Danach
    /// ist sie ein eigenes Dokument. Die Kopie eines LaTeX-Dokuments ist ein fester Abzug: Ihr PDF trägt noch die Marken
    /// des Helfers, Edit, Suggestion, Typeset und Lücken gibt es in ihr aber nicht (der Mac setzt nur das Original neu)
    var copiedFrom: UUID? = nil
}

/// Import abgelehnt, mit Text für die Meldung
struct ImportError: LocalizedError { var errorDescription: String? }

/// Kopieren ging nicht, mit Text für die Meldung
struct CopyError: LocalizedError { var errorDescription: String? }

@MainActor
final class DocumentStore: ObservableObject {
    @Published private(set) var documents: [NoteDocument] = []
    /// Zählt Schreibvorgänge der Zeichnung je Dokument (für Vorschaubilder; `modified` ändert sich
    /// bei übernommenen fremden Strichen nicht)
    @Published private(set) var inkVersions: [UUID: Int] = [:]
    /// Projekt-Ordner (meldet der Helfer am Mac über den Server): Ordner im Notizbuch, klein geschrieben → Name des
    /// Ordners am Mac. Die Bibliothek zeigt sie in eigener Farbe; gemerkt für den Start ohne Netz
    @Published private(set) var projectFolders: [String: String] =
        (UserDefaults.standard.dictionary(forKey: "projectFolders") as? [String: String]) ?? [:]
    /// Die Projekt-Ordner so geschrieben, wie der Helfer sie meldet: Die Bibliothek zeigt sie auch ohne Dokument
    /// (etwa ein eben angelegtes iCloud-Projekt), auf allen Geräten
    @Published private(set) var projectFolderNames: [String] =
        UserDefaults.standard.stringArray(forKey: "projectFolderNames") ?? []
    /// iCloud-Projekte (Ordner in „Claude icloud/Notizbuch“ am Mac, Wunsch 5.12.), klein geschrieben: Dort gibt es
    /// „New LaTeX Document“
    @Published private(set) var icloudFolders: Set<String> =
        Set(UserDefaults.standard.stringArray(forKey: "icloudFolders") ?? [])
    /// Projekt-Ordner, die gerade gelöscht werden (Wunsch 10.12.: in einer App gelöscht, der Mac sichert die Dokumente
    /// und legt den Ordner beiseite), klein geschrieben → bis wann die Bibliothek sie samt Dokumenten nicht zeigt: solange
    /// der Mac den Auftrag nicht erledigt hat (distantFuture), danach noch zehn Minuten, bis die Dokumente auf allen
    /// Geräten weg sind (sonst blitzte der Ordner beim Abgleich, der sie löscht, kurz wieder auf). Was jemand nach der
    /// Sicherung noch beschrieben hat, bleibt und erscheint danach wieder
    @Published private(set) var removingFolders: [String: Date] =
        ((UserDefaults.standard.dictionary(forKey: "removingFolders") as? [String: Double]) ?? [:])
            .mapValues { Date(timeIntervalSince1970: $0) }

    /// Die Ordner, die die Bibliothek gerade nicht zeigt (klein geschrieben)
    var hiddenFolders: Set<String> {
        let now = Date()
        return Set(removingFolders.filter { $0.value > now }.keys)
    }

    /// Der Auftrag zum Löschen ist beim Server: verbergen, bis die Bibliothek es bestätigt (`loeschen`)
    func markRemoving(_ folder: String) {
        var next = removingFolders
        next[Self.folderKey(folder)] = .distantFuture
        setRemoving(next)
    }

    private func setRemoving(_ next: [String: Date]) {
        guard next != removingFolders else { return }
        removingFolders = next
        UserDefaults.standard.set(next.mapValues(\.timeIntervalSince1970), forKey: "removingFolders")
    }

    func setProjectFolders(_ list: [ProjectFolder]) {
        var map: [String: String] = [:]
        for p in list { map[Self.folderKey(p.ordner)] = p.name ?? p.ordner }
        let names = list.map(\.ordner)
        let icloud = Set(list.filter { $0.icloud == true }.map { Self.folderKey($0.ordner) })
        // Gelöschte Projekt-Ordner: verborgen, solange der Server `loeschen` meldet; erledigt (kein Projekt mehr) noch zehn
        // Minuten; meldet er das Projekt ohne `loeschen`, ging es am Mac nicht: wieder da
        let now = Date()
        var removing: [String: Date] = [:]
        for p in list where p.loeschen == true { removing[Self.folderKey(p.ordner)] = .distantFuture }
        for (k, until) in removingFolders where removing[k] == nil && map[k] == nil {
            let end = until == .distantFuture ? now.addingTimeInterval(600) : until
            if end > now { removing[k] = end }
        }
        setRemoving(removing)
        if map != projectFolders {
            projectFolders = map
            UserDefaults.standard.set(map, forKey: "projectFolders")
        }
        if names != projectFolderNames {
            projectFolderNames = names
            UserDefaults.standard.set(names, forKey: "projectFolderNames")
        }
        if icloud != icloudFolders {
            icloudFolders = icloud
            UserDefaults.standard.set(icloud.sorted(), forKey: "icloudFolders")
        }
    }

    /// Wie der Helfer und der Server Ordner vergleichen: ohne Leerraum am Rand, Groß/klein egal
    static func folderKey(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(with: Locale(identifier: "de"))
    }

    func isProject(_ folder: String?) -> Bool {
        guard let folder else { return false }
        return projectFolders[Self.folderKey(folder)] != nil
    }

    func isIcloudProject(_ folder: String?) -> Bool {
        guard let folder else { return false }
        return icloudFolders.contains(Self.folderKey(folder))
    }

    /// Geteilte Ordner (Wunsch 6.12.), klein geschrieben → von wem bzw. mit wem; gemerkt für den Start ohne Netz
    @Published private(set) var shares: [String: FolderShare] = {
        guard let data = UserDefaults.standard.data(forKey: "folderShares"),
              let map = try? JSONDecoder().decode([String: FolderShare].self, from: data) else { return [:] }
        return map
    }()
    /// Das Konto dieses Geräts, wie der Server es meldet (nil: älterer Server oder noch nie abgeglichen)
    @Published private(set) var account: AccountInfo? = {
        guard let data = UserDefaults.standard.data(forKey: "account") else { return nil }
        return try? JSONDecoder().decode(AccountInfo.self, from: data)
    }()

    func setShares(_ list: [String: FolderShare], account: AccountInfo?) {
        var map: [String: FolderShare] = [:]
        for (folder, share) in list { map[Self.folderKey(folder)] = share }
        if map != shares {
            shares = map
            UserDefaults.standard.set(try? JSONEncoder().encode(map), forKey: "folderShares")
        }
        if let account, account != self.account {
            self.account = account
            UserDefaults.standard.set(try? JSONEncoder().encode(account), forKey: "account")
        }
    }

    func share(_ folder: String?) -> FolderShare? {
        guard let folder else { return nil }
        return shares[Self.folderKey(folder)]
    }

    // MARK: Ordner mit Stern

    /// Ordner mit Stern (Wunsch 29.12.: „einen Favoritenstern, den ich antippen kann. Der sorgt dann dafür, dass sie oben
    /// stehen“), klein geschrieben → letzter Stand, auch abgewählte (mit Zeit: die neueste Änderung gewinnt). Gemerkt für
    /// den Start ohne Netz; der Server hält sie je Konto, auf allen seinen Geräten gleich (server/src/favoriten.js)
    @Published private(set) var favorites: [String: FolderFavorite] = {
        guard let data = UserDefaults.standard.data(forKey: "folderFavorites"),
              let map = try? JSONDecoder().decode([String: FolderFavorite].self, from: data) else { return [:] }
        return map
    }()
    /// Hier geändert und noch nicht beim Server (klein geschrieben). Ein älterer Server kennt keine Sterne: Dann warten sie
    /// hier, bis er sie kennt, und gelten bis dahin nur auf diesem Gerät
    private(set) var favoritesPending: Set<String> =
        Set(UserDefaults.standard.stringArray(forKey: "folderFavoritesPending") ?? [])

    func isFavorite(_ folder: String?) -> Bool {
        guard let folder else { return false }
        return favorites[Self.folderKey(folder)]?.an == true
    }

    /// Stern setzen oder abwählen; geht mit dem nächsten Abgleich der Bibliothek hinauf
    func setFavorite(_ folder: String, _ on: Bool) {
        let key = Self.folderKey(folder)
        guard !key.isEmpty else { return }
        // Später als der letzte bekannte Stand, auch wenn die Uhr dieses Geräts nachgeht: Sonst gälte die Änderung nicht
        let now = Int((Date().timeIntervalSince1970 * 1000).rounded(.down))
        var next = favorites
        next[key] = FolderFavorite(ordner: folder.trimmingCharacters(in: .whitespacesAndNewlines), an: on,
                                   t: max(now, (favorites[key]?.t ?? 0) + 1))
        var pending = favoritesPending
        pending.insert(key)
        saveFavorites(next, pending: pending)
    }

    /// Ein Ordner bekommt einen neuen Namen: Sein Stern geht mit
    func moveFavorite(from old: String, to new: String) {
        guard isFavorite(old), Self.folderKey(old) != Self.folderKey(new) else { return }
        setFavorite(old, false)
        setFavorite(new, true)
    }

    /// Was noch hinauf muss (der Server nimmt höchstens 200 auf einmal; der Rest geht beim nächsten Abgleich)
    var pendingFavorites: [FolderFavorite] {
        Array(favoritesPending.sorted().compactMap { favorites[$0] }.prefix(200))
    }

    /// Der Stand des Servers (aus der Bibliothek oder als Antwort aufs Hochladen): Je Ordner gilt die neueste Änderung,
    /// gleich alt die des Servers (er behält dann seine). Was hier neuer ist, geht (wieder) hinauf; ebenso ein Stern, den
    /// der Server gar nicht kennt (er war zu alt, oder ein anderer Server). Ein Abgewählter, den er nicht kennt, fällt weg
    func mergeFavorites(_ remote: [FolderFavorite]) {
        var next = favorites
        var pending = favoritesPending
        var seen = Set<String>()
        for r in remote {
            let key = Self.folderKey(r.ordner)
            guard !key.isEmpty else { continue }
            seen.insert(key)
            if let local = next[key], local.t > r.t {
                pending.insert(key)
            } else {
                next[key] = r
                pending.remove(key)
            }
        }
        for (key, local) in next where !seen.contains(key) {
            if local.an {
                pending.insert(key)
            } else if !pending.contains(key) {
                next[key] = nil
            }
        }
        saveFavorites(next, pending: pending)
    }

    private func saveFavorites(_ next: [String: FolderFavorite], pending: Set<String>) {
        if next != favorites {
            favorites = next
            UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: "folderFavorites")
        }
        if pending != favoritesPending {
            favoritesPending = pending
            UserDefaults.standard.set(pending.sorted(), forKey: "folderFavoritesPending")
        }
    }
    let root: URL
    private let fm = FileManager.default
    /// Schreibt Zeichnungen und den Sync-Stand im Hintergrund, der Reihe nach
    private let io = DispatchQueue(label: "de.beiglboeck.notizbuch.io", qos: .userInitiated)
    /// Zeichnungen, die gerade geschrieben werden: Wer liest, bekommt sie, nie einen älteren Stand von der Platte
    private var writing: [UUID: PendingDrawing] = [:]
    private var writes = 0

    /// Wird die Zeichnung gerade geschrieben? Erst danach zeigt `modified`, ob sie hier bearbeitet wurde
    func isWriting(_ id: UUID) -> Bool { writing[id] != nil }

    private struct PendingDrawing {
        let number: Int
        let drawing: PKDrawing
        let toPage: CGAffineTransform
    }

    init() {
        root = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Notizbuch", isDirectory: true)
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        reload()
    }

    // MARK: Pfade

    func folder(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString, isDirectory: true) }
    func metaURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("meta.json") }
    func drawingURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("drawing.data") }
    func pdfURL(_ id: UUID) -> URL { folder(id).appendingPathComponent("source.pdf") }

    // MARK: Liste

    func reload() {
        let dirs = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        let decoder = JSONDecoder()
        documents = dirs.compactMap { dir in
            guard let data = try? Data(contentsOf: dir.appendingPathComponent("meta.json")) else { return nil }
            return try? decoder.decode(NoteDocument.self, from: data)
        }
        .sorted { $0.modified > $1.modified }
    }

    func createNotebook(inFolder: String? = nil) -> NoteDocument {
        let now = Date()
        // Mit Uhrzeit: Notizbücher vom selben Tag (und ihre Tabs) sind so zu unterscheiden
        let doc = NoteDocument(id: UUID(), title: "Notes " + now.formatted(date: .abbreviated, time: .shortened),
                               kind: .notebook, created: now, modified: now, pageCount: 1,
                               layoutVersion: PageLayout.currentVersion, folder: inFolder)
        try? fm.createDirectory(at: folder(doc.id), withIntermediateDirectories: true)
        save(doc)
        return doc
    }

    func importPDF(from url: URL, inFolder: String? = nil) throws -> NoteDocument {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let now = Date()
        let doc = NoteDocument(id: UUID(), title: url.deletingPathExtension().lastPathComponent,
                               kind: .pdf, created: now, modified: now, pageCount: 0,
                               layoutVersion: PageLayout.currentVersion, folder: inFolder)
        try fm.createDirectory(at: folder(doc.id), withIntermediateDirectories: true)
        do {
            try fm.copyItem(at: url, to: pdfURL(doc.id))
            // Nur echte PDFs: Was keins ist, ginge sonst als PDF an alle Geräte
            guard CGPDFDocument(pdfURL(doc.id) as CFURL) != nil else { throw ImportError(errorDescription: "This is not a PDF") }
        } catch {
            try? fm.removeItem(at: folder(doc.id))
            throw error
        }
        save(doc)
        return doc
    }

    /// Markdown importieren: einmal auf A4-Seiten gesetzt (siehe MarkdownTypesetter), danach ein PDF-Dokument wie jedes
    /// andere. Der Name ist wie bei PDFs der Dateiname
    func importMarkdown(from url: URL, inFolder: String? = nil) async throws -> NoteDocument {
        let data: Data
        do {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            data = try Data(contentsOf: url)
        }
        let text = try MarkdownTypesetter.text(of: data)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw MarkdownTypesetter.Failure.empty }
        let title = url.deletingPathExtension().lastPathComponent
        let pdf = try await MarkdownTypesetter.pdf(from: text, title: title)
        let now = Date()
        let doc = NoteDocument(id: UUID(), title: title, kind: .pdf, created: now, modified: now, pageCount: 0,
                               layoutVersion: PageLayout.currentVersion, folder: inFolder)
        try fm.createDirectory(at: folder(doc.id), withIntermediateDirectories: true)
        do {
            try pdf.write(to: pdfURL(doc.id), options: .atomic)
        } catch {
            try? fm.removeItem(at: folder(doc.id))
            throw error
        }
        save(doc)
        return doc
    }

    /// Ein in der App erzeugtes PDF als neues PDF-Dokument, etwa aus Fotos (PhotoPDF, Wunsch 28.12.): danach wie ein
    /// importiertes PDF, mit dem Namen `title`
    func importGeneratedPDF(_ pdf: Data, title: String, inFolder: String? = nil) throws -> NoteDocument {
        guard let provider = CGDataProvider(data: pdf as CFData), let made = CGPDFDocument(provider),
              made.numberOfPages > 0 else {
            throw ImportError(errorDescription: "No PDF came out of it")
        }
        let now = Date()
        let doc = NoteDocument(id: UUID(), title: title, kind: .pdf, created: now, modified: now, pageCount: 0,
                               layoutVersion: PageLayout.currentVersion, folder: inFolder)
        try fm.createDirectory(at: folder(doc.id), withIntermediateDirectories: true)
        do {
            try pdf.write(to: pdfURL(doc.id), options: .atomic)
        } catch {
            try? fm.removeItem(at: folder(doc.id))
            throw error
        }
        save(doc)
        return doc
    }

    func save(_ doc: NoteDocument) {
        if let data = try? JSONEncoder().encode(doc) {
            try? data.write(to: metaURL(doc.id), options: .atomic)
        }
        if let i = documents.firstIndex(where: { $0.id == doc.id }) {
            documents[i] = doc
        } else {
            documents.insert(doc, at: 0)
        }
    }

    /// Fester Ordner für Durchlaufendes: PDFs von Claude und ChatGPT landen hier
    static let tempFolder = "temp"
    /// Nach so vielen Tagen ohne Änderung wird ein Dokument im temp-Ordner gelöscht
    static let tempDays = 14

    /// Löscht Dokumente im temp-Ordner, die seit `tempDays` Tagen nicht geändert wurden (außer denen in `keep`, etwa
    /// den in Tabs offenen); gibt sie zurück. Auch fremde Striche (von anderen Geräten oder Gästen im Browser) zählen
    /// als Änderung: Sie ändern nur die Zeichnung, nicht `modified`
    func purgeTemp(keeping keep: Set<UUID>) -> [NoteDocument] {
        let limit = Date().addingTimeInterval(-Double(Self.tempDays) * 86400)
        let old = documents.filter { doc in
            guard doc.folder == Self.tempFolder, doc.modified < limit, !keep.contains(doc.id), writing[doc.id] == nil
            else { return false }
            let written = try? drawingURL(doc.id).resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            return (written ?? .distantPast) < limit
        }
        for doc in old { delete(doc) }
        return old
    }

    /// Verschiebt ein Dokument in einen Ordner (nil = oberste Ebene); gilt nach dem Sync auf allen Geräten.
    /// Ausgehend vom aktuellen Stand, nicht von dem beim Öffnen des Menüs: Ein Abgleich kann ihn inzwischen geändert
    /// haben (etwa einen Namen von einem anderen Gerät, den die alte Kopie sonst überall zurückbrächte)
    func move(_ doc: NoteDocument, to folder: String?) {
        // Inzwischen gelöscht: nicht wieder anlegen
        guard var d = documents.first(where: { $0.id == doc.id }) else { return }
        let name = folder?.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = (name?.isEmpty ?? true) ? nil : name
        guard target != d.folder else { return }
        let now = Date()
        d.folder = target
        d.folderSet = now
        d.modified = now
        save(d)
    }

    /// Kopiert ein Dokument in einen Ordner (nil = oberste Ebene; Wunsch 7.12.: dasselbe Dokument in zwei Ordnern
    /// haben). Die Kopie ist ein neues Dokument mit eigener ID, Striche, PDF und Seiten wie jetzt im Original, danach
    /// unabhängig von ihm. Der Abgleich lädt sie hoch wie jedes neue Dokument. Trägt im Ordner schon eins diesen Namen
    /// (etwa beim Kopieren in denselben Ordner), heißt sie „<Name> copy“, „<Name> copy 2“ … Nicht mit kommen, was am
    /// Server beim Original liegt: Claudes Fragen und Antworten, Lücken, ein Link zum Teilen
    func duplicate(_ doc: NoteDocument, to destination: String?) throws -> NoteDocument {
        // Der aktuelle Stand, nicht der vom Öffnen des Menüs (ein Abgleich kann ihn inzwischen geändert haben)
        guard var source = documents.first(where: { $0.id == doc.id }) else {
            throw CopyError(errorDescription: "The document is no longer there")
        }
        let name = destination?.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = (name?.isEmpty ?? true) ? nil : name
        // Striche in einer älteren Seitenaufteilung erst umrechnen wie beim Öffnen; danach gilt die Datei
        if writing[source.id] == nil, (source.layoutVersion ?? 1) < PageLayout.currentVersion {
            _ = loadDrawing(source)
            source = documents.first(where: { $0.id == doc.id }) ?? source
        }
        let now = Date()
        var copy = NoteDocument(id: UUID(), title: freeTitle(for: source.title, in: target), kind: source.kind,
                                created: now, modified: now, pageCount: source.pageCount,
                                layoutVersion: PageLayout.currentVersion, folder: target, pdfVersion: source.pdfVersion,
                                pagesVersion: source.pagesVersion, copiedFrom: source.id)
        let dir = folder(copy.id)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        do {
            if source.kind == .pdf { try fm.copyItem(at: pdfURL(source.id), to: pdfURL(copy.id)) }
            if let pending = writing[source.id] {
                // Wird gerade gespeichert: dieser Stand, die Datei ist noch der vorige
                let drawing = pending.toPage.isIdentity ? pending.drawing : pending.drawing.transformed(using: pending.toPage)
                try drawing.dataRepresentation().write(to: drawingURL(copy.id), options: .atomic)
                copy.pageCount = PageLayout.pagesNeeded(for: drawing, kind: copy.kind, current: copy.pageCount)
            } else if fm.fileExists(atPath: drawingURL(source.id).path) {
                try fm.copyItem(at: drawingURL(source.id), to: drawingURL(copy.id))
            }
        } catch {
            try? fm.removeItem(at: dir)
            throw error
        }
        save(copy)
        return copy
    }

    /// Ein Name, den im Ordner noch kein Dokument trägt (Groß/klein egal, wie der Connector Namen vergleicht): `title`
    /// selbst, sonst „<title> copy“, „<title> copy 2“ … Aus „X copy“ wird dabei „X copy 2“, nicht „X copy copy“
    func freeTitle(for title: String, in destination: String?) -> String {
        let key = destination.map(Self.folderKey)
        let locale = Locale(identifier: "de")
        let taken = Set(documents.filter { $0.folder.map(Self.folderKey) == key }.map { $0.title.lowercased(with: locale) })
        func free(_ t: String) -> Bool { !taken.contains(t.lowercased(with: locale)) }
        if free(title) { return title }
        var base = title
        if let r = base.range(of: #" copy( [0-9]+)?$"#, options: .regularExpression), r.lowerBound > base.startIndex {
            base.removeSubrange(r)
        }
        if free(base + " copy") { return base + " copy" }
        var n = 2
        while !free("\(base) copy \(n)") { n += 1 }
        return "\(base) copy \(n)"
    }

    /// Benennt ein Dokument um; gilt nach dem Sync auf allen Geräten. Wie beim Verschieben mit neuem Zeitstempel:
    /// Sonst bliebe auf den anderen Geräten der alte Name, und ihre nächste Änderung brächte ihn hierher zurück
    func rename(_ doc: NoteDocument, to title: String) {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        // Der aktuelle Stand, nicht der vom Öffnen des Dialogs (ein Abgleich kann ihn inzwischen geändert haben);
        // inzwischen gelöscht: nicht wieder anlegen
        guard var d = documents.first(where: { $0.id == doc.id }) else { return }
        // Unverändert ist auch der Name, mit dem der Dialog aufging: Kam inzwischen ein neuer Name von einem anderen
        // Gerät, bliebe der sonst durch bloßes „OK“ überall wieder der alte
        guard !name.isEmpty, name != doc.title, name != d.title else { return }
        let now = Date()
        d.title = name
        d.titleSet = now
        d.modified = now
        save(d)
    }

    func delete(_ doc: NoteDocument) {
        writing[doc.id] = nil
        try? fm.removeItem(at: folder(doc.id))
        documents.removeAll { $0.id == doc.id }
    }

    // MARK: Zeichnung

    func loadDrawing(_ doc: NoteDocument) -> PKDrawing {
        if let p = writing[doc.id] {
            return p.toPage.isIdentity ? p.drawing : p.drawing.transformed(using: p.toPage)
        }
        guard let data = try? Data(contentsOf: drawingURL(doc.id)),
              let drawing = try? PKDrawing(data: data) else { return PKDrawing() }
        guard (doc.layoutVersion ?? 1) < PageLayout.currentVersion else { return drawing }
        // Version 1 hatte 24 Punkte Abstand zwischen den Seiten: Striche mit ihrer Seite verschieben
        let old: PageLayout, new: PageLayout
        if doc.kind == .pdf, let pdf = CGPDFDocument(pdfURL(doc.id) as CFURL) {
            old = .pdf(pdf, gap: 24)
            new = .pdf(pdf)
        } else {
            old = .notebook(pages: doc.pageCount, gap: 24)
            new = .notebook(pages: doc.pageCount)
        }
        let migrated = new.migrate(drawing, from: old)
        try? migrated.dataRepresentation().write(to: drawingURL(doc.id), options: .atomic)
        var d = doc
        d.layoutVersion = PageLayout.currentVersion
        if let data = try? JSONEncoder().encode(d) { try? data.write(to: metaURL(d.id), options: .atomic) }
        if let i = documents.firstIndex(where: { $0.id == d.id }) { documents[i].layoutVersion = d.layoutVersion }
        return migrated
    }

    /// Speichert die Zeichnung im Hintergrund: Umrechnen und Kodieren dauert bei großen Dokumenten,
    /// und der Stift soll dabei nie stocken. Bis die Datei geschrieben ist, liefert `loadDrawing` diesen Stand.
    /// - Parameters:
    ///   - toPage: rechnet die Zeichnung in Seitenpunkte um (identity: liegt schon in Seitenpunkten)
    ///   - touch: false, wenn nur Striche von anderen Geräten übernommen werden. Dann bleibt
    ///     `modified` stehen: Sonst würde der eigene (ältere) Stand von Titel, Ordner usw. beim nächsten
    ///     Abgleich als „neuer“ gelten und den wirklich neueren Stand der anderen überschreiben.
    ///   - base: Stand nach dem letzten Laden oder Speichern. Ist die Zeichnung genau gleich (PencilKit meldet
    ///     beim Öffnen manchmal eine „Änderung“), wird nichts geschrieben.
    func saveDrawing(_ drawing: PKDrawing, toPage: CGAffineTransform = .identity, for id: UUID, pageCount: Int,
                     touch: Bool = true, unlessEqualTo base: PKDrawing? = nil, force: Bool = false) {
        writes += 1
        let number = writes
        writing[id] = PendingDrawing(number: number, drawing: drawing, toPage: toPage)
        // Seitenordnung beim Auftrag: Ändert sie sich bis zum Ende des Schreibens, gilt dessen Seitenzahl nicht mehr
        let pagesVersion = documents.first(where: { $0.id == id })?.pagesVersion
        let url = drawingURL(id)
        let box = UncheckedBox((drawing, base))
        let task = UIApplication.shared.beginBackgroundTask(withName: "Zeichnung speichern")
        io.async { [weak self] in
            let (drawing, base) = box.value
            // Gleich wie `base`: nicht schreiben (außer mit `force`) und nicht als Bearbeitung zählen
            var same = false
            if let base { same = base.dataRepresentation() == drawing.dataRepresentation() }
            let write = !same || force
            if write {
                let page = toPage.isIdentity ? drawing : drawing.transformed(using: toPage)
                try? page.dataRepresentation().write(to: url, options: .atomic)
            }
            DispatchQueue.main.async {
                self?.finishedWriting(id, number: number, wrote: write, pageCount: pageCount, touch: touch && !same,
                                      pagesVersion: pagesVersion)
                UIApplication.shared.endBackgroundTask(task)
            }
        }
    }

    private func finishedWriting(_ id: UUID, number: Int, wrote: Bool, pageCount: Int, touch: Bool, pagesVersion: Int?) {
        // Die Seitenzahl bestimmt nur das neueste Schreiben, und nur, wenn sich die Seitenordnung seit dem Auftrag
        // nicht geändert hat: Sonst brächte es die alte Zahl unter die neue Seitenversion zurück
        let latest = writing[id]?.number == number
        if latest { writing[id] = nil }
        if wrote { inkVersions[id, default: 0] += 1 }
        guard var doc = documents.first(where: { $0.id == id }) else { return }
        let count = latest && doc.pagesVersion == pagesVersion ? pageCount : doc.pageCount
        guard touch || doc.pageCount != count else { return }
        if touch { doc.modified = Date() }
        doc.pageCount = count
        save(doc)
    }

    /// Schreibt eine kleine Datei (z. B. den Sync-Stand) nach allen schon angestoßenen Zeichnungen
    func enqueueWrite(to url: URL, _ make: @escaping @Sendable () -> Data?) {
        io.async {
            if let data = make() { try? data.write(to: url, options: .atomic) }
        }
    }

    /// Wartet, bis alles bisher zum Schreiben Angestoßene auf der Platte ist (hält so lange an, also nur selten nutzen)
    func waitForWrites() {
        io.sync {}
    }

    /// Seiten wurden gelöscht oder eingefügt (bei PDFs auch das PDF selbst geändert): Die anderen Geräte
    /// übernehmen Seitenzahl bzw. PDF, weil diese Version neuer ist als ihre
    /// Neue Seitenversion samt neuer Seitenzahl, beides sofort in den Metadaten: Die Seitenzahl aus dem
    /// Speichern der Zeichnung käme erst nach dem Schreiben, und ein Abgleich dazwischen schickte die neue
    /// Version mit der alten Seitenzahl
    func notePagesChanged(_ id: UUID, pdf: Bool, pageCount: Int) {
        guard var doc = documents.first(where: { $0.id == id }) else { return }
        doc.pageCount = max(pageCount, 1)
        let now = Int(Date().timeIntervalSince1970 * 1000)
        // Nie rückwärts, auch wenn die Uhr eines Geräts nachgeht
        let version = max(now, (doc.pagesVersion ?? 0) + 1, (doc.pdfVersion ?? 0) + 1)
        doc.pagesVersion = version
        if pdf { doc.pdfVersion = version }
        doc.modified = Date()
        save(doc)
    }

    // MARK: Vorschaubild der ersten Seite

    func thumbnail(for doc: NoteDocument, width: CGFloat) -> UIImage? {
        let pdfPage = doc.kind == .pdf ? CGPDFDocument(pdfURL(doc.id) as CFURL)?.page(at: 1) : nil
        let layout: PageLayout
        if let pdfPage { layout = .stack([PageLayout.height(of: pdfPage)]) } else { layout = .notebook(pages: 1) }
        guard let full = layout.frames.first else { return nil }
        // Lange Seiten (LaTeX-Modus, bis ≈ 18 000 Punkte hoch) nur oben im Hochformat zeigen: Das ganze Bild wäre ein
        // dünner Streifen, und PencilKit braucht dafür eine Textur über der Grenze (8192 Pixel im Simulator → Absturz)
        let page = CGRect(x: full.minX, y: full.minY, width: full.width, height: min(full.height, full.width * 1.415))
        let scale = width / page.width
        let size = CGSize(width: width, height: page.height * scale)
        let drawing = loadDrawing(doc)
        return UIGraphicsImageRenderer(size: size).image { r in
            let ctx = r.cgContext
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            ctx.saveGState()
            ctx.scaleBy(x: scale, y: scale)
            if let pdfPage {
                PageView.drawPDF(pdfPage, in: ctx, size: full.size)
            } else {
                PageView.drawGrid(in: ctx, rect: CGRect(origin: .zero, size: page.size), lineWidth: 1)
            }
            ctx.restoreGState()
            UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
                drawing.image(from: page, scale: scale * 2).draw(in: CGRect(origin: .zero, size: size))
            }
        }
    }
}

import Foundation

// Prüft RemoteLibrary (Notizbuch/RemoteLibrary.swift): Die App liest die Bibliothek nachsichtig, ein kaputter Eintrag
// hält den Abgleich nicht mehr an (Wunsch 18.12.: „robuster machen“). Dazu, wie App 372 (streng) dieselben Antworten
// las: die des alten Servers mit kaputten Einträgen (scheitert, so hing der Abgleich) und die des neuen (geht).
// Im Ordner native/Notizbuch am Mac:
//   swiftc -O Notizbuch/RemoteLibrary.swift test/bibliothek/main.swift -o /tmp/bibliothek-test && /tmp/bibliothek-test test/bibliothek
// Eine Zeile je Fall, am Ende „alle richtig“ oder die Zahl der Fehler (dann Exit 1).
// Die beiden JSON-Dateien sind echte Antworten von GET /api/library (lokaler Testserver, kaputt.mjs eingespielt):
// alter-server.json vom Server 376ab6b, neuer-server.json von dem mit server/src/eintrag.js.

/// Wie in DocumentStore.swift (das braucht UIKit und lässt sich hier nicht mitbauen)
enum DocKind: String, Codable {
    case notebook, pdf
}

/// RemoteMeta, wie App 372 sie las (376ab6b, SyncEngine.swift): streng
struct AltMeta: Codable {
    var id: UUID
    var title: String
    var kind: DocKind
    var created: Date
    var modified: Date
    var pageCount: Int
    var deleted: Bool?
    var strokeSeq: Int?
    var hasPDF: Bool?
    var folder: String?
    var pdfVersion: Int?
    var pagesVersion: Int?
    var titleSet: Date?
    var folderSet: Date?
    var source: String?
    var neu: PendingVersion?
    var copiedFrom: String?
}

/// Die Bibliothek, wie App 372 sie las (syncLibraryOnce)
struct AltBibliothek: Decodable {
    var docs: [AltMeta]
    var projekte: [ProjectFolder]?
    var freigaben: [String: FolderShare]?
    var konto: AccountInfo?
}

let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .secondsSince1970
    return d
}()

var failures = 0
func check(_ ok: Bool, _ name: String, _ detail: @autoclosure () -> String = "") {
    if ok {
        print("  ok   \(name)")
    } else {
        failures += 1
        print("  FEHLER \(name) \(detail())")
    }
}

func lib(_ json: String) throws -> RemoteLibrary {
    try RemoteLibrary.decode(Data(json.utf8), using: decoder)
}

func doc(_ l: RemoteLibrary, _ id: String) -> RemoteMeta? {
    l.docs.first { $0.id == UUID(uuidString: id) }
}

let A = "6F1E2D3C-4B5A-4987-8654-3210FEDCBA98"
let B = "0B1B0000-0000-4000-8000-0000000000AA"
let C = "0B1B0000-0000-4000-8000-0000000000BB"
let good = #"{"id":"\#(A)","title":"Paper","kind":"pdf","created":100,"modified":200.5,"pageCount":3,"strokeSeq":7,"hasPDF":true,"folder":"JUX","pdfVersion":1734000000000,"pagesVersion":1734000000000,"titleSet":150.25,"folderSet":160,"layoutVersion":2}"#
let extra = #""projekte":[{"ordner":"JUX","name":"halftime","icloud":true}],"freigaben":{"Paper":{"mit":["Walter"]}},"konto":{"id":"haupt","name":"M"}"#

print("Normalfall")
do {
    let l = try lib(#"{"docs":[\#(good),{"id":"\#(B)","title":"Heft","kind":"notebook","created":1,"modified":2,"pageCount":1}],\#(extra)}"#)
    check(l.docs.count == 2 && l.problems.isEmpty && l.skipped.isEmpty, "zwei gute Einträge, nichts auffällig", "\(l.problems)")
    check(doc(l, A)?.pdfVersion == 1734000000000 && doc(l, A)?.folder == "JUX" && doc(l, A)?.titleSet?.timeIntervalSince1970 == 150.25,
          "alle Felder gelesen")
    check(l.projekte?.first?.name == "halftime" && l.freigaben?["Paper"]?.mit == ["Walter"] && l.konto?.name == "M",
          "Projekte, Freigaben, Konto")
    let lower = try lib(#"{"docs":[\#(good.replacingOccurrences(of: A, with: A.lowercased()))]}"#)
    check(lower.docs.first?.id == UUID(uuidString: A) && lower.problems.isEmpty, "UUID klein geschrieben")
} catch {
    check(false, "Normalfall wirft", "\(error)")
}

print("Kaputte Einträge")
do {
    // Der Anlass: ein Grabstein ohne Seitenzahl (so schrieb ihn server/test/asks.mjs)
    var l = try lib(#"{"docs":[{"id":"\#(B)","title":"Cap","kind":"pdf","created":1,"modified":11,"deleted":true},\#(good)]}"#)
    check(l.docs.count == 2 && doc(l, B)?.deleted == true && doc(l, B)?.pageCount == 0,
          "Grabstein ohne Seitenzahl: gelesen, Seitenzahl 0, der gute daneben auch", "\(l.docs.map(\.id))")
    check(l.problems.count == 1 && l.problems[0].contains("pageCount") && l.problems[0].contains(B),
          "einmal vermerkt, mit ID und Feld", "\(l.problems)")
    check(l.docs.map(\.id) == [UUID(uuidString: B)!, UUID(uuidString: A)!], "Reihenfolge bleibt")

    l = try lib(#"{"docs":[{"id":"\#(B)","title":"N","kind":"notebook","created":1,"modified":1,"pagesVersion":5000}]}"#)
    check(doc(l, B)?.pageCount == 0 && doc(l, B)?.pagesVersion == nil,
          "ohne Seitenzahl: 0 und ohne Seitenstand (sonst kürzte der Abgleich ein Notizbuch auf eine Seite)")

    l = try lib(#"{"docs":[{"id":"\#(B)","kind":"notebook","created":1,"modified":1,"pageCount":1},{"id":"\#(C)","title":null,"kind":"notebook","created":1,"modified":1,"pageCount":1}]}"#)
    check(doc(l, B)?.title == "" && doc(l, C)?.title == "", "ohne Namen bzw. Name null: \"\"")

    l = try lib(#"{"docs":[{"id":"\#(B)","title":"","kind":"notebook","created":50,"pageCount":1},{"id":"\#(C)","title":"","kind":"notebook","modified":70,"pageCount":1}]}"#)
    check(doc(l, B)?.modified.timeIntervalSince1970 == 50 && doc(l, C)?.created.timeIntervalSince1970 == 70,
          "eine Zeit fehlt: die andere")
    l = try lib(#"{"docs":[{"id":"\#(B)","title":"","kind":"notebook","pageCount":1}]}"#)
    check(doc(l, B)?.created.timeIntervalSince1970 == 0 && doc(l, B)?.modified.timeIntervalSince1970 == 0, "beide Zeiten fehlen: 0")

    l = try lib(#"{"docs":[{"id":"\#(B)","title":"T","kind":"notebook","created":1,"modified":1,"pageCount":"3","deleted":"nein","folder":5,"pdfVersion":12.5,"titleSet":"gestern","copiedFrom":7,"source":1,"neu":{"v":"x","type":"pdf"},"strokeSeq":"x","hasPDF":"ja"}]}"#)
    if let d = doc(l, B) {
        check(d.pageCount == 0 && d.deleted == nil && d.folder == nil && d.pdfVersion == nil && d.titleSet == nil
              && d.copiedFrom == nil && d.source == nil && d.neu == nil && d.strokeSeq == nil && d.hasPDF == nil && d.title == "T",
              "falsche Typen: weg, Pflichtfeld mit Ersatz", "\(d)")
    } else {
        check(false, "falsche Typen: Eintrag fehlt", "\(l.problems)")
    }

    l = try lib(#"{"docs":[{"id":"kaputt","title":"","kind":"notebook","created":1,"modified":1,"pageCount":1},\#(good)]}"#)
    check(l.docs.count == 1 && l.skipped.isEmpty && l.problems.first?.contains("ID keine UUID") == true,
          "ID ohne UUID: übergangen, der gute bleibt", "\(l.problems)")

    l = try lib(#"{"docs":[{"id":"\#(B)","title":"V","kind":"video","created":1,"modified":1,"pageCount":1},\#(good)]}"#)
    check(l.docs.count == 1 && l.skipped == [UUID(uuidString: B)!] && l.problems.first?.contains("Art video") == true,
          "unbekannte Art: übergangen, ihre ID vermerkt (der Abgleich lässt das Dokument hier in Ruhe)", "\(l.problems)")
    l = try lib(#"{"docs":[{"id":"\#(B)","title":"V","created":1,"modified":1,"pageCount":1}]}"#)
    check(l.docs.isEmpty && l.skipped == [UUID(uuidString: B)!] && l.problems.first?.contains("Art fehlt") == true,
          "Art fehlt: übergangen", "\(l.problems)")
    l = try lib(#"{"docs":[{"id":"\#(B)","title":"","kind":"video","created":1,"modified":5,"pageCount":0,"deleted":true}]}"#)
    check(doc(l, B)?.deleted == true && doc(l, B)?.kind == .notebook && l.skipped.isEmpty,
          "Grabstein unbekannter Art: gilt (löscht)")

    l = try lib(#"{"docs":[5,null,"x",[1],\#(good)]}"#)
    check(l.docs.count == 1 && l.problems.count == 4 && l.problems.allSatisfy { $0.contains("kein Objekt") },
          "Einträge, die keine Objekte sind: übergangen", "\(l.problems)")

    l = try lib(#"{"docs":[{"id":"\#(A)","title":"V","kind":"video","created":1,"modified":1,"pageCount":1},\#(good)]}"#)
    check(l.docs.count == 1 && l.skipped.isEmpty, "dieselbe ID noch einmal lesbar: die gilt")

    l = try lib(#"{"docs":[\#(good)],"projekte":[{"name":"ohne Ordner"}],"freigaben":{"X":{"mit":"Walter"}},"konto":"x"}"#)
    check(l.docs.count == 1 && l.projekte == nil && l.freigaben == nil && l.konto == nil && l.problems.count == 3,
          "Projekte, Freigaben, Konto unlesbar: nil (es bleibt der letzte Stand), die Einträge gelten", "\(l.problems)")
    l = try lib(#"{"docs":[{"id":"\#(B)","title":"Cap","kind":"pdf","created":1,"modified":11,"deleted":true}],\#(extra)}"#)
    check(l.projekte?.count == 1 && l.konto?.name == "M" && l.problems.count == 1, "kaputter Eintrag: Projekte, Konto trotzdem")
} catch {
    check(false, "Kaputte Einträge: wirft", "\(error)")
}

print("Keine Bibliothek: Fehler wie bisher")
for bad in [#"{}"#, #"{"docs":5}"#, "x", #"[1,2]"#] {
    check((try? lib(bad)) == nil, "wirft bei \(bad)")
}

print("Echte Antworten des Servers")
let dir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "test/bibliothek"
func load(_ name: String) -> Data? {
    let data = FileManager.default.contents(atPath: "\(dir)/\(name)")
    check(data != nil, "\(name) gelesen (Ordner \(dir))")
    return data
}
if let alt = load("alter-server.json") {
    do {
        _ = try decoder.decode(AltBibliothek.self, from: alt)
        check(false, "alter Server: App 372 hätte gelesen? (sollte scheitern)")
    } catch {
        check(true, "alter Server mit kaputten Einträgen: App 372 scheitert (so hing ihr Abgleich): \(String(describing: error).prefix(160))")
    }
    do {
        let l = try RemoteLibrary.decode(alt, using: decoder)
        check(l.docs.count == 8, "alter Server: neue App liest 8 von 11 (ohne: keine UUID, ohne Art, Art video)",
              "\(l.docs.count): \(l.problems)")
        check(l.docs.contains { $0.title == "Nach den kaputten" }, "alter Server: das gültige Notizbuch danach ist da")
        let skippedIDs = Set(["0B1B0000-0000-4000-8000-000000000005", "0B1B0000-0000-4000-8000-000000000008"].compactMap(UUID.init(uuidString:)))
        check(l.skipped == skippedIDs, "alter Server: übergangen mit UUID: ohne Art, Art video", "\(l.skipped)")
        let tomb = doc(l, "0B1B0000-0000-4000-8000-000000000001")
        check(tomb?.deleted == true && tomb?.pageCount == 0, "alter Server: Grabstein ohne Seitenzahl gilt")
        check(doc(l, "0B1B0000-0000-4000-8000-000000000002")?.pagesVersion == nil, "alter Server: ohne Seitenzahl, ohne Seitenstand")
        check(doc(l, "0B1B0000-0000-4000-8000-000000000009")?.deleted == true, "alter Server: Grabstein Art video gilt")
        check(doc(l, "0B1B0000-0000-4000-8000-000000000010")?.title == "", "alter Server: Name null → \"\"")
        check(l.konto != nil && l.projekte != nil, "alter Server: Konto und Projekte gelesen")
        print("     vermerkt: \(l.problems.joined(separator: " | "))")
    } catch {
        check(false, "alter Server: neue App wirft", "\(error)")
    }
}
if let neu = load("neuer-server.json") {
    do {
        let old = try decoder.decode(AltBibliothek.self, from: neu)
        check(old.docs.count == 10, "neuer Server: App 372 liest alle 10 (ohne den ohne UUID)", "\(old.docs.count)")
    } catch {
        check(false, "neuer Server: App 372 scheitert", "\(error)")
    }
    do {
        let l = try RemoteLibrary.decode(neu, using: decoder)
        check(l.docs.count == 10 && l.problems.isEmpty && l.skipped.isEmpty, "neuer Server: neue App liest alles auf Anhieb",
              "\(l.problems)")
    } catch {
        check(false, "neuer Server: neue App wirft", "\(error)")
    }
}

// Normalfall gleich schnell: 2000 gute Einträge, wie eine große Bibliothek
let many = "{\"docs\":[" + (0..<2000).map { i in
    good.replacingOccurrences(of: A, with: String(format: "6F1E2D3C-4B5A-4987-8654-%012ld", i))
}.joined(separator: ",") + "]}"
let t0 = Date()
let big = try? lib(many)
let ms = Int(Date().timeIntervalSince(t0) * 1000)
check(big?.docs.count == 2000 && big?.problems.isEmpty == true, "2000 gute Einträge auf einmal (\(ms) ms)")
let manyBroken = "{\"docs\":[" + (0..<2000).map { i in
    let id = String(format: "6F1E2D3C-4B5A-4987-8654-%012ld", i)
    return i == 0 ? #"{"id":"\#(id)","title":"Cap","kind":"pdf","created":1,"modified":11,"deleted":true}"#
        : good.replacingOccurrences(of: A, with: id)
}.joined(separator: ",") + "]}"
let t1 = Date()
let bigBroken = try? lib(manyBroken)
let ms1 = Int(Date().timeIntervalSince(t1) * 1000)
check(bigBroken?.docs.count == 2000 && bigBroken?.problems.count == 1, "2000 Einträge, einer kaputt: einzeln gelesen (\(ms1) ms)")

print(failures == 0 ? "alle richtig" : "\(failures) Fehler")
exit(failures == 0 ? 0 : 1)

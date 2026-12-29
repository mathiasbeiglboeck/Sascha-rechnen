import Foundation

// Was der Server über die Bibliothek meldet (GET /api/library) und wie die App es liest. Bis 18.12. stand das in
// SyncEngine.swift; als eigene Datei (nur Foundation) prüft test/bibliothek/main.swift das Lesen am Mac ohne die App.

/// Metadaten, wie der Server sie liefert (Datum in Sekunden seit 1970)
struct RemoteMeta: Codable {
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
    /// Wann Name bzw. Ordner zuletzt geändert wurden (siehe NoteDocument); fehlen bei Einträgen älterer Apps
    var titleSet: Date?
    var folderSet: Date?
    /// "md": Markdown aus dem Eingang. Solange es kein PDF hat, setzt es das erste Gerät, das es sieht (`typeset`)
    var source: String?
    /// Eine neue Fassung, die ein Projekt über den Connector geliefert hat und die noch kein Gerät übernommen hat
    /// (`adoptVersion`); fehlt meistens
    var neu: PendingVersion?
    /// Eine Kopie: die ID des Originals (siehe NoteDocument.copiedFrom). Als Text gelesen: Ein Eintrag, der keine UUID
    /// ist, soll nie den ganzen Abgleich der Bibliothek scheitern lassen
    var copiedFrom: String?
}

/// Eine wartende neue Fassung: v = ihr Zeitstempel am Server (ms), type = "md" oder "pdf"
struct PendingVersion: Codable {
    var v: Int
    var type: String
}

/// Ein Projekt-Ordner, wie ihn der Helfer am Mac meldet: Ordner im Notizbuch und Name des Ordners am Mac.
/// icloud: ein iCloud-Projekt (Ordner in „Claude icloud/Notizbuch“), dort lassen sich neue LaTeX-Dokumente anlegen.
/// loeschen: in einer App gelöscht, der Mac hat es noch nicht erledigt (Wunsch 10.12.): Die Bibliothek zeigt ihn nicht mehr.
/// loeschenFehler: Warum der Mac ihn zuletzt nicht löschen konnte (dann ist er wieder da)
struct ProjectFolder: Codable {
    var ordner: String
    var name: String?
    var icloud: Bool?
    var loeschen: Bool?
    var loeschenFehler: String?
}

/// Ein geteilter Ordner (Wunsch 6.12.: Ordner zwischen Konten teilen, etwa Walter ↔ Mathias), wie die Bibliothek ihn
/// meldet: `von` = Name des Kontos, das ihn mit diesem teilt; `mit` = Namen der Konten, mit denen dieses ihn teilt
struct FolderShare: Codable, Equatable {
    var von: String?
    var mit: [String]?
}

/// Das Konto dieses Geräts (Schlüssel), wie der Server es kennt
struct AccountInfo: Codable, Equatable {
    var id: String
    var name: String
}

/// Ein Ordner mit Stern (Wunsch 29.12.: Favoriten stehen in der Übersicht oben), wie Server und App ihn halten: an =
/// Stern gesetzt oder abgewählt, t = wann das auf einem Gerät geschah (ms seit 1970). Die neueste Änderung gewinnt, auch
/// ein Abwählen (server/src/favoriten.js); der Server hält die Sterne je Konto, auf allen seinen Geräten gleich
struct FolderFavorite: Codable, Equatable {
    var ordner: String
    var an: Bool
    var t: Int
}

/// Die Sterne aus der Bibliothek, jeder für sich gelesen: Ein unlesbarer fällt weg, die anderen gelten (wie bei den
/// Dokumenten soll ein einzelner Eintrag nie den Abgleich anhalten)
struct FavoriteList: Decodable {
    var items: [FolderFavorite]

    /// Liest jeden Wert, ohne etwas zu behalten: So geht es nach einem unlesbaren Eintrag weiter
    private struct Skip: Decodable {
        init(from decoder: Decoder) throws {}
    }

    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        var items: [FolderFavorite] = []
        while !c.isAtEnd {
            if let item = try? c.decode(FolderFavorite.self) {
                items.append(item)
            } else if (try? c.decodeNil()) == true {
                continue
            } else if (try? c.decode(Skip.self)) == nil {
                // Kommt nicht weiter (sollte nie sein): lieber aufhören als ewig drehen
                break
            }
        }
        self.items = items
    }
}

/// Die Bibliothek, wie GET /api/library sie liefert, nachsichtig gelesen (Wunsch 18.12.: „robuster machen“).
///
/// Bis App 372 ließ ein einziger Eintrag, den die App nicht lesen konnte, den ganzen Abgleich der Bibliothek scheitern,
/// auf jedem Gerät und bei jedem Versuch: keine neuen Dokumente mehr, keine Namen, Ordner oder Löschungen von anderswo,
/// nichts mehr hinauf. So kam es nach einem Test, der einen Grabstein ohne Seitenzahl geschrieben hatte. Jetzt liest die
/// App erst wie bisher alles auf einmal (der Normalfall, gleich schnell). Scheitert das, liest sie jeden Teil und jeden
/// Eintrag für sich, und bessert ihn aus wie der Server (server/src/eintrag.js, seit 18.12.): Fehlt ein Pflichtfeld oder
/// hat es den falschen Typ, bekommt es einen Ersatz (Name "", Art nach dem PDF, Seitenzahl 0 ohne Seitenstand, die
/// jeweils andere Zeit oder 0); ganze Zahlen mit Komma werden abgerundet, ein optionales Feld mit falschem Typ fällt weg.
/// Nur ohne lesbare UUID (oder was sich so nicht retten lässt) ist ein Eintrag nicht zu gebrauchen: Er wird übergangen,
/// alle anderen gelten. Der Server liefert den Apps ohnehin nur lesbare Einträge; das hier schützt vor allem, was er
/// nicht abfängt (oder einem älteren Server). Geprüft am Mac mit test/bibliothek/main.swift
struct RemoteLibrary {
    var docs: [RemoteMeta]
    /// Fehlen bei älteren Servern (oder waren nicht zu lesen): Dann bleibt, was zuletzt bekannt war
    var projekte: [ProjectFolder]?
    var freigaben: [String: FolderShare]?
    var konto: AccountInfo?
    /// Ordner mit Stern (seit 29.12.); nil bei älteren Servern: Dann bleiben die hier gesetzten, bis er sie kennt
    var favoriten: [FolderFavorite]? = nil
    /// Übergangene Einträge mit lesbarer UUID (selten: was sich nicht ausbessern ließ): Ein Dokument mit dieser ID lässt
    /// der Abgleich hier, wie es ist (er lädt es nicht hoch und löscht es nicht), bis der Eintrag wieder zu lesen ist
    var skipped: Set<UUID> = []
    /// Was beim Lesen ersetzt, weggelassen oder übergangen wurde, eine Zeile je Eintrag bzw. Teil (leer im Normalfall)
    var problems: [String] = []

    /// So las die App die Bibliothek bis 372, und so liest sie sie im Normalfall weiter
    private struct Strict: Decodable {
        var docs: [RemoteMeta]
        var projekte: [ProjectFolder]?
        var freigaben: [String: FolderShare]?
        var konto: AccountInfo?
        var favoriten: FavoriteList?
    }

    /// Ein Eintrag, für sich gelesen: nil, wenn er so nicht geht (dann bessert `entry` ihn aus)
    private struct Attempt: Decodable {
        let meta: RemoteMeta?
        init(from decoder: Decoder) throws {
            meta = try? RemoteMeta(from: decoder)
        }
    }

    /// Die Bibliothek in einem Durchgang, jeder Eintrag und jeder Teil für sich (ein Eintrag null: nil)
    private struct Loose: Decodable {
        var docs: [Attempt?]
        var projekte: [ProjectFolder]?
        var freigaben: [String: FolderShare]?
        var konto: AccountInfo?
        var favoriten: FavoriteList?
        /// Die Teile, die da, aber nicht zu lesen waren
        var broken: [String]

        enum CodingKeys: String, CodingKey { case docs, projekte, freigaben, konto, favoriten }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            docs = try c.decode([Attempt?].self, forKey: .docs)
            var broken: [String] = []
            do { projekte = try c.decodeIfPresent([ProjectFolder].self, forKey: .projekte) } catch {
                projekte = nil
                broken.append("projekte")
            }
            do { freigaben = try c.decodeIfPresent([String: FolderShare].self, forKey: .freigaben) } catch {
                freigaben = nil
                broken.append("freigaben")
            }
            do { konto = try c.decodeIfPresent(AccountInfo.self, forKey: .konto) } catch {
                konto = nil
                broken.append("konto")
            }
            do { favoriten = try c.decodeIfPresent(FavoriteList.self, forKey: .favoriten) } catch {
                favoriten = nil
                broken.append("favoriten")
            }
            self.broken = broken
        }
    }

    /// Wirft nur, wenn die Antwort gar keine Bibliothek ist (kein JSON-Objekt mit einer Liste `docs`)
    static func decode(_ data: Data, using decoder: JSONDecoder) throws -> RemoteLibrary {
        if let all = try? decoder.decode(Strict.self, from: data) {
            return RemoteLibrary(docs: all.docs, projekte: all.projekte, freigaben: all.freigaben, konto: all.konto,
                                 favoriten: all.favoriten?.items)
        }
        let loose: Loose
        do {
            loose = try decoder.decode(Loose.self, from: data)
        } catch {
            // Gar keine Bibliothek: der Fehler des strengen Lesens, wie bisher
            let all = try decoder.decode(Strict.self, from: data)
            return RemoteLibrary(docs: all.docs, projekte: all.projekte, freigaben: all.freigaben, konto: all.konto,
                                 favoriten: all.favoriten?.items)
        }
        var lib = RemoteLibrary(docs: [], projekte: loose.projekte, freigaben: loose.freigaben, konto: loose.konto,
                                favoriten: loose.favoriten?.items)
        // Die Rohform nur, wenn ein Eintrag ausgebessert werden muss (einmal für alle)
        var raws: [Any]?
        for (index, attempt) in loose.docs.enumerated() {
            if let meta = attempt?.meta {
                lib.docs.append(meta)
                continue
            }
            if raws == nil {
                raws = (((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["docs"] as? [Any]) ?? []
            }
            let raw: Any = index < (raws?.count ?? 0) ? raws![index] : NSNull()
            let (meta, id, notes) = entry(raw, using: decoder)
            if let meta {
                lib.docs.append(meta)
            } else if let id {
                lib.skipped.insert(id)
            }
            if meta == nil || !notes.isEmpty {
                let name = id?.uuidString ?? "Eintrag \(index + 1)"
                lib.problems.append("\(name): " + notes.joined(separator: ", ") + (meta == nil ? " → übergangen" : ""))
            }
        }
        // Dieselbe ID noch einmal lesbar: Die gilt
        lib.skipped.subtract(lib.docs.map(\.id))
        for key in loose.broken { lib.problems.append("\(key): nicht zu lesen, es bleibt der letzte Stand") }
        return lib
    }

    /// Ein Eintrag für sich: erst so, wie er ist; sonst Feld für Feld ausgebessert, so wie die Fehler des Lesens es
    /// zeigen (je Durchgang eines). Zurück: der Eintrag (nil: nicht zu gebrauchen), seine ID, falls lesbar, und welche
    /// Felder ausgebessert wurden bzw. warum er nicht geht
    private static func entry(_ raw: Any, using decoder: JSONDecoder) -> (RemoteMeta?, UUID?, [String]) {
        guard var fields = raw as? [String: Any] else { return (nil, nil, ["kein Objekt"]) }
        let id = (fields["id"] as? String).flatMap(UUID.init(uuidString:))
        var notes: [String] = []
        // Ganze Zahlen mit Komma oder zu große: Daran scheitert Foundation mit einem Fehler, der kein Feld nennt (iOS 27:
        // dataCorrupted „The given data was not valid JSON.“), also vorher abrunden wie der Server bzw. weglassen
        for key in ["pageCount", "strokeSeq", "pdfVersion", "pagesVersion"] {
            guard let number = fields[key] as? NSNumber else { continue }
            switch whole(number) {
            case .fits:
                continue
            case .rounded(let value):
                fields[key] = value
            case .tooLarge:
                if key == "pageCount" {
                    fields[key] = 0
                    fields.removeValue(forKey: "pagesVersion")
                } else {
                    fields.removeValue(forKey: key)
                }
            }
            notes.append(key)
        }
        if var neu = fields["neu"] as? [String: Any], let number = neu["v"] as? NSNumber {
            switch whole(number) {
            case .fits:
                break
            case .rounded(let value):
                neu["v"] = value
                fields["neu"] = neu
                notes.append("neu")
            case .tooLarge:
                fields.removeValue(forKey: "neu")
                notes.append("neu")
            }
        }
        // Jeder Durchgang behebt ein Feld oder gibt auf; mehr Durchgänge als Felder braucht es nie
        for _ in 0..<(fields.count + 8) {
            guard JSONSerialization.isValidJSONObject(fields),
                  let data = try? JSONSerialization.data(withJSONObject: fields) else { break }
            let key: String
            do {
                return (try decoder.decode(RemoteMeta.self, from: data), id, notes)
            } catch DecodingError.keyNotFound(let missing, _) {
                key = missing.stringValue
            } catch DecodingError.typeMismatch(_, let context), DecodingError.valueNotFound(_, let context),
                    DecodingError.dataCorrupted(let context) {
                guard let first = context.codingPath.first?.stringValue else { break }
                key = first
            } catch {
                break
            }
            switch key {
            case "id":
                return (nil, id, notes + ["ID keine UUID"])
            case "kind":
                // Fehlt die Art oder ist sie unbekannt: nach dem PDF, wie der Server (sonst stünde das Dokument hier anders
                // da als auf Geräten mit älterer App). Ein Grabstein löscht so oder so
                fields["kind"] = ((fields["hasPDF"] as? Bool) == true ? DocKind.pdf : DocKind.notebook).rawValue
            case "title":
                fields["title"] = ""
            case "pageCount":
                fields["pageCount"] = 0
                // Ohne Seitenzahl gilt auch der Seitenstand nicht: Sonst nähme der Abgleich die 0 (als eine Seite) für die
                // neueste Seitenänderung und kürzte ein Notizbuch hier auf eine Seite
                fields.removeValue(forKey: "pagesVersion")
            case "modified":
                fields["modified"] = (fields["created"] as? Double) ?? 0
            case "created":
                fields["created"] = (fields["modified"] as? Double) ?? 0
            default:
                // Ein optionales Feld mit falschem Typ: weglassen. Fehlte es schon (ein Pflichtfeld, für das diese App
                // keinen Ersatz kennt), geht es nicht
                guard fields.removeValue(forKey: key) != nil else { return (nil, id, notes + ["\(key) fehlt"]) }
            }
            notes.append(key)
        }
        return (nil, id, notes + ["nicht zu lesen"])
    }

    /// Wie eine Zahl in ein Feld passt, das die App als ganze Zahl liest
    private enum Whole {
        case fits
        case rounded(Int)
        /// Zu groß für Int: Das Feld fällt weg bzw. bekommt seinen Ersatz
        case tooLarge
    }

    private static func whole(_ number: NSNumber) -> Whole {
        let x = number.doubleValue
        guard x.isFinite, abs(x) < 9.0e18 else { return .tooLarge }
        return x.rounded(.down) == x ? .fits : .rounded(Int(x.rounded(.down)))
    }
}

import PencilKit
import UIKit

/// Graue Schrift sieht nur Mathias (Wunsch 18.12.: „wenn ich etwas in Grau schreibe, dass das dann nur ich sehe und die
/// anderen nicht … wenn ich das File geteilt habe mit jemandem“). Dieselbe Regel wie am Server (server/src/privat.js, dort
/// die ganze Beschreibung) und im Helfer (claude-fragen/privat.mjs): Privat ist ein grauer Strich, außer Claudes Tinte
/// und Strichen, die der Server "offen" nennt (Graues von Gästen im Browser und anderen Konten, etwa Walter).
///
/// Der Server gibt private Striche nur dem Hauptkonto. Die App sorgt für zwei Dinge:
/// - Offenes Grau bleibt offen. Der Server schickt es mit "offen":true; die App merkt sich das im Strich selbst, als Deckkraft
///   254/255 seiner Farbe (sieht aus wie 1; PencilKit speichert sie mit, auch im Original pk und beim Verschieben mit dem
///   Lasso, und sie übersteht auch 8 Bit je Kanal). Lädt sie ihn wieder hoch (verschoben, nach einer Seitenänderung),
///   steht "offen":true wieder dabei. Sonst würde Walters Graues in Mathias' App beim nächsten Hochladen zu Mathias'
///   privatem und verschwände bei Walter. Prüfen im Simulator: notizbuch://debug/privat (nur Debug-Builds).
/// - Exporte aus Mathias' App (Seite als PDF oder Bild, alles als PDF) lassen das Private weg, wie der Link im Browser.
///   „Send to Claude / ChatGPT“ behält es (das ist für ihn selbst).
enum PrivateInk {
    /// Deckkraft, an der die App offenes Grau erkennt (gerundet 0,996; die Leiste und der Browser schreiben 1)
    static let openAlpha: CGFloat = 254 / 255

    /// Grau: ohne Farbstich (größter minus kleinster Anteil höchstens 0,06) und mittelhell (Mittel 0,35 bis 0,85).
    /// Schwarz der Leiste (0,1) und alle Buntfarben liegen weit draußen; das Grau der Leiste (0,66) mitten drin
    static func isGray(_ r: Double, _ g: Double, _ b: Double) -> Bool {
        guard r.isFinite, g.isFinite, b.isFinite else { return false }
        let hi = max(r, g, b), lo = min(r, g, b), mean = (r + g + b) / 3
        return hi - lo <= 0.06 && mean >= 0.35 && mean <= 0.85
    }

    /// Ein Strich, wie er zum Server geht oder von dort kommt (offen auch an der Deckkraft, wie am Server: Eine ältere
    /// App auf einem anderen Gerät schickt das Feld nicht, die Deckkraft aber schon)
    static func isPrivate(_ w: WireStroke) -> Bool {
        guard w.by != ClaudeInk.author, w.offen != true, w.c.count >= 3 else { return false }
        return isGray(w.c[0], w.c[1], w.c[2]) && !(w.c.count >= 4 && isOpenAlpha(w.c[3]))
    }

    /// Farbe eines Strichs in sRGB wie in `StrokeCodec.wire` (helle Darstellung; PencilKit kehrt Farben im Dunkelmodus um)
    static func components(_ ink: PKInk) -> (r: Double, g: Double, b: Double, a: Double) {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 1
        ink.color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
            .getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return (Double(red), Double(green), Double(blue), Double(alpha))
    }

    /// Trägt die Deckkraft das Zeichen für offen? (Spielraum für Rundung auf drei Stellen und 8 Bit je Kanal)
    static func isOpenAlpha(_ a: Double) -> Bool { a >= 0.99 && a < 0.9985 }

    /// Ein Strich der Zeichnung: grau, nicht Claudes und nicht als offen gemerkt
    static func isPrivate(_ stroke: PKStroke) -> Bool {
        if ClaudeInk.isClaude(stroke) { return false }
        let c = components(stroke.ink)
        return isGray(c.r, c.g, c.b) && !isOpenAlpha(c.a)
    }

    /// Ein grauer Strich, den der Server offen nennt, mit dem Zeichen dafür; nil, wenn nichts zu ändern ist (nicht grau,
    /// Claudes Tinte, schon gemerkt). Die ID ändert sich nicht (sie hängt an Tintenart und Punkten, nicht an der Farbe)
    static func markedOpen(_ stroke: PKStroke) -> PKStroke? {
        guard isPrivate(stroke) else { return nil }
        var s = stroke
        s.ink = PKInk(stroke.ink.inkType, color: stroke.ink.color.withAlphaComponent(openAlpha))
        return s
    }

    /// Sagt das JSON eines Strichs vom Server "offen":true? (schnell, ohne zu dekodieren; für Striche, die schon da sind)
    static func saysOpen(_ data: String) -> Bool {
        data.contains("\"offen\":true") || data.contains("\"offen\": true")
    }
}

#if DEBUG
extension PrivateInk {
    /// notizbuch://debug/privat (Protokoll „Privat-Test: …“): die Regel, das Zeichen für offen (angekommen, gespeichert und
    /// geladen, verschoben, im Maßstab der Leinwand, hochgeladen, auf einem anderen Gerät), apply für Striche, die schon da
    /// sind, und der Export ohne Privates. Nur auf dem Hauptthread (StrokeIDCache)
    static func selfTest() -> String {
        var checks: [(String, Bool)] = []
        func check(_ name: String, _ ok: Bool) { checks.append((name, ok)) }
        func json(_ w: WireStroke) -> String {
            (try? JSONEncoder().encode(w)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        }
        func wire(_ s: String) -> WireStroke? { try? JSONDecoder().decode(WireStroke.self, from: Data(s.utf8)) }
        let points = (0...10).map { j -> [Double] in [100 + Double(j) * 8, 300, Double(j) * 0.01, 0.8, 0.8, 1, 1, 0, 1.571] }
        let pen = PKInk.InkType.pen.rawValue, grayC = [0.66, 0.66, 0.68, 1.0]
        var openWire = WireStroke(ink: pen, c: grayC, p: points)
        openWire.offen = true
        let plain = WireStroke(ink: pen, c: grayC, p: points)
        var claude = WireStroke(ink: pen, c: grayC, p: points)
        claude.by = ClaudeInk.author
        let black = WireStroke(ink: pen, c: [0.1, 0.1, 0.11, 1], p: points)
        check("Regel: Grau privat, offen/Claude/Schwarz nicht",
              isPrivate(plain) && !isPrivate(openWire) && !isPrivate(claude) && !isPrivate(black))
        check("Regel: altes Grau 0,52 und Grau der Leiste grau, Schwarz nicht",
              isGray(0.52, 0.52, 0.54) && isGray(0.66, 0.66, 0.68) && !isGray(0.1, 0.1, 0.11))
        // Von einer älteren App auf einem anderen Gerät hochgeladen: ohne "offen", aber mit der Deckkraft 254/255 (0,996)
        let older = WireStroke(ink: pen, c: [0.66, 0.66, 0.68, 0.996], p: points)
        check("ältere App: Deckkraft 0,996 ohne offen gilt als offen (JSON und Strich)",
              !isPrivate(older) && StrokeCodec.decode(json(older)).map { !isPrivate($0) } == true)
        let paletteGray = components(PKInk(.pen, color: Palette.gray))
        check("Grau der Leiste ist privat", isGray(paletteGray.r, paletteGray.g, paletteGray.b) && !isOpenAlpha(paletteGray.a))
        guard let o = StrokeCodec.decode(json(openWire)), let p = StrokeCodec.decode(json(plain)),
              let c = StrokeCodec.decode(json(claude)), let b = StrokeCodec.decode(json(black)) else {
            return "Dekodieren gescheitert"
        }
        check("angekommen (Punkte): offen gemerkt", !isPrivate(o) && isOpenAlpha(components(o.ink).a))
        check("angekommen (Punkte): Grau privat, Claude und Schwarz nicht", isPrivate(p) && !isPrivate(c) && !isPrivate(b))
        check("ID hängt nicht am Zeichen", StrokeCodec.digest(o) == StrokeCodec.digest(p))
        let loaded = DebugMeasure.roundTrip(PKDrawing(strokes: [o, p])).strokes
        guard loaded.count == 2 else { return "nach dem Laden \(loaded.count) Striche" }
        let a = components(loaded[0].ink).a
        check(String(format: "gespeichert und geladen: offen bleibt (Deckkraft %.6f)", a), !isPrivate(loaded[0]))
        check("gespeichert und geladen: privat bleibt", isPrivate(loaded[1]))
        var moved = loaded[0]
        moved.transform = moved.transform.concatenating(CGAffineTransform(translationX: 30, y: 40))
        check("verschoben: offen bleibt", !isPrivate(moved))
        let scaled = PKDrawing(strokes: [moved]).transformed(using: CGAffineTransform(scaleX: 1.3, y: 1.3)).strokes
        check("im Maßstab der Leinwand: offen bleibt", scaled.count == 1 && !isPrivate(scaled[0]))
        let up = StrokeCodec.data(moved), upPlain = StrokeCodec.data(loaded[1])
        check("hochgeladen: offen im JSON", up.contains("\"offen\":true"))
        check("hochgeladen: privates ohne offen", !upPlain.contains("\"offen\""))
        check("anderes Gerät (pk): offen", StrokeCodec.decode(up).map { !isPrivate($0) } == true)
        var bare = wire(up)
        bare?.offen = nil
        check("anderes Gerät, pk ohne offen: offen (Zeichen im Original)",
              bare.flatMap { StrokeCodec.decode(json($0)) }.map { !isPrivate($0) } == true)
        var walter = wire(upPlain)
        walter?.offen = true
        check("pk ohne Zeichen, Server sagt offen: gemerkt",
              walter.flatMap { StrokeCodec.decode(json($0)) }.map { !isPrivate($0) } == true)
        // Schon da, der Server nennt ihn jetzt offen (einmal nach dem Update)
        var aliases: [String: String] = [:]
        var rekeyed = false
        var changes = RemoteChanges()
        changes.added = [(id: StrokeCodec.digest(p), data: json(openWire))]
        let applied = StrokeCodec.apply(changes, to: PKDrawing(strokes: [p, b]), aliases: &aliases, rekeyed: &rekeyed)
        let after = applied?.drawing.strokes ?? []
        check("apply: vorhandener Strich wird offen gemerkt, nichts dazu",
              after.count == 2 && !isPrivate(after[0]) && StrokeCodec.digest(after[0]) == StrokeCodec.digest(p))
        if let drawing = applied?.drawing {
            check("apply: ein zweites Mal nichts zu tun",
                  StrokeCodec.apply(changes, to: drawing, aliases: &aliases, rekeyed: &rekeyed) == nil)
        }
        // Export ohne Privates
        let export = PageExport(frames: [CGRect(x: 0, y: 0, width: 768, height: 1086)], pdf: nil,
                                ink: PKDrawing(strokes: [o, p, c, b]))
        let kept = export.withoutPrivateInk().ink.strokes
        check("Export: ohne privates Grau, offenes/Claudes/Schwarz bleiben", kept.count == 3 && !kept.contains { isPrivate($0) })
        let failed = checks.filter { !$0.1 }.map { $0.0 }
        return "\(checks.count - failed.count) von \(checks.count) ok"
            + (failed.isEmpty ? "" : ", FEHLER: " + failed.joined(separator: "; "))
            + " | " + checks.map { ($0.1 ? "ok " : "FEHLER ") + $0.0 }.joined(separator: " | ")
    }
}
#endif

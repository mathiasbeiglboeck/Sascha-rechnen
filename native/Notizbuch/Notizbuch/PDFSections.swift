import CoreGraphics

/// Ein Eintrag der Seitenübersicht: eine ganze Seite oder (LaTeX-Modus) ein A4-Abschnitt einer langen Seite
struct OverviewEntry: Equatable {
    /// Seite im Dokument (ab 0)
    let page: Int
    /// Ausschnitt in Seitenpunkten relativ zur Seite (wie bei `PageExport.drawRegion`); nil = die ganze Seite
    let region: CGRect?
    /// Beschriftung unter dem Bild: Seitenzahl oder „p. n“
    let label: String

    var isSection: Bool { region != nil }
}

/// A4-Abschnitte langer LaTeX-Seiten: Der Helfer (claude-fragen/latex.mjs) setzt an jeden Anfang einer A4-Seite ab der
/// zweiten eine benannte Sprungmarke „nbS<n>“, an dieselbe Stelle wie die gestrichelte Linie mit „p. n“.
enum PDFSections {
    struct Start: Equatable {
        /// Seite im PDF (ab 1)
        let page: Int
        /// A4-Seitennummer
        let number: Int
        /// PDF-Punkte ab der Oberkante der cropBox
        let top: CGFloat
    }

    /// PDF-Punkte über der Sprungmarke, ab denen ein Abschnitt gezeigt wird (Linie samt Beschriftung „p. n“)
    static let labelHeight: CGFloat = 16

    /// Vom Helfer gesetztes PDF (LaTeX-Modus): Es trägt die Sprungmarke „nbTeX“ (seit 30.11.) oder A4-Marken „nbS<n>“.
    /// Dann gibt es im Lasso-Menü „LaTeX ändern lassen“ (CL, CL+)
    static func isLaTeX(_ doc: CGPDFDocument) -> Bool {
        helperDests(in: doc).contains { $0.name == "nbTeX" || $0.name.hasPrefix("nbS") }
    }

    /// Benannte Sprungmarken des Dokuments, deren Name mit „nb“ beginnt (die des Helfers)
    private static func helperDests(in doc: CGPDFDocument) -> [(name: String, value: CGPDFObjectRef)] {
        guard let catalog = doc.catalog else { return [] }
        var found: [(name: String, value: CGPDFObjectRef)] = []
        func take(_ key: String, _ value: CGPDFObjectRef) {
            if key.hasPrefix("nb") { found.append((key, value)) }
        }
        // Neuere PDFs: Namensbaum /Names /Dests
        var names: CGPDFDictionaryRef?
        var tree: CGPDFDictionaryRef?
        if CGPDFDictionaryGetDictionary(catalog, "Names", &names), let names,
           CGPDFDictionaryGetDictionary(names, "Dests", &tree), let tree {
            walk(tree, depth: 0, take)
        }
        // Ältere PDFs: Wörterbuch /Dests im Katalog
        var old: CGPDFDictionaryRef?
        if CGPDFDictionaryGetDictionary(catalog, "Dests", &old), let old {
            CGPDFDictionaryApplyBlock(old, { key, value, _ in
                take(String(cString: key), value)
                return true
            }, nil)
        }
        return found
    }

    /// Alle Sprungmarken „nbS<n>“ des Dokuments
    static func starts(in doc: CGPDFDocument) -> [Start] {
        let found: [(number: Int, dest: CGPDFObjectRef)] = helperDests(in: doc).compactMap { entry in
            guard entry.name.hasPrefix("nbS"), let n = Int(entry.name.dropFirst(3)), n > 0 else { return nil }
            return (n, entry.value)
        }
        guard !found.isEmpty else { return [] }

        // Seite der Sprungmarke: Verweis auf das Seitenwörterbuch, mit den Seiten des Dokuments verglichen
        // (Schlüssel: die Adresse; CGPDFDictionaryRef ist je nach SDK ein OpaquePointer oder ein eigener Typ)
        func address(_ dict: CGPDFDictionaryRef) -> UnsafeRawPointer { unsafeBitCast(dict, to: UnsafeRawPointer.self) }
        var pageOf: [UnsafeRawPointer: Int] = [:]
        for i in 1...max(doc.numberOfPages, 1) {
            if let dict = doc.page(at: i)?.dictionary { pageOf[address(dict)] = i }
        }
        var out: [Start] = []
        for (number, value) in found {
            guard let array = destArray(value), CGPDFArrayGetCount(array) >= 4 else { continue }
            var pageDict: CGPDFDictionaryRef?
            var page = doc.numberOfPages == 1 ? 1 : 0
            if CGPDFArrayGetDictionary(array, 0, &pageDict), let pageDict, let i = pageOf[address(pageDict)] { page = i }
            var kind: UnsafePointer<CChar>?
            guard page > 0, CGPDFArrayGetName(array, 1, &kind), let kind, String(cString: kind) == "XYZ",
                  let pdfPage = doc.page(at: page) else { continue }
            var top: CGPDFReal = 0
            guard CGPDFArrayGetNumber(array, 3, &top) else { continue }
            let box = pdfPage.getBoxRect(.cropBox)
            out.append(Start(page: page, number: number, top: box.maxY - CGFloat(top)))
        }
        return out.sorted { ($0.page, $0.top) < ($1.page, $1.top) }
    }

    /// Einträge der Übersicht: Seiten mit Sprungmarken werden in ihre A4-Abschnitte zerlegt, alle anderen bleiben ganz
    static func entries(frames: [CGRect], pdf: CGPDFDocument?) -> [OverviewEntry] {
        let whole = frames.indices.map { OverviewEntry(page: $0, region: nil, label: "\($0 + 1)") }
        guard let pdf else { return whole }
        let all = starts(in: pdf)
        guard !all.isEmpty else { return whole }
        var out: [OverviewEntry] = []
        for (i, frame) in frames.enumerated() {
            let here = all.filter { $0.page == i + 1 }
            guard !here.isEmpty, let page = pdf.page(at: i + 1), abs(page.rotationAngle) % 180 == 0 else {
                out.append(whole[i])
                continue
            }
            let box = page.getBoxRect(.cropBox)
            guard box.width > 0 else {
                out.append(whole[i])
                continue
            }
            let s = frame.width / box.width
            // Grenzen in Seitenpunkten: oben, jede Sprungmarke, unten; zu dicht beieinander zählt nicht
            var cuts: [(y: CGFloat, number: Int)] = [(0, (here.first?.number ?? 2) - 1)]
            for start in here {
                // Die Beschriftung „p. n“ steht bis 12 Punkte über der Linie: Der Abschnitt beginnt etwas darüber
                let y = min(max((start.top - labelHeight) * s, 0), frame.height)
                if y - cuts[cuts.count - 1].y >= 20 {
                    cuts.append((y, start.number))
                } else if cuts.count == 1 {
                    // Marke ganz oben (hohe Seite ab der zweiten im gestapelten A4-PDF): Der erste Abschnitt ist schon
                    // A4-Seite n, nicht n − 1
                    cuts[0].number = start.number
                }
            }
            for (k, cut) in cuts.enumerated() {
                let end = k + 1 < cuts.count ? cuts[k + 1].y : frame.height
                guard end - cut.y >= 1 else { continue }
                out.append(OverviewEntry(page: i, region: CGRect(x: 0, y: cut.y, width: frame.width, height: end - cut.y),
                                         label: "p. \(max(cut.number, 1))"))
            }
        }
        return out
    }

    /// Ein Knoten des Namensbaums: /Names [Schlüssel Wert …] oder /Kids [Knoten …]
    private static func walk(_ node: CGPDFDictionaryRef, depth: Int, _ take: (String, CGPDFObjectRef) -> Void) {
        guard depth < 12 else { return }
        var names: CGPDFArrayRef?
        if CGPDFDictionaryGetArray(node, "Names", &names), let names {
            let count = CGPDFArrayGetCount(names)
            var i = 0
            while i + 1 < count {
                var key: CGPDFStringRef?
                var value: CGPDFObjectRef?
                if CGPDFArrayGetString(names, i, &key), let key, let text = CGPDFStringCopyTextString(key) as String?,
                   CGPDFArrayGetObject(names, i + 1, &value), let value {
                    take(text, value)
                }
                i += 2
            }
        }
        var kids: CGPDFArrayRef?
        if CGPDFDictionaryGetArray(node, "Kids", &kids), let kids {
            for i in 0..<CGPDFArrayGetCount(kids) {
                var kid: CGPDFDictionaryRef?
                if CGPDFArrayGetDictionary(kids, i, &kid), let kid { walk(kid, depth: depth + 1, take) }
            }
        }
    }

    /// Ziel als Feld [Seite /XYZ links oben Zoom], direkt oder als Wörterbuch mit /D
    private static func destArray(_ value: CGPDFObjectRef) -> CGPDFArrayRef? {
        var array: CGPDFArrayRef?
        if CGPDFObjectGetValue(value, .array, &array), let array { return array }
        var dict: CGPDFDictionaryRef?
        if CGPDFObjectGetValue(value, .dictionary, &dict), let dict,
           CGPDFDictionaryGetArray(dict, "D", &array), let array { return array }
        return nil
    }
}

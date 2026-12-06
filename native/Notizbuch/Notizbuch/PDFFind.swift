import PDFKit
import UIKit

// Suchen im gedruckten Text eines PDFs (Wunsch 5.12.): Lupe in der Leiste, Treffer hellorange unter der Tinte, der aktuelle
// kräftiger orange mit Rahmen, vor und zurück. Wie in der Web-Ansicht (server/src/viewer.html): Der Text wird erst gelesen, wenn
// die Suche aufgeht, ab der sichtbaren Seite, im Hintergrund (PDFKit), und ist mit dem Schließen wieder weg. Gesucht
// wird ohne Groß/klein und Akzente, ß = ss, Ligaturen aufgelöst, auch über einen Trennstrich am Zeilenende hinweg.
// Handschrift wird nicht durchsucht.

/// Ein Treffer: die Seite (ab 0) und seine Flächen in Seitenpunkten dieser Seite (von ihrer oberen linken Ecke), eine
/// je Zeile (ein am Zeilenende getrenntes Wort hat zwei)
struct FindHit: Sendable {
    let page: Int
    let rects: [CGRect]
    var top: CGFloat { rects.map(\.minY).min() ?? 0 }
    var bounds: CGRect { rects.reduce(CGRect.null) { $0.union($1) } }
}

/// Was eine Seite beim Suchen ergab
struct FindPageResult: Sendable {
    let page: Int
    let hits: [FindHit]
    /// Steht auf der Seite überhaupt Text (sonst etwa ein Scan)?
    let hasText: Bool
}

/// Stand der Suche fürs Feld: „3 of 12“, „No results“ …, und ob es Treffer zum Springen gibt
struct FindStatus: Equatable {
    var text = ""
    var canStep = false
}

/// Falten von Text und Suchbegriff, wie in der Web-Ansicht (fold, findPattern in viewer.html)
enum FindText {
    /// ASCII: Großbuchstaben klein, Zeilenende "\n", andere Steuerzeichen Leerzeichen, der Gravis fällt weg (so setzen
    /// ältere LaTeX-Schriften Akzente als eigene Zeichen). nil: Zeichen fällt weg
    static func foldASCII(_ a: UInt8) -> unichar? {
        switch a {
        case 10, 13: return 10
        case 0..<32: return 32
        case 65...90: return unichar(a) + 32
        case 96: return nil
        default: return unichar(a)
        }
    }

    /// Ein Zeichen außerhalb von ASCII: Leerraum gibt " " bzw. "\n"; weiches Trennzeichen und Akzente allein fallen weg;
    /// Anführungszeichen und Striche werden vereinheitlicht; sonst zerlegt (NFKD, so auch Ligaturen wie ﬁ), ohne
    /// Akzente, klein, ß → ss
    static func fold(_ ch: Character) -> [unichar] {
        if ch.isNewline { return [10] }
        if ch.isWhitespace { return [32] }
        let scalars = ch.unicodeScalars
        if scalars.count == 1, let v = scalars.first?.value {
            switch v {
            case 0x00AD, 0x00A8, 0x00AF, 0x00B4, 0x00B8, 0x02C6...0x02DD: return []
            case 0x2018...0x201B, 0x2032, 0x2035, 0x2039, 0x203A: return [39]
            case 0x201C...0x201F, 0x2033, 0x2036, 0x00AB, 0x00BB: return [34]
            case 0x2010...0x2015, 0x2212: return [45]
            default: break
            }
        }
        var kept = String.UnicodeScalarView()
        for u in String(ch).decomposedStringWithCompatibilityMapping.unicodeScalars {
            switch u.properties.generalCategory {
            case .nonspacingMark, .spacingMark, .enclosingMark, .format: continue
            default: kept.append(u)
            }
        }
        return Array(String(kept).lowercased().replacingOccurrences(of: "ß", with: "ss").utf16)
    }

    /// Gefalteter Text und zu jeder seiner UTF-16-Stellen die Stelle im Original (Anfang und Ende, UTF-16 wie NSString).
    /// Leerraum am Stück wird ein Zeichen: "\n", wenn ein Zeilenende darin ist, sonst " ". `cache`: schon gefaltete
    /// Zeichen außerhalb von ASCII
    static func folded(_ text: String, cache: inout [Character: [unichar]])
        -> (units: [unichar], starts: [Int32], ends: [Int32], hasText: Bool) {
        var units: [unichar] = [], starts: [Int32] = [], ends: [Int32] = []
        units.reserveCapacity(text.utf16.count)
        starts.reserveCapacity(text.utf16.count)
        ends.reserveCapacity(text.utf16.count)
        var hasText = false
        var at: Int32 = 0
        for ch in text {
            let next = at + Int32(ch.utf16.count)
            func put(_ u: unichar) {
                if u == 32 || u == 10, let last = units.last, last == 32 || last == 10 {
                    if u == 10 { units[units.count - 1] = 10 }
                    ends[ends.count - 1] = next
                    return
                }
                if u != 32 && u != 10 { hasText = true }
                units.append(u)
                starts.append(at)
                ends.append(next)
            }
            if let a = ch.asciiValue {
                if let u = foldASCII(a) { put(u) }
            } else {
                let f: [unichar]
                if let known = cache[ch] { f = known } else { f = fold(ch); cache[ch] = f }
                for u in f { put(u) }
            }
            at = next
        }
        return (units, starts, ends, hasText)
    }

    /// Suchmuster (NSRegularExpression) für den gefalteten Text: die Wörter wie eingegeben, dazwischen beliebiger
    /// Leerraum. In einem Wort darf an jeder Stelle ein Trennstrich mit Zeilenende stehen, nach einem Bindestrich ein
    /// Zeilenende (PDFKit setzt am Zeilenende "\n" oder ein Leerzeichen). nil: nichts zu suchen
    static func pattern(_ query: String) -> String? {
        var cache: [Character: [unichar]] = [:]
        let units = folded(query, cache: &cache).units
        let words = String(utf16CodeUnits: units, count: units.count)
            .split(whereSeparator: { $0 == " " || $0 == "\n" })
        guard !words.isEmpty else { return nil }
        return words.map { word -> String in
            let cs = Array(word)
            var p = ""
            for (i, c) in cs.enumerated() {
                if i > 0 { p += cs[i - 1] == "-" ? "[ \\n]?" : "(?:-[ \\n])?" }
                p += NSRegularExpression.escapedPattern(for: String(c))
            }
            return p
        }.joined(separator: "[ \\n]+")
    }
}

/// Liest den Text eines PDFs mit PDFKit und sucht darin, im Hintergrund. PDFKit ist nicht threadsicher: Alles hier läuft
/// nacheinander in diesem Actor. Jede Seite wird einmal gelesen und bleibt gefaltet im Speicher, bis die Suche schließt
/// (dann gibt es den Actor nicht mehr). Die Flächen der Treffer rechnet er wie die Links um (LinkPreview.viewTransform)
actor PDFTextSearch {
    private struct PageText {
        /// Gefaltet, als NSString: Das Suchen darin geht ohne Umwandeln
        let folded: NSString
        let starts: [Int32]
        let ends: [Int32]
        let hasText: Bool
    }

    private let url: URL
    private var document: PDFDocument?
    private var opened = false
    private var texts: [Int: PageText] = [:]
    private var regex: (pattern: String, value: NSRegularExpression)?
    private var cache: [Character: [unichar]] = [:]

    init(url: URL) { self.url = url }

    private func open() -> PDFDocument? {
        if !opened {
            opened = true
            document = PDFDocument(url: url)
        }
        return document
    }

    /// Sucht `pattern` auf den Seiten `pages` (ab 0, in dieser Reihenfolge), höchstens `limit` Treffer. Ohne Muster wird
    /// nur gelesen. Abgebrochen (neue Eingabe): was bis dahin fertig ist
    func search(_ pattern: String?, pages: [Int], limit: Int) -> [FindPageResult] {
        guard let document = open() else { return [] }
        var regex: NSRegularExpression?
        if let pattern {
            if let known = self.regex, known.pattern == pattern {
                regex = known.value
            } else if let made = try? NSRegularExpression(pattern: pattern) {
                regex = made
                self.regex = (pattern, made)
            }
        }
        var results: [FindPageResult] = []
        var left = limit
        for i in pages {
            if Task.isCancelled { break }
            guard let page = document.page(at: i) else { continue }
            let text = pageText(i, page)
            var hits: [FindHit] = []
            if let regex, left > 0, let ref = page.pageRef {
                let toView = LinkPreview.viewTransform(ref, size: CGSize(width: PageLayout.width,
                                                                         height: PageLayout.height(of: ref)))
                let range = NSRange(location: 0, length: text.folded.length)
                for match in regex.matches(in: text.folded as String, range: range) {
                    guard left > 0 else { break }
                    let a = match.range.location, b = a + match.range.length
                    guard match.range.length > 0, b <= text.starts.count else { continue }
                    let start = Int(text.starts[a]), end = Int(text.ends[b - 1])
                    guard end > start, let selection = page.selection(for: NSRange(location: start, length: end - start))
                    else { continue }
                    var rects: [CGRect] = []
                    for line in selection.selectionsByLine() {
                        let r = line.bounds(for: page)
                        guard !r.isNull, !r.isInfinite, r.width > 0 || r.height > 0 else { continue }
                        rects.append(r.applying(toView).standardized)
                    }
                    if rects.isEmpty {
                        let r = selection.bounds(for: page)
                        if !r.isNull, !r.isInfinite, r.width > 0 || r.height > 0 { rects.append(r.applying(toView).standardized) }
                    }
                    guard !rects.isEmpty else { continue }
                    hits.append(FindHit(page: i, rects: rects))
                    left -= 1
                }
            }
            results.append(FindPageResult(page: i, hits: hits, hasText: text.hasText))
        }
        return results
    }

    private func pageText(_ i: Int, _ page: PDFPage) -> PageText {
        if let known = texts[i] { return known }
        let f = FindText.folded(page.string ?? "", cache: &cache)
        let text = PageText(folded: NSString(characters: f.units, length: f.units.count), starts: f.starts,
                            ends: f.ends, hasText: f.hasText)
        texts[i] = text
        return text
    }
}

/// Die Treffer auf den Seiten: hellorange Flächen, der aktuelle kräftiger orange mit Rahmen, beim Springen ein kurzer Puls.
/// Nur das Orange der Leiste (Palette, Wunsch 6.12.: nur die Farben der Leiste), in drei Stärken. Liegt im
/// Scrollbereich über den Seiten und unter Notizen und Tinte und wird wie die Seiten mitskaliert (Seitenpunkte). Jede
/// Fläche ist eine einfarbige Ebene ohne eigenes Bild, und es gibt sie nur in der Nähe des sichtbaren Bereichs: So
/// kostet auch eine lange Seite mit tausenden Treffern kaum Speicher
final class FindOverlay: UIView {
    static let hitColor = Palette.orange.withAlphaComponent(0.35).cgColor
    static let currentColor = Palette.orange.withAlphaComponent(0.6).cgColor
    static let ringColor = Palette.orange.cgColor
    static let pulseColor = Palette.orange.withAlphaComponent(0.45).cgColor

    /// Alle Treffer (Seitenpunkte, alle Seiten untereinander), nach ihrer Oberkante geordnet, und der aktuelle
    private var hits: [CGRect] = []
    private var current: [CGRect] = []
    /// Sichtbarer Bereich (Seitenpunkte) und der Bereich, für den die Ebenen gerade gelegt sind
    private var visible = CGRect.null
    private var laid = CGRect.null
    private var pool: [CALayer] = []
    private let pulse = CALayer()
    /// Bildschirmpunkte je Seitenpunkt (k mal Zoom): Rahmen und Puls bleiben am Bildschirm gleich dick
    var scale: CGFloat = 1 {
        didSet {
            guard scale != oldValue, scale > 0 else { return }
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            for layer in pool where !layer.isHidden && layer.borderWidth > 0 { layer.borderWidth = 2 / scale }
            CATransaction.commit()
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
        isOpaque = false
        pulse.borderColor = Self.pulseColor
        pulse.opacity = 0
        pulse.zPosition = 2
        layer.addSublayer(pulse)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    /// Wie viele Flächen gerade liegen (für Tests)
    var shownCount: Int { pool.filter { !$0.isHidden }.count }

    func set(hits: [CGRect], current: [CGRect], pulse animate: Bool) {
        self.hits = hits.sorted { $0.minY < $1.minY }
        self.current = current
        laid = .null
        layoutHits()
        if animate { pulseCurrent() }
    }

    func clear() {
        hits = []
        current = []
        laid = .null
        layoutHits()
        pulse.removeAllAnimations()
        pulse.opacity = 0
    }

    /// Die Ansicht hat sich bewegt (Seitenpunkte). Neu gelegt wird erst, wenn sie den gelegten Bereich verlässt
    func visibleChanged(_ rect: CGRect) {
        visible = rect
        guard !rect.isNull, laid.isNull || !laid.contains(rect) else { return }
        layoutHits()
    }

    private func layoutHits() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        var used = 0
        func place(_ r: CGRect, isCurrent: Bool) {
            if used == pool.count {
                let l = CALayer()
                layer.insertSublayer(l, below: pulse)
                pool.append(l)
            }
            let l = pool[used]
            used += 1
            l.isHidden = false
            l.frame = r.insetBy(dx: -1, dy: -0.5)
            l.cornerRadius = 1.5
            l.backgroundColor = isCurrent ? Self.currentColor : Self.hitColor
            l.borderColor = Self.ringColor
            l.borderWidth = isCurrent ? 2 / max(scale, 0.01) : 0
            l.zPosition = isCurrent ? 1 : 0
        }
        if !visible.isNull {
            // Eine Bildschirmhöhe darüber und darunter: Beim Scrollen wird selten neu gelegt
            let area = visible.insetBy(dx: -visible.width / 2, dy: -visible.height)
            laid = area
            // Nach Oberkante geordnet: ab der ersten Fläche, die in den Bereich reichen kann (binäre Suche)
            var lo = 0, hi = hits.count
            let from = area.minY - 200
            while lo < hi {
                let mid = (lo + hi) / 2
                if hits[mid].minY < from { lo = mid + 1 } else { hi = mid }
            }
            for r in hits[lo...] {
                if r.minY > area.maxY { break }
                if r.intersects(area) { place(r, isCurrent: false) }
            }
        }
        // Der aktuelle immer, auch weit weg: Er wird gleich angesprungen
        for r in current { place(r, isCurrent: true) }
        for l in pool[used...] where !l.isHidden { l.isHidden = true }
        // Viele Ebenen aus einer früheren Suche nicht ewig behalten
        if pool.count > used + 400 {
            for l in pool[(used + 200)...] { l.removeFromSuperlayer() }
            pool.removeLast(pool.count - used - 200)
        }
    }

    /// Kurzer Puls um den aktuellen Treffer: Ein Rand wächst von außen auf ihn zu und verblasst
    private func pulseCurrent() {
        let box = current.reduce(CGRect.null) { $0.union($1) }
        guard !box.isNull, scale > 0 else { return }
        let d = 14 / scale
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        pulse.removeAllAnimations()
        pulse.frame = box.insetBy(dx: -1, dy: -0.5)
        pulse.cornerRadius = 3 / scale
        pulse.borderWidth = 0
        pulse.opacity = 0
        CATransaction.commit()
        let size = CABasicAnimation(keyPath: "bounds.size")
        size.fromValue = NSValue(cgSize: CGSize(width: pulse.bounds.width + 2 * d, height: pulse.bounds.height + 2 * d))
        size.toValue = NSValue(cgSize: pulse.bounds.size)
        let width = CABasicAnimation(keyPath: "borderWidth")
        width.fromValue = d
        width.toValue = 0
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0
        let group = CAAnimationGroup()
        group.animations = [size, width, fade]
        group.duration = 0.45
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        pulse.add(group, forKey: "pulse")
    }
}

/// Stand der Suche einer Leinwand: Eingabe, gelesene Seiten, Treffer, der aktuelle. Die Leinwand gibt Lage und
/// Bewegung (anchor, onReveal), die Leiste zeigt den Stand (onStatus)
@MainActor
final class PDFFinder {
    /// Höchstens so viele Treffer (wie in der Web-Ansicht)
    static let limit = 5000

    let overlay = FindOverlay()
    var onStatus: (FindStatus) -> Void = { _ in }
    /// Den aktuellen Treffer zeigen: seine Fläche in Seitenpunkten (alle Seiten untereinander)
    var onReveal: (CGRect) -> Void = { _ in }
    /// Wo die Ansicht oben steht: Seite (ab 0) und Höhe auf ihr in Seitenpunkten. Dort wird zuerst gesucht, und der
    /// erste Treffer danach ist der aktuelle
    var anchor: () -> (page: Int, y: CGFloat) = { (0, 0) }
    /// Die Tastatur kam, ging oder änderte sich (auch beim Schließen der Suche): `keyboardFrame` ist neu
    var onKeyboard: () -> Void = {}
    private(set) var isOpen = false
    /// Wo die Tastatur steht (Bildschirmkoordinaten), solange sie zu sehen ist
    private(set) var keyboardFrame: CGRect?

    private var source: PDFTextSearch?
    private var pageCount = 0
    private var frames: [CGRect] = []
    private var text = ""
    private var pattern: String?
    /// Ob für `pattern` schon gesucht wird oder wurde
    private var started = false
    /// Treffer je durchsuchter Seite (auch leer); fehlt eine Seite, ist sie für dieses Muster noch nicht durchsucht
    private var byPage: [Int: [FindHit]] = [:]
    private var current: (page: Int, index: Int)?
    private var order: [Int] = []
    private var anchorAt: (page: Int, y: CGFloat) = (0, 0)
    private var reading = false
    private var full = false
    private var readPages = Set<Int>()
    private var textPages = Set<Int>()
    private var revealPick = true
    private var task: Task<Void, Never>?
    private var pending: DispatchWorkItem?
    private var generation = 0
    private var observers: [NSObjectProtocol] = []
    /// Für Tests: Beginn der laufenden Suche und wie lange die letzte fertige brauchte (Lesen samt Suchen)
    private var runStarted: CFTimeInterval = 0
    private var lastRunMs: Int?

    init() {
        overlay.layer.anchorPoint = .zero
        overlay.isHidden = true
    }

    func open(url: URL, pageCount: Int, frames: [CGRect], text: String) {
        guard !isOpen else { return }
        isOpen = true
        self.text = text
        source = PDFTextSearch(url: url)
        self.pageCount = pageCount
        self.frames = frames
        overlay.isHidden = false
        observeKeyboard()
        run(reveal: true, force: true)
    }

    func close() {
        guard isOpen else { return }
        isOpen = false
        generation += 1
        task?.cancel()
        task = nil
        pending?.cancel()
        pending = nil
        source = nil
        byPage = [:]
        current = nil
        pattern = nil
        started = false
        reading = false
        full = false
        readPages = []
        textPages = []
        overlay.clear()
        overlay.isHidden = true
        for o in observers { NotificationCenter.default.removeObserver(o) }
        observers = []
        keyboardFrame = nil
        onKeyboard()
        report()
    }

    /// Neue Eingabe: Nach einer kurzen Pause (oder gleich) wird gesucht
    func setText(_ value: String, immediately: Bool = false) {
        text = value
        guard isOpen else { return }
        pending?.cancel()
        pending = nil
        if immediately {
            run(reveal: true)
            return
        }
        let work = DispatchWorkItem { [weak self] in
            self?.pending = nil
            self?.run(reveal: true)
        }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: work)
    }

    /// Neues PDF (andere Seiten, neu gesetztes LaTeX, ein anderes Gerät): Text neu lesen und neu suchen, ohne die
    /// Ansicht zu bewegen
    func documentChanged(url: URL, pageCount: Int, frames: [CGRect]) {
        guard isOpen else { return }
        source = PDFTextSearch(url: url)
        self.pageCount = pageCount
        self.frames = frames
        readPages = []
        textPages = []
        run(reveal: false, force: true)
    }

    /// Seiten anders angeordnet (gleiches PDF): Flächen neu legen
    func layoutChanged(_ frames: [CGRect]) {
        guard frames != self.frames else { return }
        self.frames = frames
        if isOpen { redraw(pulse: false) }
    }

    /// Enter im Feld: Wartet noch eine Eingabe, gilt sie sofort; sonst den aktuellen Treffer noch einmal zeigen (wie
    /// Safari am iPad: weiter geht es mit den Pfeilen)
    func submit() {
        guard isOpen else { return }
        if pending != nil {
            pending?.cancel()
            pending = nil
            run(reveal: true)
            return
        }
        guard let r = currentBounds else { return }
        redraw(pulse: true)
        onReveal(r)
    }

    /// Zum nächsten (1) oder vorigen (-1) Treffer, am Ende wieder von vorn. Wartet noch eine Eingabe, gilt erst sie
    func step(_ dir: Int) {
        guard isOpen else { return }
        if pending != nil {
            pending?.cancel()
            pending = nil
            run(reveal: true)
            return
        }
        let pages = byPage.keys.sorted().filter { !(byPage[$0]?.isEmpty ?? true) }
        guard let first = pages.first, let last = pages.last else { return }
        let next: (page: Int, index: Int)
        if let c = current, let hits = byPage[c.page] {
            if dir > 0 {
                if c.index + 1 < hits.count { next = (c.page, c.index + 1) } else { next = (pages.first { $0 > c.page } ?? first, 0) }
            } else if c.index > 0 {
                next = (c.page, c.index - 1)
            } else {
                let p = pages.last { $0 < c.page } ?? last
                next = (p, (byPage[p]?.count ?? 1) - 1)
            }
        } else {
            next = dir > 0 ? (first, 0) : (last, (byPage[last]?.count ?? 1) - 1)
        }
        current = next
        redraw(pulse: true)
        if let r = currentBounds { onReveal(r) }
        report()
    }

    private func run(reveal: Bool, force: Bool = false) {
        let newPattern = FindText.pattern(text)
        if !force, started, newPattern == pattern { return }
        task?.cancel()
        generation += 1
        let gen = generation
        pattern = newPattern
        started = true
        current = nil
        full = false
        revealPick = reveal
        runStarted = CACurrentMediaTime()
        anchorAt = anchor()
        let n = pageCount, a = min(max(anchorAt.page, 0), max(n - 1, 0))
        order = n > 0 ? Array(a..<n) + Array(0..<a) : []
        reading = !order.isEmpty
        // Die alten Flächen bleiben, bis die erste Seite durchsucht ist (meist ein paar Millisekunden): kein Flackern
        byPage = [:]
        if newPattern == nil { redraw(pulse: false) }
        report()
        guard let source, !order.isEmpty else {
            reading = false
            report()
            return
        }
        let order = self.order
        task = Task { [weak self] in
            var found: [Int: [FindHit]] = [:]
            var i = 0, total = 0, batch = 1
            while i < order.count {
                let pages = Array(order[i..<min(i + batch, order.count)])
                i += pages.count
                batch = 8
                let results = await source.search(newPattern, pages: pages, limit: PDFFinder.limit - total)
                guard !Task.isCancelled, let self, self.generation == gen else { return }
                for r in results {
                    self.readPages.insert(r.page)
                    if r.hasText { self.textPages.insert(r.page) }
                    if newPattern != nil {
                        found[r.page] = r.hits
                        total += r.hits.count
                    }
                }
                let done = i >= order.count || total >= PDFFinder.limit
                self.update(found, done: done, full: total >= PDFFinder.limit)
                if done { break }
            }
            if let self, self.generation == gen { self.task = nil }
        }
    }

    private func update(_ found: [Int: [FindHit]], done: Bool, full: Bool) {
        if pattern != nil { byPage = found }
        reading = !done
        if done { lastRunMs = Int((CACurrentMediaTime() - runStarted) * 1000) }
        self.full = full
        var reveal = false
        if current == nil, pattern != nil, let pick = pickCurrent(done: done) {
            current = pick
            reveal = revealPick
        }
        redraw(pulse: reveal)
        if reveal, let r = currentBounds { onReveal(r) }
        report()
    }

    /// Der erste Treffer ab der Stelle, an der die Ansicht oben stand (in Leserichtung, am Ende wieder von vorn). Erst
    /// entschieden, wenn alle Seiten davor durchsucht sind
    private func pickCurrent(done: Bool) -> (page: Int, index: Int)? {
        for (n, p) in order.enumerated() {
            guard let hits = byPage[p] else {
                return done ? firstHit() : nil
            }
            if n == 0 {
                if let i = hits.firstIndex(where: { $0.top >= anchorAt.y - 4 }) { return (p, i) }
            } else if !hits.isEmpty {
                return (p, 0)
            }
        }
        // Danach nichts mehr: der erste Treffer auf der Seite oben, über der Stelle
        if let p = order.first, let hits = byPage[p], !hits.isEmpty { return (p, 0) }
        return nil
    }

    private func firstHit() -> (page: Int, index: Int)? {
        guard let p = byPage.keys.sorted().first(where: { !(byPage[$0]?.isEmpty ?? true) }) else { return nil }
        return (page: p, index: 0)
    }

    private var total: Int { byPage.values.reduce(0) { $0 + $1.count } }

    private func position(of c: (page: Int, index: Int)) -> Int {
        byPage.reduce(0) { $0 + ($1.key < c.page ? $1.value.count : 0) } + c.index
    }

    private func globalRects(_ hit: FindHit) -> [CGRect] {
        guard frames.indices.contains(hit.page) else { return [] }
        let o = frames[hit.page].origin
        return hit.rects.map { $0.offsetBy(dx: o.x, dy: o.y) }
    }

    private var currentHit: FindHit? {
        guard let c = current, let hits = byPage[c.page], hits.indices.contains(c.index) else { return nil }
        return hits[c.index]
    }

    /// Die Flächen des aktuellen Treffers, eine je Zeile, Seitenpunkte (alle Seiten untereinander)
    var currentRects: [CGRect] { currentHit.map(globalRects) ?? [] }

    /// Fläche des aktuellen Treffers, Seitenpunkte (alle Seiten untereinander)
    var currentBounds: CGRect? {
        guard let hit = currentHit else { return nil }
        let r = globalRects(hit).reduce(CGRect.null) { $0.union($1) }
        return r.isNull ? nil : r
    }

    private func redraw(pulse: Bool) {
        var rects: [CGRect] = []
        let cur = currentHit
        for (p, hits) in byPage {
            for (i, hit) in hits.enumerated() where !(cur != nil && current?.page == p && current?.index == i) {
                rects += globalRects(hit)
            }
        }
        overlay.set(hits: rects, current: cur.map(globalRects) ?? [], pulse: pulse)
    }

    private var statusText: String {
        let n = total, more = reading || full ? "+" : ""
        if !isOpen { return "" }
        if !reading, pageCount > 0, readPages.count >= pageCount, textPages.isEmpty { return "No text in this PDF" }
        if pattern == nil { return "" }
        if n > 0, let c = current { return "\(position(of: c) + 1) of \(n)\(more)" }
        if n > 0 { return "\(n)\(more) found" }
        return reading ? "Searching …" : "No results"
    }

    private func report() {
        onStatus(FindStatus(text: statusText, canStep: total > 0))
    }

    private func observeKeyboard() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil,
                                            queue: .main) { [weak self] note in
            let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
            MainActor.assumeIsolated {
                guard let self else { return }
                self.keyboardFrame = frame
                self.onKeyboard()
            }
        })
        observers.append(center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil,
                                            queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.keyboardFrame = nil
                self.onKeyboard()
            }
        })
    }

    /// Für Tests im Simulator: der Stand in einer Zeile, mit dem aktuellen Treffer (Seite, Fläche auf ihr)
    func debugState() -> String {
        var s = "\(isOpen ? "offen" : "zu"), Text „\(text)“, Stand „\(statusText)“, \(total) Treffer, "
            + "\(readPages.count)/\(pageCount) Seiten gelesen (\(textPages.count) mit Text), \(overlay.shownCount) Flächen"
            + (lastRunMs.map { ", zuletzt fertig nach \($0) ms" } ?? "")
        if let c = current, let hit = currentHit {
            let r = hit.bounds
            s += ", aktuell Seite \(c.page) Nr. \(c.index) bei x \(Int(r.minX))…\(Int(r.maxX)) y \(Int(r.minY))…\(Int(r.maxY))"
                + " (\(hit.rects.count) Zeilen)"
        }
        return s
    }

    /// Für Tests: alle Treffer einer Seite (Flächen auf ihr, gerundet)
    func debugHits(page: Int) -> String {
        (byPage[page] ?? []).map { hit in
            hit.rects.map { "[\(Int($0.minX)),\(Int($0.minY)),\(Int($0.maxX)),\(Int($0.maxY))]" }.joined()
        }.joined(separator: " ")
    }
}

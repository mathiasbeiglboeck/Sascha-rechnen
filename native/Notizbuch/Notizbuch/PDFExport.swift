import PencilKit
import UIKit

/// Erstellt PDFs und Bilder von Seiten abseits des Hauptthreads.
/// Jede Seite wird einzeln gezeichnet und gleich wieder freigegeben, die Tinte nur dort gerastert,
/// wo auf der Seite wirklich etwas steht. So bleibt auch ein 100-seitiges Skriptum im Speicher klein.
struct PageExport: @unchecked Sendable {
    let frames: [CGRect]
    let pdf: CGPDFDocument?
    let ink: PKDrawing
    /// Striche je Seite, einmal vorsortiert (siehe `indexed()`); sonst wird je Seite die ganze Zeichnung durchsucht
    private var byPage: [[PKStroke]]?
    /// Notizen von „Claude schreiben lassen“ je Seite (NotesOverlay.forExport), unter der Tinte wie in der App
    var notes: [Int: [Note]] = [:]

    /// Eine Notiz auf einer Seite: gesetzter Text und Rahmen, Lage relativ zur Seite
    struct Note: @unchecked Sendable {
        let text: (CGRect, NoteTypesetter.Typeset)?
        let box: CGRect?
        let color: CGColor
    }

    init(frames: [CGRect], pdf: CGPDFDocument?, ink: PKDrawing, notes: [Int: [Note]] = [:]) {
        self.frames = frames
        self.pdf = pdf
        self.ink = ink
        self.notes = notes
    }

    /// Dieselbe Momentaufnahme ohne Mathias' privates Grau (PrivateInk): Was er als PDF oder Bild weitergibt, sehen andere,
    /// und die sehen sein Grau auch sonst nicht (Link im Browser, geteilte Ordner)
    func withoutPrivateInk() -> PageExport {
        let kept = ink.strokes.filter { !PrivateInk.isPrivate($0) }
        guard kept.count < ink.strokes.count else { return self }
        let copy = PageExport(frames: frames, pdf: pdf, ink: PKDrawing(strokes: kept), notes: notes)
        return byPage == nil ? copy : copy.indexed()
    }

    /// Dieselbe Momentaufnahme mit den Strichen nach Seiten sortiert: Die Übersicht fragt jede Seite einzeln
    /// ab, und ein Skriptum mit 100 Seiten und 10 000 Strichen soll dafür nicht 100-mal alles durchsuchen.
    func indexed() -> PageExport {
        var copy = self
        var pages = Array(repeating: [PKStroke](), count: frames.count)
        if !frames.isEmpty {
            let layout = PageLayout(frames: frames, gap: PageLayout.gap)
            for stroke in ink.strokes {
                let b = stroke.renderBounds
                guard !b.isNull, !b.isEmpty else { continue }
                // Erste Seite, die der Strich berühren kann, dann so weit, wie er reicht
                var i = max(layout.page(at: b.minY) - 1, 0)
                while i < frames.count, frames[i].minY <= b.maxY {
                    if frames[i].intersects(b) { pages[i].append(stroke) }
                    i += 1
                }
            }
        }
        copy.byPage = pages
        return copy
    }

    /// Striche einer Seite (ein Strich über eine Seitengrenze hinweg gehört zu beiden)
    private func strokes(on i: Int) -> [PKStroke] {
        if let byPage, byPage.indices.contains(i) { return byPage[i] }
        let frame = frames[i]
        return ink.strokes.filter { $0.renderBounds.intersects(frame) }
    }

    /// Steht auf Seite `i` Tinte?
    func hasInk(page i: Int) -> Bool { !strokes(on: i).isEmpty }

    /// Zeichnet Seite `i` (Hintergrund und Tinte) in Seitenpunkten ab (0, 0)
    func drawPage(_ i: Int, in ctx: CGContext, inkScale: CGFloat) {
        let frame = frames[i]
        let rect = CGRect(origin: .zero, size: frame.size)
        ctx.setFillColor(UIColor.white.cgColor)
        ctx.fill(rect)
        if let page = pdf?.page(at: i + 1) {
            PageView.drawPDF(page, in: ctx, size: frame.size)
        } else {
            PageView.drawGrid(in: ctx, rect: rect, lineWidth: 0.5)
        }
        drawNotes(i, in: ctx)
        let own = strokes(on: i)
        guard !own.isEmpty else { return }
        // Nur den Bereich mit Tinte rastern, nicht die ganze Seite
        let area = own.reduce(CGRect.null) { $0.union($1.renderBounds) }.intersection(frame).integral
        guard !area.isEmpty else { return }
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
            let image = PKDrawing(strokes: own).image(from: area, scale: Self.safeScale(inkScale, for: area))
            image.draw(in: area.offsetBy(dx: -frame.minX, dy: -frame.minY))
        }
    }

    /// Zeichnet nur den Ausschnitt `region` von Seite `i` (Seitenpunkte relativ zur Seite, wie bei `drawPage`):
    /// Hintergrund und die Tinte, die ihn berührt. Außerhalb bleibt der Kontext, wie er ist
    func drawRegion(_ i: Int, region: CGRect, in ctx: CGContext, inkScale: CGFloat) {
        let frame = frames[i]
        ctx.saveGState()
        ctx.clip(to: region)
        ctx.setFillColor(UIColor.white.cgColor)
        ctx.fill(region)
        if let page = pdf?.page(at: i + 1) {
            PageView.drawPDF(page, in: ctx, size: frame.size)
        } else {
            PageView.drawGrid(in: ctx, rect: region, lineWidth: 0.5)
        }
        drawNotes(i, in: ctx)
        let area = region.offsetBy(dx: frame.minX, dy: frame.minY)
        let own = strokes(on: i).filter { $0.renderBounds.intersects(area) }
        if !own.isEmpty {
            UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
                PKDrawing(strokes: own).image(from: area, scale: Self.safeScale(inkScale, for: area)).draw(in: region)
            }
        }
        ctx.restoreGState()
    }

    /// PencilKit rastert über Metal: Eine Textur über 8192 Pixel (Simulator; Geräte 16384) bringt die App zum Absturz.
    /// Lange LaTeX-Seiten erreichen das, daher den Maßstab so begrenzen, dass das Bild darunter bleibt
    static func safeScale(_ scale: CGFloat, for area: CGRect) -> CGFloat {
        min(scale, 8000 / max(area.height, 1), 8000 / max(area.width, 1))
    }

    /// Die Notizen von Claude auf Seite `i` (Seitenpunkte ab der Ecke der Seite)
    private func drawNotes(_ i: Int, in ctx: CGContext) {
        guard let list = notes[i], !list.isEmpty else { return }
        for note in list {
            if let (rect, typeset) = note.text { typeset.draw(in: ctx, rect: rect) }
            if let box = note.box {
                ctx.saveGState()
                ctx.setStrokeColor(note.color.copy(alpha: 0.85) ?? note.color)
                ctx.setLineWidth(NotePlacement.boxLine)
                ctx.addPath(UIBezierPath(roundedRect: box, cornerRadius: 4).cgPath)
                ctx.strokePath()
                ctx.restoreGState()
            }
        }
    }

    /// Breite der Seite im PDF: Notizbuchseiten als A4, PDF-Seiten in Originalgröße
    private func outputWidth(_ i: Int) -> CGFloat {
        guard let page = pdf?.page(at: i + 1) else { return 595.28 }
        let box = page.getBoxRect(.cropBox)
        return abs(page.rotationAngle) % 180 == 90 ? box.height : box.width
    }

    /// Schreibt die Seiten als PDF direkt in eine Datei, Seite für Seite
    func writePDF(pages: [Int], to url: URL, inkScale: CGFloat) throws {
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 595.28, height: 841.89))
        try renderer.writePDF(to: url) { c in
            for i in pages {
                autoreleasepool {
                    let frame = frames[i]
                    let s = outputWidth(i) / frame.width
                    c.beginPage(withBounds: CGRect(x: 0, y: 0, width: frame.width * s, height: frame.height * s), pageInfo: [:])
                    c.cgContext.scaleBy(x: s, y: s)
                    drawPage(i, in: c.cgContext, inkScale: inkScale)
                }
            }
        }
    }

    func pngData(page i: Int) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        return UIGraphicsImageRenderer(size: frames[i].size, format: format).pngData { c in
            drawPage(i, in: c.cgContext, inkScale: 2)
        }
    }

    /// Kennzahl der Tinte auf einer Seite (oder nur im Ausschnitt `region`, Seitenpunkte relativ zur Seite): ändert
    /// sich, wenn dort ein Strich dazukommt, wegfällt oder sich bewegt
    func inkFingerprint(page i: Int, region: CGRect? = nil) -> Int {
        var h = Hasher()
        let area = region.map { $0.offsetBy(dx: frames[i].minX, dy: frames[i].minY) }
        for s in strokes(on: i) {
            let b = s.renderBounds
            if let area, !b.intersects(area) { continue }
            for v in [b.minX, b.minY, b.maxX, b.maxY] { h.combine(Int((v * 4).rounded())) }
            h.combine(s.path.count)
        }
        return h.finalize()
    }

    /// Kennzahl der Notizen auf einer Seite (Lage, Text gesetzt oder nicht und welcher, Rahmen): ändert sich, wenn eine
    /// dazukommt, wegfällt, rückt oder ihr Text gesetzt ist
    func notesFingerprint(page i: Int) -> Int {
        var h = Hasher()
        for n in notes[i] ?? [] {
            if let (r, t) = n.text {
                for v in [r.minX, r.minY, r.width, r.height] { h.combine(Int((v * 4).rounded())) }
                h.combine(ObjectIdentifier(t.page))
            } else {
                h.combine(-1)
            }
            if let b = n.box {
                for v in [b.minX, b.minY, b.width, b.height] { h.combine(Int((v * 4).rounded())) }
            } else {
                h.combine(-2)
            }
        }
        return h.finalize()
    }

    /// Kleines Vorschaubild einer Seite, `pixelWidth` Pixel breit
    func thumbnail(page i: Int, pixelWidth: CGFloat) -> UIImage {
        let frame = frames[i]
        // Eine lange Seite ohne A4-Abschnitte wird ein schmaler Streifen: höchstens 4096 Pixel hoch
        let s = min(pixelWidth / frame.width, 4096 / max(frame.height, 1))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let size = CGSize(width: max((frame.width * s).rounded(), 1), height: max((frame.height * s).rounded(), 1))
        return UIGraphicsImageRenderer(size: size, format: format).image { c in
            c.cgContext.scaleBy(x: s, y: s)
            drawPage(i, in: c.cgContext, inkScale: s)
        }
    }

    /// Vorschaubild eines Ausschnitts von Seite `i` (Seitenpunkte relativ zur Seite), `pixelWidth` Pixel breit
    func thumbnail(page i: Int, region: CGRect, pixelWidth: CGFloat) -> UIImage {
        let s = pixelWidth / max(region.width, 1)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let size = CGSize(width: pixelWidth.rounded(), height: max((region.height * s).rounded(), 1))
        return UIGraphicsImageRenderer(size: size, format: format).image { c in
            c.cgContext.scaleBy(x: s, y: s)
            c.cgContext.translateBy(x: -region.minX, y: -region.minY)
            drawRegion(i, region: region, in: c.cgContext, inkScale: s)
        }
    }

    /// Im Hintergrund ausführen, damit die App nicht einfriert
    static func run<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
        try await Task.detached(priority: .userInitiated) { try work() }.value
    }
}

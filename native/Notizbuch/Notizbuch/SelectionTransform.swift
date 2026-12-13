import UIKit
import UIKit.UIGestureRecognizerSubclass
import PencilKit
import ObjectiveC

// MARK: - Zwei Finger auf einer Lasso-Auswahl

/// Zwei Finger auf einer Lasso-Auswahl vergrößern, verkleinern und drehen sie (Wunsch 13.12.: „wenn man etwas markiert
/// hat, wäre es schön, wenn man das im Lasso eingeschlossene mit 2 Fingern verkleinern, vergrößern und drehen
/// könnte“). Die Auswahl folgt den Fingern wie ein Foto: ihr Abstand ist die Größe, ihr Winkel die Drehung, ihre Mitte
/// der Ort (Similarity).
///
/// Beginnt, sobald der zweite Finger aufsetzt und `grabs` sagt, dass die beiden die Auswahl fassen (CanvasController:
/// Lasso, PencilKit hat eine Auswahl, die Mitte der Finger liegt auf oder nahe bei ihr). Sonst scheitert sie, und die
/// Seite scrollt und zoomt wie immer; ebenso, wenn der erste Finger schon losgezogen ist (dann scrollt die Seite) oder
/// ein Handballen aufliegt. Einmal begonnen, hält sie Scrollen, Zoomen und PencilKits eigene Gesten an der Auswahl auf
/// und meldet jede Bewegung (changed). Hebt einer der beiden Finger ab, endet sie (ended); bricht das System die
/// Berührung ab, bricht auch sie ab (cancelled). Weitere Finger zählen nicht
final class SelectionPinchGesture: UIGestureRecognizer {
    /// Fassen zwei Finger bei `a` und `b` (Koordinaten von `space`) die Auswahl? Setzt CanvasController
    var grabs: ((CGPoint, CGPoint) -> Bool)?
    /// In deren Koordinaten stehen `start` und `current` (die Seiten: Zoom und Scrollen ändern dort nichts)
    weak var space: UIView?
    /// PencilKits Zeichnen (auch das Lasso des Pencils): hält diese Geste nie auf
    weak var drawing: UIGestureRecognizer?
    /// Wo die beiden Finger beim Beginn lagen, und wo sie jetzt sind
    private(set) var start: (CGPoint, CGPoint) = (.zero, .zero)
    private(set) var current: (CGPoint, CGPoint) = (.zero, .zero)
    private var fingers: [UITouch] = []
    /// Wo der erste Finger aufsetzte (Koordinaten der Ansicht der Geste): Zieht er weiter als `slop`, bevor der zweite
    /// kommt, scrollt die Seite, und die Geste scheitert
    private var firstDown = CGPoint.zero

    static let slop: CGFloat = 12
    /// Größer ist eher ein aufliegender Handballen als ein Finger (Punkte)
    static let maxRadius: CGFloat = 30

    private func location(_ touch: UITouch) -> CGPoint { touch.location(in: space ?? view) }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard state == .possible else {
            // Läuft sie schon, zählen weitere Finger nicht
            for touch in touches where !fingers.contains(touch) { ignore(touch, for: event) }
            return
        }
        for touch in touches {
            guard fingers.count < 2, touch.majorRadius <= Self.maxRadius else {
                state = .failed
                return
            }
            fingers.append(touch)
            if fingers.count == 1 { firstDown = touch.location(in: view) }
        }
        guard fingers.count == 2 else { return }
        let a = location(fingers[0]), b = location(fingers[1])
        guard grabs?(a, b) == true else {
            state = .failed
            return
        }
        start = (a, b)
        current = (a, b)
        state = .began
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        switch state {
        case .possible:
            guard fingers.count == 1, let first = fingers.first, touches.contains(first) else { return }
            let p = first.location(in: view)
            if hypot(p.x - firstDown.x, p.y - firstDown.y) > Self.slop { state = .failed }
        case .began, .changed:
            guard fingers.count == 2, touches.contains(where: { fingers.contains($0) }) else { return }
            current = (location(fingers[0]), location(fingers[1]))
            state = .changed
        default:
            break
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        let mine = touches.filter { fingers.contains($0) }
        guard !mine.isEmpty else { return }
        switch state {
        case .began, .changed:
            state = .ended
        case .possible:
            fingers.removeAll { mine.contains($0) }
            if fingers.isEmpty { state = .failed }
        default:
            break
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        guard touches.contains(where: { fingers.contains($0) }) else { return }
        switch state {
        case .began, .changed: state = .cancelled
        case .possible: state = .failed
        default: break
        }
    }

    override func reset() {
        super.reset()
        fingers = []
    }

    /// Einmal begonnen, scheitern Scrollen und Zoomen der Seite und PencilKits Gesten an der Auswahl (etwa ihr
    /// Verschieben mit einem Finger), nie aber sein Zeichnen und das Schweben des Pencils. Die übrigen Gesten der App
    /// entscheiden selbst
    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool {
        if preventedGestureRecognizer === drawing || preventedGestureRecognizer is UIHoverGestureRecognizer { return false }
        if preventedGestureRecognizer is UIPanGestureRecognizer || preventedGestureRecognizer is UIPinchGestureRecognizer {
            return true
        }
        let name = NSStringFromClass(type(of: preventedGestureRecognizer))
        return (name.hasPrefix("PK") || name.hasPrefix("_PK")) && !name.contains("Hover")
    }

    /// Was schon begann (Scrollen, PencilKits Verschieben der Auswahl mit einem Finger), hält sie nicht auf: Bis der
    /// zweite Finger kommt, entscheidet `slop`, danach räumt CanvasController PencilKits Gesten weg
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool {
        if preventingGestureRecognizer is UIPanGestureRecognizer || preventingGestureRecognizer is UIPinchGestureRecognizer {
            return false
        }
        let name = NSStringFromClass(type(of: preventingGestureRecognizer))
        return !(name.hasPrefix("PK") || name.hasPrefix("_PK"))
    }
}

// MARK: - Drehstreckung aus zwei Fingern

enum Similarity {
    /// Unter diesem Winkel bleibt die Auswahl gerade (Bogenmaß, 4°): Wer nur vergrößert, dreht sonst immer ein wenig mit
    static let snapAngle: CGFloat = 4 * .pi / 180
    /// So nahe bei 1 bleibt die Größe (4 %): Wer nur dreht oder verschiebt, streckt sonst ein wenig
    static let snapScale: CGFloat = 0.04
    static let minScale: CGFloat = 0.1
    static let maxScale: CGFloat = 10

    /// Die Abbildung, die zwei Finger von `start` nach `now` beschreiben, als Drehstreckung mit Verschiebung. Komplex
    /// geschrieben z ↦ q·z + t mit q = (b₁ − a₁)/(b₀ − a₀): |q| ist die Streckung, arg q die Drehung, und t bringt die
    /// Mitte der Finger mit ihnen mit (t = m₁ − q·m₀). `snap`: kleine Drehungen auf 0, Streckungen nahe 1 auf 1 (siehe
    /// oben). Gleiche Koordinaten rein wie raus
    static func transform(from start: (CGPoint, CGPoint), to now: (CGPoint, CGPoint), snap: Bool = true)
        -> CGAffineTransform {
        let v = CGPoint(x: start.1.x - start.0.x, y: start.1.y - start.0.y)
        let w = CGPoint(x: now.1.x - now.0.x, y: now.1.y - now.0.y)
        let m0 = CGPoint(x: (start.0.x + start.1.x) / 2, y: (start.0.y + start.1.y) / 2)
        let m1 = CGPoint(x: (now.0.x + now.1.x) / 2, y: (now.0.y + now.1.y) / 2)
        let lv = hypot(v.x, v.y), lw = hypot(w.x, w.y)
        guard lv > 0.001, lw > 0.001 else { return CGAffineTransform(translationX: m1.x - m0.x, y: m1.y - m0.y) }
        var scale = lw / lv
        var angle = atan2(w.y, w.x) - atan2(v.y, v.x)
        if angle > .pi { angle -= 2 * .pi }
        if angle <= -.pi { angle += 2 * .pi }
        if snap {
            if abs(angle) < snapAngle { angle = 0 }
            if abs(scale - 1) < snapScale { scale = 1 }
        }
        scale = min(max(scale, minScale), maxScale)
        let qr = scale * cos(angle), qi = scale * sin(angle)
        return CGAffineTransform(a: qr, b: qi, c: -qi, d: qr,
                                 tx: m1.x - (qr * m0.x - qi * m0.y), ty: m1.y - (qi * m0.x + qr * m0.y))
    }

    /// Dieselbe Abbildung, beschrieben um `center` herum: wie UIView.transform, das um die Mitte der Ansicht wirkt.
    /// Aus x ↦ A·x + t wird x ↦ c + A·(x − c) + (A·c + t − c)
    static func about(_ t: CGAffineTransform, center c: CGPoint) -> CGAffineTransform {
        let image = c.applying(t)
        return CGAffineTransform(a: t.a, b: t.b, c: t.c, d: t.d, tx: image.x - c.x, ty: image.y - c.y)
    }

    /// Die affine Abbildung hinter einer Umrechnung von Punkten (etwa convert zwischen zwei Ansichten)
    static func affine(_ map: (CGPoint) -> CGPoint) -> CGAffineTransform {
        let o = map(.zero), x = map(CGPoint(x: 1000, y: 0)), y = map(CGPoint(x: 0, y: 1000))
        return CGAffineTransform(a: (x.x - o.x) / 1000, b: (x.y - o.y) / 1000,
                                 c: (y.x - o.x) / 1000, d: (y.y - o.y) / 1000, tx: o.x, ty: o.y)
    }

    /// Kurz fürs Protokoll: Streckung, Drehung in Grad, Verschiebung
    static func describe(_ t: CGAffineTransform) -> String {
        let scale = hypot(t.a, t.b), angle = atan2(t.b, t.a) * 180 / .pi
        let skew = abs(t.a - t.d) + abs(t.b + t.c)
        return String(format: "×%.3f %.1f° (%.1f, %.1f)%@ [%.3f %.3f %.3f %.3f]", Double(scale), Double(angle),
                      Double(t.tx), Double(t.ty), skew > 0.01 ? " schief" : "",
                      Double(t.a), Double(t.b), Double(t.c), Double(t.d))
    }

    /// Stimmen zwei Abbildungen überein (Matrix bis `linear`, Verschiebung bis `shift` Punkte)?
    static func close(_ s: CGAffineTransform, _ t: CGAffineTransform, linear: CGFloat = 0.02, shift: CGFloat = 2) -> Bool {
        abs(s.a - t.a) < linear && abs(s.b - t.b) < linear && abs(s.c - t.c) < linear && abs(s.d - t.d) < linear
            && abs(s.tx - t.tx) < shift && abs(s.ty - t.ty) < shift
    }
}

// MARK: - PencilKits Auswahl verformen

/// PencilKits Lasso-Auswahl, wie sie sich verformen lässt. PencilKit kann das intern (beim Verschieben einer Auswahl
/// mit dem Finger oder Pencil bewegt es sie mit einer affinen Abbildung und legt die Striche dann so ab), bietet es aber
/// nicht öffentlich an. Gefunden mit debug/pkdump (13.12., iOS 27): die Ansicht der Auswahl (PKSelectionView) mit
/// transformBegan, transformChanged: (CGAffineTransform), transformEnded, transformCancelled, und PencilKits innere
/// Fläche (PKTiledView) mit transformingSelectionBegan, …Changed:, …Ended, …Cancelled. Welcher der beiden Wege die
/// Auswahl wirklich verformt (`Route`) und in welchen Koordinaten PencilKit die Abbildung meint (`Convention`), prüft
/// debug/lassoxform im Simulator (test/lasso-zoom/rc-runde.md).
///
/// Ergebnis 13.12. (iOS 27, Zoom 1 und 2, alle acht Wahlen): Nur `tiled` mit `drawing` stimmt. PKTiledView
/// transformingSelectionChanged: nimmt die Abbildung in Leinwandpunkten der Zeichnung um deren Ursprung, stellt die
/// Ansicht der Auswahl passend dazu, und …Ended legt die Striche genau so ab (PKTransformStrokesCommand, mit
/// Rückgängig). Der Weg `view` lässt die Ansicht der Auswahl auf Größe 0 schrumpfen. Danach hat die Auswahl aber keine
/// passende Markierung mehr; was die App dann tut, sagt `Glow`.
///
/// Fehlt eine dieser Methoden oder hat sie eine andere Form (anderes iPadOS), gibt es keine Auswahl zum Verformen
/// (`find` liefert nil): Dann zoomen zwei Finger die Seite wie bisher
final class PencilKitSelection {
    /// Wessen Methoden die Auswahl verformen: die Ansicht der Auswahl (transform…) oder PencilKits innere Fläche
    /// (transformingSelection…)
    enum Route: String, CaseIterable { case view, tiled }
    /// Wie PencilKit die Abbildung meint, die es bekommt:
    /// - `viewCenter`: in den Koordinaten über der Ansicht der Auswahl, um ihre Mitte herum (wie UIView.transform)
    /// - `viewOrigin`: in denselben Koordinaten, um deren Ursprung
    /// - `drawing`: in den Koordinaten der Zeichnung (PKDrawing), um deren Ursprung
    /// - `drawingCenter`: in den Koordinaten der Zeichnung, um die Mitte der Auswahl
    enum Convention: String, CaseIterable { case viewCenter, viewOrigin, drawing, drawingCenter }

    /// Was die App nimmt (siehe oben: nur diese Wahl stimmt). Im Debug-Build ändert debug/lassoxform?use=… beides (für
    /// Versuche im Simulator)
    static let standardRoute = Route.tiled
    static let standardConvention = Convention.drawing
    #if DEBUG
    static let routeKey = "debugSelectionRoute"
    static let conventionKey = "debugSelectionConvention"
    #endif
    static var route: Route {
        #if DEBUG
        if let raw = UserDefaults.standard.string(forKey: routeKey), let value = Route(rawValue: raw) { return value }
        #endif
        return standardRoute
    }
    static var convention: Convention {
        #if DEBUG
        if let raw = UserDefaults.standard.string(forKey: conventionKey), let value = Convention(rawValue: raw) {
            return value
        }
        #endif
        return standardConvention
    }

    /// Was nach dem Verformen mit der Auswahl geschieht. PKTiledView transformingSelectionBegan lässt PencilKit den Schein
    /// der Auswahl verstecken (PKSelectionView _dragWillBegin → PKSelectionGlowRenderer _didBeginDraggingSelection), und
    /// …Ended zeigt ihn nicht wieder; auch wenn man ihn wieder zeigt, hätte er die Form vom Auswählen (er bewegt sich nur
    /// mit dem Rahmen der Auswahl mit, Runde 2 am 13.12.). Die Auswahl bliebe also unsichtbar. Varianten:
    /// - `deselect` (Vorgabe): danach die Auswahl beenden (keine Markierung, keine Auswahl); für eine weitere Änderung
    ///   wählt man neu aus
    /// - `reselect`: die Auswahl leeren und dieselben Striche wieder auswählen (PKCanvasView selectedStrokeIDs). Wirkt
    ///   nicht (Runde 3, 13.12.): selectedStrokeIDs nennt auch nach dem Ablegen die alten IDs, und Setzen erzeugt keine
    ///   sichtbare Auswahl; danach ist sie weg
    /// - `end`: _didEndDraggingSelection an den Schein-Renderern; zeigt nichts (der Renderer an der Auswahl-Ansicht ist
    ///   derselbe wie der von PKSelectionInteraction)
    /// - `off`: nichts (die Auswahl bleibt, unsichtbar; zwei Finger können weitermachen)
    /// Hinweis für später (Runde 3): PencilKits eigenes Rückgängig baut Schein und Griffe für die Striche von jetzt
    /// richtig neu auf; diesen Weg nachzumachen könnte eine passende Markierung bringen.
    /// Ein Paket kann die Wahl in seiner Info.plist festlegen (BNSelectionGlow), im Debug-Build auch
    /// debug/lassoxform?glow=…
    enum Glow: String, CaseIterable { case reselect, deselect, end, off }
    static var standardGlow: Glow {
        if let raw = Bundle.main.object(forInfoDictionaryKey: "BNSelectionGlow") as? String, let value = Glow(rawValue: raw) {
            return value
        }
        return .deselect
    }
    #if DEBUG
    static let glowKey = "debugSelectionGlow"
    #endif
    static var glow: Glow {
        #if DEBUG
        if let raw = UserDefaults.standard.string(forKey: glowKey), let value = Glow(rawValue: raw) { return value }
        #endif
        return standardGlow
    }

    let canvas: PKCanvasView
    /// PencilKits innere Fläche und die Ansicht der Auswahl
    let tiled: UIView
    let view: UIView
    let route: Route
    let convention: Convention
    /// Ansicht der Seiten (Seitenpunkte) und Leinwandpunkte der Zeichnung je Seitenpunkt
    private weak var pages: UIView?
    private let k: CGFloat
    private let calls: (began: Selector, changed: Selector, ended: Selector, cancelled: Selector)
    /// Beim Beginn: von der Zeichnung in die Koordinaten über der Ansicht der Auswahl, und ihre Mitte dort und in der
    /// Zeichnung
    private(set) var toView = CGAffineTransform.identity
    private var centerView = CGPoint.zero
    private var centerDrawing = CGPoint.zero
    private(set) var running = false
    /// Welche Striche PencilKit beim Beginn ausgewählt hatte (ihre IDs): Ändern sie sich nach dem Ende, hat PencilKit die
    /// verformten Striche abgelegt
    private var idsAtBegin: NSObject?
    /// Zählt jeden Beginn: Was nach einem Ende noch aussteht (neu auswählen, beenden), entfällt, sobald wieder verformt wird
    private static var generation = 0
    private var myGeneration = 0
    /// Fürs Protokoll: was nach dem Ende noch geschah (setzt CanvasController)
    var report: ((String) -> Void)?

    private init(canvas: PKCanvasView, tiled: UIView, view: UIView, route: Route, convention: Convention, pages: UIView,
                 k: CGFloat, calls: (began: Selector, changed: Selector, ended: Selector, cancelled: Selector)) {
        self.canvas = canvas
        self.tiled = tiled
        self.view = view
        self.route = route
        self.convention = convention
        self.pages = pages
        self.k = k
        self.calls = calls
    }

    /// Die Auswahl, die PencilKit gerade zeigt, wenn sie sich auf diesem Weg verformen lässt (sonst nil). `pages`: die
    /// Ansicht der Seiten (Seitenpunkte), `k`: Leinwandpunkte der Zeichnung je Seitenpunkt
    static func find(in canvas: PKCanvasView, pages: UIView, k: CGFloat, route: Route? = nil,
                     convention: Convention? = nil) -> PencilKitSelection? {
        guard k > 0, let tiled = tiledView(in: canvas), let view = selectionView(in: tiled),
              view.window != nil, !view.isHidden, view.alpha > 0.01, view.bounds.width >= 1, view.bounds.height >= 1,
              hasSelection(tiled) != false
        else { return nil }
        let route = route ?? Self.route
        let target: AnyObject = route == .view ? view : tiled
        let names = route == .view
            ? ("transformBegan", "transformChanged:", "transformEnded", "transformCancelled")
            : ("transformingSelectionBegan", "transformingSelectionChanged:", "transformingSelectionEnded",
               "transformingSelectionCancelled")
        guard let began = voidMethod(target, names.0), let changed = transformMethod(target, names.1),
              let ended = voidMethod(target, names.2), let cancelled = voidMethod(target, names.3)
        else { return nil }
        return PencilKitSelection(canvas: canvas, tiled: tiled, view: view, route: route,
                                  convention: convention ?? Self.convention, pages: pages, k: k,
                                  calls: (began, changed, ended, cancelled))
    }

    /// Wo die Auswahl liegt (ihre Ansicht), in den Koordinaten von `space`
    func frame(in space: UIView) -> CGRect { view.convert(view.bounds, to: space) }

    /// Rechteck der Auswahl in Leinwandpunkten der Zeichnung (nil ohne Seiten)
    var frameInDrawing: CGRect? {
        guard let pages else { return nil }
        return frame(in: pages).applying(CGAffineTransform(scaleX: k, y: k))
    }

    /// Beginnt das Verformen; false, wenn es nicht geht (die Auswahl ist weg)
    func begin() -> Bool {
        guard !running, let pages, let superview = view.superview, view.window != nil else { return false }
        // Von der Zeichnung (Leinwandpunkte) über die Seiten in die Koordinaten über der Ansicht der Auswahl
        toView = Similarity.affine { superview.convert(CGPoint(x: $0.x / k, y: $0.y / k), from: pages) }
        centerView = view.center
        centerDrawing = centerView.applying(toView.inverted())
        idsAtBegin = Self.selectedIDs(canvas)
        Self.generation += 1
        myGeneration = Self.generation
        running = true
        Self.call(target, calls.began)
        return true
    }

    /// Die Auswahl, wie die Finger sie jetzt halten: `s` bildet die Zeichnung (Leinwandpunkte) ab, seit dem Beginn
    func change(_ s: CGAffineTransform) {
        guard running, view.window != nil else { return }
        Self.call(target, calls.changed, pencilKitTransform(for: s))
    }

    /// Fertig: PencilKit legt die Striche so ab, wie die Auswahl jetzt steht (mit Rückgängig); was danach mit der Auswahl
    /// geschieht, sagt `Glow`. Liefert fürs Protokoll, was geschah
    @discardableResult
    func end() -> String {
        guard running else { return "" }
        running = false
        return finish(calls.ended)
    }

    /// Abgebrochen: Die Auswahl springt zurück; danach wie bei `end`
    @discardableResult
    func cancel() -> String {
        guard running else { return "" }
        running = false
        return finish(calls.cancelled)
    }

    private func finish(_ call: Selector) -> String {
        let glow = Self.glow
        Self.call(target, call)
        switch glow {
        case .end:
            return "danach end: " + endGlowDrag()
        case .reselect, .deselect:
            whenPlaced { [self] ids, changed in
                if glow == .reselect { reselect(ids, changed: changed) } else { deselect(ids, changed: changed) }
            }
            return "danach \(glow.rawValue), sobald PencilKit die Striche abgelegt hat"
        case .off:
            return "danach off"
        }
    }

    // MARK: Nach dem Ende: die Auswahl neu aufbauen oder beenden

    /// Wartet, bis PencilKit die Striche abgelegt hat (die IDs der Auswahl ändern sich, meist nach 30–50 ms), höchstens
    /// 0,6 s (beim Abbrechen ändern sie sich nicht), und ruft dann `work` mit den IDs von jetzt. Beginnt inzwischen eine
    /// neue Verformung, entfällt es
    private func whenPlaced(_ work: @escaping (NSObject?, Bool) -> Void) {
        let start = idsAtBegin
        func check(_ attempt: Int) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [self] in
                guard Self.generation == myGeneration, !running else {
                    report?("neu auswählen entfällt: es wird wieder verformt"); return
                }
                let ids = Self.selectedIDs(canvas)
                let changed: Bool
                if let ids, let start { changed = !ids.isEqual(start) } else { changed = (ids == nil) != (start == nil) }
                if changed || attempt >= 11 { return work(ids, changed) }
                check(attempt + 1)
            }
        }
        check(0)
    }

    /// Leert die Auswahl und wählt 50 ms später dieselben Striche wieder aus: PencilKit baut die Auswahl mit einer
    /// passenden Markierung neu auf
    private func reselect(_ ids: NSObject?, changed: Bool) {
        let which = changed ? "neue IDs" : "IDs wie beim Beginn"
        guard let ids, let empty = Self.emptyLike(ids) else { report?("neu auswählen: keine Auswahl da"); return }
        let count = Self.count(ids)
        guard count > 0 else { report?("neu auswählen: Auswahl leer"); return }
        Self.setSelectedIDs(canvas, empty)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [self] in
            guard Self.generation == myGeneration, !running else { return }
            Self.setSelectedIDs(canvas, ids)
            report?("neu ausgewählt: \(count) Striche (\(which))")
        }
    }

    /// Beendet die Auswahl (leere Auswahl)
    private func deselect(_ ids: NSObject?, changed: Bool) {
        guard let ids, let empty = Self.emptyLike(ids) else { report?("beenden: keine Auswahl da"); return }
        Self.setSelectedIDs(canvas, empty)
        report?("Auswahl beendet (\(changed ? "nach neuen IDs" : "IDs unverändert"))")
    }

    /// Ruft _didEndDraggingSelection an den Schein-Renderern der Auswahl. Liefert fürs Protokoll, an welchen
    func endGlowDrag() -> String {
        let renderers = Self.glowRenderers(tiled: tiled, canvas: canvas)
        guard !renderers.isEmpty else { return "kein Schein-Renderer gefunden" }
        var called: [String] = []
        for (path, renderer) in renderers {
            guard let sel = Self.voidMethod(renderer, "_didEndDraggingSelection") else {
                called.append(path + " ohne _didEndDraggingSelection")
                continue
            }
            Self.call(renderer, sel)
            called.append(path)
        }
        return "_didEndDraggingSelection an " + called.joined(separator: ", ")
    }

    /// Die IDs der ausgewählten Striche (PKCanvasView selectedStrokeIDs), nil ohne diese Methode
    static func selectedIDs(_ canvas: PKCanvasView) -> NSObject? {
        guard objectGetter(canvas, "selectedStrokeIDs") else { return nil }
        return canvas.value(forKey: "selectedStrokeIDs") as? NSObject
    }

    /// Setzt die ausgewählten Striche (PKCanvasView setSelectedStrokeIDs:)
    static func setSelectedIDs(_ canvas: PKCanvasView, _ ids: NSObject) {
        guard canvas.responds(to: NSSelectorFromString("setSelectedStrokeIDs:")) else { return }
        canvas.setValue(ids, forKey: "selectedStrokeIDs")
    }

    /// Eine leere Sammlung derselben Art (PencilKit liefert eine Menge)
    static func emptyLike(_ ids: NSObject) -> NSObject? {
        if ids is NSSet { return NSSet() }
        if ids is NSArray { return NSArray() }
        if ids is NSOrderedSet { return NSOrderedSet() }
        return nil
    }

    static func count(_ ids: NSObject) -> Int {
        if let set = ids as? NSSet { return set.count }
        if let list = ids as? NSArray { return list.count }
        if let ordered = ids as? NSOrderedSet { return ordered.count }
        return 0
    }

    /// Die Schein-Renderer der Auswahl: was die Ansicht der Auswahl (mit ihren Oberklassen von PencilKit) und
    /// PKSelectionInteraction in Instanzvariablen halten, deren Typ ein Renderer ist (nur diese werden gelesen), und die
    /// ein PKSelectionGlowRenderer oder PKSelectionHighlightRenderer sind; jeder einmal, mit Herkunft fürs Protokoll
    static func glowRenderers(tiled: UIView, canvas: PKCanvasView) -> [(path: String, object: AnyObject)] {
        var owners: [AnyObject] = []
        if let view = selectionView(in: tiled) { owners.append(view) }
        if objectGetter(tiled, "selectionInteraction"),
           let interaction = tiled.value(forKey: "selectionInteraction") as? NSObject {
            owners.append(interaction)
        }
        var seen = Set<ObjectIdentifier>()
        var found: [(path: String, object: AnyObject)] = []
        for owner in owners {
            for (name, value) in ivars(of: owner, typeContaining: "Renderer") {
                let className = NSStringFromClass(type(of: value))
                guard className.contains("SelectionGlowRenderer") || className.contains("SelectionHighlightRenderer"),
                      seen.insert(ObjectIdentifier(value)).inserted else { continue }
                found.append((path: NSStringFromClass(type(of: owner)) + "." + name, object: value))
            }
        }
        return found
    }

    /// Die Instanzvariablen von `object` (über alle Klassen von PencilKit hinauf), deren Typ ein Objekt ist und `part`
    /// im Namen trägt (etwa @"PKSelectionGlowRenderer"), mit ihrem Wert. Andere Variablen liest sie nicht
    static func ivars(of object: AnyObject, typeContaining part: String) -> [(name: String, value: AnyObject)] {
        var result: [(name: String, value: AnyObject)] = []
        var cls: AnyClass? = object_getClass(object)
        while let current = cls {
            let className = NSStringFromClass(current)
            guard className.hasPrefix("PK") || className.hasPrefix("_PK") else { break }
            var count: UInt32 = 0
            if let list = class_copyIvarList(current, &count) {
                for i in 0..<Int(count) {
                    let ivar = list[i]
                    guard let typePointer = ivar_getTypeEncoding(ivar) else { continue }
                    let type = String(cString: typePointer)
                    guard type.hasPrefix("@\""), type.contains(part), let value = object_getIvar(object, ivar) else { continue }
                    let name = ivar_getName(ivar).map { String(cString: $0) } ?? "?"
                    result.append((name: name, value: value as AnyObject))
                }
                free(list)
            }
            cls = class_getSuperclass(current)
        }
        return result
    }

    /// Die Abbildung so, wie PencilKit sie auf diesem Weg erwartet (`convention`)
    func pencilKitTransform(for s: CGAffineTransform) -> CGAffineTransform {
        switch convention {
        case .drawing: return s
        case .drawingCenter: return Similarity.about(s, center: centerDrawing)
        case .viewOrigin: return toView.inverted().concatenating(s).concatenating(toView)
        case .viewCenter:
            return Similarity.about(toView.inverted().concatenating(s).concatenating(toView), center: centerView)
        }
    }

    /// Bricht PencilKits eigene Gesten ab, die gerade an der Auswahl laufen (etwa ihr Verschieben mit dem ersten
    /// Finger), bevor zwei Finger übernehmen: aus- und wieder einschalten. Nicht `keeping` (Zeichnen, die eigene Geste)
    /// und nichts von UIKit selbst (Scrollen, Zoomen: dafür lockScrolling). Liefert ihre Namen fürs Protokoll
    func cancelRunningGestures(keeping: [UIGestureRecognizer]) -> [String] {
        var views: [UIView] = [canvas]
        var queue: [(view: UIView, depth: Int)] = [(tiled, 0)]
        while !queue.isEmpty {
            let next = queue.removeFirst()
            views.append(next.view)
            if next.depth < 4 { queue += next.view.subviews.map { (view: $0, depth: next.depth + 1) } }
        }
        var stopped: [String] = []
        for g in views.flatMap({ $0.gestureRecognizers ?? [] })
        where (g.state == .began || g.state == .changed) && !keeping.contains(where: { $0 === g }) {
            let name = NSStringFromClass(type(of: g))
            guard name.hasPrefix("PK") || name.hasPrefix("_PK") else { continue }
            g.isEnabled = false
            g.isEnabled = true
            stopped.append(name)
        }
        return stopped
    }

    private var target: AnyObject { route == .view ? view : tiled }

    // MARK: Zugang zu PencilKits Innerem

    static func tiledView(in canvas: PKCanvasView) -> UIView? {
        guard let cls = NSClassFromString("PKTiledView") else { return nil }
        return canvas.subviews.first { $0.isKind(of: cls) }
    }

    /// Die Ansicht der Auswahl: PencilKits eigener Verweis, sonst die erste PKSelectionView unter der inneren Fläche
    static func selectionView(in tiled: UIView) -> UIView? {
        guard let cls = NSClassFromString("PKSelectionView") else { return nil }
        if objectGetter(tiled, "selectionView"), let view = tiled.value(forKey: "selectionView") as? UIView,
           view.isKind(of: cls) {
            return view
        }
        var queue: [(view: UIView, depth: Int)] = [(tiled, 0)]
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if next.view.isKind(of: cls) { return next.view }
            if next.depth < 4 { queue += next.view.subviews.map { (view: $0, depth: next.depth + 1) } }
        }
        return nil
    }

    /// PencilKits eigene Angabe, ob es eine Auswahl gibt (nil: kennt es nicht)
    static func hasSelection(_ tiled: UIView) -> Bool? {
        let sel = NSSelectorFromString("_hasSelection")
        guard let cls = object_getClass(tiled), let m = class_getInstanceMethod(cls, sel),
              method_getNumberOfArguments(m) == 2, returnType(m) == "B" else { return nil }
        typealias F = @convention(c) (AnyObject, Selector) -> Bool
        return unsafeBitCast(method_getImplementation(m), to: F.self)(tiled, sel)
    }

    /// Eine Methode ohne Argumente und ohne Rückgabe
    static func voidMethod(_ target: AnyObject, _ name: String) -> Selector? {
        let sel = NSSelectorFromString(name)
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel),
              method_getNumberOfArguments(m) == 2, returnType(m) == "v" else { return nil }
        return sel
    }

    /// Eine Methode mit einer affinen Abbildung als einzigem Argument, ohne Rückgabe
    static func transformMethod(_ target: AnyObject, _ name: String) -> Selector? {
        let sel = NSSelectorFromString(name)
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel),
              method_getNumberOfArguments(m) == 3, returnType(m) == "v",
              argumentType(m, 2) == "{CGAffineTransform=dddddd}" else { return nil }
        return sel
    }

    /// Ein Getter, der ein Objekt liefert (sonst stürzte value(forKey:) ab oder packte etwas anderes ein)
    static func objectGetter(_ target: AnyObject, _ name: String) -> Bool {
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, NSSelectorFromString(name)),
              method_getNumberOfArguments(m) == 2 else { return false }
        return returnType(m) == "@"
    }

    /// Ein Getter, der eine affine Abbildung liefert, und ihr Wert (nil: gibt es nicht)
    static func transformValue(_ target: AnyObject, _ name: String) -> CGAffineTransform? {
        let sel = NSSelectorFromString(name)
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel),
              method_getNumberOfArguments(m) == 2, returnType(m) == "{CGAffineTransform=dddddd}" else { return nil }
        typealias F = @convention(c) (AnyObject, Selector) -> CGAffineTransform
        return unsafeBitCast(method_getImplementation(m), to: F.self)(target, sel)
    }

    /// Ein Getter, der eine ganze Zahl liefert, und ihr Wert (nil: gibt es nicht)
    static func integerValue(_ target: AnyObject, _ name: String) -> Int? {
        let sel = NSSelectorFromString(name)
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel),
              method_getNumberOfArguments(m) == 2 else { return nil }
        typealias Signed = @convention(c) (AnyObject, Selector) -> Int
        typealias Unsigned = @convention(c) (AnyObject, Selector) -> UInt
        typealias Small = @convention(c) (AnyObject, Selector) -> Int32
        let imp = method_getImplementation(m)
        switch returnType(m) {
        case "q", "l": return unsafeBitCast(imp, to: Signed.self)(target, sel)
        case "Q", "L": return Int(truncatingIfNeeded: unsafeBitCast(imp, to: Unsigned.self)(target, sel))
        case "i", "I": return Int(unsafeBitCast(imp, to: Small.self)(target, sel))
        default: return nil
        }
    }

    static func returnType(_ m: Method) -> String {
        let type = method_copyReturnType(m)
        defer { free(type) }
        return String(cString: type)
    }

    static func argumentType(_ m: Method, _ index: UInt32) -> String? {
        guard let type = method_copyArgumentType(m, index) else { return nil }
        defer { free(type) }
        return String(cString: type)
    }

    private static func call(_ target: AnyObject, _ sel: Selector) {
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel) else { return }
        typealias F = @convention(c) (AnyObject, Selector) -> Void
        unsafeBitCast(method_getImplementation(m), to: F.self)(target, sel)
    }

    private static func call(_ target: AnyObject, _ sel: Selector, _ t: CGAffineTransform) {
        guard let cls = object_getClass(target), let m = class_getInstanceMethod(cls, sel) else { return }
        typealias F = @convention(c) (AnyObject, Selector, CGAffineTransform) -> Void
        unsafeBitCast(method_getImplementation(m), to: F.self)(target, sel, t)
    }

    #if DEBUG
    /// Fürs Protokoll: die Auswahl (Ansicht, Art, Zahl der Striche) und ihre Schein-Renderer: wo ihre Ebenen und Griffe
    /// im Fenster liegen und ob sie oder eine Ebene darüber versteckt oder durchsichtig sind
    static func describeGlow(canvas: PKCanvasView) -> String {
        guard let tiled = tiledView(in: canvas) else { return "keine PKTiledView" }
        func address(_ object: AnyObject) -> String { "\(Unmanaged.passUnretained(object).toOpaque())" }
        var parts: [String] = []
        if let ids = selectedIDs(canvas) {
            parts.append("IDs \(count(ids)) (\(String(format: "%lx", UInt(bitPattern: ids.hash) & 0xffffff)))")
        } else {
            parts.append("keine IDs")
        }
        if let view = selectionView(in: tiled) {
            var text = "Auswahl-Ansicht \(address(view)) \(view.frame.integral)"
            if let type = integerValue(view, "selectionType") { text += ", selectionType \(type)" }
            if view.isHidden || view.alpha < 0.01 { text += ", versteckt" }
            parts.append(text)
        } else {
            parts.append("keine Auswahl-Ansicht")
        }
        let window = canvas.window?.layer
        /// Wo eine Ebene im Fenster liegt, und die erste Ebene ab ihr nach oben, die versteckt oder durchsichtig ist
        func layerText(_ layer: CALayer) -> String {
            var text = ""
            if let window {
                if let sublayers = layer.sublayers, !sublayers.isEmpty {
                    let box = sublayers.reduce(CGRect.null) { $0.union($1.frame) }
                    text += "Unterebenen im Fenster \(layer.convert(box, to: window).integral)"
                } else if let superlayer = layer.superlayer {
                    text += "im Fenster \(superlayer.convert(layer.frame, to: window).integral)"
                } else {
                    text += "ohne Oberebene"
                }
            } else {
                text += "ohne Fenster"
            }
            if let sublayers = layer.sublayers, !sublayers.isEmpty { text += ", \(sublayers.count) Unterebenen" }
            var current: CALayer? = layer
            var last = layer
            var depth = 0
            var blocked: String?
            while let l = current, depth < 32 {
                if l.isHidden || l.opacity < 0.01 {
                    var name = NSStringFromClass(type(of: l))
                    if let delegate = l.delegate, let cls = object_getClass(delegate) { name = NSStringFromClass(cls) }
                    blocked = name + (l.isHidden ? " versteckt" : " durchsichtig") + " (Stufe \(depth))"
                    break
                }
                last = l
                current = l.superlayer
                depth += 1
            }
            text += blocked.map { ", " + $0 } ?? ", sichtbar"
            if blocked == nil, let window, last !== window { text += ", aber nicht im Fenster" }
            return text
        }
        for (path, renderer) in glowRenderers(tiled: tiled, canvas: canvas) {
            var items: [String] = []
            if objectGetter(renderer, "adornmentLayer"),
               let layer = (renderer as? NSObject)?.value(forKey: "adornmentLayer") as? CALayer {
                items.append("adornmentLayer " + layerText(layer))
            }
            for name in ["_highlightLayer", "_leftKnob", "_rightKnob"] {
                guard let value = ivarObject(renderer, name) else { continue }
                if let layer = value as? CALayer {
                    items.append(name + " " + layerText(layer))
                } else if let view = value as? UIView {
                    items.append(name + " " + layerText(view.layer))
                }
            }
            parts.append(path + " " + address(renderer) + ": " + items.joined(separator: "; "))
        }
        return parts.joined(separator: " | ")
    }

    /// Fürs Protokoll: Name und Typ aller Instanzvariablen von PencilKit-Klassen eines Objekts (nur gelesen: die Typen,
    /// nicht die Werte)
    static func ivarTypes(of object: AnyObject) -> String {
        var items: [String] = []
        var cls: AnyClass? = object_getClass(object)
        while let current = cls {
            let className = NSStringFromClass(current)
            guard className.hasPrefix("PK") || className.hasPrefix("_PK") else { break }
            var count: UInt32 = 0
            if let list = class_copyIvarList(current, &count) {
                for i in 0..<Int(count) {
                    let name = ivar_getName(list[i]).map { String(cString: $0) } ?? "?"
                    let type = ivar_getTypeEncoding(list[i]).map { String(cString: $0) } ?? "?"
                    items.append(className + "." + name + " " + type)
                }
                free(list)
            }
            cls = class_getSuperclass(current)
        }
        return items.joined(separator: ", ")
    }

    /// Das Objekt in der Instanzvariable `name` (auch einer Oberklasse), nur wenn ihr Typ eine Klasse nennt
    static func ivarObject(_ target: AnyObject, _ name: String) -> AnyObject? {
        guard let cls = object_getClass(target), let ivar = class_getInstanceVariable(cls, name),
              let typePointer = ivar_getTypeEncoding(ivar), String(cString: typePointer).hasPrefix("@\""),
              let value = object_getIvar(target, ivar) else { return nil }
        return value as AnyObject
    }

    /// Fürs Protokoll (debug/lassoxform?info): was es gibt, wo die Auswahl liegt, PencilKits Abbildungen dazu
    static func describe(canvas: PKCanvasView) -> [String] {
        guard let tiled = tiledView(in: canvas) else { return ["keine PKTiledView"] }
        func there(_ found: Bool) -> String { found ? "da" : "fehlt" }
        let has: String
        if let value = hasSelection(tiled) { has = value ? "ja" : "nein" } else { has = "fehlt" }
        var lines = ["PKTiledView \(tiled.frame.integral), _hasSelection \(has)"]
        for name in ["transformingSelectionBegan", "transformingSelectionEnded", "transformingSelectionCancelled"] {
            lines.append("PKTiledView \(name): \(there(voidMethod(tiled, name) != nil))")
        }
        let tiledChanged = transformMethod(tiled, "transformingSelectionChanged:") != nil
        lines.append("PKTiledView transformingSelectionChanged:: \(there(tiledChanged))")
        guard let view = selectionView(in: tiled) else { return lines + ["keine PKSelectionView"] }
        var line = "PKSelectionView \(view.frame) Mitte \(view.center)"
        if let superview = view.superview { line += " in \(type(of: superview))" }
        line += ", transform \(Similarity.describe(view.transform)), alpha \(view.alpha)"
        if view.isHidden { line += ", versteckt" }
        if view.window == nil { line += ", ohne Fenster" }
        lines.append(line)
        for name in ["transformBegan", "transformEnded", "transformCancelled"] {
            lines.append("PKSelectionView \(name): \(there(voidMethod(view, name) != nil))")
        }
        let viewChanged = transformMethod(view, "transformChanged:") != nil
        lines.append("PKSelectionView transformChanged:: \(there(viewChanged))")
        for name in ["userTransform", "selectionDrawingTransform"] {
            if let t = transformValue(view, name) {
                lines.append("PKSelectionView \(name): \(Similarity.describe(t))")
            } else {
                lines.append("PKSelectionView \(name): fehlt")
            }
        }
        for sub in view.subviews {
            lines.append("  darin \(type(of: sub)) \(sub.frame), transform \(Similarity.describe(sub.transform))")
        }
        return lines
    }

    /// Wie PencilKit die Striche einer Auswahl abgelegt hat: welche Striche in `after` fehlen bzw. neu sind, und die
    /// Abbildung, die das erste Paar (der Reihe nach, gleich viele Punkte) beschreibt. Hat PencilKit nur die Abbildung
    /// des Strichs geändert (gleiche Punkte), genau; sonst aus erstem und letztem Punkt als Drehstreckung
    static func measure(before: PKDrawing, after: PKDrawing)
        -> (removed: Int, added: Int, transform: CGAffineTransform?, exact: Bool, boxes: (CGRect, CGRect)) {
        func key(_ s: PKStroke) -> String {
            let t = s.transform, p = s.path.first?.location ?? .zero
            return "\(s.path.count) \(t.a) \(t.b) \(t.c) \(t.d) \(t.tx) \(t.ty) \(p.x) \(p.y) \(s.ink.inkType.rawValue)"
        }
        func unmatched(_ list: [PKStroke], against other: [PKStroke]) -> [PKStroke] {
            var counts: [String: Int] = [:]
            for s in other { counts[key(s), default: 0] += 1 }
            return list.filter { s in
                let k = key(s)
                if let n = counts[k], n > 0 {
                    counts[k] = n - 1
                    return false
                }
                return true
            }
        }
        let removed = unmatched(before.strokes, against: after.strokes)
        let added = unmatched(after.strokes, against: before.strokes)
        let boxes = (removed.reduce(CGRect.null) { $0.union($1.renderBounds) },
                     added.reduce(CGRect.null) { $0.union($1.renderBounds) })
        for (old, new) in zip(removed, added) where old.path.count == new.path.count && old.path.count >= 2 {
            let n = old.path.count
            if old.path[0].location == new.path[0].location, old.path[n - 1].location == new.path[n - 1].location {
                return (removed.count, added.count, old.transform.inverted().concatenating(new.transform), true, boxes)
            }
            let a0 = old.path[0].location.applying(old.transform), b0 = old.path[n - 1].location.applying(old.transform)
            guard hypot(b0.x - a0.x, b0.y - a0.y) > 5 else { continue }
            let a1 = new.path[0].location.applying(new.transform), b1 = new.path[n - 1].location.applying(new.transform)
            return (removed.count, added.count, Similarity.transform(from: (a0, b0), to: (a1, b1), snap: false), false,
                    boxes)
        }
        return (removed.count, added.count, nil, false, boxes)
    }
    #endif
}

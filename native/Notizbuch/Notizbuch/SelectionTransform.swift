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
/// Rückgängig). Der Weg `view` lässt die Ansicht der Auswahl auf Größe 0 schrumpfen. Was …Ended nicht tut: den Schein
/// der Auswahl wieder zeigen (PencilKits eigenes Verschieben tut das am Ende seiner Animation); das übernimmt die App
/// (`Glow`, `endGlowDrag`).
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

    /// Wie die App den Schein der Auswahl nach dem Verformen wieder zeigt. PKTiledView transformingSelectionBegan ruft
    /// (über PKSelectionView transformBegan und _dragWillBegin) beim Schein der Auswahl, PKSelectionGlowRenderer,
    /// _didBeginDraggingSelection: Er verschwindet, solange gezogen wird. …Ended ruft das Gegenstück
    /// _didEndDraggingSelection aber nicht (PencilKits eigenes Verschieben ruft es am Ende seiner Animation, in
    /// PKSelectionView didEndGestureWithTranslation:), also bliebe die Auswahl ohne Schein (Trace 13.12.). Darum:
    /// - `after`: die App ruft es selbst, gleich nachdem PencilKit die Striche abgelegt hat
    /// - `before`: kurz davor (in der Reihenfolge von PencilKits eigenem Verschieben)
    /// - `reselect`: danach dieselben Striche neu auswählen (PKCanvasView selectedStrokeIDs), PencilKit baut die
    ///   Auswahl samt Schein neu auf
    /// - `off`: nichts (wie in der ersten Runde)
    enum Glow: String, CaseIterable { case after, before, reselect, off }
    static let standardGlow = Glow.after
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
        running = true
        Self.call(target, calls.began)
        return true
    }

    /// Die Auswahl, wie die Finger sie jetzt halten: `s` bildet die Zeichnung (Leinwandpunkte) ab, seit dem Beginn
    func change(_ s: CGAffineTransform) {
        guard running, view.window != nil else { return }
        Self.call(target, calls.changed, pencilKitTransform(for: s))
    }

    /// Fertig: PencilKit legt die Striche so ab, wie die Auswahl jetzt steht (mit Rückgängig), und die Auswahl bekommt
    /// ihren Schein wieder (`Glow`). Liefert fürs Protokoll, was dafür geschah
    @discardableResult
    func end() -> String {
        guard running else { return "" }
        running = false
        return finish(calls.ended)
    }

    /// Abgebrochen: Die Auswahl springt zurück und bekommt ihren Schein wieder
    @discardableResult
    func cancel() -> String {
        guard running else { return "" }
        running = false
        return finish(calls.cancelled)
    }

    private func finish(_ call: Selector) -> String {
        let glow = Self.glow
        var note = "Schein \(glow.rawValue)"
        if glow == .before { note += ": " + endGlowDrag() }
        Self.call(target, call)
        switch glow {
        case .after: note += ": " + endGlowDrag()
        case .reselect: note += ": " + reselect()
        case .before, .off: break
        }
        return note
    }

    // MARK: Der Schein der Auswahl

    /// Holt PencilKits Schein der Auswahl aus dem Zustand „wird gezogen“ (siehe `Glow`). Liefert fürs Protokoll, bei wem
    func endGlowDrag() -> String {
        let renderers = Self.glowRenderers(tiled: tiled, canvas: canvas)
        guard !renderers.isEmpty else { return "kein Schein gefunden" }
        var called: [String] = []
        for renderer in renderers {
            let name = NSStringFromClass(type(of: renderer))
            guard let sel = Self.voidMethod(renderer, "_didEndDraggingSelection") else {
                called.append(name + " ohne _didEndDraggingSelection")
                continue
            }
            Self.call(renderer, sel)
            called.append(name + " _didEndDraggingSelection")
        }
        return called.joined(separator: ", ")
    }

    /// Wählt dieselben Striche neu aus: erst keine, kurz darauf wieder dieselben (PKCanvasView selectedStrokeIDs und
    /// setSelectedStrokeIDs:). Liefert fürs Protokoll, ob es ging
    func reselect() -> String {
        let key = "selectedStrokeIDs"
        guard Self.objectGetter(canvas, key), canvas.responds(to: NSSelectorFromString("setSelectedStrokeIDs:")),
              let ids = canvas.value(forKey: key) as? NSObject
        else { return "PKCanvasView kann selectedStrokeIDs nicht" }
        let empty: AnyObject
        let count: Int
        if let list = ids as? NSArray {
            empty = NSArray()
            count = list.count
        } else if let set = ids as? NSSet {
            empty = NSSet()
            count = set.count
        } else if let ordered = ids as? NSOrderedSet {
            empty = NSOrderedSet()
            count = ordered.count
        } else {
            return "selectedStrokeIDs ist \(type(of: ids))"
        }
        guard count > 0 else { return "selectedStrokeIDs leer" }
        canvas.setValue(empty, forKey: key)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [canvas] in
            canvas.setValue(ids, forKey: key)
        }
        return "\(count) Striche (\(type(of: ids))) neu ausgewählt"
    }

    /// PencilKits Schein der Auswahl: was PKSelectionInteraction in _glowRenderer hält (über PKTiledView
    /// selectionInteraction oder PKCanvasView _selectionInteraction); fehlt das, jeder PKSelectionGlowRenderer und
    /// PKSelectionHighlightRenderer, der an der Auswahl hängt
    static func glowRenderers(tiled: UIView, canvas: PKCanvasView) -> [AnyObject] {
        var interaction: AnyObject?
        if objectGetter(tiled, "selectionInteraction") {
            interaction = tiled.value(forKey: "selectionInteraction") as? NSObject
        }
        if interaction == nil, objectGetter(canvas, "_selectionInteraction") {
            interaction = canvas.value(forKey: "_selectionInteraction") as? NSObject
        }
        if let interaction, let renderer = ivarObject(interaction, "_glowRenderer") {
            return [renderer]
        }
        var roots: [AnyObject] = [tiled]
        if let interaction { roots.append(interaction) }
        if let view = selectionView(in: tiled) { roots.append(view) }
        return related(to: roots, depth: 2).map { $0.object }.filter {
            let name = NSStringFromClass(type(of: $0))
            return name.contains("SelectionGlowRenderer") || name.contains("SelectionHighlightRenderer")
        }
    }

    /// Das Objekt in der Instanzvariable `name` (auch einer Oberklasse), nur wenn sie ein Objekt hält
    static func ivarObject(_ target: AnyObject, _ name: String) -> AnyObject? {
        guard let cls = object_getClass(target), let ivar = class_getInstanceVariable(cls, name),
              let typePointer = ivar_getTypeEncoding(ivar) else { return nil }
        let type = String(cString: typePointer)
        guard type.hasPrefix("@"), !type.hasPrefix("@?"), let value = object_getIvar(target, ivar) else { return nil }
        return value as AnyObject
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

    // MARK: PencilKits Objekte rund um die Auswahl

    /// Die Objekte von PencilKit, die an `roots` hängen: sie selbst und was sie in ihren Instanzvariablen halten (auch
    /// in Listen), nur Klassen von PencilKit, bis `depth` Schritte weit, jedes einmal. `path` sagt fürs Protokoll, über
    /// welche Variablen
    static func related(to roots: [AnyObject], depth: Int = 2) -> [(path: String, object: AnyObject)] {
        func pencilKit(_ object: AnyObject) -> Bool {
            let name = NSStringFromClass(type(of: object))
            return name.hasPrefix("PK") || name.hasPrefix("_PK")
        }
        var seen = Set<ObjectIdentifier>()
        var found: [(path: String, object: AnyObject)] = []
        var queue: [(path: String, object: AnyObject, depth: Int)] = roots.map {
            (path: NSStringFromClass(type(of: $0)), object: $0, depth: 0)
        }
        while !queue.isEmpty {
            let next = queue.removeFirst()
            guard seen.insert(ObjectIdentifier(next.object)).inserted else { continue }
            found.append((path: next.path, object: next.object))
            guard next.depth < depth else { continue }
            for (name, value) in objectIvars(next.object) {
                let path = next.path + "." + name
                var members: [AnyObject] = []
                if let list = value as? NSArray {
                    members = list.map { $0 as AnyObject }
                } else if let set = value as? NSSet {
                    members = set.allObjects.map { $0 as AnyObject }
                } else {
                    members = [value]
                }
                for member in members.prefix(20) where pencilKit(member) {
                    queue.append((path: path, object: member, depth: next.depth + 1))
                }
            }
        }
        return found
    }

    /// Die Instanzvariablen von `object`, die Objekte halten (keine Blöcke), über alle Klassen von PencilKit hinauf
    static func objectIvars(_ object: AnyObject) -> [(name: String, value: AnyObject)] {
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
                    guard type.hasPrefix("@"), !type.hasPrefix("@?") else { continue }
                    guard let value = object_getIvar(object, ivar) else { continue }
                    let name = ivar_getName(ivar).map { String(cString: $0) } ?? "?"
                    result.append((name: name, value: value as AnyObject))
                }
                free(list)
            }
            cls = class_getSuperclass(current)
        }
        return result
    }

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
    /// Fürs Protokoll: wie PencilKits Schein der Auswahl gerade steht (seine Ebenen und Griffe: versteckt, Deckkraft,
    /// Rahmen in den Koordinaten der inneren Fläche)
    static func describeGlow(canvas: PKCanvasView) -> String {
        guard let tiled = tiledView(in: canvas) else { return "keine PKTiledView" }
        let renderers = glowRenderers(tiled: tiled, canvas: canvas)
        guard !renderers.isEmpty else { return "kein Schein" }
        func layerText(_ layer: CALayer) -> String {
            var text = layer.isHidden ? "versteckt" : "sichtbar"
            text += String(format: ", Deckkraft %.2f", Double(layer.opacity))
            if let presented = layer.presentation(), abs(presented.opacity - layer.opacity) > 0.01 {
                text += String(format: " (gezeigt %.2f)", Double(presented.opacity))
            }
            if let superlayer = layer.superlayer {
                text += ", \(superlayer.convert(layer.frame, to: tiled.layer).integral)"
            } else {
                text += ", ohne Oberebene"
            }
            if let sublayers = layer.sublayers, !sublayers.isEmpty { text += ", \(sublayers.count) Unterebenen" }
            return text
        }
        var parts: [String] = []
        for renderer in renderers {
            var items: [String] = []
            if objectGetter(renderer, "adornmentLayer"),
               let layer = (renderer as? NSObject)?.value(forKey: "adornmentLayer") as? CALayer {
                items.append("adornmentLayer " + layerText(layer))
            }
            for name in ["_highlightLayer", "_strokePathsTilesLayer", "_leftKnob", "_rightKnob"] {
                guard let value = ivarObject(renderer, name) else { continue }
                if let layer = value as? CALayer {
                    items.append(name + " " + layerText(layer))
                } else if let view = value as? UIView {
                    var text = name + (view.isHidden ? " versteckt" : " sichtbar")
                    text += String(format: ", alpha %.2f", Double(view.alpha))
                    text += view.window == nil ? ", ohne Fenster" : ", \(view.convert(view.bounds, to: tiled).integral)"
                    items.append(text)
                } else {
                    items.append(name + " " + NSStringFromClass(type(of: value)))
                }
            }
            parts.append(NSStringFromClass(type(of: renderer)) + ": " + items.joined(separator: "; "))
        }
        return parts.joined(separator: " | ")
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

#if DEBUG
import ObjectiveC
import PencilKit
import UIKit

/// Nur im Debug-Build (debug/pkdump): Was PencilKit für eine Lasso-Auswahl intern hat. Für den Wunsch vom 13.12., das im
/// Lasso Eingeschlossene mit zwei Fingern zu vergrößern, zu verkleinern und zu drehen: PencilKit bietet dafür nichts
/// Öffentliches. Gesucht wird, ob es intern eine Auswahl mit Strichen und eine Verschiebung (affine Abbildung) gibt, die
/// sich mitbenutzen ließe, statt die Striche selbst zu tauschen.
///
/// Protokoll „PK-Dump: …“: die Klassen von PencilKit, deren Name eines der Wörter aus `filter` enthält (Vorgabe
/// select, transform, lasso, drag), je mit Oberklasse, Eigenschaften, Instanzvariablen und Methoden (samt Typen); von
/// PKTiledView und PKCanvasView nur die Methoden mit diesen Wörtern. Danach die Ansichten unter der Leinwand (mit einer
/// Auswahl sieht man so ihre Ansicht) und die Gesten darauf. Lange Listen stehen in mehreren Zeilen
enum DebugPencilKit {
    static func dump(canvas: UIView, filter: String?) {
        let words = (filter ?? "select,transform,lasso,drag").lowercased().split(separator: ",").map(String.init)
        func say(_ text: String) { NSLog("PK-Dump: %@", text) }
        /// Lange Listen in Stücken, damit das Protokoll nichts abschneidet
        func sayList(_ title: String, _ items: [String]) {
            guard !items.isEmpty else { return say("\(title): –") }
            var chunk: [String] = []
            var length = 0
            var part = 1
            for item in items {
                if length + item.count > 700, !chunk.isEmpty {
                    say("\(title) [\(part)]: " + chunk.joined(separator: ", "))
                    chunk = []
                    length = 0
                    part += 1
                }
                chunk.append(item)
                length += item.count + 2
            }
            say("\(title) [\(part)]: " + chunk.joined(separator: ", "))
        }

        guard let image = class_getImageName(PKCanvasView.self) else { return say("kein Bild für PKCanvasView") }
        var count: UInt32 = 0
        guard let names = objc_copyClassNamesForImage(image, &count) else { return say("keine Klassen") }
        let classes = (0..<Int(count)).map { String(cString: names[$0]) }.sorted()
        free(names)
        say("\(classes.count) Klassen in \(String(cString: image)); Wörter \(words.joined(separator: " "))")
        sayList("Klassen", classes.filter { name in words.contains { name.lowercased().contains($0) } })

        for name in classes {
            let whole = words.contains { name.lowercased().contains($0) }
            let host = name == "PKTiledView" || name == "PKCanvasView"
            guard whole || host, let cls = NSClassFromString(name) else { continue }
            let superName = class_getSuperclass(cls).map { NSStringFromClass($0) } ?? "–"
            say("== \(name) : \(superName)")
            var n: UInt32 = 0
            if whole {
                var props: [String] = []
                if let list = class_copyPropertyList(cls, &n) {
                    for i in 0..<Int(n) {
                        let attrs = property_getAttributes(list[i]).map { String(cString: $0) } ?? ""
                        props.append(String(cString: property_getName(list[i])) + " " + attrs)
                    }
                    free(list)
                }
                sayList("\(name) Eigenschaften", props.sorted())
                var ivars: [String] = []
                if let list = class_copyIvarList(cls, &n) {
                    for i in 0..<Int(n) {
                        let ivarName = ivar_getName(list[i]).map { String(cString: $0) } ?? "?"
                        let type = ivar_getTypeEncoding(list[i]).map { String(cString: $0) } ?? ""
                        ivars.append(ivarName + " " + type)
                    }
                    free(list)
                }
                sayList("\(name) Variablen", ivars.sorted())
            }
            var methods: [String] = []
            if let list = class_copyMethodList(cls, &n) {
                for i in 0..<Int(n) {
                    let sel = NSStringFromSelector(method_getName(list[i]))
                    if !whole, !words.contains(where: { sel.lowercased().contains($0) }) { continue }
                    let types = method_getTypeEncoding(list[i]).map { String(cString: $0) } ?? ""
                    methods.append(sel + " " + types)
                }
                free(list)
            }
            sayList("\(name) Methoden", methods.sorted())
            // Klassenmethoden (etwa Fabriken für eine Auswahl)
            if whole, let meta = object_getClass(cls) {
                var classMethods: [String] = []
                if let list = class_copyMethodList(meta, &n) {
                    for i in 0..<Int(n) { classMethods.append("+" + NSStringFromSelector(method_getName(list[i]))) }
                    free(list)
                }
                sayList("\(name) Klassenmethoden", classMethods.sorted())
            }
        }

        // Ansichten unter der Leinwand, mit Rahmen; dazu die Gesten jeder Ansicht
        func walk(_ view: UIView, _ depth: Int) {
            let gestures = (view.gestureRecognizers ?? []).map { g -> String in
                "\(NSStringFromClass(type(of: g)))(\(g.isEnabled ? "an" : "aus"), \(g.state.rawValue))"
            }
            say("Ansicht " + String(repeating: "· ", count: depth) + NSStringFromClass(type(of: view))
                + " \(view.frame.integral)" + (view.isHidden ? " versteckt" : "")
                + (gestures.isEmpty ? "" : " Gesten: " + gestures.joined(separator: ", ")))
            guard depth < 7 else { return }
            for sub in view.subviews { walk(sub, depth + 1) }
        }
        walk(canvas, 0)
        say("Ende")
    }

    /// Schon umgeleitet (debug/pktrace gilt bis die App endet)
    private static var tracing = false

    /// debug/pktrace[?filter=…]: Von da an jeder Aufruf der Methoden von PencilKit rund um das Verformen einer Auswahl
    /// im Protokoll („PK-Trace: …“, mit Argumenten und den nächsten Aufrufern), bis die App endet. Zeigt, wie PencilKit
    /// selbst eine Auswahl verschiebt: wer was ruft, mit welcher Abbildung (für die zwei Finger auf einer Auswahl,
    /// SelectionTransform.swift). Umgeleitet werden die eigenen Methoden der Klassen von PencilKit, deren Name
    /// „Selection“ oder „Transform“ enthält, dazu PKTiledView und PKCanvasView, wenn ihr Name eines der Wörter aus
    /// `filter` enthält (Vorgabe transform,drag,pan), und nur in Formen, die sich sicher weiterreichen lassen: ohne
    /// Argumente, ein Objekt, ein BOOL, ein Punkt, eine affine Abbildung (auch mit Objekt oder BOOL), jeweils ohne
    /// Rückgabe, und die Fabrik für den Befehl, der Striche abbildet
    static func trace(filter: String?) {
        func say(_ text: String) { NSLog("PK-Trace: %@", text) }
        guard !tracing else { return say("schon an") }
        tracing = true
        let words = (filter ?? "transform,drag,pan").lowercased().split(separator: ",").map(String.init)
        guard let image = class_getImageName(PKCanvasView.self) else { return say("kein Bild für PKCanvasView") }
        var count: UInt32 = 0
        guard let names = objc_copyClassNamesForImage(image, &count) else { return say("keine Klassen") }
        let classes = (0..<Int(count)).map { String(cString: names[$0]) }.sorted()
        free(names)
        var hooked: [String] = []
        var skipped: [String] = []
        for name in classes where name.contains("Selection") || name.contains("Transform") || name == "PKTiledView"
            || name == "PKCanvasView" {
            guard let cls = NSClassFromString(name) else { continue }
            let owners: [(AnyClass?, String)] = [(cls, "-"), (object_getClass(cls), "+")]
            for entry in owners {
                guard let owner: AnyClass = entry.0 else { continue }
                let prefix = entry.1
                var n: UInt32 = 0
                guard let list = class_copyMethodList(owner, &n) else { continue }
                let methods = (0..<Int(n)).map { list[$0] }
                free(list)
                for method in methods {
                    let sel = method_getName(method)
                    let selName = NSStringFromSelector(sel)
                    guard words.contains(where: { selName.lowercased().contains($0) }) else { continue }
                    let label = "\(prefix)[\(name) \(selName)]"
                    if hook(method, sel, label) { hooked.append(label) } else { skipped.append(label) }
                }
            }
        }
        say("an: \(hooked.count) umgeleitet: " + hooked.joined(separator: ", "))
        if !skipped.isEmpty { say("nicht umgeleitet (andere Form): " + skipped.joined(separator: ", ")) }
    }

    /// Leitet `method` über einen Block, der den Aufruf protokolliert und dann die alte Methode ruft. false, wenn ihre
    /// Form nicht dabei ist
    private static func hook(_ method: Method, _ sel: Selector, _ label: String) -> Bool {
        let encoding = method_getTypeEncoding(method).map { String(cString: $0) } ?? ""
        let form = encoding.filter { !$0.isNumber }
        let imp = method_getImplementation(method)
        func log(_ me: AnyObject, _ args: String) {
            let callers = Thread.callStackSymbols.dropFirst(2).compactMap { line -> String? in
                let parts = line.split(separator: " ", omittingEmptySubsequences: true)
                guard parts.count >= 4 else { return nil }
                let module = String(parts[1])
                if module.contains("Notizbuch") || module.contains("BetterNotes") || module.hasPrefix("libswift")
                    || module.hasPrefix("libobjc") { return nil }
                return parts[3...].prefix { $0 != "+" }.joined(separator: " ")
            }.prefix(3)
            NSLog("PK-Trace: %@ %@%@ ← %@", label, describe(me), args.isEmpty ? "" : " " + args,
                  callers.joined(separator: " ← "))
        }
        let block: Any
        switch form {
        case "v@:":
            typealias F = @convention(c) (AnyObject, Selector) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject) -> Void = { me in
                log(me, "")
                original(me, sel)
            }
            block = b
        case "v@:@":
            typealias F = @convention(c) (AnyObject, Selector, AnyObject?) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, AnyObject?) -> Void = { me, x in
                log(me, describe(x))
                original(me, sel, x)
            }
            block = b
        case "v@:B":
            typealias F = @convention(c) (AnyObject, Selector, Bool) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, Bool) -> Void = { me, x in
                log(me, "\(x)")
                original(me, sel, x)
            }
            block = b
        case "v@:{CGPoint=dd}":
            typealias F = @convention(c) (AnyObject, Selector, CGPoint) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, CGPoint) -> Void = { me, p in
                log(me, String(format: "(%.1f, %.1f)", Double(p.x), Double(p.y)))
                original(me, sel, p)
            }
            block = b
        case "v@:{CGAffineTransform=dddddd}":
            typealias F = @convention(c) (AnyObject, Selector, CGAffineTransform) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, CGAffineTransform) -> Void = { me, t in
                log(me, Similarity.describe(t))
                original(me, sel, t)
            }
            block = b
        case "v@:{CGAffineTransform=dddddd}B":
            typealias F = @convention(c) (AnyObject, Selector, CGAffineTransform, Bool) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, CGAffineTransform, Bool) -> Void = { me, t, x in
                log(me, Similarity.describe(t) + " \(x)")
                original(me, sel, t, x)
            }
            block = b
        case "v@:@{CGAffineTransform=dddddd}":
            typealias F = @convention(c) (AnyObject, Selector, AnyObject?, CGAffineTransform) -> Void
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, AnyObject?, CGAffineTransform) -> Void = { me, x, t in
                log(me, describe(x) + " " + Similarity.describe(t))
                original(me, sel, x, t)
            }
            block = b
        case "@@:@@{CGAffineTransform=dddddd}":
            typealias F = @convention(c) (AnyObject, Selector, AnyObject?, AnyObject?, CGAffineTransform) -> AnyObject?
            let original = unsafeBitCast(imp, to: F.self)
            let b: @convention(block) (AnyObject, AnyObject?, AnyObject?, CGAffineTransform) -> AnyObject? = { me, x, y, t in
                log(me, describe(x) + " " + describe(y) + " " + Similarity.describe(t))
                return original(me, sel, x, y, t)
            }
            block = b
        default:
            return false
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
        return true
    }

    /// Kurz fürs Protokoll: Klasse, bei Listen die Zahl, bei Ansichten der Rahmen
    private static func describe(_ object: AnyObject?) -> String {
        guard let object else { return "nil" }
        if object_isClass(object) { return String(describing: object) }
        let name = NSStringFromClass(type(of: object))
        if let list = object as? NSArray { return "\(name)(\(list.count))" }
        if let set = object as? NSSet { return "\(name)(\(set.count))" }
        if let view = object as? UIView { return "\(name) \(view.frame.integral)" }
        if let g = object as? UIGestureRecognizer { return "\(name)(\(g.state.rawValue))" }
        return name
    }
}
#endif

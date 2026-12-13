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
}
#endif

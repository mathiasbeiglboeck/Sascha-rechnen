import Foundation

/// Kennt dieses iPad den Apple Pencil Pro (Drücken)? Wunsch 15.12.: Auf Geräten mit Pencil Pro schaltet Drücken das
/// Lasso ein und aus, und das Menü lässt sich ganz wegklicken, oben bleiben nur Uhrzeit und Akku (ToolState.hidesWholeMenu).
/// Ob ein Pencil Pro gekoppelt ist oder ob das iPad ihn kennt, sagt keine Schnittstelle von iPadOS (Web 15.12.). Darum
/// die Liste der iPads, die Apple für den Pencil Pro nennt (ab iPadOS 17.5), und für spätere Modelle: Sobald einmal ein
/// Drücken ankommt, gilt das Gerät als eines mit Pencil Pro (bleibt gespeichert; nur der Pencil Pro kann drücken)
enum PencilPro {
    /// Modellkennungen der iPads aus Apples Liste (support.apple.com/HT211029: iPad Pro M4 und M5, iPad Air M2, M3 und
    /// M4, iPad mini A17 Pro), Kennungen laut EveryMac (15.12.). Nicht dabei: das iPad A16 (iPad15,7 und iPad15,8)
    static let models: Set<String> = [
        "iPad14,8", "iPad14,9", "iPad14,10", "iPad14,11",   // iPad Air 11″ und 13″ (M2)
        "iPad15,3", "iPad15,4", "iPad15,5", "iPad15,6",     // iPad Air 11″ und 13″ (M3)
        "iPad16,1", "iPad16,2",                             // iPad mini (A17 Pro)
        "iPad16,3", "iPad16,4", "iPad16,5", "iPad16,6",     // iPad Pro 11″ und 13″ (M4)
        "iPad16,8", "iPad16,9", "iPad16,10", "iPad16,11",   // iPad Air 11″ und 13″ (M4)
        "iPad17,1", "iPad17,2", "iPad17,3", "iPad17,4",     // iPad Pro 11″ und 13″ (M5)
    ]

    /// Kennung des Geräts, etwa „iPad16,3“; im Simulator die des nachgebildeten Geräts
    static let model: String = {
        if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return simulated }
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
    }()

    private static let squeezedKey = "pencilProSqueezed"

    /// Ein Gerät mit Pencil Pro: aus der Liste, oder hier kam schon einmal ein Drücken an
    static var known: Bool { models.contains(model) || UserDefaults.standard.bool(forKey: squeezedKey) }

    /// Ein Drücken kam an: Ab jetzt gilt das Gerät als eines mit Pencil Pro, auch nach einem Neustart
    static func noteSqueeze() {
        UserDefaults.standard.set(true, forKey: squeezedKey)
    }
}

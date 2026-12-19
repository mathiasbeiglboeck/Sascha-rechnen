import Foundation

/// Welche Ausgabe der App das ist (Wunsch 6.12.): Mathias' volle App oder Walters vereinfachte. Walters App wird mit
/// BN_EDITION=walter gebaut (build-walter.sh) und hat eine eigene Bundle-ID, ein eigenes Link-Schema (notizbuch-walter),
/// ein eigenes Konto am Server und ein kürzeres Menü: kein „Send to Claude / ChatGPT“, keine Lernwörter, kein
/// Zeigestift; im Lasso-Menü Speak, Typeset, + Space, Edit, Edit+, Undo Edit, Ask, Ask+ (keine Suggestions, keine
/// Stufe −, seit 19.12. kein Annotate mehr) und von PencilKit Cut, Copy, Delete. Live-Teilen per Link hat er seit 6.12.
/// abends auch (Wunsch Mathias). Seit 9.12. bleibt das Menü immer eingeblendet: Drücken am Pencil Pro und Antippen des
/// Datums blenden nichts aus, die Leiste lässt sich nicht einklappen (EditorView), auch der Akku blendet bei ihm nichts
/// aus.
///
/// Seit 19.12. (Wunsch Mathias: Walters nächstes Update wie seine App, ohne was er nicht braucht oder zu kompliziert
/// ist; dann „I would not leave out voice, the countdown, and the talk mode for him. Just leave out the gray ink privacy
/// and a note and a note plus and the minus versions.“) hat Walters App auch Ask per Sprache samt dem Lasso um eine
/// leere Stelle, den Countdown (sein Konto bekommt die Prognose seiner Fragen, Server ab 19.12. abends) und den
/// Vortragsmodus (zweiter Abschnitt seines Kamera-Menüs, der erste bleibt für Papierzettel). Nicht: Annotate, Stufe −,
/// privates Grau
enum Edition {
    static let isWalter: Bool = {
        #if DEBUG
        // Nur für Tests im Simulator: Mathias' Debug-App als Walters Ausgabe starten, ohne zweite App mit demselben
        // Link-Schema (notizbuch://debug/… ginge sonst an eine der beiden):
        // xcrun simctl launch <UDID> de.beiglboeck.notizbuch -BNEditionOverride walter (gilt nur für diesen Start)
        if let override = UserDefaults.standard.string(forKey: "BNEditionOverride") {
            return override.lowercased() == "walter"
        }
        #endif
        let value = (Bundle.main.object(forInfoDictionaryKey: "BNEdition") as? String) ?? ""
        return value.lowercased() == "walter"
    }()

    /// Der Name der App auf dem Home-Bildschirm und in den Einstellungen des iPads (build-walter.sh setzt für Walter
    /// „Notizbuch“): für Hinweise wie „Settings › Apps › … › Microphone“
    static var appName: String { isWalter ? "Notizbuch" : "BetterNotes" }
}

import Foundation

/// Welche Ausgabe der App das ist (Wunsch 6.12.): Mathias' volle App oder Walters vereinfachte. Walters App wird mit
/// BN_EDITION=walter gebaut (build-walter.sh) und hat eine eigene Bundle-ID, ein eigenes Link-Schema (notizbuch-walter),
/// ein eigenes Konto am Server und ein kürzeres Menü: kein „Send to Claude / ChatGPT“, keine Lernwörter, kein
/// Zeigestift; im Lasso-Menü Typeset, + Space, Edit, Edit+, Annotate, Annotate+, Ask, Ask+ (keine Suggestions) und von
/// PencilKit Cut, Copy, Delete. Live-Teilen per Link hat er seit 6.12. abends auch (Wunsch Mathias). Seit 9.12. bleibt
/// das Menü immer eingeblendet: Drücken am Pencil Pro und Antippen des Datums blenden nichts aus, die Leiste lässt sich
/// nicht einklappen (EditorView)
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
}

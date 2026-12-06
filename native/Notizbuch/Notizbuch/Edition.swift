import Foundation

/// Welche Ausgabe der App das ist (Wunsch 6.12.): Mathias' volle App oder Walters vereinfachte. Walters App wird mit
/// BN_EDITION=walter gebaut (build-walter.sh) und hat eine eigene Bundle-ID, ein eigenes Konto am Server und ein kürzeres
/// Menü: kein „Send to Claude / ChatGPT“, keine Lernwörter, kein Zeigestift, kein Live-Teilen; im Lasso-Menü Typeset,
/// + Space, Edit, Edit+, Ask, Ask+ (keine Suggestions, kein Annotate) und von PencilKit Cut, Copy, Delete
enum Edition {
    static let isWalter: Bool = {
        let value = (Bundle.main.object(forInfoDictionaryKey: "BNEdition") as? String) ?? ""
        return value.lowercased() == "walter"
    }()
}

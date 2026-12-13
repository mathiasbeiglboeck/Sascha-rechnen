import SwiftUI

/// Farben für App und Widget
enum Look {
    static let kept = Color.green
    static let broken = Color.red
    static let sammlung = Color.indigo
    static let empty = Color.secondary.opacity(0.35)

    /// Farbe einer Gruppe von Regeln (Buchstabe des Kürzels)
    static func group(_ g: String) -> Color {
        switch g {
        case "A": return .purple
        case "H": return .orange
        case "T": return .blue
        case "K": return .teal
        case "S": return .indigo
        default: return .gray
        }
    }

    /// Farbe zu einem Kürzel (A1 → Gruppe A)
    static func color(for code: String) -> Color {
        group(String(code.prefix(while: { $0.isLetter })))
    }
}

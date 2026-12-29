import SwiftUI

// Die Ordner der Übersicht als Liste (Mathias' Wunsch 29.12.: „einen umschaltbaren Modus, wo man sie in einer Liste
// sieht … so gehalten, dass sich möglichst viele Zeilen ausgehen. Und die Zeilenfassung sollte bitte der Default sein“),
// dazu ein Stern an jedem Ordner („den ich antippen kann. Der sorgt dann dafür, dass sie oben stehen“). Die Liste baut
// LibraryView (folderList), hier sind nur die Zeile und der Stern.

/// Der Stern eines Ordners: antippen setzt bzw. nimmt ihn. Gesetzt orange (eine Farbe der Leiste), sonst ein grauer
/// Umriss. `badge`: auf einer Kachel, in einem weißen Kreis wie das Zeichen fürs Teilen
struct FavoriteStar: View {
    let isOn: Bool
    var badge = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: isOn ? "star.fill" : "star")
                .font(.system(size: badge ? 14 : 16, weight: .semibold))
                .foregroundStyle(isOn ? Color.paletteOrange : Color.paletteGray)
                .padding(badge ? 6 : 0)
                .background {
                    if badge { Circle().fill(.white) }
                }
                // Treffer: größer als das Zeichen
                .frame(width: 44, height: badge ? 44 : FolderRow.height)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isOn ? "Remove from Favorites" : "Add to Favorites")
    }
}

/// Ein Ordner als Zeile der Liste: Stern, das Zeichen der Ordnerart in ihrer Farbe (wie auf den Kacheln), der Name und
/// rechts klein, mit wem er geteilt ist (bzw. wie lange temp Dokumente behält), und die Zahl der Dokumente
struct FolderRow: View {
    let name: String
    let count: Int
    var isTemp = false
    /// Ein Projekt-Ordner (ein Ordner am Mac und ein eigener Claude): blau mit Funken
    var isProject = false
    /// Ein iCloud-Projekt: grüne Wolke
    var isIcloud = false
    var share: FolderShare? = nil
    var isFavorite = false
    var onStar: () -> Void = {}

    /// So hoch ist eine Zeile (mit größerer Schrift wächst sie mit): schmal, damit viele auf den Schirm gehen, und doch
    /// gut zu treffen
    static let height: CGFloat = 38

    /// Wie FolderCard: iCloud-Projekte grün, Projekt-Ordner am Mac blau, alle anderen grau
    private var ink: Color {
        isIcloud ? .paletteGreen : isProject ? .paletteBlue : .paletteGray
    }

    private var detail: String? {
        if let from = share?.von { return "From \(from)" }
        if let names = share?.mit, !names.isEmpty { return "Shared with " + names.joined(separator: ", ") }
        if isTemp { return "kept 2 weeks" }
        return nil
    }

    var body: some View {
        HStack(spacing: 0) {
            FavoriteStar(isOn: isFavorite, action: onStar)
            ZStack {
                Image(systemName: isTemp ? "clock.arrow.circlepath" : isIcloud ? "icloud.fill" : "folder.fill")
                    .font(.system(size: 19))
                    .foregroundStyle(ink)
                if isProject {
                    // Das Zeichen des Projekts, wie auf der Kachel
                    Image(systemName: "sparkles")
                        .font(.system(size: 8, weight: .bold))
                        .foregroundStyle(.white)
                        .offset(y: 1.5)
                }
            }
            .frame(width: 28)
            .padding(.trailing, 10)
            Text(name)
                .font(.body)
                .lineLimit(1)
                .layoutPriority(1)
            Spacer(minLength: 12)
            if let detail {
                HStack(spacing: 5) {
                    if share != nil { Image(systemName: "person.2.fill").font(.caption) }
                    Text(detail).lineLimit(1)
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .padding(.trailing, 14)
            }
            Text("\(count)")
                .font(.subheadline.monospacedDigit())
                .foregroundStyle(.secondary)
        }
        .padding(.trailing, 16)
        .frame(minHeight: Self.height)
        .background(Color.white)
        .contentShape(Rectangle())
        .contentShape(.contextMenuPreview, Rectangle())
    }
}

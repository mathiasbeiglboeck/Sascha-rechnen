import AppKit
import SwiftUI
import WidgetKit

// Vorschau-Bilder des Widgets am Mac, ohne Simulator: dieselben SwiftUI-Ansichten wie im Widget (Widget/WidgetViews.swift),
// gezeichnet mit ImageRenderer. Aufruf über Tools/check.sh, oder von Hand:
//   xcrun swiftc -parse-as-library -target arm64-apple-macos14.0 Shared/*.swift Widget/Entry.swift Widget/Intents.swift \
//     Widget/WidgetViews.swift Tools/render/Render.swift -o /tmp/tr-render && /tmp/tr-render <Zielordner>
// Größen in Punkt nach Apples Tabelle für Widgets am iPad; der Rand von 16 pt entspricht den Standard-Rändern des Systems.

@main
struct Render {
    struct Shot {
        var name: String
        var family: WidgetFamily
        var size: CGSize
        var dark = false
        var entry: DayEntry
    }

    @MainActor
    static func main() {
        let out = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "vorschau", isDirectory: true)
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

        Day.timeZone = TimeZone(identifier: "Europe/Vienna")
        // Sonntag, 13. Dezember 2026, 21:30 in Wien
        let now = Date(timeIntervalSince1970: 1_797_193_800)
        let today = DayEntry.sample(now: now)
        let yesterday = DayEntry.sample(now: now, yesterday: true)
        let empty = DayEntry.make(now: now, book: .empty, meta: Meta(), configured: false)
        var yesterdaySyncProblem = yesterday
        yesterdaySyncProblem.syncProblem = true

        let ipad11 = CGSize(width: 715.5, height: 342)      // iPad Pro 11"
        let mini = CGSize(width: 634.5, height: 305.5)      // iPad mini (7,9")
        let ipad13 = CGSize(width: 795, height: 378.5)      // iPad Pro 12,9"
        let shots = [
            Shot(name: "gross-11-hell", family: .systemExtraLarge, size: ipad11, entry: today),
            Shot(name: "gross-11-dunkel", family: .systemExtraLarge, size: ipad11, dark: true, entry: today),
            Shot(name: "gross-11-gestern", family: .systemExtraLarge, size: ipad11, entry: yesterday),
            Shot(name: "gross-11-leer", family: .systemExtraLarge, size: ipad11, entry: empty),
            Shot(name: "gross-mini", family: .systemExtraLarge, size: mini, entry: today),
            Shot(name: "gross-12-9", family: .systemExtraLarge, size: ipad13, entry: today),
            Shot(name: "schmal-11", family: .systemLarge, size: CGSize(width: 342, height: 342), entry: today),
            Shot(name: "schmal-mini", family: .systemLarge, size: CGSize(width: 305.5, height: 305.5), entry: today),
            Shot(name: "schmal-mini-dunkel", family: .systemLarge, size: CGSize(width: 305.5, height: 305.5), dark: true,
                 entry: yesterday),
            // Die Kopfzeile, wenn es eng wird: „nicht verbunden“ bzw. Fehler-Symbol und „Heute ›“
            Shot(name: "schmal-mini-leer", family: .systemLarge, size: CGSize(width: 305.5, height: 305.5), entry: empty),
            Shot(name: "schmal-mini-fehler-gestern", family: .systemLarge, size: CGSize(width: 305.5, height: 305.5),
                 entry: yesterdaySyncProblem),
        ]

        var failed = 0
        for shot in shots {
            let url = out.appendingPathComponent(shot.name + ".png")
            if let png = render(shot) {
                do {
                    try png.write(to: url)
                    print("✓ \(url.path)")
                } catch {
                    failed += 1
                    print("FEHLER beim Schreiben von \(url.path): \(error)")
                }
            } else {
                failed += 1
                print("FEHLER: \(shot.name) ließ sich nicht zeichnen")
            }
        }
        exit(failed == 0 ? 0 : 1)
    }

    @MainActor
    static func render(_ shot: Shot) -> Data? {
        let view = HomeScreen(shot: shot)
        let renderer = ImageRenderer(content: view)
        renderer.scale = 2
        guard let image = renderer.cgImage else { return nil }
        return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    }
}

/// Das Widget auf einem schlichten Hintergrund, so groß wie am iPad
struct HomeScreen: View {
    let shot: Render.Shot

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)
        return WidgetView(entry: shot.entry, family: shot.family)
            .padding(16)
            .frame(width: shot.size.width, height: shot.size.height)
            .background(shape.fill(shot.dark ? Color(white: 0.11) : Color.white))
            .clipShape(shape)
            .padding(28)
            .background(
                LinearGradient(colors: shot.dark ? [Color(white: 0.05), Color(red: 0.1, green: 0.1, blue: 0.2)]
                                                 : [Color(red: 0.72, green: 0.78, blue: 0.9), Color(red: 0.86, green: 0.8, blue: 0.9)],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            )
            .environment(\.colorScheme, shot.dark ? .dark : .light)
    }
}

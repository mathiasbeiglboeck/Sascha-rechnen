import SwiftUI
import WidgetKit

@main
struct TagesregelnWidgetBundle: WidgetBundle {
    var body: some Widget {
        TagesregelnWidget()
    }
}

struct TagesregelnWidget: Widget {
    static let kind = "Tagesregeln"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind, provider: Provider()) { entry in
            FamilyView(entry: entry)
        }
        .configurationDisplayName("Tagesregeln")
        .description("Abends abhaken, welche Regeln du eingehalten hast, und die Sammlung 1–5 eintragen.")
        .supportedFamilies([.systemExtraLarge, .systemLarge])
    }
}

struct FamilyView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DayEntry

    var body: some View {
        WidgetView(entry: entry, family: family)
            .containerBackground(.background, for: .widget)
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> DayEntry {
        .sample()
    }

    func getSnapshot(in context: Context, completion: @escaping (DayEntry) -> Void) {
        // In der Widget-Galerie ein Beispiel, solange noch nichts eingetragen ist
        if context.isPreview && Store.shared.book().filledDays.isEmpty {
            completion(.sample())
        } else {
            completion(.current())
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<DayEntry>) -> Void) {
        Task {
            // Holt, was das andere iPad eingetragen hat (höchstens alle 10 Minuten, nach dem Tippen ohnehin schon geschehen)
            await Sync.runIfStale(maxAge: 10 * 60, waitingAtMost: 5)
            completion(Self.timeline(now: Date()))
        }
    }

    /// Jetzt, wann „gestern“ auf heute zurückspringt, und 4 Uhr früh (neuer Tag). Neu laden spätestens nach 30 Minuten.
    static func timeline(now: Date) -> Timeline<DayEntry> {
        let book = Store.shared.book()
        let meta = Store.shared.meta()
        let configured = Store.shared.server() != nil
        let boundary = Day.nextStart(after: now)
        var dates = [now, boundary]
        if let reset = meta.viewResetTime(now: now), reset < boundary { dates.append(reset) }
        let entries = dates.sorted().map { DayEntry.make(now: $0, book: book, meta: meta, configured: configured) }
        return Timeline(entries: entries, policy: .after(min(boundary, now.addingTimeInterval(30 * 60))))
    }
}

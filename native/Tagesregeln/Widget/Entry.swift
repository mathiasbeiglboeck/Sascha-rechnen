import Foundation
import WidgetKit

/// Was das Widget zu einem Zeitpunkt zeigt
struct DayEntry: TimelineEntry {
    var date: Date
    /// Der gezeigte Tag und heute (verschieden, wenn auf „gestern“ umgeschaltet)
    var day: String
    var today: String
    var rules: [Rule]
    /// Werte des gezeigten Tages: Kürzel oder „S“ → Wert
    var values: [String: Int]
    /// Die 7 Tage davor, ältester zuerst: Kürzel oder „S“ → Werte
    var history: [String: [Int?]]
    var configured: Bool
    var syncProblem: Bool

    var isYesterday: Bool { day != today }

    static let historyDays = 7

    /// Wie viele Regeln am gezeigten Tag eingehalten und nicht eingehalten sind
    var score: RuleCount {
        var c = RuleCount()
        for r in rules {
            switch values[r.id] {
            case 1?: c.kept += 1
            case 0?: c.broken += 1
            default: break
            }
        }
        return c
    }

    static func make(now: Date, book: Book, meta: Meta, configured: Bool) -> DayEntry {
        let today = Day.today(now)
        let day = meta.shownDay(now: now)
        let before = Day.range(historyDays, endingAt: Day.add(-1, to: day))
        var values: [String: Int] = [:]
        var history: [String: [Int?]] = [:]
        for key in book.rules.map(\.id) + [Book.sammlung] {
            if let v = book.value(key, on: day) { values[key] = v }
            history[key] = before.map { book.value(key, on: $0) }
        }
        return DayEntry(date: now, day: day, today: today, rules: book.rules, values: values, history: history,
                        configured: configured, syncProblem: configured && meta.lastError != nil)
    }

    static func current(now: Date = Date()) -> DayEntry {
        make(now: now, book: Store.shared.book(), meta: Store.shared.meta(), configured: Store.shared.server() != nil)
    }

    /// Beispiel für die Widget-Galerie und die Vorschau-Bilder
    static func sample(now: Date = Date(), yesterday: Bool = false) -> DayEntry {
        var book = Book.empty
        let today = Day.today(now)
        for (i, rule) in book.rules.enumerated() {
            for d in 1...historyDays {
                let v: Int? = (i * 3 + d * 5) % 9 == 0 ? nil : ((i + d) % 4 == 0 ? 0 : 1)
                book.set(rule.id, v, on: Day.add(-d, to: today), at: 1)
            }
        }
        let s = [4, 3, 2, 4, 5, 3, 4]
        for d in 1...historyDays { book.set(Book.sammlung, s[d - 1], on: Day.add(-d, to: today), at: 1) }
        for (i, rule) in book.rules.prefix(7).enumerated() { book.set(rule.id, i == 2 ? 0 : 1, on: today, at: 1) }
        book.set(Book.sammlung, 4, on: today, at: 1)
        var meta = Meta()
        if yesterday { meta.switchDay(now: now) }
        return make(now: now, book: book, meta: meta, configured: true)
    }
}

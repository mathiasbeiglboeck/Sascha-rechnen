import Foundation

// Tagesregeln: Mathias hakt jeden Abend ab, welche seiner Regeln (Seite 4 von „Sammeln & Erledigen“) er eingehalten hat,
// und trägt bei S die Sammlung des Tages ein (1 zerstreut … 5 ruhig und ganz bei einer Sache).
// Dieses File ist reines Foundation: Die Tests (Tests/main.swift) übersetzen es ohne App und ohne Widget.

/// Eine Regel: Kürzel (A1, H2 …) und kurzer Name. Die Einträge hängen am Kürzel, ein neuer Name ändert die Statistik nicht.
struct Rule: Codable, Hashable, Identifiable {
    var id: String
    var name: String

    /// Gruppe = Buchstaben am Anfang des Kürzels (A, H, T, K …)
    var group: String { String(id.prefix(while: { $0.isLetter })) }
}

/// Ein Eintrag für einen Tag. Regeln: v = 1 eingehalten, 0 nicht eingehalten. Sammlung: v = 1…5.
/// v = nil heißt gelöscht: Der Eintrag bleibt mit seiner Zeit, damit das Löschen auf allen Geräten ankommt.
/// t: wann eingetragen (Sekunden seit 1970). Beim Abgleich gewinnt je Feld der neuere Eintrag.
struct Mark: Codable, Hashable {
    var v: Int?
    var t: Double

    /// Schlägt a den Eintrag b? Bei gleicher Zeit entscheidet der Wert, damit jedes Gerät gleich zusammenführt.
    static func wins(_ a: Mark, over b: Mark) -> Bool {
        if a.t != b.t { return a.t > b.t }
        return (a.v ?? -1) > (b.v ?? -1)
    }
}

/// Alles, was die Geräte abgleichen: eine JSON-Datei auf dem Notizbuch-Server (/api/pdf/tagesregeln, wie Stille).
struct Book: Codable, Equatable {
    var version: Int = 1
    var rules: [Rule]
    /// Wann die Liste der Regeln zuletzt geändert wurde (0 = Vorgabe aus der App)
    var rulesT: Double
    /// Tag („2026-12-13“) → Kürzel oder „S“ → Eintrag
    var days: [String: [String: Mark]]

    /// Kürzel der Sammlung (1–5)
    static let sammlung = "S"

    static let defaultRules: [Rule] = [
        Rule(id: "A1", name: "Abend-Check-in"),
        Rule(id: "H1", name: "Handy clean"),
        Rule(id: "H2", name: "Handy nie bei Kindern"),
        Rule(id: "H3", name: "Handy nicht im Bett/Klo"),
        Rule(id: "T1", name: "Liste anschauen"),
        Rule(id: "T2", name: "Termine zuweisen"),
        Rule(id: "T3", name: "E-Mails checken"),
        Rule(id: "K1", name: "Ideen auf Ideenliste"),
        Rule(id: "K2", name: "Single Topic KI"),
        Rule(id: "K3", name: "KI erst nach Meditieren"),
    ]

    static var empty: Book { Book(rules: defaultRules, rulesT: 0, days: [:]) }

    func value(_ key: String, on day: String) -> Int? { days[day]?[key]?.v }

    /// Zusammenführen, kommutativ und idempotent: je Tag und Feld der neuere Eintrag, bei den Regeln die neuere Liste.
    func merged(with other: Book) -> Book {
        var out = self
        out.version = max(version, other.version)
        if other.rulesT > rulesT || (other.rulesT == rulesT && Book.signature(other.rules) > Book.signature(rules)) {
            out.rules = other.rules
            out.rulesT = other.rulesT
        }
        for (day, marks) in other.days {
            var mine = out.days[day] ?? [:]
            for (key, mark) in marks {
                if let have = mine[key], !Mark.wins(mark, over: have) { continue }
                mine[key] = mark
            }
            out.days[day] = mine
        }
        return out
    }

    private static func signature(_ rules: [Rule]) -> String {
        rules.map { "\($0.id)\t\($0.name)" }.joined(separator: "\n")
    }

    /// Ein Feld setzen (nil = löschen). time: jetzt, Sekunden seit 1970
    mutating func set(_ key: String, _ value: Int?, on day: String, at time: Double) {
        var marks = days[day] ?? [:]
        // Der neue Eintrag muss den alten schlagen, auch wenn die Uhr dieses Geräts etwas nachgeht
        let t = max(time, (marks[key]?.t ?? 0) + 0.001)
        marks[key] = Mark(v: value, t: t)
        days[day] = marks
    }

    /// Tippen: Derselbe Wert noch einmal löscht ihn, ein anderer ersetzt ihn
    mutating func toggle(_ key: String, _ value: Int, on day: String, at time: Double) {
        set(key, self.value(key, on: day) == value ? nil : value, on: day, at: time)
    }

    /// Tage mit mindestens einem Eintrag, aufsteigend
    var filledDays: [String] {
        days.filter { $0.value.values.contains { $0.v != nil } }.keys.sorted()
    }

    /// Kürzel mit Einträgen, die in der Liste der Regeln (nicht mehr) vorkommen, etwa nach dem Umbenennen eines Kürzels
    var formerKeys: [String] {
        let known = Set(rules.map(\.id) + [Book.sammlung])
        var keys = Set<String>()
        for marks in days.values { for (k, m) in marks where m.v != nil && !known.contains(k) { keys.insert(k) } }
        return keys.sorted()
    }

    /// Regeln als Text, eine je Zeile („A1 Abend-Check-in“), zum Bearbeiten in der App
    static func rulesText(_ rules: [Rule]) -> String {
        rules.map { "\($0.id) \($0.name)" }.joined(separator: "\n")
    }

    /// Umgekehrt: je Zeile Kürzel und Name. Leere Zeilen, doppelte Kürzel und „S“ (die Sammlung) fallen weg.
    static func parseRules(_ text: String) -> [Rule] {
        var seen = Set<String>()
        var out: [Rule] = []
        for raw in text.split(whereSeparator: \.isNewline) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { continue }
            let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
            let code = parts[0].trimmingCharacters(in: CharacterSet(charactersIn: ":).-–")).uppercased()
            guard !code.isEmpty, code.count <= 6, code != sammlung, !seen.contains(code) else { continue }
            let name = parts.count > 1
                ? parts[1].trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ":-–")))
                : ""
            seen.insert(code)
            out.append(Rule(id: code, name: name.isEmpty ? code : name))
        }
        return out
    }
}

/// Was nur dieses Gerät weiß (wird nicht abgeglichen)
struct Meta: Codable, Equatable {
    /// Eine Änderung von hier, die der Server vielleicht noch nicht hat
    var dirty = false
    /// Letzter erfolgreicher Abgleich (Sekunden seit 1970)
    var lastSync: Double?
    /// Fehler beim letzten Versuch (nil = ging)
    var lastError: String?
    /// Das Widget zeigt gestern statt heute (Knopf „‹ Gestern“), seit viewSetAt, höchstens viewMinutes lang
    var viewDay: String?
    var viewSetAt: Double?
    /// Stand der Daten, den TAGESREGELN.md für Sati zuletzt bekam, wann, und ob es schiefging
    var reportHash: String?
    var reportAt: Double?
    var reportError: String?

    /// So lange bleibt das Widget bei „gestern“, dann zeigt es wieder heute
    static let viewMinutes: Double = 15

    /// Der Tag, den das Widget zeigt: heute, oder gestern, wenn umgeschaltet (für höchstens 15 Minuten)
    func shownDay(now: Date) -> String {
        let today = Day.today(now)
        if let v = viewDay, v == Day.add(-1, to: today), let at = viewSetAt,
           now.timeIntervalSince1970 - at < Meta.viewMinutes * 60 {
            return v
        }
        return today
    }

    /// Wann das Widget von gestern wieder auf heute springt (nil = es zeigt schon heute)
    func viewResetTime(now: Date) -> Date? {
        guard shownDay(now: now) != Day.today(now), let at = viewSetAt else { return nil }
        return Date(timeIntervalSince1970: at + Meta.viewMinutes * 60)
    }

    /// Knopf im Widget: heute ↔ gestern
    mutating func switchDay(now: Date) {
        let today = Day.today(now)
        if shownDay(now: now) == today {
            viewDay = Day.add(-1, to: today)
            viewSetAt = now.timeIntervalSince1970
        } else {
            viewDay = nil
            viewSetAt = nil
        }
    }
}

/// Tage als „JJJJ-MM-TT“. Ein Tag beginnt um 4 Uhr früh: Wer nach Mitternacht abhakt, trägt noch für den Abend davor ein.
enum Day {
    static let startHour = 4
    /// Nur für Tests: feste Zeitzone statt der des Geräts
    static var timeZone: TimeZone?

    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone ?? TimeZone.current
        c.locale = Locale(identifier: "de_AT")
        return c
    }

    /// Nach der Uhr an der Wand: vor 4 Uhr zählt der Vortag (auch an den Tagen der Zeitumstellung)
    static func key(for date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day, .hour], from: date)
        let key = format(c)
        return (c.hour ?? 12) < startHour ? add(-1, to: key) : key
    }

    static func today(_ now: Date = Date()) -> String { key(for: now) }

    private static func format(_ c: DateComponents) -> String {
        String(format: "%04d-%02d-%02d", c.year ?? 2000, c.month ?? 1, c.day ?? 1)
    }

    /// Mittag dieses Tages (zum Rechnen mit Kalendertagen)
    static func noon(_ key: String) -> Date? {
        let p = key.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12))
    }

    static func add(_ n: Int, to key: String) -> String {
        let cal = calendar
        guard let d = noon(key), let e = cal.date(byAdding: .day, value: n, to: d) else { return key }
        return format(cal.dateComponents([.year, .month, .day], from: e))
    }

    /// Die n Tage bis einschließlich `last`, ältester zuerst
    static func range(_ n: Int, endingAt last: String) -> [String] {
        guard n > 0 else { return [] }
        return (0..<n).map { add($0 - (n - 1), to: last) }
    }

    /// Tage von a bis b (b − a)
    static func distance(from a: String, to b: String) -> Int {
        guard let da = noon(a), let db = noon(b) else { return 0 }
        return calendar.dateComponents([.day], from: da, to: db).day ?? 0
    }

    /// Wann der nächste Tag beginnt (4 Uhr früh)
    static func nextStart(after date: Date) -> Date {
        calendar.nextDate(after: date, matching: DateComponents(hour: startHour, minute: 0, second: 0),
                          matchingPolicy: .nextTime) ?? date.addingTimeInterval(86400)
    }

    private static let weekdaysShort = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"]
    private static let weekdaysLong = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"]
    private static let months = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September",
                                 "Oktober", "November", "Dezember"]

    private static func parts(_ key: String) -> (weekday: Int, day: Int, month: Int, year: Int)? {
        guard let d = noon(key) else { return nil }
        let c = calendar.dateComponents([.weekday, .day, .month, .year], from: d)
        return ((c.weekday ?? 1) - 1, c.day ?? 1, c.month ?? 1, c.year ?? 2000)
    }

    /// „So 13.12.“
    static func short(_ key: String) -> String {
        guard let p = parts(key) else { return key }
        return "\(weekdaysShort[p.weekday]) \(p.day).\(p.month)."
    }

    /// „Sonntag, 13. Dezember“
    static func long(_ key: String) -> String {
        guard let p = parts(key) else { return key }
        return "\(weekdaysLong[p.weekday]), \(p.day). \(months[p.month - 1])"
    }

    /// „So“
    static func weekday(_ key: String) -> String {
        guard let p = parts(key) else { return "" }
        return weekdaysShort[p.weekday]
    }

    /// „13.12.2026“
    static func numeric(_ key: String) -> String {
        guard let p = parts(key) else { return key }
        return "\(p.day).\(p.month).\(p.year)"
    }
}

import Foundation

/// Wie oft eine Regel eingehalten wurde (nur Tage mit Eintrag zählen)
struct RuleCount: Equatable {
    var kept = 0
    var broken = 0
    var total: Int { kept + broken }
    var rate: Double? { total > 0 ? Double(kept) / Double(total) : nil }
}

/// Sammlung: wie oft 1, 2, … 5
struct SammlungCount: Equatable {
    var counts = [Int](repeating: 0, count: 6) // Index 1…5
    var n: Int { counts[1...].reduce(0, +) }
    var mean: Double? {
        guard n > 0 else { return nil }
        let sum = (1...5).reduce(0) { $0 + $1 * counts[$1] }
        return Double(sum) / Double(n)
    }
}

enum Stats {
    static func count(_ rule: String, in book: Book, days: [String]) -> RuleCount {
        var c = RuleCount()
        for d in days {
            switch book.value(rule, on: d) {
            case 1?: c.kept += 1
            case 0?: c.broken += 1
            default: break
            }
        }
        return c
    }

    static func sammlung(in book: Book, days: [String]) -> SammlungCount {
        var c = SammlungCount()
        for d in days {
            if let v = book.value(Book.sammlung, on: d), (1...5).contains(v) { c.counts[v] += 1 }
        }
        return c
    }

    /// Wie viele Tage in Folge eingehalten, bis heute. Ist heute noch nichts eingetragen, zählt es ab gestern.
    static func streak(_ rule: String, in book: Book, today: String) -> Int {
        var day = book.value(rule, on: today) == nil ? Day.add(-1, to: today) : today
        var n = 0
        while book.value(rule, on: day) == 1, n < 100_000 {
            n += 1
            day = Day.add(-1, to: day)
        }
        return n
    }

    /// Die Tage eines Zeitraums: die letzten n Tage bis heute, oder (n = nil) alle seit dem ersten Eintrag
    static func window(_ n: Int?, book: Book, today: String) -> [String] {
        if let n { return Day.range(n, endingAt: today) }
        guard let first = book.filledDays.first else { return [] }
        return Day.range(max(Day.distance(from: first, to: today) + 1, 1), endingAt: today)
    }

    /// Sammlung an Tagen, an denen die Regel eingehalten wurde, und an Tagen, an denen nicht
    static func sammlungSplit(_ rule: String, in book: Book, days: [String]) -> (kept: SammlungCount, broken: SammlungCount) {
        var k = SammlungCount(), b = SammlungCount()
        for d in days {
            guard let s = book.value(Book.sammlung, on: d), (1...5).contains(s) else { continue }
            switch book.value(rule, on: d) {
            case 1?: k.counts[s] += 1
            case 0?: b.counts[s] += 1
            default: break
            }
        }
        return (k, b)
    }

    /// Wie viele Regeln an einem Tag eingehalten und nicht eingehalten wurden
    static func dayScore(_ book: Book, day: String) -> RuleCount {
        var c = RuleCount()
        for r in book.rules {
            switch book.value(r.id, on: day) {
            case 1?: c.kept += 1
            case 0?: c.broken += 1
            default: break
            }
        }
        return c
    }

    /// Zahl mit Komma, wie in Österreich: 3,4
    static func decimal(_ x: Double, digits: Int = 1) -> String {
        String(format: "%.\(digits)f", x).replacingOccurrences(of: ".", with: ",")
    }

    /// „5/6 (83 %)“ oder „–“
    static func describe(_ c: RuleCount) -> String {
        guard let r = c.rate else { return "–" }
        return "\(c.kept)/\(c.total) (\(Int((r * 100).rounded())) %)"
    }

    /// „Ø 3,4 (6)“ oder „–“
    static func describe(_ s: SammlungCount) -> String {
        guard let m = s.mean else { return "–" }
        return "Ø \(decimal(m)) (\(s.n))"
    }
}

/// TAGESREGELN.md für Sati, den Claude des Notizbuch-Ordners „me“: Überblick, Zusammenhänge und alle Tage
enum Report {
    static func markdown(_ book: Book, now: Date = Date()) -> String {
        let today = Day.today(now)
        let w7 = Day.range(7, endingAt: today)
        let w30 = Day.range(30, endingAt: today)
        let all = Stats.window(nil, book: book, today: today)
        let filled = book.filledDays
        var s = "# Tagesregeln – Statistik\n\n"
        s += "Automatisch geschrieben von der iPad-App „Tagesregeln“ (Widget am Homescreen); nicht von Hand ändern, "
        s += "jede Änderung im Widget schreibt die Datei neu. Stand: \(stamp(now)).\n\n"
        s += "Mathias hakt jeden Abend ab, welche seiner Tagesregeln er eingehalten hat (✓) und welche nicht (✗), "
        s += "und trägt bei S die Sammlung des Tages ein (1 zerstreut, 3 gemischt, 5 ruhig und ganz bei einer Sache). "
        s += "Ein Tag zählt bis 4 Uhr früh. · heißt: nichts eingetragen. "
        s += "Die Regeln im Wortlaut: Dokument „Sammeln & Erledigen“, S. 3–4.\n\n"

        s += "## Regeln\n\n"
        for r in book.rules { s += "- \(r.id): \(r.name)\n" }
        s += "- S: Sammlung 1–5\n\n"

        if filled.isEmpty {
            s += "Noch keine Einträge.\n"
            return s
        }
        s += "Einträge an \(filled.count) Tag\(filled.count == 1 ? "" : "en"), seit \(Day.numeric(filled[0])).\n\n"

        s += "## Überblick (heute = \(Day.short(today)))\n\n"
        s += "Eingehalten / Tage mit Eintrag. Serie = Tage in Folge eingehalten bis heute (oder gestern, wenn heute noch leer).\n\n"
        s += "| Regel | 7 Tage | 30 Tage | gesamt | Serie |\n|---|---|---|---|---|\n"
        for r in book.rules {
            s += "| \(r.id) \(r.name) | \(Stats.describe(Stats.count(r.id, in: book, days: w7))) | "
            s += "\(Stats.describe(Stats.count(r.id, in: book, days: w30))) | "
            s += "\(Stats.describe(Stats.count(r.id, in: book, days: all))) | \(Stats.streak(r.id, in: book, today: today)) |\n"
        }
        s += "| S Sammlung | \(Stats.describe(Stats.sammlung(in: book, days: w7))) | "
        s += "\(Stats.describe(Stats.sammlung(in: book, days: w30))) | "
        s += "\(Stats.describe(Stats.sammlung(in: book, days: all))) | |\n\n"

        let counts = Stats.sammlung(in: book, days: all)
        if counts.n > 0 {
            s += "Sammlung gesamt: " + (1...5).map { "\($0): \(counts.counts[$0]) ×" }.joined(separator: ", ") + "\n\n"
        }

        // Zusammenhang Regel ↔ Sammlung (nur, wo beide Seiten mindestens 3 Tage haben)
        var rows: [String] = []
        for r in book.rules {
            let split = Stats.sammlungSplit(r.id, in: book, days: all)
            guard split.kept.n >= 3, split.broken.n >= 3, let a = split.kept.mean, let b = split.broken.mean else { continue }
            rows.append("| \(r.id) \(r.name) | \(Stats.decimal(a)) (\(split.kept.n)) | \(Stats.decimal(b)) (\(split.broken.n)) | "
                + "\(a >= b ? "+" : "−")\(Stats.decimal(abs(a - b))) |")
        }
        s += "## Sammlung je nachdem, ob eine Regel eingehalten wurde\n\n"
        if rows.isEmpty {
            s += "Noch zu wenige Tage (je Regel braucht es mindestens 3 Tage mit ✓ und 3 mit ✗, jeweils mit S).\n\n"
        } else {
            s += "Ø Sammlung an Tagen mit ✓ bzw. ✗ (Anzahl Tage). Nur ein Zusammenhang, keine Ursache.\n\n"
            s += "| Regel | Ø S mit ✓ | Ø S mit ✗ | Unterschied |\n|---|---|---|---|\n"
            s += rows.joined(separator: "\n") + "\n\n"
        }

        let keys = book.rules.map(\.id) + book.formerKeys
        s += "## Alle Tage (neueste zuerst)\n\n"
        s += "| Tag | " + keys.joined(separator: " | ") + " | S |\n"
        s += "|---|" + String(repeating: "---|", count: keys.count + 1) + "\n"
        for d in filled.reversed() {
            let cells = keys.map { k -> String in
                switch book.value(k, on: d) {
                case 1?: return "✓"
                case 0?: return "✗"
                default: return "·"
                }
            }
            let sv = book.value(Book.sammlung, on: d).map(String.init) ?? "·"
            s += "| \(d) \(Day.weekday(d)) | " + cells.joined(separator: " | ") + " | \(sv) |\n"
        }
        if !book.formerKeys.isEmpty {
            s += "\nFrühere Kürzel (nicht mehr in der Liste): \(book.formerKeys.joined(separator: ", ")).\n"
        }
        return s
    }

    /// „So 13.12.2026, 21:45“
    static func stamp(_ date: Date) -> String {
        let cal = Day.calendar
        let c = cal.dateComponents([.hour, .minute], from: date)
        let day = Day.calendar.dateComponents([.year, .month, .day], from: date)
        let key = String(format: "%04d-%02d-%02d", day.year ?? 2000, day.month ?? 1, day.day ?? 1)
        return "\(Day.weekday(key)) \(Day.numeric(key)), " + String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    /// Prüfsumme (FNV-1a, 64 Bit): Hat sich der Stand seit der letzten TAGESREGELN.md geändert?
    static func checksum(_ data: Data) -> String {
        var h: UInt64 = 0xcbf2_9ce4_8422_2325
        for b in data {
            h ^= UInt64(b)
            h = h &* 0x0000_0100_0000_01b3
        }
        return String(h, radix: 16)
    }
}

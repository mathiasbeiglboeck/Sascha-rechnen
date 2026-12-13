import Foundation

// Logik-Tests ohne App und ohne Widget (Datenmodell, Tage, Zusammenführen, Statistik, TAGESREGELN.md).
// Aufruf über Tools/check.sh, oder: xcrun swiftc Shared/Model.swift Shared/Stats.swift Tests/main.swift -o /tmp/t && /tmp/t

var checks = 0
var failures = 0

func check(_ condition: Bool, _ message: String, line: Int = #line) {
    checks += 1
    if !condition {
        failures += 1
        print("FEHLER (Zeile \(line)): \(message)")
    }
}

func eq<T: Equatable>(_ a: T, _ b: T, _ message: String, line: Int = #line) {
    checks += 1
    if a != b {
        failures += 1
        print("FEHLER (Zeile \(line)): \(message): \(a) ≠ \(b)")
    }
}

let vienna = TimeZone(identifier: "Europe/Vienna")!
Day.timeZone = vienna

/// „2026-12-14 03:59“, Wiener Zeit
func date(_ s: String) -> Date {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = vienna
    f.dateFormat = "yyyy-MM-dd HH:mm"
    return f.date(from: s)!
}

// MARK: Tage

eq(Day.key(for: date("2026-12-14 03:59")), "2026-12-13", "vor 4 Uhr zählt der Vortag")
eq(Day.key(for: date("2026-12-14 04:00")), "2026-12-14", "ab 4 Uhr der neue Tag")
eq(Day.key(for: date("2026-12-13 23:30")), "2026-12-13", "am Abend")
eq(Day.key(for: date("2026-12-13 00:00")), "2026-12-12", "Mitternacht")
eq(Day.key(for: date("2027-01-01 02:00")), "2026-12-31", "Silvester nach Mitternacht")
eq(Day.key(for: date("2026-03-29 03:30")), "2026-03-28", "Sommerzeit: 3:30 noch der Vortag")
eq(Day.key(for: date("2026-03-29 04:30")), "2026-03-29", "Sommerzeit: 4:30 der neue Tag")
eq(Day.key(for: date("2026-10-25 02:30")), "2026-10-24", "Winterzeit: 2:30 noch der Vortag")
eq(Day.key(for: date("2026-10-25 04:10")), "2026-10-25", "Winterzeit: 4:10 der neue Tag")

eq(Day.add(1, to: "2026-12-31"), "2027-01-01", "Jahreswechsel")
eq(Day.add(-1, to: "2026-03-01"), "2026-02-28", "Februar")
eq(Day.add(-1, to: "2028-03-01"), "2028-02-29", "Schaltjahr")
eq(Day.add(1, to: "2026-03-28"), "2026-03-29", "über die Sommerzeit")
eq(Day.add(-30, to: "2026-12-13"), "2026-11-13", "30 Tage zurück")
eq(Day.range(3, endingAt: "2026-12-13"), ["2026-12-11", "2026-12-12", "2026-12-13"], "range")
eq(Day.range(0, endingAt: "2026-12-13"), [], "range leer")
eq(Day.distance(from: "2026-12-01", to: "2026-12-13"), 12, "distance")
eq(Day.distance(from: "2026-03-28", to: "2026-03-30"), 2, "distance über die Sommerzeit")
eq(Day.short("2026-12-13"), "So 13.12.", "short")
eq(Day.long("2026-01-05"), "Montag, 5. Jänner", "long")
eq(Day.weekday("2026-12-14"), "Mo", "weekday")
eq(Day.numeric("2026-12-13"), "13.12.2026", "numeric")
eq(Day.nextStart(after: date("2026-12-13 21:00")), date("2026-12-14 04:00"), "nächster Tagesbeginn am Abend")
eq(Day.nextStart(after: date("2026-12-14 02:00")), date("2026-12-14 04:00"), "nächster Tagesbeginn nach Mitternacht")
eq(Day.nextStart(after: date("2026-12-14 04:00")), date("2026-12-15 04:00"), "genau um 4 Uhr: der nächste")

// MARK: Eintragen

let today = "2026-12-13"
var t = Book.empty
t.toggle("H2", 1, on: today, at: 10)
eq(t.value("H2", on: today), 1, "✓")
t.toggle("H2", 0, on: today, at: 11)
eq(t.value("H2", on: today), 0, "✗ ersetzt ✓")
t.toggle("H2", 0, on: today, at: 12)
eq(t.value("H2", on: today), nil, "noch einmal ✗ löscht")
t.toggle("H2", 1, on: today, at: 5)
eq(t.value("H2", on: today), 1, "Uhr geht nach: der neue Eintrag gilt trotzdem")
check(t.days[today]!["H2"]!.t > 12, "seine Zeit liegt nach der alten")
t.toggle("S", 4, on: today, at: 20)
t.toggle("S", 2, on: today, at: 21)
eq(t.value("S", on: today), 2, "Sammlung 2 ersetzt 4")

// MARK: Zusammenführen

var a = Book.empty, b = Book.empty
a.set("H1", 1, on: today, at: 100)
b.set("H1", 0, on: today, at: 200)
b.set("S", 4, on: today, at: 150)
a.set("K1", 1, on: "2026-12-12", at: 50)
let ab = a.merged(with: b)
eq(ab, b.merged(with: a), "kommutativ")
eq(ab.value("H1", on: today), 0, "der neuere Eintrag gewinnt")
eq(ab.value("S", on: today), 4, "Sammlung kommt mit")
eq(ab.value("K1", on: "2026-12-12"), 1, "anderer Tag kommt mit")
eq(ab.merged(with: ab), ab, "idempotent")
var c = ab
c.set("H1", nil, on: today, at: 300)
eq(ab.merged(with: c).value("H1", on: today), nil, "Löschen kommt an")
var x = Book.empty, y = Book.empty
x.set("K1", 1, on: today, at: 500)
y.set("K1", 0, on: today, at: 500)
eq(x.merged(with: y), y.merged(with: x), "gleiche Zeit: alle Geräte entscheiden gleich")
var r1 = Book.empty, r2 = Book.empty
r1.rules = [Rule(id: "A1", name: "neu")]
r1.rulesT = 10
r2.set("A1", 1, on: today, at: 20)
eq(r2.merged(with: r1).rules, [Rule(id: "A1", name: "neu")], "neuere Regel-Liste gewinnt")
eq(r1.merged(with: r2).rules, [Rule(id: "A1", name: "neu")], "neuere Regel-Liste gewinnt (andersherum)")

/// Zufällige Bücher: Zusammenführen muss kommutativ, assoziativ und idempotent sein
struct LCG {
    var s: UInt64
    mutating func int(_ n: Int) -> Int {
        s = s &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return Int((s >> 33) % UInt64(n))
    }
}
var rng = LCG(s: 42)
func randomBook() -> Book {
    var book = Book.empty
    for _ in 0..<rng.int(30) {
        let day = Day.add(-rng.int(10), to: today)
        let key = ["A1", "H1", "H2", "S"][rng.int(4)]
        let v: Int? = rng.int(5) == 0 ? nil : (key == "S" ? 1 + rng.int(5) : rng.int(2))
        book.set(key, v, on: day, at: Double(rng.int(50)))
    }
    if rng.int(3) == 0 {
        book.rules = [Rule(id: "X\(rng.int(3))", name: "neu \(rng.int(2))")]
        book.rulesT = Double(rng.int(4))
    }
    return book
}
for _ in 0..<300 {
    let p = randomBook(), q = randomBook(), r = randomBook()
    eq(p.merged(with: q), q.merged(with: p), "kommutativ (zufällig)")
    eq(p.merged(with: q).merged(with: r), p.merged(with: q.merged(with: r)), "assoziativ (zufällig)")
    eq(p.merged(with: p), p, "idempotent (zufällig)")
    eq(p.merged(with: q).merged(with: q), p.merged(with: q), "zweimal dasselbe ändert nichts (zufällig)")
}

// MARK: JSON

let enc = JSONEncoder()
enc.outputFormatting = [.sortedKeys]
let data = try! enc.encode(ab)
eq(try! JSONDecoder().decode(Book.self, from: data), ab, "JSON hin und zurück")
var del = Book.empty
del.set("H1", nil, on: today, at: 7)
let js = String(data: try! enc.encode(del), encoding: .utf8)!
check(js.contains("\"H1\":{\"t\":7}"), "gelöschter Eintrag hat nur t: \(js)")

// MARK: Statistik

var s = Book.empty
for (i, v) in [1, 1, 0, 1, 1, 1].enumerated() { s.set("H1", v, on: Day.add(i - 5, to: today), at: 1) } // 8.–13.12.
eq(Stats.streak("H1", in: s, today: today), 3, "Serie bis heute")
let w7 = Day.range(7, endingAt: today)
eq(Stats.count("H1", in: s, days: w7), RuleCount(kept: 5, broken: 1), "Zählung 7 Tage")
eq(Stats.count("H1", in: s, days: w7).rate!, 5.0 / 6, "Quote")
s.set("H1", nil, on: today, at: 2)
eq(Stats.streak("H1", in: s, today: today), 2, "heute leer: Serie ab gestern")
eq(Stats.streak("K3", in: s, today: today), 0, "keine Einträge: Serie 0")
for (i, v) in [2, 4, 5, 3].enumerated() { s.set("S", v, on: Day.add(-i, to: today), at: 1) }
let sc = Stats.sammlung(in: s, days: w7)
eq(sc.n, 4, "Sammlung: Anzahl")
eq(sc.mean!, 3.5, "Sammlung: Mittel")
eq(sc.counts, [0, 0, 1, 1, 1, 1], "Sammlung: Verteilung")
eq(Stats.window(nil, book: s, today: today).count, 6, "alle Tage seit dem ersten Eintrag")
eq(Stats.window(nil, book: .empty, today: today), [], "alle Tage, ohne Einträge")
eq(Stats.decimal(3.5), "3,5", "Komma")
eq(Stats.describe(RuleCount(kept: 5, broken: 1)), "5/6 (83 %)", "Beschreibung")
eq(Stats.describe(RuleCount()), "–", "Beschreibung leer")
eq(Stats.describe(sc), "Ø 3,5 (4)", "Beschreibung Sammlung")
eq(Stats.dayScore(s, day: "2026-12-10"), RuleCount(kept: 0, broken: 1), "Tageswertung")

var z = Book.empty
let ds = Day.range(6, endingAt: today)
let hv = [1, 1, 1, 0, 0, 0], sv = [5, 4, 4, 2, 3, 1]
for i in 0..<6 {
    z.set("K3", hv[i], on: ds[i], at: 1)
    z.set("S", sv[i], on: ds[i], at: 1)
}
let split = Stats.sammlungSplit("K3", in: z, days: ds)
eq(split.kept.mean!, 13.0 / 3, "Sammlung mit ✓")
eq(split.broken.mean!, 2.0, "Sammlung mit ✗")

// MARK: Regeln als Text

let parsed = Book.parseRules("A1 Abend-Check-in\nh2: Handy nie bei Kindern\n\nS Sammlung\nA1 doppelt\nX9\n  T1)  Liste anschauen ")
eq(parsed, [Rule(id: "A1", name: "Abend-Check-in"), Rule(id: "H2", name: "Handy nie bei Kindern"),
            Rule(id: "X9", name: "X9"), Rule(id: "T1", name: "Liste anschauen")], "Regeln aus Text")
eq(Book.parseRules(Book.rulesText(Book.defaultRules)), Book.defaultRules, "Text hin und zurück")
eq(Book.defaultRules.map(\.group), ["A", "H", "H", "H", "T", "T", "T", "K", "K", "K"], "Gruppen")
var former = Book.empty
former.set("Z1", 1, on: today, at: 1)
eq(former.formerKeys, ["Z1"], "frühere Kürzel")

// MARK: Gestern im Widget

var m = Meta()
let evening = date("2026-12-13 22:00")
eq(m.shownDay(now: evening), "2026-12-13", "zeigt heute")
eq(m.viewResetTime(now: evening), nil, "kein Rücksprung nötig")
m.switchDay(now: evening)
eq(m.shownDay(now: evening), "2026-12-12", "zeigt gestern")
eq(m.shownDay(now: evening.addingTimeInterval(14 * 60)), "2026-12-12", "nach 14 Minuten noch gestern")
eq(m.shownDay(now: evening.addingTimeInterval(16 * 60)), "2026-12-13", "nach 16 Minuten wieder heute")
eq(m.viewResetTime(now: evening), evening.addingTimeInterval(15 * 60), "Rücksprung nach 15 Minuten")
m.switchDay(now: evening.addingTimeInterval(60))
eq(m.shownDay(now: evening.addingTimeInterval(60)), "2026-12-13", "Knopf noch einmal: heute")
var m2 = Meta()
m2.switchDay(now: date("2026-12-14 03:55"))
eq(m2.shownDay(now: date("2026-12-14 03:55")), "2026-12-12", "um 3:55 ist gestern der 12.")
eq(m2.shownDay(now: date("2026-12-14 04:05")), "2026-12-14", "um 4:05 wieder heute")

// MARK: TAGESREGELN.md

let md = Report.markdown(s, now: evening)
check(md.contains("Stand: So 13.12.2026, 22:00"), "Bericht: Stand")
check(md.contains("| H1 Handy clean | 4/5 (80 %) |"), "Bericht: H1 in 7 Tagen")
check(md.contains("| S Sammlung | Ø 3,5 (4) |"), "Bericht: Sammlung")
// Spalten: A1, H1, H2, H3, T1, T2, T3, K1, K2, K3, dann S
check(md.contains("| 2026-12-13 So | · | · | · | · | · | · | · | · | · | · | 2 |\n"), "Bericht: Zeile von heute (H1 gelöscht)")
check(md.contains("| 2026-12-10 Do | · | ✗ | · | · | · | · | · | · | · | · | 3 |\n"), "Bericht: Zeile mit ✗")
check(md.contains("| Tag | A1 | H1 | H2 | H3 | T1 | T2 | T3 | K1 | K2 | K3 | S |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n"), "Bericht: Kopf der Tagestabelle")
check(!md.contains("2026-12-07"), "Bericht: Tage ohne Eintrag fehlen")
check(md.contains("Einträge an 6 Tagen, seit 8.12.2026"), "Bericht: Anzahl Tage")
check(Report.markdown(.empty, now: evening).contains("Noch keine Einträge"), "Bericht ohne Einträge")
let mdz = Report.markdown(z, now: evening)
check(mdz.contains("| K3 KI erst nach Meditieren | 4,3 (3) | 2,0 (3) | +2,3 |"), "Bericht: Zusammenhang")
eq(Report.checksum(Data("abc".utf8)), "e71fa2190541574b", "FNV-1a")

print("\(checks) Prüfungen, \(failures) Fehler")
exit(failures == 0 ? 0 : 1)

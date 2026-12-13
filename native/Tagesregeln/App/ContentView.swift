import Charts
import SwiftUI

/// Die App: oben heute (wie das Widget, nur größer), darunter Statistik und Verlauf (dort lassen sich alte Tage ändern)
struct ContentView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var showSettings = false
    @State private var yesterday = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 32) {
                    TodaySection(yesterday: $yesterday)
                    StatsSection()
                    HistorySection()
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 16)
                .frame(maxWidth: 880)
                .frame(maxWidth: .infinity)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("Tagesregeln")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    SyncStatus()
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showSettings = true
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Einstellungen")
                }
            }
            .refreshable { await model.sync() }
        }
        .sheet(isPresented: $showSettings) {
            SettingsView().environment(model)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                model.reload()
                Task { await model.sync() }
            }
        }
        .alert("Mit diesem Server abgleichen?", isPresented: pendingBinding, presenting: model.pendingServer) { s in
            Button("Verbinden") {
                model.connect(s)
                model.pendingServer = nil
            }
            Button("Abbrechen", role: .cancel) { model.pendingServer = nil }
        } message: { s in
            Text("Die Tagesregeln würden über \(s.url.host ?? s.url.absoluteString) abgeglichen.")
        }
    }

    private var pendingBinding: Binding<Bool> {
        Binding(get: { model.pendingServer != nil }, set: { if !$0 { model.pendingServer = nil } })
    }
}

// MARK: - Heute

struct TodaySection: View {
    @Environment(AppModel.self) private var model
    @Binding var yesterday: Bool

    var body: some View {
        let today = Day.today()
        let day = yesterday ? Day.add(-1, to: today) : today
        let book = model.book
        let score = Stats.dayScore(book, day: day)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(yesterday ? "Gestern" : "Heute")
                        .font(.largeTitle.bold())
                        .foregroundStyle(yesterday ? Color.orange : Color.primary)
                    Text(Day.long(day))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if score.total > 0 {
                    Text("\(score.kept) ✓  \(score.broken) ✗")
                        .font(.headline.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .padding(.trailing, 8)
                }
                Picker("Tag", selection: $yesterday) {
                    Text("Gestern").tag(true)
                    Text("Heute").tag(false)
                }
                .pickerStyle(.segmented)
                .frame(width: 190)
            }
            Card {
                VStack(spacing: 0) {
                    ForEach(book.rules) { rule in
                        if rule.id != book.rules.first?.id { Divider().padding(.leading, 72) }
                        RuleLine(rule: rule, value: book.value(rule.id, on: day)) { v in
                            model.toggle(rule.id, v, on: day)
                        }
                    }
                    Divider()
                    SammlungLine(value: book.value(Book.sammlung, on: day)) { v in
                        model.toggle(Book.sammlung, v, on: day)
                    }
                }
            }
        }
    }
}

struct RuleLine: View {
    let rule: Rule
    let value: Int?
    let tap: (Int) -> Void

    var body: some View {
        HStack(spacing: 14) {
            CodeTag(code: rule.id)
            Text(rule.name)
            Spacer(minLength: 8)
            ChoiceButton(symbol: "checkmark", color: Look.kept, selected: value == 1) { tap(1) }
                .accessibilityLabel("\(rule.name) eingehalten")
            ChoiceButton(symbol: "xmark", color: Look.broken, selected: value == 0) { tap(0) }
                .accessibilityLabel("\(rule.name) nicht eingehalten")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 7)
    }
}

struct SammlungLine: View {
    let value: Int?
    let tap: (Int) -> Void

    var body: some View {
        HStack(spacing: 14) {
            CodeTag(code: Book.sammlung)
            VStack(alignment: .leading, spacing: 2) {
                Text("Sammlung")
                Text("1 zerstreut · 3 gemischt · 5 ruhig und ganz bei einer Sache")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            ForEach(1...5, id: \.self) { n in
                Button {
                    tap(n)
                } label: {
                    Text("\(n)")
                        .font(.system(size: 19, weight: .semibold, design: .rounded))
                        .foregroundStyle(value == n ? Color.white : Color.primary)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(value == n ? Look.sammlung : Color.clear))
                        .overlay(Circle().strokeBorder(value == n ? Look.sammlung : Look.empty, lineWidth: 1.5))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Sammlung \(n)")
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }
}

struct ChoiceButton: View {
    let symbol: String
    let color: Color
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(selected ? Color.white : Color.secondary)
                .frame(width: 44, height: 44)
                .background(Circle().fill(selected ? color : Color.clear))
                .overlay(Circle().strokeBorder(selected ? color : Look.empty, lineWidth: 1.5))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }
}

/// Kürzel in der Farbe seiner Gruppe
struct CodeTag: View {
    let code: String

    var body: some View {
        let color = Look.color(for: code)
        return Text(code)
            .font(.system(size: 15, weight: .bold, design: .rounded))
            .foregroundStyle(color)
            .frame(width: 42, height: 28)
            .background(RoundedRectangle(cornerRadius: 7).fill(color.opacity(0.15)))
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16).fill(Color(uiColor: .secondarySystemGroupedBackground)))
    }
}

/// Oben links: wann zuletzt abgeglichen, oder was fehlt
struct SyncStatus: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 6) {
            if model.syncing {
                ProgressView().controlSize(.small)
            } else if model.server == nil {
                Image(systemName: "icloud.slash").foregroundStyle(.orange)
            } else if model.meta.lastError != nil {
                Image(systemName: "exclamationmark.icloud").foregroundStyle(.orange)
            } else {
                Image(systemName: "checkmark.icloud").foregroundStyle(.secondary)
            }
            Text(text)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }

    private var text: String {
        if model.server == nil { return "nicht verbunden" }
        if let e = model.meta.lastError { return e }
        guard let t = model.meta.lastSync else { return "noch nicht abgeglichen" }
        return "abgeglichen " + Clock.describe(Date(timeIntervalSince1970: t))
    }
}

enum Clock {
    /// „21:45“ heute, sonst „12.12. 21:45“
    static func describe(_ date: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "de_AT")
        f.dateFormat = Calendar.current.isDateInToday(date) ? "HH:mm" : "d.M. HH:mm"
        return f.string(from: date)
    }
}

// MARK: - Statistik

struct StatsSection: View {
    @Environment(AppModel.self) private var model
    @State private var range = 30

    var body: some View {
        let book = model.book
        let today = Day.today()
        let days = Stats.window(range == 0 ? nil : range, book: book, today: today)
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Statistik").font(.title2.bold())
                Spacer()
                Picker("Zeitraum", selection: $range) {
                    Text("7 Tage").tag(7)
                    Text("30 Tage").tag(30)
                    Text("90 Tage").tag(90)
                    Text("Alle").tag(0)
                }
                .pickerStyle(.segmented)
                .frame(width: 320)
            }
            Card {
                VStack(spacing: 0) {
                    ForEach(book.rules) { rule in
                        if rule.id != book.rules.first?.id { Divider().padding(.leading, 72) }
                        RateLine(rule: rule,
                                 count: Stats.count(rule.id, in: book, days: days),
                                 streak: Stats.streak(rule.id, in: book, today: today),
                                 strip: days.suffix(30).map { book.value(rule.id, on: $0) })
                    }
                }
            }
            SammlungCard(book: book, days: days)
            CorrelationCard(book: book, days: days)
        }
    }
}

struct RateLine: View {
    let rule: Rule
    let count: RuleCount
    let streak: Int
    let strip: [Int?]

    var body: some View {
        HStack(spacing: 14) {
            CodeTag(code: rule.id)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text(rule.name)
                    Spacer(minLength: 8)
                    Text(count.rate.map { "\(Int(($0 * 100).rounded())) %" } ?? "–")
                        .font(.body.monospacedDigit().weight(.semibold))
                    Text("\(count.kept)/\(count.total)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .frame(width: 52, alignment: .trailing)
                }
                RateBar(rate: count.rate)
                Strip(values: strip)
            }
            VStack(spacing: 0) {
                Text("\(streak)").font(.title3.monospacedDigit().bold())
                Text("in Folge").font(.caption2).foregroundStyle(.secondary)
            }
            .frame(width: 56)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }
}

struct RateBar: View {
    let rate: Double?

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.secondary.opacity(0.15))
                if let rate {
                    Capsule().fill(Look.kept.opacity(0.8)).frame(width: max(4, g.size.width * rate))
                }
            }
        }
        .frame(height: 6)
    }
}

/// Tage als kleine Kästchen: grün eingehalten, rot nicht, grau leer
struct Strip: View {
    let values: [Int?]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(values.indices, id: \.self) { i in
                RoundedRectangle(cornerRadius: 2)
                    .fill(values[i] == 1 ? Look.kept : values[i] == 0 ? Look.broken : Color.secondary.opacity(0.15))
                    .frame(width: 9, height: 9)
            }
        }
    }
}

struct SammlungPoint: Identifiable {
    let id: String
    let date: Date
    let value: Int
}

struct SammlungCard: View {
    let book: Book
    let days: [String]

    var body: some View {
        let s = Stats.sammlung(in: book, days: days)
        let points = days.compactMap { d -> SammlungPoint? in
            guard let v = book.value(Book.sammlung, on: d), let date = Day.noon(d) else { return nil }
            return SammlungPoint(id: d, date: date, value: v)
        }
        return Card {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 14) {
                    CodeTag(code: Book.sammlung)
                    Text("Sammlung")
                    Spacer()
                    Text(s.mean.map { "Ø " + Stats.decimal($0) } ?? "–")
                        .font(.title3.bold().monospacedDigit())
                    Text(s.n == 1 ? "1 Tag" : "\(s.n) Tage")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if points.count >= 2 {
                    Chart(points) { p in
                        LineMark(x: .value("Tag", p.date, unit: .day), y: .value("Sammlung", p.value))
                            .foregroundStyle(Look.sammlung.opacity(0.45))
                        PointMark(x: .value("Tag", p.date, unit: .day), y: .value("Sammlung", p.value))
                            .foregroundStyle(Look.sammlung)
                    }
                    .chartYScale(domain: 1...5)
                    .chartYAxis { AxisMarks(values: [1, 2, 3, 4, 5]) }
                    .frame(height: 150)
                }
                HStack(spacing: 8) {
                    ForEach(1...5, id: \.self) { n in
                        VStack(spacing: 2) {
                            Text("\(s.counts[n])").font(.headline.monospacedDigit())
                            Text("× \(n)").font(.caption).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Look.sammlung.opacity(0.05 + 0.04 * Double(n))))
                    }
                }
            }
            .padding(16)
        }
    }
}

/// Sammlung an Tagen mit ✓ und mit ✗, je Regel (nur, wo beide Seiten mindestens 2 Tage haben)
struct CorrelationCard: View {
    let book: Book
    let days: [String]

    struct Row: Identifiable {
        let id: String
        let name: String
        let kept: Double
        let keptN: Int
        let broken: Double
        let brokenN: Int
    }

    var body: some View {
        let rows = book.rules.compactMap { r -> Row? in
            let split = Stats.sammlungSplit(r.id, in: book, days: days)
            guard split.kept.n >= 2, split.broken.n >= 2, let a = split.kept.mean, let b = split.broken.mean else { return nil }
            return Row(id: r.id, name: r.name, kept: a, keptN: split.kept.n, broken: b, brokenN: split.broken.n)
        }
        return Card {
            VStack(alignment: .leading, spacing: 10) {
                Text("Sammlung mit und ohne Regel").font(.headline)
                if rows.isEmpty {
                    Text("Sobald eine Regel an mindestens zwei Tagen eingehalten und an zwei nicht eingehalten wurde (jeweils mit Sammlung), steht hier die durchschnittliche Sammlung an diesen Tagen.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                } else {
                    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
                        GridRow {
                            Text("")
                            Text("Ø mit ✓").font(.caption).foregroundStyle(.secondary)
                            Text("Ø mit ✗").font(.caption).foregroundStyle(.secondary)
                            Text("Unterschied").font(.caption).foregroundStyle(.secondary)
                        }
                        ForEach(rows) { row in
                            GridRow {
                                HStack(spacing: 8) {
                                    CodeTag(code: row.id)
                                    Text(row.name).lineLimit(1)
                                }
                                Text("\(Stats.decimal(row.kept)) (\(row.keptN))").monospacedDigit()
                                Text("\(Stats.decimal(row.broken)) (\(row.brokenN))").monospacedDigit()
                                Text((row.kept >= row.broken ? "+" : "−") + Stats.decimal(abs(row.kept - row.broken)))
                                    .monospacedDigit()
                                    .foregroundStyle(row.kept >= row.broken ? Look.kept : Look.broken)
                            }
                        }
                    }
                    Text("Nur ein Zusammenhang, keine Ursache. In Klammern: Anzahl Tage.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(16)
        }
    }
}

// MARK: - Verlauf

struct HistorySection: View {
    @Environment(AppModel.self) private var model
    @State private var count = 21

    var body: some View {
        let book = model.book
        let today = Day.today()
        let days = Array(Day.range(count, endingAt: today).reversed())
        let keys = book.rules.map(\.id)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("Verlauf").font(.title2.bold())
                Spacer()
                Text("Tippen ändert: ✓ → ✗ → leer, bei S 1 → … → 5 → leer")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Card {
                Grid(horizontalSpacing: 4, verticalSpacing: 4) {
                    GridRow {
                        Text("")
                        ForEach(keys, id: \.self) { k in
                            Text(k)
                                .font(.caption.bold())
                                .foregroundStyle(Look.color(for: k))
                        }
                        Text(Book.sammlung)
                            .font(.caption.bold())
                            .foregroundStyle(Look.sammlung)
                    }
                    ForEach(days, id: \.self) { d in
                        GridRow {
                            Text(Day.short(d))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(d == today ? Color.primary : Color.secondary)
                                .gridColumnAlignment(.leading)
                            ForEach(keys, id: \.self) { k in
                                let v = book.value(k, on: d)
                                Cell(text: v == 1 ? "✓" : v == 0 ? "✗" : "",
                                     fill: v == 1 ? Look.kept : v == 0 ? Look.broken : nil) {
                                    model.set(k, v == nil ? 1 : v == 1 ? 0 : nil, on: d)
                                }
                            }
                            let s = book.value(Book.sammlung, on: d)
                            Cell(text: s.map(String.init) ?? "", fill: s == nil ? nil : Look.sammlung) {
                                model.set(Book.sammlung, s == nil ? 1 : (s! >= 5 ? nil : s! + 1), on: d)
                            }
                        }
                    }
                }
                .padding(14)
            }
            Button("Ältere Tage zeigen") { count += 30 }
                .font(.callout)
        }
    }
}

struct Cell: View {
    let text: String
    let fill: Color?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(text)
                .font(.system(size: 14, weight: .bold, design: .rounded))
                .foregroundStyle(fill == nil ? Color.secondary : Color.white)
                .frame(minWidth: 28, maxWidth: 44, minHeight: 28)
                .background(RoundedRectangle(cornerRadius: 6).fill(fill ?? Color.secondary.opacity(0.1)))
        }
        .buttonStyle(.plain)
    }
}

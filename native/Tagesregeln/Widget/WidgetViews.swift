import AppIntents
import SwiftUI
import WidgetKit

// Das Widget: oben Heute/Gestern, darunter die Regeln mit ✓ und ✗ (daneben die letzten 7 Tage als Punkte),
// und die Sammlung 1–5. Groß (systemExtraLarge, zwei Spalten) oder schmal (systemLarge, eine Spalte).
// Nur SwiftUI ohne UIKit: Tools/render übersetzt dieselben Ansichten am Mac zu Vorschau-Bildern.

/// Größen, aus dem Platz berechnet
struct Metrics {
    var row: CGFloat
    var button: CGFloat
    var font: CGFloat
    var dots: Bool
    var dot: CGFloat { max(5, min(7, font * 0.48)) }
}

/// Zwei Spalten so teilen, dass Gruppen (A, H, T, K) möglichst zusammenbleiben und links die Sammlung Platz hat
enum Columns {
    static func split(_ rules: [Rule]) -> (left: [Rule], right: [Rule]) {
        guard rules.count > 1 else { return (rules, []) }
        let n = rules.count
        var best = (n + 1) / 2
        var bestCost = Double.infinity
        for k in 1..<n {
            // Links k Regeln und die Sammlung (so hoch wie zwei Zeilen), rechts der Rest
            let boundary = rules[k].group != rules[k - 1].group
            let cost = abs(Double(k + 2 - (n - k))) + (boundary ? 0 : 1.5)
            if cost < bestCost {
                bestCost = cost
                best = k
            }
        }
        return (Array(rules[..<best]), Array(rules[best...]))
    }
}

struct WidgetView: View {
    let entry: DayEntry
    let family: WidgetFamily

    var body: some View {
        GeometryReader { geo in
            if family == .systemExtraLarge {
                WideLayout(entry: entry, size: geo.size)
            } else {
                TallLayout(entry: entry, size: geo.size)
            }
        }
        .widgetURL(URL(string: "tagesregeln://heute"))
    }
}

/// systemExtraLarge: zwei Spalten
struct WideLayout: View {
    let entry: DayEntry
    let size: CGSize

    var body: some View {
        let columns = Columns.split(entry.rules)
        let headerH: CGFloat = 26
        let gap: CGFloat = 8
        let slots = CGFloat(max(columns.left.count + 2, columns.right.count, 1))
        let row = max(20, min(54, (size.height - headerH - gap) / slots))
        let colWidth = max(100, (size.width - 29) / 2)
        let m = Metrics(row: row, button: min(34, row - 8), font: min(15, max(12, row * 0.34)), dots: colWidth >= 310)
        return VStack(alignment: .leading, spacing: gap) {
            Header(entry: entry, compact: false)
                .frame(height: headerH)
            HStack(alignment: .top, spacing: 14) {
                VStack(spacing: 0) {
                    ForEach(columns.left) { rule in
                        RuleRow(rule: rule, entry: entry, m: m).frame(height: m.row)
                    }
                    Spacer(minLength: 0)
                    SammlungBlock(entry: entry, m: m).frame(height: m.row * 2)
                }
                .frame(width: colWidth)
                Rectangle()
                    .fill(Color.secondary.opacity(0.2))
                    .frame(width: 1)
                VStack(spacing: 0) {
                    ForEach(columns.right) { rule in
                        RuleRow(rule: rule, entry: entry, m: m).frame(height: m.row)
                    }
                    Spacer(minLength: 0)
                }
                .frame(width: colWidth)
            }
        }
    }
}

/// systemLarge: eine Spalte, alles etwas kleiner
struct TallLayout: View {
    let entry: DayEntry
    let size: CGSize

    var body: some View {
        let headerH: CGFloat = 22
        let gap: CGFloat = 6
        let slots = CGFloat(max(entry.rules.count + 1, 1))
        let row = max(16, min(40, (size.height - headerH - gap) / slots))
        let m = Metrics(row: row, button: max(16, min(30, row - 3)), font: min(14, max(11, row * 0.5)),
                        dots: size.width >= 420 && row >= 28)
        return VStack(alignment: .leading, spacing: gap) {
            Header(entry: entry, compact: true)
                .frame(height: headerH)
            VStack(spacing: 0) {
                ForEach(entry.rules) { rule in
                    RuleRow(rule: rule, entry: entry, m: m).frame(height: m.row)
                }
                SammlungRow(entry: entry, m: m).frame(height: m.row)
            }
            Spacer(minLength: 0)
        }
    }
}

struct Header: View {
    let entry: DayEntry
    let compact: Bool

    var body: some View {
        // Ohne Datum, wenn die Zeile sonst nicht passt (schmal am iPad mini mit „nicht verbunden“ oder dem Fehler-Symbol):
        // sonst würde der Knopf „‹ Gestern“ abgeschnitten
        ViewThatFits(in: .horizontal) {
            row(showDate: true)
            row(showDate: false)
        }
    }

    private func row(showDate: Bool) -> some View {
        let score = entry.score
        let open = entry.rules.count - score.total
        return HStack(spacing: 8) {
            Text(entry.isYesterday ? "Gestern" : "Heute")
                .font(.system(size: compact ? 15 : 17, weight: .bold))
                .foregroundStyle(entry.isYesterday ? Color.orange : Color.primary)
            if showDate {
                Text(compact ? Day.short(entry.day) : Day.long(entry.day))
                    .font(.system(size: compact ? 13 : 15))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if !entry.configured {
                Text("nicht verbunden")
                    .font(.system(size: 11))
                    .foregroundStyle(.orange)
                    .lineLimit(1)
            } else if entry.syncProblem {
                Button(intent: SyncNowIntent()) {
                    Image(systemName: "exclamationmark.arrow.triangle.2.circlepath")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.orange)
                }
                .buttonStyle(.plain)
            }
            if score.total > 0 {
                HStack(spacing: compact ? 5 : 8) {
                    Text("\(score.kept) ✓").foregroundStyle(Look.kept)
                    Text("\(score.broken) ✗").foregroundStyle(Look.broken)
                    if open > 0 && !compact {
                        Text("\(open) offen").foregroundStyle(.secondary)
                    }
                }
                .font(.system(size: compact ? 12 : 13, weight: .semibold))
                .lineLimit(1)
            }
            Button(intent: SwitchDayIntent()) {
                Text(entry.isYesterday ? "Heute ›" : "‹ Gestern")
                    .font(.system(size: compact ? 11 : 12, weight: .semibold))
                    .foregroundStyle(entry.isYesterday ? Color.white : Color.primary)
                    .lineLimit(1)
                    .padding(.horizontal, compact ? 7 : 9)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(entry.isYesterday ? Color.orange : Color.secondary.opacity(0.15)))
            }
            .buttonStyle(.plain)
        }
    }
}

struct RuleRow: View {
    let rule: Rule
    let entry: DayEntry
    let m: Metrics

    var body: some View {
        let value = entry.values[rule.id]
        return HStack(spacing: 7) {
            Badge(code: rule.id, size: m.font)
            Text(rule.name)
                .font(.system(size: m.font))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, alignment: .leading)
            if m.dots {
                Dots(values: entry.history[rule.id] ?? [], size: m.dot)
                    .padding(.trailing, 2)
            }
            MarkButton(rule: rule, value: 1, selected: value == 1, day: entry.day, size: m.button)
            MarkButton(rule: rule, value: 0, selected: value == 0, day: entry.day, size: m.button)
        }
    }
}

/// Sammlung über zwei Zeilen (große Variante): Name und die letzten 7 Tage, darunter 1–5
struct SammlungBlock: View {
    let entry: DayEntry
    let m: Metrics

    var body: some View {
        let value = entry.values[Book.sammlung]
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 7) {
                Badge(code: Book.sammlung, size: m.font)
                Text("Sammlung")
                    .font(.system(size: m.font))
                    .lineLimit(1)
                Spacer(minLength: 4)
                Bars(values: entry.history[Book.sammlung] ?? [], height: m.font * 1.2)
            }
            .frame(maxHeight: .infinity)
            // „zerstreut“ und „gesammelt“ nur, wenn sie in die Spalte passen (am iPad mini nicht: dann nur 1–5, sonst
            // ragte der ganze Block links über den Rand)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    scaleLabel("zerstreut")
                    Spacer(minLength: 2)
                    numbers(value)
                    Spacer(minLength: 2)
                    scaleLabel("gesammelt")
                }
                HStack(spacing: 6) {
                    Spacer(minLength: 0)
                    numbers(value)
                    Spacer(minLength: 0)
                }
            }
            .frame(maxHeight: .infinity)
        }
    }

    private func numbers(_ value: Int?) -> some View {
        ForEach(1...5, id: \.self) { n in
            NumberButton(n: n, selected: value == n, day: entry.day, size: m.button)
        }
    }

    private func scaleLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .fixedSize()
    }
}

/// Sammlung in einer Zeile (schmale Variante)
struct SammlungRow: View {
    let entry: DayEntry
    let m: Metrics

    var body: some View {
        let value = entry.values[Book.sammlung]
        return HStack(spacing: 6) {
            Badge(code: Book.sammlung, size: m.font)
            Text("Sammlung")
                .font(.system(size: m.font))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 4)
            ForEach(1...5, id: \.self) { n in
                NumberButton(n: n, selected: value == n, day: entry.day, size: m.button)
            }
        }
    }
}

/// Kürzel in der Farbe seiner Gruppe
struct Badge: View {
    let code: String
    let size: CGFloat

    var body: some View {
        let color = Look.color(for: code)
        return Text(code)
            .font(.system(size: size * 0.8, weight: .bold, design: .rounded))
            .foregroundStyle(color)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: size * 2, height: size * 1.45)
            .background(RoundedRectangle(cornerRadius: size * 0.35).fill(color.opacity(0.15)))
    }
}

/// ✓ (value 1) oder ✗ (value 0)
struct MarkButton: View {
    let rule: Rule
    let value: Int
    let selected: Bool
    let day: String
    let size: CGFloat

    var body: some View {
        let color = value == 1 ? Look.kept : Look.broken
        return Button(intent: MarkIntent(rule: rule.id, value: value, day: day)) {
            ZStack {
                if selected {
                    Circle().fill(color).widgetAccentable()
                } else {
                    Circle().strokeBorder(Look.empty, lineWidth: 1.5)
                }
                Image(systemName: value == 1 ? "checkmark" : "xmark")
                    .font(.system(size: size * 0.42, weight: .bold))
                    .foregroundStyle(selected ? Color.white : Color.secondary.opacity(0.75))
            }
            .frame(width: size, height: size)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(rule.name) \(value == 1 ? "eingehalten" : "nicht eingehalten")")
    }
}

/// 1–5 bei der Sammlung
struct NumberButton: View {
    let n: Int
    let selected: Bool
    let day: String
    let size: CGFloat

    var body: some View {
        Button(intent: MarkIntent(rule: Book.sammlung, value: n, day: day)) {
            ZStack {
                if selected {
                    Circle().fill(Look.sammlung).widgetAccentable()
                } else {
                    Circle().strokeBorder(Look.empty, lineWidth: 1.5)
                }
                Text("\(n)")
                    .font(.system(size: size * 0.46, weight: .semibold, design: .rounded))
                    .foregroundStyle(selected ? Color.white : Color.primary)
            }
            .frame(width: size, height: size)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sammlung \(n)")
    }
}

/// Die letzten 7 Tage: grün eingehalten, rot nicht, leer nichts eingetragen
struct Dots: View {
    let values: [Int?]
    let size: CGFloat

    var body: some View {
        HStack(spacing: size * 0.4) {
            ForEach(values.indices, id: \.self) { i in
                Circle()
                    .fill(values[i] == 1 ? Look.kept : values[i] == 0 ? Look.broken : Color.clear)
                    .overlay(Circle().strokeBorder(values[i] == nil ? Look.empty : Color.clear, lineWidth: 1))
                    .frame(width: size, height: size)
            }
        }
    }
}

/// Die Sammlung der letzten 7 Tage als kleine Balken
struct Bars: View {
    let values: [Int?]
    let height: CGFloat

    var body: some View {
        HStack(alignment: .bottom, spacing: 2.5) {
            ForEach(values.indices, id: \.self) { i in
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(values[i] == nil ? Look.empty : Look.sammlung.opacity(0.8))
                    .frame(width: 5, height: values[i].map { max(2, height * CGFloat($0) / 5) } ?? 2)
            }
        }
        .frame(height: height, alignment: .bottom)
    }
}

import SwiftUI

/// „Share with …“ für einen Ordner (Wunsch 6.12.: Ordner zwischen Konten teilen, etwa Walter ↔ Mathias). Ein Schalter je
/// anderem Konto; ein Ordner, den ein anderes Konto mit diesem teilt, lässt sich hier wieder aus der eigenen Bibliothek
/// nehmen (beim anderen bleibt er). Geteilte Ordner erscheinen beim anderen Konto mit allen Dokumenten und der Handschrift
/// darin; beide schreiben hinein. Teilen, umbenennen und auflösen kann nur, wem der Ordner gehört (prüft der Server)
struct ShareFolderView: View {
    let folder: String
    @EnvironmentObject private var sync: SyncEngine
    @Environment(\.dismiss) private var dismiss
    @State private var info: SyncEngine.ShareInfo?
    @State private var error: String?
    @State private var busy = false

    private var key: String { DocumentStore.folderKey(folder) }

    var body: some View {
        NavigationStack {
            Form {
                if let info {
                    content(info)
                } else if error == nil {
                    Section { ProgressView() }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Share “\(folder)”")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .task { await load() }
        }
    }

    @ViewBuilder
    private func content(_ info: SyncEngine.ShareInfo) -> some View {
        let mine = info.meine.first { DocumentStore.folderKey($0.ordner) == key }
        if let from = info.fuerMich.first(where: { DocumentStore.folderKey($0.ordner) == key }) {
            Section {
                Text("\(from.von.name) shares this folder with you.")
                Button("Remove from My Library", role: .destructive) { leave() }
                    .disabled(busy)
            } footer: {
                Text("The folder stays with \(from.von.name), who can share it with you again.")
            }
        } else if info.konten.isEmpty {
            Section {
                Text("There is no other account on this server yet.")
            }
        } else {
            Section {
                ForEach(info.konten) { account in
                    Toggle(account.name, isOn: Binding(
                        get: { mine?.mit.contains(account) == true },
                        set: { set(account, on: $0) }))
                        .disabled(busy)
                }
            } header: {
                Text("Share with")
            } footer: {
                Text("A shared folder shows up on their iPad too, with all documents and handwriting in it, and both of you "
                     + "can write in it. Only you can share, rename or dissolve it. Deleting a document they didn't create "
                     + "removes it only for them.")
            }
        }
    }

    private func load() async {
        do {
            info = try await sync.shareInfo()
            error = nil
        } catch {
            self.error = SyncEngine.shareErrorText(error)
        }
    }

    private func set(_ account: SyncEngine.ShareInfo.Account, on: Bool) {
        busy = true
        Task { @MainActor in
            do {
                info = try await sync.setShare(folder, with: account.id, on: on)
                error = nil
            } catch {
                self.error = SyncEngine.shareErrorText(error, account: account.name)
            }
            busy = false
        }
    }

    private func leave() {
        busy = true
        Task { @MainActor in
            do {
                info = try await sync.leaveShare(folder)
                error = nil
                dismiss()
            } catch {
                self.error = SyncEngine.shareErrorText(error)
            }
            busy = false
        }
    }
}

/// Wie viel Claude am Mac für die Konten gearbeitet hat (Wunsch 6.12.: Nutzung je Person, Summe der Woche, was vom
/// Wochenlimit bleibt, so gut es geht). Zählt der Helfer am Mac aus den Antworten von Claude Code
struct UsageSection: View {
    @EnvironmentObject private var sync: SyncEngine
    @State private var usage: SyncEngine.UsageInfo?
    @State private var failed: String?

    var body: some View {
        Section {
            if let usage {
                // Zuerst das Wochenlimit (RC-Runde 6.12.: stand alphabetisch hinter dem 5-Stunden-Limit, unter den Konten)
                if let limit = usage.limit, !limit.arten.isEmpty {
                    ForEach(Self.limitOrder(Array(limit.arten.keys)), id: \.self) { name in
                        if let l = limit.arten[name] {
                            LabeledContent(Self.limitName(name), value: Self.limitText(l))
                        }
                    }
                }
                ForEach(usage.konten) { account in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(account.name).font(.subheadline.weight(.semibold))
                        Text("This week: " + Self.summary(account.woche))
                            .font(.subheadline)
                        Text("Last week: " + Self.summary(account.vorwoche))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 2)
                }
            } else if let failed {
                Text(failed).foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        } header: {
            Text("Claude on the Mac")
        } footer: {
            Text("Counted on the Mac for every question and request, per person, since Monday. Cost is what the same work "
                 + "would cost at API prices. The limits are those of the Claude subscription on the Mac, shared by "
                 + "everyone, as Claude Code last reported them.")
        }
        .task { await load() }
    }

    private func load() async {
        guard sync.isConfigured else {
            failed = "Set up the server first."
            return
        }
        do {
            usage = try await sync.usage()
        } catch {
            if case SyncError.http(let status, _) = error, status == 404 {
                failed = "The server needs an update for this."
            } else {
                failed = error.localizedDescription
            }
        }
    }

    /// „$4.20 · 37 runs · 1.2M tokens“
    static func summary(_ s: SyncEngine.UsageInfo.Sums) -> String {
        guard s.laeufe > 0 else { return "nothing yet" }
        let tokens = s.eingabe + s.ausgabe + s.cacheSchreiben + s.cacheLesen
        let runs = Int(s.laeufe) == 1 ? "1 run" : "\(Int(s.laeufe)) runs"
        return String(format: "$%.2f", s.kosten) + " · \(runs) · \(compact(tokens)) tokens"
    }

    static func compact(_ n: Double) -> String {
        if n >= 1_000_000 { return String(format: "%.1fM", n / 1_000_000) }
        if n >= 1_000 { return String(format: "%.0fk", n / 1_000) }
        return String(Int(n))
    }

    /// Wochenlimits zuerst, dann das 5-Stunden-Limit, dann der Rest
    static func limitOrder(_ names: [String]) -> [String] {
        let rank = ["seven_day": 0, "seven_day_opus": 1, "seven_day_sonnet": 2, "five_hour": 3]
        return names.sorted { (rank[$0] ?? 9, $0) < (rank[$1] ?? 9, $1) }
    }

    static func limitName(_ type: String) -> String {
        switch type {
        case "five_hour": return "5-hour limit"
        case "seven_day": return "Weekly limit"
        case "seven_day_opus": return "Weekly limit (Opus)"
        case "seven_day_sonnet": return "Weekly limit (Sonnet)"
        default: return type.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// „62 % left · resets Mon 09:00“ oder „OK · resets …“; liegt der Zeitpunkt schon zurück, ist der Anteil veraltet
    static func limitText(_ l: SyncEngine.UsageInfo.Limit, now: Date = Date()) -> String {
        if let reset = l.resetsAt, reset > 0 {
            let date = Date(timeIntervalSince1970: reset > 1e12 ? reset / 1000 : reset)
            if date < now {
                return "Reset " + date.formatted(.dateTime.weekday(.abbreviated).hour().minute()) + ", no report since"
            }
        }
        var parts: [String] = []
        if let u = l.utilization {
            // Claude Code meldet den verbrauchten Anteil (0–1); gefragt war, was bleibt
            let percent = u <= 1 ? u * 100 : u
            parts.append(String(format: "%.0f %% left", max(0, 100 - percent)))
        } else if let status = l.status {
            switch status {
            case "allowed": parts.append("OK")
            case "allowed_warning": parts.append("Close to the limit")
            case "rejected": parts.append("Limit reached")
            default: parts.append(status)
            }
        }
        if let reset = l.resetsAt, reset > 0 {
            let date = Date(timeIntervalSince1970: reset > 1e12 ? reset / 1000 : reset)
            parts.append("resets " + date.formatted(.dateTime.weekday(.abbreviated).hour().minute()))
        }
        return parts.isEmpty ? "unknown" : parts.joined(separator: " · ")
    }
}

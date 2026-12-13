import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var rulesText = ""
    @State private var scanning = false

    var body: some View {
        NavigationStack {
            Form {
                serverSection
                rulesSection
                satiSection
            }
            .navigationTitle("Einstellungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
            }
            .onAppear { rulesText = Book.rulesText(model.book.rules) }
            .sheet(isPresented: $scanning) {
                ScannerView { text in
                    guard let s = Server.parse(text) else { return false }
                    model.connect(s)
                    scanning = false
                    return true
                }
                .ignoresSafeArea()
            }
        }
    }

    private var serverSection: some View {
        Section {
            if let s = model.server {
                LabeledContent("Server", value: s.url.host ?? s.url.absoluteString)
                LabeledContent("Abgleich", value: syncText)
                if let e = model.meta.lastError {
                    Text(e).foregroundStyle(.red)
                }
                Button("Jetzt abgleichen") { Task { await model.sync() } }
                    .disabled(model.syncing)
            } else {
                Text("Nicht verbunden. Was du einträgst, bleibt auf diesem iPad, bis es verbunden ist.")
                    .foregroundStyle(.secondary)
            }
            if ScannerView.available {
                Button("QR-Code des Notizbuchs scannen") { scanning = true }
            }
            TextField("Einrichtungslink (notizbuch://setup?…)", text: $link)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Mit diesem Link verbinden") {
                if let s = Server.parse(link) {
                    model.connect(s)
                    link = ""
                }
            }
            .disabled(Server.parse(link) == nil)
            if model.server != nil {
                Button("Trennen", role: .destructive) { model.disconnect() }
            }
        } header: {
            Text("Notizbuch-Server")
        } footer: {
            Text("Die iPads gleichen über deinen Notizbuch-Server ab, wie Stille. Es reicht der QR-Code oder Einrichtungslink des Notizbuchs.")
        }
    }

    private var rulesSection: some View {
        let parsed = Book.parseRules(rulesText)
        return Section {
            TextEditor(text: $rulesText)
                .font(.body.monospaced())
                .autocorrectionDisabled()
                .frame(minHeight: 260)
            Button("Regeln übernehmen") { model.setRules(parsed) }
                .disabled(parsed.isEmpty || parsed == model.book.rules)
        } header: {
            Text("Regeln")
        } footer: {
            Text("Eine Regel je Zeile: Kürzel, Leerzeichen, Name (etwa „H2 Handy nie bei Kindern“). Die Statistik hängt am Kürzel; ein neuer Name ändert sie nicht. Die Sammlung S ist immer dabei. Beide iPads bekommen die neue Liste.")
        }
    }

    private var satiSection: some View {
        Section {
            LabeledContent("TAGESREGELN.md", value: reportText)
            if let e = model.meta.reportError {
                Text(e).foregroundStyle(.red)
            }
        } header: {
            Text("Für Sati")
        } footer: {
            Text("Nach jeder Änderung schreibt die App die Statistik als TAGESREGELN.md in den Mac-Ordner me. Daraus kennt Sati deine Tagesregeln.")
        }
    }

    private var syncText: String {
        if model.syncing { return "läuft …" }
        guard let t = model.meta.lastSync else { return "noch nie" }
        return Clock.describe(Date(timeIntervalSince1970: t))
    }

    private var reportText: String {
        guard let t = model.meta.reportAt else { return "noch nicht geschickt" }
        return "geschickt " + Clock.describe(Date(timeIntervalSince1970: t))
    }
}

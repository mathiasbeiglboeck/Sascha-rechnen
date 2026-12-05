import SwiftUI

/// Für Papa: Server und Schlüssel (dieselben wie im Notizbuch) und die Version der App. Meist unnötig, denn der Mac
/// richtet die App beim Installieren mit dem Einrichtungslink ein
struct EinstellungenView: View {
    @ObservedObject var server: LernServer
    @Environment(\.dismiss) private var dismiss
    @State private var adresse = ""
    @State private var schluessel = ""
    @State private var pruefung: String?
    @State private var prueft = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://…", text: $adresse)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("Schlüssel", text: $schluessel)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        Task { await speichernUndPruefen() }
                    } label: {
                        HStack {
                            Text("Speichern und prüfen")
                            if prueft { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(prueft || adresse.trimmingCharacters(in: .whitespaces).isEmpty
                              || schluessel.trimmingCharacters(in: .whitespaces).isEmpty)
                    if let pruefung { Text(pruefung) }
                } header: {
                    Text("Server")
                } footer: {
                    Text("Derselbe Server und Schlüssel wie im Notizbuch. Wortliste und Lernstand liegen dort, das Lesen der Schrift übernimmt der Mac.")
                }
                Section("App") {
                    LabeledContent("Version", value: Self.version)
                }
            }
            .navigationTitle("Einstellungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } } }
            .onAppear {
                adresse = server.adresse
                schluessel = server.schluessel
            }
        }
    }

    @MainActor private func speichernUndPruefen() async {
        prueft = true
        defer { prueft = false }
        server.einrichten(adresse: adresse, schluessel: schluessel)
        do {
            let n = try await server.pruefen()
            pruefung = n == 1 ? "✓ Verbunden, 1 Lernwort am Server." : "✓ Verbunden, \(n) Lernwörter am Server."
        } catch ServerFehler.http(let code, _) where code == 401 {
            pruefung = "Der Schlüssel passt nicht."
        } catch {
            pruefung = "Keine Verbindung: \(error.localizedDescription)"
        }
    }

    /// „Version 3 (abc1234, 06.12.2026 10:15)“: Nummer, Commit und Zeit kommen beim Bauen dazu (bauen.sh)
    static var version: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let nummer = info["CFBundleShortVersionString"] as? String ?? "?"
        let mehr = [info["LWCommit"] as? String, info["LWDate"] as? String].compactMap { $0 }.filter { !$0.isEmpty }
        return mehr.isEmpty ? nummer : "\(nummer) (\(mehr.joined(separator: ", ")))"
    }
}

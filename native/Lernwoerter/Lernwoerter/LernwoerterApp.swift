import SwiftUI

/// Lernwörter für Sascha als eigene App (bis Dezember 2026 ein Modus im Notizbuch). Siehe README.md
@main
struct LernwoerterApp: App {
    @StateObject private var server: LernServer
    @Environment(\.scenePhase) private var scenePhase

    init() {
        _server = StateObject(wrappedValue: LernServer())
    }

    var body: some Scene {
        WindowGroup {
            LernView(server: server)
                // Papier und Karten sind weiß (wie im Notizbuch): kein dunkles Erscheinungsbild
                .preferredColorScheme(.light)
        }
        // Im Stromsparmodus den Bildschirm wach halten, bis 7 Minuten lang nichts berührt wurde (KeepAwake)
        .onChange(of: scenePhase, initial: true) { _, phase in
            KeepAwake.shared.scene(active: phase == .active)
        }
    }
}

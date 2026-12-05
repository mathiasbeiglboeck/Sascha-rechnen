import SwiftUI

@main
struct NotizbuchApp: App {
    @StateObject private var store: DocumentStore
    @StateObject private var sync: SyncEngine
    @StateObject private var tabs: TabsModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let store = DocumentStore()
        _store = StateObject(wrappedValue: store)
        _sync = StateObject(wrappedValue: SyncEngine(store: store))
        _tabs = StateObject(wrappedValue: TabsModel(store: store))
    }

    var body: some Scene {
        WindowGroup {
            LibraryView()
                .environmentObject(store)
                .environmentObject(sync)
                .environmentObject(tabs)
                // Papier ist weiß, Tinte soll nicht invertiert werden
                .preferredColorScheme(.light)
                // Knöpfe, Auswahl, Cursor im Blau der Leiste (Palette; dazu AccentColor im Asset-Katalog für UIKit)
                .tint(Color.paletteBlue)
        }
        // Im Stromsparmodus den Bildschirm wach halten, bis 7 Minuten lang nichts berührt wurde (KeepAwake)
        .onChange(of: scenePhase, initial: true) { _, phase in
            KeepAwake.shared.scene(active: phase == .active)
        }
    }
}

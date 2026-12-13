import SwiftUI

@main
struct TagesregelnApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environment(model)
                .onOpenURL { model.handle(url: $0) }
        }
    }
}

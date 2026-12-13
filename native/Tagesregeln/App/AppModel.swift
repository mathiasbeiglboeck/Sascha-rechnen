import Foundation
import Observation
import WidgetKit

/// Zustand der App: liest und schreibt über Store (denselben Speicher wie das Widget) und gleicht über den Server ab
@MainActor
@Observable
final class AppModel {
    private(set) var book = Store.shared.book()
    private(set) var meta = Store.shared.meta()
    private(set) var server = Store.shared.server()
    private(set) var syncing = false
    /// Einrichtungslink zu einem anderen Server als dem Notizbuch-Server: erst nach Rückfrage
    var pendingServer: Server?

    func reload() {
        book = Store.shared.book()
        meta = Store.shared.meta()
        server = Store.shared.server()
    }

    func toggle(_ key: String, _ value: Int, on day: String) {
        Store.shared.toggle(key, value, on: day)
        changed()
    }

    func set(_ key: String, _ value: Int?, on day: String) {
        Store.shared.set(key, value, on: day)
        changed()
    }

    func setRules(_ rules: [Rule]) {
        guard !rules.isEmpty, rules != book.rules else { return }
        Store.shared.setRules(rules)
        changed()
    }

    private func changed() {
        reload()
        WidgetCenter.shared.reloadAllTimelines()
        Task { await sync() }
    }

    func sync() async {
        guard server != nil else { return }
        syncing = true
        let outcome = await SyncRunner.shared.run()
        syncing = false
        reload()
        if outcome == .ok(changed: true) { WidgetCenter.shared.reloadAllTimelines() }
    }

    /// tagesregeln://setup?url=…&key=… (etwa beim Einrichten vom Mac aus)
    func handle(url: URL) {
        guard let s = Server.parse(url.absoluteString) else { return }
        if s.url.host == Server.trustedHost {
            connect(s)
        } else {
            pendingServer = s
        }
    }

    func connect(_ s: Server) {
        Store.shared.setServer(s)
        // Alles von hier geht an den (neuen) Server, und Sati bekommt den Stand
        Store.shared.update { _, meta in
            meta.dirty = true
            meta.lastError = nil
            meta.reportHash = nil
        }
        reload()
        WidgetCenter.shared.reloadAllTimelines()
        Task { await sync() }
    }

    func disconnect() {
        Store.shared.setServer(nil)
        reload()
        WidgetCenter.shared.reloadAllTimelines()
    }
}

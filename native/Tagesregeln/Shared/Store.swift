import Foundation
import Security

/// Notizbuch-Server: Adresse und Schlüssel (aus dem Einrichtungslink, wie bei Stille und dem Notizbuch)
struct Server: Codable, Equatable {
    var url: URL
    var key: String

    /// Mathias' Notizbuch-Server: Einrichtungslinks dorthin gelten ohne Rückfrage
    static let trustedHost = "notizbuch.mathiasbeiglboeck.workers.dev"

    /// tagesregeln://setup?url=…&key=… oder der Text des Notizbuch-QR-Codes (notizbuch://setup?url=…&key=…)
    static func parse(_ text: String) -> Server? {
        guard let comps = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["tagesregeln", "notizbuch", "stille"].contains(comps.scheme ?? ""), comps.host == "setup",
              let raw = comps.queryItems?.first(where: { $0.name == "url" })?.value,
              let url = URL(string: raw), url.scheme == "https" || url.scheme == "http", url.host != nil,
              let key = comps.queryItems?.first(where: { $0.name == "key" })?.value, !key.isEmpty
        else { return nil }
        return Server(url: url, key: key)
    }
}

/// Beim Bauen mitgegebene Einrichtung (install-device.sh --zugang schreibt Shared/Setup.local.json, nie im Repository):
/// Dann gleicht das Widget gleich nach dem Installieren ab, ohne dass die App erst eingerichtet werden muss.
enum BundledSetup {
    static let fileName = "Setup.local"

    static let server: Server? = {
        // Im Widget ist Bundle.main die Erweiterung (…/Tagesregeln.app/PlugIns/TagesregelnWidget.appex); die Datei liegt
        // in beiden, zur Sicherheit wird auch die App daneben gefragt
        var bundles = [Bundle.main]
        let outer = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        if outer.pathExtension == "app", let app = Bundle(url: outer) { bundles.append(app) }
        for bundle in bundles {
            guard let url = bundle.url(forResource: fileName, withExtension: "json"),
                  let data = try? Data(contentsOf: url),
                  let s = try? JSONDecoder().decode(Server.self, from: data),
                  s.url.scheme == "https", s.url.host != nil, !s.key.isEmpty else { continue }
            return s
        }
        return nil
    }()
}

/// Gemeinsamer Speicher von App und Widget: der Schlüsselbund mit einer gemeinsamen Zugriffsgruppe.
/// (Ein App-Group-Container ginge auch, braucht aber ein eigenes Profil; so reicht das Team-Profil „*“.)
enum Keychain {
    static let service = "de.beiglboeck.tagesregeln"

    /// $(AppIdentifierPrefix)de.beiglboeck.tagesregeln, aus der Info.plist (TRKeychainGroup)
    static let group: String? = {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "TRKeychainGroup") as? String,
              !g.isEmpty, !g.hasPrefix("$("), !g.hasPrefix(".") else { return nil }
        return g
    }()

    /// Ohne die Berechtigung (unsigniert im Simulator) geht es ohne Gruppe weiter, dann nur für dieses Programm
    private static var useGroup = true

    private static func query(_ account: String) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        if useGroup, let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    static func read(_ account: String) -> Data? {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecMissingEntitlement, useGroup, group != nil {
            useGroup = false
            return read(account)
        }
        return status == errSecSuccess ? out as? Data : nil
    }

    @discardableResult
    static func write(_ account: String, _ data: Data) -> Bool {
        let q = query(account)
        var status = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = q
            add[kSecValueData as String] = data
            // Auch bei gesperrtem iPad lesbar (nach dem ersten Entsperren): Das Widget lädt seine Einträge oft im Hintergrund
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status == errSecMissingEntitlement, useGroup, group != nil {
            useGroup = false
            return write(account, data)
        }
        return status == errSecSuccess
    }

    static func delete(_ account: String) {
        SecItemDelete(query(account) as CFDictionary)
    }
}

/// Einträge, Gerätezustand und Server, für App und Widget gleich. Ändern immer über update (lesen, ändern, schreiben).
final class Store {
    static let shared = Store()

    private let lock = NSLock()
    private let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys]
        return e
    }()
    private let decoder = JSONDecoder()

    func book() -> Book {
        lock.lock()
        defer { lock.unlock() }
        return loadBook()
    }

    func meta() -> Meta {
        lock.lock()
        defer { lock.unlock() }
        return loadMeta()
    }

    /// Der Server aus dem Schlüsselbund, sonst der beim Bauen mitgegebene (außer nach „Trennen“)
    func server() -> Server? {
        lock.lock()
        defer { lock.unlock() }
        if let s = Keychain.read("server").flatMap({ try? decoder.decode(Server.self, from: $0) }) { return s }
        if Keychain.read("serverOff") == nil, let s = BundledSetup.server { return s }
        return nil
    }

    func setServer(_ server: Server?) {
        lock.lock()
        defer { lock.unlock() }
        if let server, let data = try? encoder.encode(server) {
            Keychain.write("server", data)
            Keychain.delete("serverOff")
        } else {
            Keychain.delete("server")
            Keychain.write("serverOff", Data([1]))
        }
    }

    /// Lesen, ändern, schreiben. App und Widget sind verschiedene Prozesse: Darum jedes Mal frisch lesen.
    @discardableResult
    func update<T>(_ change: (inout Book, inout Meta) -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        var book = loadBook(), meta = loadMeta()
        let oldBook = book, oldMeta = meta
        let result = change(&book, &meta)
        if book != oldBook, let data = try? encoder.encode(book) { Keychain.write("book", data) }
        if meta != oldMeta, let data = try? encoder.encode(meta) { Keychain.write("meta", data) }
        return result
    }

    /// Die Daten so, wie sie auf den Server gehen (sortierte Schlüssel, damit gleiche Stände gleich aussehen)
    func encoded(_ book: Book) -> Data? { try? encoder.encode(book) }

    private func loadBook() -> Book {
        Keychain.read("book").flatMap { try? decoder.decode(Book.self, from: $0) } ?? .empty
    }

    private func loadMeta() -> Meta {
        Keychain.read("meta").flatMap { try? decoder.decode(Meta.self, from: $0) } ?? Meta()
    }
}

extension Store {
    /// Tippen im Widget oder in der App: derselbe Wert noch einmal löscht ihn
    func toggle(_ key: String, _ value: Int, on day: String, now: Date = Date()) {
        update { book, meta in
            book.toggle(key, value, on: day, at: now.timeIntervalSince1970)
            meta.dirty = true
        }
    }

    func set(_ key: String, _ value: Int?, on day: String, now: Date = Date()) {
        update { book, meta in
            book.set(key, value, on: day, at: now.timeIntervalSince1970)
            meta.dirty = true
        }
    }

    func setRules(_ rules: [Rule], now: Date = Date()) {
        update { book, meta in
            book.rules = rules
            book.rulesT = now.timeIntervalSince1970
            meta.dirty = true
        }
    }

    func switchDay(now: Date = Date()) {
        update { _, meta in meta.switchDay(now: now) }
    }
}

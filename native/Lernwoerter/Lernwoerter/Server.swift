import Foundation

/// Fehler beim Gespräch mit dem Server
enum ServerFehler: LocalizedError {
    case nichtEingerichtet
    case http(Int, String)

    var errorDescription: String? {
        switch self {
        case .nichtEingerichtet: return "Noch kein Server eingerichtet."
        case .http(let code, let text): return "Der Server antwortet \(code): \(text)"
        }
    }
}

/// Server und Schlüssel aus einem Einrichtungslink: lernwoerter://setup?url=https://…&key=…
struct Einrichtungslink: Equatable {
    var adresse: String?
    var schluessel: String?

    init?(_ url: URL) {
        guard url.scheme == "lernwoerter", url.host == "setup",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func wert(_ name: String) -> String? {
            guard let v = items.first(where: { $0.name == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !v.isEmpty else { return nil }
            return v
        }
        adresse = wert("url")
        schluessel = wert("key")
        if adresse == nil && schluessel == nil { return nil }
    }

    /// Für die Rückfrage: der Rechnername des Servers, sonst die ganze Adresse
    var rechner: String? { adresse.map { URL(string: $0)?.host ?? $0 } }
}

/// Adresse und Schlüssel des Notizbuch-Servers. Die App nutzt denselben Server wie früher der Lernwörter-Modus im
/// Notizbuch: Wortliste und Protokoll unter /api/lernen, das Lesen der Schrift als Frage an den Helfer am Mac
/// (Pseudo-Dokument „lernwoerter“). So bleiben Wörter und Lernstand dieselben
@MainActor
final class LernServer: ObservableObject {
    @Published private(set) var adresse: String
    @Published private(set) var schluessel: String
    /// Zählt jede Änderung der Einrichtung (die Lernwörter laden danach neu)
    @Published private(set) var stand = 0

    private static let adresseKey = "serverAdresse"
    private static let schluesselKey = "serverSchluessel"

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    init() {
        adresse = UserDefaults.standard.string(forKey: Self.adresseKey) ?? ""
        schluessel = UserDefaults.standard.string(forKey: Self.schluesselKey) ?? ""
    }

    private var basis: String {
        var b = adresse.trimmingCharacters(in: .whitespacesAndNewlines)
        while b.hasSuffix("/") { b.removeLast() }
        return b
    }

    var isConfigured: Bool {
        URL(string: basis)?.host != nil && !schluessel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Neue Adresse und/oder neuer Schlüssel (nil: bleibt, wie es ist)
    func einrichten(adresse: String?, schluessel: String?) {
        if let a = adresse {
            self.adresse = a.trimmingCharacters(in: .whitespacesAndNewlines)
            UserDefaults.standard.set(self.adresse, forKey: Self.adresseKey)
        }
        if let s = schluessel {
            self.schluessel = s.trimmingCharacters(in: .whitespacesAndNewlines)
            UserDefaults.standard.set(self.schluessel, forKey: Self.schluesselKey)
        }
        stand += 1
    }

    func einrichten(_ link: Einrichtungslink) {
        einrichten(adresse: link.adresse, schluessel: link.schluessel)
    }

    /// Ein Aufruf an den Server mit Adresse und Schlüssel dieser App
    func lernRequest(_ method: String, _ path: String, body: Data? = nil,
                     contentType: String = "application/json") async throws -> Data {
        guard isConfigured, let url = URL(string: basis + path) else { throw ServerFehler.nichtEingerichtet }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer " + schluessel.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "Authorization")
        if let body {
            req.httpBody = body
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            throw ServerFehler.http(code, String(data: data, encoding: .utf8) ?? "")
        }
        return data
    }

    /// Prüft Adresse und Schlüssel: die Zahl der Lernwörter am Server
    func pruefen() async throws -> Int {
        struct Wort: Decodable { var removed: Double? }
        struct Antwort: Decodable { var words: [Wort] }
        // Ein großes since: nur die Wörter, nicht das ganze Protokoll
        let data = try await lernRequest("GET", "/api/lernen?since=999999999")
        return try JSONDecoder().decode(Antwort.self, from: data).words.filter { $0.removed == nil }.count
    }
}

import Foundation

// Abgleich über den Notizbuch-Server, wie bei Stille: Alle Geräte teilen eine Datei (/api/pdf/tagesregeln; der Server
// speichert dort beliebige Dateien). Es wird immer zusammengeführt, nie ersetzt: je Tag und Feld gilt der neuere Eintrag.
// Schreiben zwei Geräte gleichzeitig, schickt das eine seine Einträge beim nächsten Abgleich noch einmal.
//
// Für Sati (den Claude des Notizbuch-Ordners „me“ am Mac) schreibt das Gerät, das etwas Neues hochlädt, danach
// TAGESREGELN.md in den Mac-Ordner me (POST /api/projekte/me/ops, wie der Connector; der Helfer am Mac legt sie ab).

enum SyncOutcome: Equatable {
    case notConfigured
    case ok(changed: Bool)
    case failed(String)
}

enum Sync {
    static let blob = "tagesregeln"
    static let satiProject = "me"
    static let satiFile = "TAGESREGELN.md"

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 10
        c.timeoutIntervalForResource = 20
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    /// Ein Abgleich, ganz (über SyncRunner, damit zwei nicht gleichzeitig laufen)
    static func once() async -> SyncOutcome {
        guard let server = Store.shared.server() else { return .notConfigured }
        do {
            let changed = try await exchange(server)
            return .ok(changed: changed)
        } catch {
            let text = describe(error)
            Store.shared.update { _, meta in meta.lastError = text }
            return .failed(text)
        }
    }

    /// Holen, zusammenführen, hochladen, was der Server nicht hat. Ergebnis: ob sich hier etwas geändert hat
    private static func exchange(_ server: Server) async throws -> Bool {
        let url = server.url.appendingPathComponent("api/pdf/\(blob)")
        var get = URLRequest(url: url)
        get.setValue("Bearer \(server.key)", forHTTPHeaderField: "Authorization")
        get.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await session.data(for: get)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 || status == 404 else { throw SyncError.status(status) }
        let remote: Book? = status == 200 ? try JSONDecoder().decode(Book.self, from: data) : nil

        // Mit dem neuesten Stand hier zusammenführen (das Widget kann inzwischen etwas eingetragen haben)
        let (merged, changedHere) = Store.shared.update { book, _ -> (Book, Bool) in
            guard let remote else { return (book, false) }
            let m = book.merged(with: remote)
            let changed = m != book
            book = m
            return (m, changed)
        }

        if remote != merged {
            guard let body = Store.shared.encoded(merged) else { throw SyncError.encode }
            var put = URLRequest(url: url)
            put.httpMethod = "PUT"
            put.setValue("Bearer \(server.key)", forHTTPHeaderField: "Authorization")
            put.setValue("application/json", forHTTPHeaderField: "Content-Type")
            put.httpBody = body
            let (_, r) = try await session.data(for: put)
            let s = (r as? HTTPURLResponse)?.statusCode ?? 0
            guard s == 200 else { throw SyncError.status(s) }
            await sendReport(merged, server: server, data: body)
        } else if Store.shared.meta().reportError != nil, let body = Store.shared.encoded(merged) {
            // Der letzte Bericht für Sati kam nicht an (etwa offline gleich nach dem Hochladen): jetzt nachholen
            await sendReport(merged, server: server, data: body)
        }

        Store.shared.update { book, meta in
            meta.lastSync = Date().timeIntervalSince1970
            meta.lastError = nil
            // Was seit dem Holen dazukam, geht beim nächsten Abgleich hinauf
            if book == merged { meta.dirty = false }
        }
        return changedHere
    }

    /// TAGESREGELN.md für Sati, nur wenn sich der Stand seit dem letzten Mal geändert hat. Fehler halten den Abgleich nicht auf.
    private static func sendReport(_ book: Book, server: Server, data: Data) async {
        let hash = Report.checksum(data)
        if Store.shared.meta().reportHash == hash { return }
        let body: [String: String] = [
            "pfad": satiFile,
            "inhalt": Report.markdown(book),
            "nachricht": "Tagesregeln aus dem iPad-Widget",
        ]
        var post = URLRequest(url: server.url.appendingPathComponent("api/projekte/\(satiProject)/ops"))
        post.httpMethod = "POST"
        post.setValue("Bearer \(server.key)", forHTTPHeaderField: "Authorization")
        post.setValue("application/json", forHTTPHeaderField: "Content-Type")
        post.httpBody = try? JSONSerialization.data(withJSONObject: body)
        var problem: String?
        do {
            let (_, r) = try await session.data(for: post)
            let s = (r as? HTTPURLResponse)?.statusCode ?? 0
            if s != 200 { problem = "Server antwortet \(s)" }
        } catch {
            problem = describe(error)
        }
        let failure = problem
        Store.shared.update { _, meta in
            if failure == nil {
                meta.reportHash = hash
                meta.reportAt = Date().timeIntervalSince1970
            }
            meta.reportError = failure
        }
    }

    enum SyncError: Error {
        case status(Int)
        case encode
    }

    static func describe(_ error: Error) -> String {
        if let e = error as? SyncError {
            switch e {
            case .status(401), .status(403): return "Schlüssel abgelehnt"
            case .status(let s): return "Server antwortet \(s)"
            case .encode: return "Daten nicht lesbar"
            }
        }
        if error is DecodingError { return "Daten auf dem Server nicht lesbar" }
        if let e = error as? URLError {
            switch e.code {
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed: return "offline"
            case .timedOut: return "Server antwortet nicht"
            default: break
            }
        }
        return error.localizedDescription
    }

    /// Abgleichen, aber höchstens so lange warten (das Widget soll nach dem Tippen schnell neu zeichnen).
    /// Der Abgleich selbst läuft weiter; was er nicht schafft, holt der nächste nach (meta.dirty).
    static func run(waitingAtMost seconds: Double) async {
        let work = Task { await SyncRunner.shared.run() }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let once = Once()
            Task {
                _ = await work.value
                if once.claim() { done.resume() }
            }
            Task {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                if once.claim() { done.resume() }
            }
        }
    }

    /// Nur abgleichen, wenn hier etwas Neues liegt oder der letzte Abgleich länger her ist
    static func runIfStale(maxAge: TimeInterval, waitingAtMost seconds: Double) async {
        guard Store.shared.server() != nil else { return }
        let meta = Store.shared.meta()
        let age = Date().timeIntervalSince1970 - (meta.lastSync ?? 0)
        guard meta.dirty || age > maxAge else { return }
        await run(waitingAtMost: seconds)
    }
}

/// Abgleiche laufen nacheinander, nie zwei gleichzeitig (in einem Prozess)
actor SyncRunner {
    static let shared = SyncRunner()
    private var tail: Task<SyncOutcome, Never>?

    func run() async -> SyncOutcome {
        let previous = tail
        let task = Task { () -> SyncOutcome in
            _ = await previous?.value
            return await Sync.once()
        }
        tail = task
        return await task.value
    }
}

/// Wer zuerst kommt: genau einmal true
final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}

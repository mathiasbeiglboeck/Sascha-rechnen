import CryptoKit
import Foundation

/// Files Fotoschau keeps between launches: Library/Application Support/Fotoschau in the app's container.
enum SupportFolder {
    static func file(_ name: String) -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Fotoschau", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }
}

extension Notification.Name {
    /// The library changed. userInfo["structural"]: photos were added, removed or moved (Bool).
    static let photoStoreDidChange = Notification.Name("FotoschauPhotoStoreDidChange")
    static let marksDidChange = Notification.Name("FotoschauMarksDidChange")
    /// A camera or card came or went, its contents are known, or an import made progress.
    static let cameraImportDidChange = Notification.Name("FotoschauCameraImportDidChange")
}

/// Carries a value out of (or into) a closure.
final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}

/// SHA-256 fed from any thread.
final class HashBox: @unchecked Sendable {
    private var hasher = SHA256()
    private let lock = NSLock()
    private(set) var byteCount: Int64 = 0

    func update(_ data: Data) {
        lock.lock()
        hasher.update(data: data)
        byteCount += Int64(data.count)
        lock.unlock()
    }

    func finish() -> String {
        lock.lock()
        defer { lock.unlock() }
        return Hashing.hex(hasher.finalize())
    }
}

enum Hashing {
    static func hex(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }

    /// SHA-256 of a file, read in pieces (videos can be several GB). Blocking.
    static func sha256(fileAt url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while true {
            let chunk = try handle.read(upToCount: 4 * 1024 * 1024) ?? Data()
            if chunk.isEmpty { break }
            hasher.update(data: chunk)
        }
        return hex(hasher.finalize())
    }
}

enum BuildInfo {
    static var text: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? "?"
        let commit = info["FSCommit"] as? String ?? ""
        return "Fotoschau \(version) (\(build)\(commit.isEmpty ? "" : " · " + commit))"
    }
}

enum Format {
    private static let numberFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.locale = Locale(identifier: "en_GB")
        return formatter
    }()

    private static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        formatter.dateFormat = "EEE d MMM yyyy, HH:mm"
        return formatter
    }()

    static func number(_ n: Int) -> String {
        numberFormatter.string(from: NSNumber(value: n)) ?? "\(n)"
    }

    static func photos(_ n: Int) -> String {
        n == 1 ? "1 photo" : "\(number(n)) photos"
    }

    static func videos(_ n: Int) -> String {
        n == 1 ? "1 video" : "\(number(n)) videos"
    }

    static func files(_ n: Int) -> String {
        n == 1 ? "1 file" : "\(number(n)) files"
    }

    static func bytes(_ n: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: n, countStyle: .file)
    }

    static func date(_ date: Date?) -> String {
        guard let date else { return "No date" }
        return dateFormatter.string(from: date)
    }
}

/// Self-test log (Documents/selftest/log.txt) and console.
enum Log {
    static func line(_ text: String) {
        NSLog("Fotoschau: %@", text)
    }
}

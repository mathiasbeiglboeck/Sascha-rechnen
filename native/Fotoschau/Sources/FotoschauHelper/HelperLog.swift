import Foundation

/// A small log for the helper: ~/Library/Logs/Fotoschau/helper.log (kept below about 1 MB).
enum HelperLog {
    static let url: URL = {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Fotoschau", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("helper.log")
    }()

    private static let queue = DispatchQueue(label: "de.beiglboeck.fotoschau.helper.log")

    static func write(_ message: String) {
        let now = Date()
        queue.async {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
            let line = "\(formatter.string(from: now))  \(message)\n"
            let manager = FileManager.default
            if let size = (try? manager.attributesOfItem(atPath: url.path))?[.size] as? NSNumber,
               size.intValue > 1_000_000 {
                let old = url.deletingLastPathComponent().appendingPathComponent("helper.old.log")
                try? manager.removeItem(at: old)
                try? manager.moveItem(at: url, to: old)
            }
            guard let data = line.data(using: .utf8) else { return }
            if let handle = try? FileHandle(forWritingTo: url) {
                defer { try? handle.close() }
                _ = try? handle.seekToEnd()
                try? handle.write(contentsOf: data)
            } else {
                try? data.write(to: url)
            }
        }
    }
}

/// What the helper tells Fotoschau about itself (the welcome window shows it):
/// ~/Library/Application Support/Fotoschau/helper-status.plist
final class HelperStatus {
    static let shared = HelperStatus()

    var trusted = false
    var tapActive = false
    /// "allowed", "denied" or "unknown": may the helper ask Finder for the selection?
    var automation = "unknown"
    private var written: String?

    static let url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Fotoschau/helper-status.plist")

    /// Writes the file when something changed (main thread).
    func publish(force: Bool = false) {
        let signature = "\(trusted) \(tapActive) \(automation)"
        guard force || signature != written else { return }
        written = signature
        let values: NSDictionary = [
            "trusted": trusted,
            "tapActive": tapActive,
            "automation": automation,
            "updated": Date(),
            "pid": Int(ProcessInfo.processInfo.processIdentifier),
        ]
        do {
            try FileManager.default.createDirectory(at: Self.url.deletingLastPathComponent(),
                                                    withIntermediateDirectories: true)
            try values.write(to: Self.url)
        } catch {
            HelperLog.write("Could not write the status file: \(error.localizedDescription)")
        }
    }
}

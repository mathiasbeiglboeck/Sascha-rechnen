import Foundation

/// Moves photos into the Trash and back again (⌫ and ⌘Z in the viewer).
/// The self-test points it at a folder of its own, so its photos never land in the real Trash.
final class PhotoTrash {
    static let shared = PhotoTrash()

    /// When set, photos go into this folder instead of the Trash.
    var testFolder: URL?

    /// Moves the file and returns where it is now (nil if the Trash did not say).
    func moveToTrash(_ url: URL) throws -> URL? {
        let fileManager = FileManager.default
        guard let folder = testFolder else {
            var resulting: NSURL?
            try fileManager.trashItem(at: url, resultingItemURL: &resulting)
            return resulting as URL?
        }
        try fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        let base = url.deletingPathExtension().lastPathComponent
        let ext = url.pathExtension
        var target = folder.appendingPathComponent(url.lastPathComponent)
        var number = 2
        while fileManager.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(number)" : "\(base) \(number).\(ext)")
            number += 1
        }
        try fileManager.moveItem(at: url, to: target)
        return target
    }

    /// Moves a trashed photo back to where it was. Never overwrites a file that is there now.
    func putBack(_ trashed: URL, to original: URL) throws {
        if FileManager.default.fileExists(atPath: original.path) {
            throw CocoaError(.fileWriteFileExists, userInfo: [NSFilePathErrorKey: original.path])
        }
        try FileManager.default.moveItem(at: trashed, to: original)
    }
}

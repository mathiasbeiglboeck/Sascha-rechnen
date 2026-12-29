import AppKit
import Photos
import UniformTypeIdentifiers

/// One photo of the set that is open in the viewer.
final class Photo {
    let url: URL
    /// Full-resolution size after the EXIF orientation is applied (pixels). Zero until known.
    var pixelSize: CGSize = .zero
    /// Crop / straighten. Never written into the original file.
    var edit: PhotoEdit?
    /// The copy in Desktop/Auswahl, if there is one.
    var auswahlURL: URL?

    /// Set for photos of the Photos library.
    let asset: PHAsset?
    let libraryID: String?
    var isFavorite = false
    /// Marked with ⌫ (library photos only), deleted later all at once.
    var isMarked = false
    /// Why the search suggests this photo.
    var note: String?

    init(url: URL, asset: PHAsset? = nil, libraryID: String? = nil) {
        self.url = url
        self.asset = asset
        self.libraryID = asset?.localIdentifier ?? libraryID
        if let asset {
            pixelSize = CGSize(width: asset.pixelWidth, height: asset.pixelHeight)
            isFavorite = asset.isFavorite
        }
        if let id = self.libraryID { isMarked = DeletionMarks.shared.ids.contains(id) }
    }

    private static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter
    }()

    var name: String {
        guard let asset else { return url.lastPathComponent }
        return asset.creationDate.map(Self.dateFormatter.string(from:)) ?? "Photo without date"
    }

    /// The name of the file, also for library photos.
    var fileName: String { asset.flatMap(PhotoLibrary.originalFilename(of:)) ?? name }

    /// Size of what is shown (the crop, if there is one), in full-resolution pixels.
    var displaySize: CGSize { edit?.crop.size ?? pixelSize }

    /// Reads the size from the file header if it is not known yet (cheap).
    @discardableResult
    func ensurePixelSize() -> CGSize {
        if pixelSize == .zero, let size = ImagePipeline.pixelSize(of: url) {
            pixelSize = size
        }
        return pixelSize
    }
}

/// Crop and straighten parameters.
///
/// Coordinates are full-resolution pixels of the EXIF-oriented image with the
/// origin in the image centre and y pointing up. The image is first rotated
/// counter-clockwise by `quarterTurns` × 90° + `angle`°, then `crop` is cut out
/// of the rotated image.
struct PhotoEdit: Codable, Equatable {
    var quarterTurns: Int
    var angle: Double
    var crop: CGRect

    var radians: CGFloat {
        CGFloat(Double(quarterTurns) * Double.pi / 2 + angle * Double.pi / 180)
    }

    /// `edit` (nil = the unchanged photo of `imageSize`) turned by 90°: the turn is added and the crop
    /// turns with the picture, so a crop stays the same part of the photo. nil when the result is the
    /// unchanged photo again (R then L).
    static func turned(_ edit: PhotoEdit?, imageSize: CGSize, clockwise: Bool) -> PhotoEdit? {
        let full = CropGeometry(imageSize: imageSize, radians: 0).fullRect
        let base = edit ?? PhotoEdit(quarterTurns: 0, angle: 0, crop: full)
        let c = base.crop
        // A quarter turn of the whole picture about its centre (y up):
        // clockwise (x, y) → (y, −x), counter-clockwise (x, y) → (−y, x).
        let crop = clockwise
            ? CGRect(x: c.minY, y: -c.maxX, width: c.height, height: c.width)
            : CGRect(x: -c.maxY, y: c.minX, width: c.height, height: c.width)
        let turns = (((base.quarterTurns + (clockwise ? -1 : 1)) % 4) + 4) % 4
        let unchanged = turns == 0 && abs(base.angle) < 0.005
            && abs(crop.minX - full.minX) < 1 && abs(crop.minY - full.minY) < 1
            && abs(crop.maxX - full.maxX) < 1 && abs(crop.maxY - full.maxY) < 1
        return unchanged ? nil : PhotoEdit(quarterTurns: turns, angle: base.angle, crop: crop)
    }
}

/// Remembers crops between launches (keyed by file path, invalidated when the file changes).
final class EditStore {
    static let shared = EditStore()

    private struct Entry: Codable {
        var edit: PhotoEdit
        var fileSize: Int64
        var modified: Double
    }

    private var entries: [String: Entry] = [:]
    private var fileURL: URL

    private init() {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Fotoschau", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        fileURL = dir.appendingPathComponent("edits.json")
        load()
    }

    /// Self-test: keep its edits out of the real store.
    func useFile(_ url: URL) {
        fileURL = url
        entries = [:]
        load()
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: Entry].self, from: data) else { return }
        entries = decoded
    }

    func edit(for url: URL) -> PhotoEdit? {
        guard let entry = entries[url.path], let sig = signature(of: url) else { return nil }
        guard sig.size == entry.fileSize, abs(sig.modified - entry.modified) < 1 else { return nil }
        return entry.edit
    }

    func set(_ edit: PhotoEdit?, for url: URL) {
        if let edit, let sig = signature(of: url) {
            entries[url.path] = Entry(edit: edit, fileSize: sig.size, modified: sig.modified)
        } else {
            entries.removeValue(forKey: url.path)
        }
        save()
    }

    private func signature(of url: URL) -> (size: Int64, modified: Double)? {
        guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]) else { return nil }
        return (Int64(values.fileSize ?? 0), values.contentModificationDate?.timeIntervalSince1970 ?? 0)
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(entries) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }
}

/// Turns what Finder (or the Dock, or the Open panel) hands over into a sorted list of images.
enum PhotoCollector {
    static func isImage(_ url: URL) -> Bool {
        let ext = url.pathExtension.lowercased()
        guard !ext.isEmpty, let type = UTType(filenameExtension: ext) else { return false }
        return type.conforms(to: .image) && !type.conforms(to: .svg)
    }

    /// Images among `urls`; a folder contributes the images directly inside it.
    static func collect(_ urls: [URL]) -> [URL] {
        var result: [URL] = []
        var seen = Set<String>()
        for url in urls {
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])
            if values?.isDirectory == true && values?.isPackage != true {
                let children = (try? FileManager.default.contentsOfDirectory(
                    at: url, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
                for child in children where isImage(child) && seen.insert(child.path).inserted {
                    result.append(child)
                }
            } else if isImage(url) && seen.insert(url.path).inserted {
                result.append(url)
            }
        }
        return result.sorted {
            $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
        }
    }
}

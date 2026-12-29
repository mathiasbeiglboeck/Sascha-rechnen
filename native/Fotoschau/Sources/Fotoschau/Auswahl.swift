import AppKit
import ImageIO
import UniformTypeIdentifiers

/// The folder "Auswahl" on the Desktop. Key A copies the current photo there
/// (the cropped version if it has a crop), Shift-A moves the copy to the Trash.
///
/// Each copy carries an extended attribute with the path of its original, so the
/// viewer can mark photos that are already in Auswahl, also after a restart.
final class Auswahl {
    static let shared = Auswahl()
    static let sourceAttribute = "de.beiglboeck.fotoschau.source"
    private static let usedKey = "auswahlUsed"

    var folderURL: URL = FileManager.default.urls(for: .desktopDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Auswahl", isDirectory: true)
    private let queue = DispatchQueue(label: "fotoschau.auswahl", qos: .userInitiated)
    /// Removed copies go to the Trash (the self-test deletes them instead).
    var usesTrash = true

    /// True once something was copied: before that the viewer does not touch the
    /// Desktop (macOS asks for permission the first time).
    var hasBeenUsed: Bool {
        get { UserDefaults.standard.bool(forKey: Self.usedKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.usedKey) }
    }

    /// Original path → copy in Auswahl.
    func scan(completion: @escaping ([String: URL]) -> Void) {
        let folder = folderURL
        queue.async {
            var map: [String: URL] = [:]
            let files = (try? FileManager.default.contentsOfDirectory(
                at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
            for file in files {
                if let source = Self.readSource(of: file) { map[source] = file }
            }
            DispatchQueue.main.async { completion(map) }
        }
    }

    /// Copies the photo (or exports its crop) into Auswahl. Completion: the copy and the number of files in Auswahl.
    func add(_ photo: Photo, completion: @escaping (Result<(URL, Int), Error>) -> Void) {
        let source = photo.url
        let edit = photo.edit
        let size = photo.pixelSize
        let folder = folderURL
        if let asset = photo.asset {
            queue.async {
                try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                PhotoLibrary.shared.exportFile(of: asset, into: folder) { result in
                    if case .success(let dest) = result { Self.writeSource(source.path, to: dest) }
                    let count = Self.count(in: folder)
                    DispatchQueue.main.async { completion(result.map { ($0, count) }) }
                }
            }
            return
        }
        queue.async {
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let ext = edit == nil ? source.pathExtension : ImageExporter.exportExtension(for: source)
                let dest = Self.uniqueURL(in: folder, base: source.deletingPathExtension().lastPathComponent, ext: ext)
                if let edit {
                    try ImageExporter.export(source: source, edit: edit, fullSize: size, to: dest)
                } else {
                    try FileManager.default.copyItem(at: source, to: dest)
                }
                Self.writeSource(source.path, to: dest)
                let count = Self.count(in: folder)
                DispatchQueue.main.async { completion(.success((dest, count))) }
            } catch {
                DispatchQueue.main.async { completion(.failure(error)) }
            }
        }
    }

    /// Replaces the copy after the crop changed (or was removed).
    func refresh(_ photo: Photo, completion: @escaping (Result<URL, Error>) -> Void) {
        guard let current = photo.auswahlURL else { return }
        let source = photo.url
        let edit = photo.edit
        let size = photo.pixelSize
        let folder = folderURL
        queue.async {
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let ext = edit == nil ? source.pathExtension : ImageExporter.exportExtension(for: source)
                var dest = current
                if current.pathExtension.lowercased() != ext.lowercased() {
                    if FileManager.default.fileExists(atPath: current.path) {
                        try? self.discard(current)
                    }
                    dest = Self.uniqueURL(in: folder, base: source.deletingPathExtension().lastPathComponent, ext: ext)
                }
                let temp = folder.appendingPathComponent(".fotoschau-\(UUID().uuidString)")
                    .appendingPathExtension(ext.isEmpty ? "tmp" : ext)
                if let edit {
                    try ImageExporter.export(source: source, edit: edit, fullSize: size, to: temp)
                } else {
                    try FileManager.default.copyItem(at: source, to: temp)
                }
                if FileManager.default.fileExists(atPath: dest.path) {
                    _ = try FileManager.default.replaceItemAt(dest, withItemAt: temp)
                } else {
                    try FileManager.default.moveItem(at: temp, to: dest)
                }
                Self.writeSource(source.path, to: dest)
                DispatchQueue.main.async { completion(.success(dest)) }
            } catch {
                DispatchQueue.main.async { completion(.failure(error)) }
            }
        }
    }

    /// Moves the copy to the Trash (never the original).
    func remove(_ copy: URL, completion: @escaping (Result<Int, Error>) -> Void) {
        let folder = folderURL
        queue.async {
            do {
                if FileManager.default.fileExists(atPath: copy.path) {
                    try self.discard(copy)
                }
                let count = Self.count(in: folder)
                DispatchQueue.main.async { completion(.success(count)) }
            } catch {
                DispatchQueue.main.async { completion(.failure(error)) }
            }
        }
    }

    private func discard(_ url: URL) throws {
        if usesTrash {
            try FileManager.default.trashItem(at: url, resultingItemURL: nil)
        } else {
            try FileManager.default.removeItem(at: url)
        }
    }

    func revealInFinder() {
        try? FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
        NSWorkspace.shared.activateFileViewerSelecting([folderURL])
    }

    // MARK: - Helpers

    private static func count(in folder: URL) -> Int {
        let files = (try? FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
        return files.count
    }

    static func uniqueURL(in folder: URL, base: String, ext: String) -> URL {
        func candidate(_ n: Int) -> URL {
            let name = n == 1 ? base : "\(base) \(n)"
            let url = folder.appendingPathComponent(name)
            return ext.isEmpty ? url : url.appendingPathExtension(ext)
        }
        var n = 1
        while FileManager.default.fileExists(atPath: candidate(n).path) { n += 1 }
        return candidate(n)
    }

    static func readSource(of url: URL) -> String? {
        url.withUnsafeFileSystemRepresentation { path -> String? in
            guard let path else { return nil }
            let length = getxattr(path, sourceAttribute, nil, 0, 0, 0)
            guard length > 0 else { return nil }
            var buffer = [UInt8](repeating: 0, count: length)
            let read = getxattr(path, sourceAttribute, &buffer, length, 0, 0)
            guard read > 0 else { return nil }
            return String(decoding: buffer.prefix(read), as: UTF8.self)
        }
    }

    static func writeSource(_ source: String, to url: URL) {
        url.withUnsafeFileSystemRepresentation { path in
            guard let path else { return }
            let bytes = Array(source.utf8)
            _ = setxattr(path, sourceAttribute, bytes, bytes.count, 0, 0)
        }
    }
}

/// Writes a cropped photo at full resolution, keeping EXIF, GPS and the colour profile.
enum ImageExporter {
    enum ExportError: LocalizedError {
        case unreadable, renderFailed, writeFailed
        var errorDescription: String? {
            switch self {
            case .unreadable: return "The photo could not be read."
            case .renderFailed: return "The crop could not be rendered."
            case .writeFailed: return "The file could not be written."
            }
        }
    }

    private static let writableTypes: Set<String> = [
        UTType.jpeg.identifier, UTType.heic.identifier, UTType.png.identifier, UTType.tiff.identifier,
    ]

    /// Same format as the original where ImageIO can write it, otherwise JPEG (RAW, GIF, WebP …).
    static func outputType(for source: URL) -> String {
        let type = UTType(filenameExtension: source.pathExtension.lowercased())?.identifier ?? ""
        return writableTypes.contains(type) ? type : UTType.jpeg.identifier
    }

    static func exportExtension(for source: URL) -> String {
        let original = UTType(filenameExtension: source.pathExtension.lowercased())?.identifier
        return outputType(for: source) == original ? source.pathExtension : "jpg"
    }

    /// `wanted`: that format instead of the original's (sharing).
    static func export(source: URL, edit: PhotoEdit, fullSize: CGSize, to dest: URL, as wanted: UTType? = nil) throws {
        guard let imageSource = CGImageSourceCreateWithURL(source as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            throw ExportError.unreadable
        }
        let props = (CGImageSourceCopyPropertiesAtIndex(imageSource, 0, nil) as? [String: Any]) ?? [:]
        var size = fullSize
        if size.width <= 0 || size.height <= 0 {
            size = ImagePipeline.orientedSize(from: props) ?? .zero
        }
        let longest = Int(max(size.width, size.height).rounded())
        guard let base = ImagePipeline.decode(source: imageSource, maxPixel: longest > 0 ? longest : 16384, preferEmbedded: false) else {
            throw ExportError.unreadable
        }
        if size.width <= 0 || size.height <= 0 {
            size = CGSize(width: base.width, height: base.height)
        }
        guard let rendered = ImagePipeline.shared.render(base, edit: edit, fullSize: size,
                                                         highBitDepth: base.bitsPerComponent > 8) else {
            throw ExportError.renderFailed
        }
        let type = wanted?.identifier ?? outputType(for: source)
        guard let destination = CGImageDestinationCreateWithURL(dest as CFURL, type as CFString, 1, nil) else {
            throw ExportError.writeFailed
        }
        var outProps = cleanedMetadata(props, width: rendered.width, height: rendered.height)
        if type == UTType.jpeg.identifier || type == UTType.heic.identifier {
            outProps[kCGImageDestinationLossyCompressionQuality as String] = 0.93
        }
        CGImageDestinationAddImage(destination, rendered, outProps as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw ExportError.writeFailed }

        // Keep the original dates so Auswahl sorts like the originals.
        if let attributes = try? FileManager.default.attributesOfItem(atPath: source.path) {
            var keep: [FileAttributeKey: Any] = [:]
            if let created = attributes[.creationDate] { keep[.creationDate] = created }
            if let modified = attributes[.modificationDate] { keep[.modificationDate] = modified }
            try? FileManager.default.setAttributes(keep, ofItemAtPath: dest.path)
        }
    }

    /// EXIF, TIFF, GPS and IPTC of the original; orientation reset (the pixels are already upright).
    private static func cleanedMetadata(_ props: [String: Any], width: Int, height: Int) -> [String: Any] {
        var out: [String: Any] = [:]
        let keep: [CFString] = [
            kCGImagePropertyExifDictionary, kCGImagePropertyExifAuxDictionary, kCGImagePropertyGPSDictionary,
            kCGImagePropertyIPTCDictionary, kCGImagePropertyTIFFDictionary,
        ]
        for key in keep {
            if let value = props[key as String] { out[key as String] = value }
        }
        out[kCGImagePropertyOrientation as String] = 1
        if var tiff = out[kCGImagePropertyTIFFDictionary as String] as? [String: Any] {
            tiff[kCGImagePropertyTIFFOrientation as String] = 1
            out[kCGImagePropertyTIFFDictionary as String] = tiff
        }
        if var exif = out[kCGImagePropertyExifDictionary as String] as? [String: Any] {
            exif[kCGImagePropertyExifPixelXDimension as String] = width
            exif[kCGImagePropertyExifPixelYDimension as String] = height
            out[kCGImagePropertyExifDictionary as String] = exif
        }
        return out
    }
}

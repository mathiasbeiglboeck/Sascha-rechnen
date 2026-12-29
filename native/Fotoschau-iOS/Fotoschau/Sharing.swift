import Photos
import UniformTypeIdentifiers

/// One photo through the iOS share sheet (WhatsApp, Signal, Telegram, Messages, AirDrop, Mail …): a copy of the
/// photo's own file, as the library has it (edited in Photos: the edited picture; otherwise the original, byte for
/// byte with all EXIF data), under its own name, in a temporary folder. The copy stays until the next share or the
/// next launch, because some apps read it a moment after the share sheet has closed.
enum PhotoSharing {
    static let tempPrefix = "Fotoschau-share-"

    enum ShareError: LocalizedError {
        case noFile

        var errorDescription: String? { "This photo has no file to share." }
    }

    /// The file to share and the name it gets.
    static func file(of asset: PHAsset) -> (resource: PHAssetResource, name: String)? {
        let resources = PHAssetResource.assetResources(for: asset)
        let original = resources.first { $0.type == .photo } ?? ImportLibrary.original(of: asset)
        guard let chosen = resources.first(where: { $0.type == .fullSizePhoto }) ?? original else { return nil }
        var name = safeName(original?.originalFilename ?? chosen.originalFilename)
        let ext = UTType(chosen.uniformTypeIdentifier)?.preferredFilenameExtension ?? "jpg"
        // Edited: the name of the original with the extension of the edited picture (HEIC or JPEG).
        if chosen.type == .fullSizePhoto || (name as NSString).pathExtension.isEmpty {
            name = (name as NSString).deletingPathExtension + "." + ext
        }
        return (chosen, name)
    }

    /// Copies the photo's file into a new temporary folder, from iCloud if it is not on the device. `progress` is
    /// only called while it comes from iCloud. Both call back on the main thread.
    static func prepare(_ asset: PHAsset, progress: @escaping (Double) -> Void,
                        completion: @escaping (Result<URL, Error>) -> Void) {
        removeLeftovers()
        guard let source = file(of: asset) else {
            completion(.failure(ShareError.noFile))
            return
        }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent(tempPrefix + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            completion(.failure(error))
            return
        }
        let url = folder.appendingPathComponent(source.name)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        options.progressHandler = { value in
            DispatchQueue.main.async { progress(value) }
        }
        PHAssetResourceManager.default().writeData(for: source.resource, toFile: url, options: options) { error in
            DispatchQueue.main.async {
                if let error {
                    try? FileManager.default.removeItem(at: folder)
                    completion(.failure(error))
                } else {
                    completion(.success(url))
                }
            }
        }
    }

    /// A copy that was not shared after all.
    static func discard(_ url: URL) {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }

    /// The copies of earlier shares.
    static func removeLeftovers() {
        let folder = FileManager.default.temporaryDirectory
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasPrefix(tempPrefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    private static func safeName(_ name: String) -> String {
        let cleaned = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty || cleaned.hasPrefix(".") ? "Photo" : cleaned
    }
}

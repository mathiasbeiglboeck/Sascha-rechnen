import AppKit
import Photos

/// Carries a value out of a callback.
final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}

/// Files Fotoschau keeps between launches: ~/Library/Application Support/Fotoschau.
enum SupportFolder {
    static func file(_ name: String) -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Fotoschau", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }
}

/// The Photos library (the system library, the one iCloud Photos keeps in sync).
///
/// Library photos are ordinary `Photo`s whose `url` is only a key ("/PhotosLibrary/<id>"), so the
/// viewer and the image pipeline treat them like files. Nothing is deleted without macOS' own question.
final class PhotoLibrary {
    static let shared = PhotoLibrary()

    enum LibraryError: LocalizedError {
        case cancelled, failed(String)
        var errorDescription: String? {
            switch self {
            case .cancelled: return "Cancelled."
            case .failed(let text): return text
            }
        }
    }

    /// Self-test: favorites and deletions only pretend, the real library is never touched.
    var isTest = false

    private static let keyPrefix = "/PhotosLibrary/"
    private let lock = NSLock()
    private var assets: [String: PHAsset] = [:]

    /// The library photo behind a key URL (nil for ordinary files). Any thread.
    func asset(for url: URL) -> PHAsset? {
        guard url.path.hasPrefix(Self.keyPrefix) else { return nil }
        lock.lock(); defer { lock.unlock() }
        return assets[url.path]
    }

    func photo(for asset: PHAsset) -> Photo {
        let url = URL(fileURLWithPath: Self.keyPrefix + asset.localIdentifier, isDirectory: false)
        lock.lock(); assets[url.path] = asset; lock.unlock()
        return Photo(url: url, asset: asset)
    }

    // MARK: - Permission

    func authorize(completion: @escaping (Bool) -> Void) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            DispatchQueue.main.async { completion(status == .authorized || status == .limited) }
        }
    }

    static func showPermissionHelp() {
        let alert = NSAlert()
        alert.messageText = "Fotoschau may not use your Photos library yet"
        alert.informativeText = "Switch on “Fotoschau” under Privacy & Security → Photos, then try again."
        alert.addButton(withTitle: "Open Settings")
        alert.addButton(withTitle: "Cancel")
        if alert.runModal() == .alertFirstButtonReturn,
           let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Photos") {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: - Fetching

    /// All photos (no videos), oldest first. Takes a moment: call off the main thread.
    func allAssets() -> [PHAsset] {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        return Self.array(PHAsset.fetchAssets(with: .image, options: options))
    }

    /// The photos with these ids that still exist (not those in "Recently Deleted"), oldest first.
    func assets(withIDs ids: [String]) -> [PHAsset] {
        Self.array(Self.fetch(ids)).sorted { ($0.creationDate ?? .distantPast) < ($1.creationDate ?? .distantPast) }
    }

    static func fetch(_ ids: [String]) -> PHFetchResult<PHAsset> {
        let options = PHFetchOptions()
        options.includeHiddenAssets = true
        return PHAsset.fetchAssets(withLocalIdentifiers: ids, options: options)
    }

    static func array(_ result: PHFetchResult<PHAsset>) -> [PHAsset] {
        var assets: [PHAsset] = []
        assets.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in assets.append(asset) }
        return assets
    }

    /// The file as it was imported.
    static func original(of asset: PHAsset) -> PHAssetResource? {
        let type: PHAssetResourceType = asset.mediaType == .video ? .video : .photo
        return PHAssetResource.assetResources(for: asset).first { $0.type == type }
    }

    static func originalFilename(of asset: PHAsset) -> String? { original(of: asset)?.originalFilename }

    // MARK: - Images (blocking: call off the main thread)

    /// A small version. Without `network` only what is already on this Mac.
    static func smallImage(of asset: PHAsset, side: Int, network: Bool) -> CGImage? {
        func request(_ mode: PHImageRequestOptionsDeliveryMode) -> CGImage? {
            let options = PHImageRequestOptions()
            options.isSynchronous = true
            options.deliveryMode = mode
            options.resizeMode = .fast
            options.isNetworkAccessAllowed = network
            let result = Box<CGImage?>(nil)
            PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: side, height: side),
                                                  contentMode: .aspectFit, options: options) { image, _ in
                result.value = image?.cgImage(forProposedRect: nil, context: nil, hints: nil)
            }
            return result.value
        }
        return request(.highQualityFormat) ?? request(.fastFormat)
    }

    /// The image file as Photos shows it (with edits made in Photos). May come from iCloud.
    private static func imageSource(of asset: PHAsset) -> CGImageSource? {
        let options = PHImageRequestOptions()
        options.isSynchronous = true
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        let result = Box<Data?>(nil)
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
            result.value = data
        }
        return result.value.flatMap {
            CGImageSourceCreateWithData($0 as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
        }
    }

    static func fullImage(of asset: PHAsset, maxPixel: Int) -> CGImage? {
        imageSource(of: asset).flatMap { ImagePipeline.decode(source: $0, maxPixel: maxPixel, preferEmbedded: false) }
    }

    static func properties(of asset: PHAsset) -> [String: Any]? {
        imageSource(of: asset).flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [String: Any] }
    }

    // MARK: - Changes

    func setFavorite(_ on: Bool, for photo: Photo, completion: @escaping (Error?) -> Void) {
        if isTest { completion(nil); return }
        guard let asset = photo.asset else { completion(LibraryError.failed("Not a library photo.")); return }
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest(for: asset).isFavorite = on
        }, completionHandler: { ok, error in
            DispatchQueue.main.async { completion(ok ? nil : (error ?? LibraryError.failed("Photos refused the change."))) }
        })
    }

    /// Moves the photos to "Recently Deleted" (on every device with iCloud Photos). macOS asks first.
    func delete(ids: [String], completion: @escaping (Error?) -> Void) {
        if isTest { completion(nil); return }
        let found = Self.fetch(ids)
        guard found.count > 0 else { completion(nil); return }
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest.deleteAssets(found)
        }, completionHandler: { ok, error in
            DispatchQueue.main.async {
                if ok {
                    completion(nil)
                } else if let error = error as? PHPhotosError, error.code == .userCancelled {
                    completion(LibraryError.cancelled)
                } else {
                    completion(error ?? LibraryError.failed("Photos refused to delete."))
                }
            }
        })
    }

    /// Writes the photo's file into `folder` (key A). Calls back on any thread.
    func exportFile(of asset: PHAsset, into folder: URL, completion: @escaping (Result<URL, Error>) -> Void) {
        let resources = PHAssetResource.assetResources(for: asset)
        // The version edited in Photos if there is one, else the original.
        guard let original = resources.first(where: { $0.type == .photo }) ?? resources.first else {
            completion(.failure(LibraryError.failed("The photo has no file.")))
            return
        }
        let resource = resources.first { $0.type == .fullSizePhoto } ?? original
        let dest = Auswahl.uniqueURL(in: folder,
                                     base: (original.originalFilename as NSString).deletingPathExtension,
                                     ext: (resource.originalFilename as NSString).pathExtension)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        PHAssetResourceManager.default().writeData(for: resource, toFile: dest, options: options) { error in
            if let error {
                try? FileManager.default.removeItem(at: dest)      // no half copy in Auswahl
                completion(.failure(error))
            } else {
                completion(.success(dest))
            }
        }
    }
}

/// Library photos marked with ⌫. They stay in the library until "Delete Marked Photos" (⌘⌫).
/// Kept between launches, so a long clean-up can be done in several sittings. Main thread.
final class DeletionMarks {
    static let shared = DeletionMarks()

    private(set) var ids: Set<String> = []
    private var fileURL = SupportFolder.file("deletion-marks.json")

    private init() { load() }

    /// Self-test: keep its marks out of the real store.
    func useFile(_ url: URL) {
        fileURL = url
        load()
    }

    private func load() {
        ids = (try? JSONDecoder().decode(Set<String>.self, from: Data(contentsOf: fileURL))) ?? []
    }

    func set(_ marked: Bool, _ id: String) {
        if marked { ids.insert(id) } else { ids.remove(id) }
        save()
    }

    func remove(_ gone: Set<String>) {
        ids.subtract(gone)
        save()
    }

    /// Forgets marks of photos that are no longer in the library.
    func keepOnly(_ existing: Set<String>) {
        let kept = ids.intersection(existing)
        guard kept.count != ids.count else { return }
        ids = kept
        save()
    }

    private func save() {
        try? JSONEncoder().encode(ids).write(to: fileURL, options: .atomic)
    }
}

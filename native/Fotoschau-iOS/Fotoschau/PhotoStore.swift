import Photos
import UIKit

/// The Photos library: all photos (no videos), oldest first, as on the Mac. Main thread unless noted.
final class PhotoStore: NSObject, PHPhotoLibraryChangeObserver {
    static let shared = PhotoStore()

    enum StoreError: LocalizedError {
        case cancelled
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .cancelled: return "Cancelled."
            case .failed(let text): return text
            }
        }
    }

    private(set) var assets = PHFetchResult<PHAsset>()
    private(set) var isLoaded = false
    private var isObserving = false

    /// Self-test: deleting only pretends (iOS would ask, and nobody is there to answer).
    var pretendDeletes = false

    func load(completion: @escaping () -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = PhotoStore.fetchAll()
            DispatchQueue.main.async {
                self.assets = result
                self.isLoaded = true
                if !self.isObserving {
                    self.isObserving = true
                    PHPhotoLibrary.shared().register(self)
                }
                let marks = DeletionMarks.shared
                marks.keepOnly(existing: PhotoStore.existingIDs(marks.order))
                completion()
            }
        }
    }

    static func fetchAll() -> PHFetchResult<PHAsset> {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        return PHAsset.fetchAssets(with: .image, options: options)
    }

    /// Which of these photos still exist (not in "Recently Deleted"). Any thread.
    static func existingIDs(_ ids: [String]) -> Set<String> {
        guard !ids.isEmpty else { return [] }
        var found = Set<String>()
        PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
            found.insert(asset.localIdentifier)
        }
        return found
    }

    var count: Int { assets.count }

    func asset(at index: Int) -> PHAsset? {
        guard index >= 0, index < assets.count else { return nil }
        return assets.object(at: index)
    }

    func index(of id: String) -> Int? {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return nil }
        let index = assets.index(of: asset)
        return index == NSNotFound ? nil : index
    }

    /// The photos with these ids that still exist, oldest first.
    func assetsByDate(ids: [String]) -> [PHAsset] {
        guard !ids.isEmpty else { return [] }
        var list: [PHAsset] = []
        PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
            list.append(asset)
        }
        return list.sorted { ($0.creationDate ?? .distantPast) < ($1.creationDate ?? .distantPast) }
    }

    // MARK: - Changes made elsewhere (Photos app, iCloud, our own changes). Called on a background queue.

    func photoLibraryDidChange(_ changeInstance: PHChange) {
        DispatchQueue.main.async {
            var structural = false
            if let details = changeInstance.changeDetails(for: self.assets) {
                self.assets = details.fetchResultAfterChanges
                structural = !details.hasIncrementalChanges
                    || (details.insertedIndexes?.count ?? 0) > 0
                    || (details.removedIndexes?.count ?? 0) > 0
                    || details.hasMoves
            }
            NotificationCenter.default.post(name: .photoStoreDidChange, object: self,
                                            userInfo: ["structural": structural])
        }
    }

    // MARK: - Changes

    func setFavorite(_ on: Bool, for asset: PHAsset, completion: @escaping (Error?) -> Void) {
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest(for: asset).isFavorite = on
        }, completionHandler: { ok, error in
            DispatchQueue.main.async {
                completion(ok ? nil : (error ?? StoreError.failed("Photos refused the change.")))
            }
        })
    }

    /// Moves the photos to "Recently Deleted" (on every device with iCloud Photos). iOS asks once for all of them.
    func delete(ids: [String], completion: @escaping (Result<Int, Error>) -> Void) {
        let found = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        let count = found.count
        guard count > 0 else { completion(.success(0)); return }
        if pretendDeletes { completion(.success(count)); return }
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest.deleteAssets(found)
        }, completionHandler: { ok, error in
            DispatchQueue.main.async {
                if ok {
                    completion(.success(count))
                } else if let error = error as? PHPhotosError, error.code == .userCancelled {
                    completion(.failure(StoreError.cancelled))
                } else {
                    completion(.failure(error ?? StoreError.failed("Photos refused to delete.")))
                }
            }
        })
    }
}

/// Photos marked with the trash button. They stay in the library until "Delete N" (iOS asks once for all).
/// Kept between launches, so a long clean-up can be done in several sittings. Main thread.
final class DeletionMarks {
    static let shared = DeletionMarks()

    /// Oldest mark first (the last one goes first with Undo).
    private(set) var order: [String] = []
    private(set) var ids: Set<String> = []
    private var fileURL = SupportFolder.file("deletion-marks.json")

    private init() { load() }

    /// Self-test: keeps its marks out of the real store.
    func useFile(_ url: URL) {
        fileURL = url
        load()
    }

    var count: Int { ids.count }

    func contains(_ id: String) -> Bool { ids.contains(id) }

    func set(_ marked: Bool, _ id: String) {
        if marked {
            guard !ids.contains(id) else { return }
            ids.insert(id)
            order.append(id)
        } else {
            guard ids.contains(id) else { return }
            ids.remove(id)
            order.removeAll { $0 == id }
        }
        changed()
    }

    /// Takes back the last mark; returns its photo.
    @discardableResult
    func undoLast() -> String? {
        guard let last = order.popLast() else { return nil }
        ids.remove(last)
        changed()
        return last
    }

    func remove(_ gone: Set<String>) {
        guard !gone.isDisjoint(with: ids) else { return }
        ids.subtract(gone)
        order.removeAll { gone.contains($0) }
        changed()
    }

    func removeAll() {
        guard !ids.isEmpty else { return }
        ids = []
        order = []
        changed()
    }

    /// Forgets marks of photos that are no longer in the library.
    func keepOnly(existing: Set<String>) {
        let gone = ids.subtracting(existing)
        if !gone.isEmpty { remove(gone) }
    }

    private func load() {
        let list = (try? JSONDecoder().decode([String].self, from: Data(contentsOf: fileURL))) ?? []
        order = []
        ids = []
        for id in list where !ids.contains(id) {
            ids.insert(id)
            order.append(id)
        }
    }

    private func changed() {
        try? JSONEncoder().encode(order).write(to: fileURL, options: .atomic)
        NotificationCenter.default.post(name: .marksDidChange, object: self)
    }
}

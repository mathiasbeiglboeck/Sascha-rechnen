import AppKit
import Photos
import Vision

/// How an image is judged. Works on any CGImage, so the self-test can check it.
enum PhotoJudge {
    /// Below this even the sharpest part of the photo is soft. (Measured: sharp photos 69 and more,
    /// clearly blurred copies at most 4.)
    static let blurLimit: Float = 25
    /// Feature-print distance (revision 2) below which two photos of one series count as nearly the
    /// same. (Measured: slightly moved copies at most 0.30, different pictures 0.83 and more.)
    static let similarLimit: Float = 0.45

    /// Sharpness of the sharpest regions: variance of the Laplacian per tile (8 × 8 tiles), 95th
    /// percentile. A sharp face in front of a soft background therefore counts as sharp.
    static func sharpness(_ image: CGImage) -> Float {
        let scale = min(1, 512 / CGFloat(max(image.width, image.height)))
        let w = Int(CGFloat(image.width) * scale), h = Int(CGFloat(image.height) * scale)
        guard w >= 64, h >= 64 else { return .greatestFiniteMagnitude }
        var pixels = [UInt8](repeating: 0, count: w * h)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                          bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return .greatestFiniteMagnitude }
        var tiles: [Float] = []
        for ty in 0..<8 {
            for tx in 0..<8 {
                var sum: Float = 0, squares: Float = 0, count: Float = 0
                for y in max(1, ty * h / 8)..<min(h - 1, (ty + 1) * h / 8) {
                    for x in max(1, tx * w / 8)..<min(w - 1, (tx + 1) * w / 8) {
                        let i = y * w + x
                        let around = Int(pixels[i - 1]) + Int(pixels[i + 1]) + Int(pixels[i - w]) + Int(pixels[i + w])
                        let value = Float(around - 4 * Int(pixels[i]))
                        sum += value
                        squares += value * value
                        count += 1
                    }
                }
                let mean = sum / count
                tiles.append(squares / count - mean * mean)
            }
        }
        tiles.sort()
        return tiles[Int(Float(tiles.count - 1) * 0.95)]
    }

    static func featurePrint(_ image: CGImage) -> VNFeaturePrintObservation? {
        let request = VNGenerateImageFeaturePrintRequest()
        request.revision = VNGenerateImageFeaturePrintRequestRevision2
        try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return request.results?.first
    }

    static func distance(_ a: VNFeaturePrintObservation, _ b: VNFeaturePrintObservation) -> Float? {
        var value: Float = 0
        do { try a.computeDistance(&value, to: b) } catch { return nil }
        return value
    }

    /// Receipts, documents, notes and the like (macOS 15 and later).
    static func isUtility(_ image: CGImage) -> Bool {
        guard #available(macOS 15.0, *) else { return false }
        let request = VNCalculateImageAestheticsScoresRequest()
        try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return request.results?.first?.isUtility ?? false
    }
}

/// Goes through the library and collects photos that could go. It only suggests: nothing is marked
/// or deleted, and favorites are never suggested.
final class CleanupScan {
    struct Item {
        var asset: PHAsset
        var note: String
    }

    /// What was found out about a photo, kept between searches (the first one takes a while).
    private struct Entry: Codable {
        var modified: Double
        var sharpness: Float
        var utility: Bool
        /// The photo taken just before and how different it is.
        var previous: String?
        var distance: Float?
    }

    private struct Look {
        var entry: Entry
        var print: VNFeaturePrintObservation?
    }

    /// Only photos taken at most this far apart are compared with each other.
    private static let seriesGap: TimeInterval = 30
    private static let screenshotAge: TimeInterval = 30 * 24 * 3600
    private static let cacheURL = SupportFolder.file("cleanup-cache.json")

    private let lock = NSLock()
    private var cancelled = false
    func cancel() { lock.lock(); cancelled = true; lock.unlock() }
    private var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }

    /// `progress` (done, total) and `completion` (suggestions, photos that are only in iCloud and
    /// were left out) arrive on the main thread.
    func run(progress: @escaping (Int, Int) -> Void, completion: @escaping ([Item], Int) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            let assets = PhotoLibrary.shared.allAssets()
            var cache = (try? JSONDecoder().decode([String: Entry].self, from: Data(contentsOf: Self.cacheURL))) ?? [:]
            var done = 0
            var leftOut = 0
            var unsaved = 0
            while done < assets.count, !self.isCancelled {
                let range = done..<min(done + 32, assets.count)
                let new = range.filter { !Self.isKnown(assets, $0, cache) }
                if !new.isEmpty {
                    // The photo before a new one is looked at again if both belong to one series.
                    let needed = Set(new).union(new.filter { Self.inSeries(assets, $0) }.map { $0 - 1 }).sorted()
                    let looks = Self.look(at: needed, of: assets)
                    for i in new {
                        guard let look = looks[i] else { leftOut += 1; continue }
                        var entry = look.entry
                        if Self.inSeries(assets, i), let before = looks[i - 1]?.print, let own = look.print {
                            entry.previous = assets[i - 1].localIdentifier
                            entry.distance = PhotoJudge.distance(before, own)
                        }
                        cache[assets[i].localIdentifier] = entry
                    }
                    unsaved += new.count
                    if unsaved > 1000 {
                        Self.save(cache)
                        unsaved = 0
                    }
                }
                done = range.upperBound
                let shown = done
                DispatchQueue.main.async { progress(shown, assets.count) }
            }
            Self.save(cache)
            let items = Self.suggestions(Array(assets.prefix(done)), cache)
            let cloudOnly = leftOut
            DispatchQueue.main.async { completion(items, cloudOnly) }
        }
    }

    private static func save(_ cache: [String: Entry]) {
        try? JSONEncoder().encode(cache).write(to: cacheURL, options: .atomic)
    }

    /// Taken within 30 seconds after the photo before it.
    private static func inSeries(_ assets: [PHAsset], _ i: Int) -> Bool {
        guard i > 0, let a = assets[i - 1].creationDate, let b = assets[i].creationDate else { return false }
        return b.timeIntervalSince(a) <= seriesGap
    }

    private static func isKnown(_ assets: [PHAsset], _ i: Int, _ cache: [String: Entry]) -> Bool {
        guard let entry = cache[assets[i].localIdentifier],
              abs(entry.modified - (assets[i].modificationDate?.timeIntervalSince1970 ?? 0)) < 1 else { return false }
        return entry.previous == (inSeries(assets, i) ? assets[i - 1].localIdentifier : nil)
    }

    /// Looks at several photos at once. Photos that are only in iCloud are missing in the result.
    private static func look(at indices: [Int], of assets: [PHAsset]) -> [Int: Look] {
        let result = Box<[Int: Look]>([:])
        let lock = NSLock()
        DispatchQueue.concurrentPerform(iterations: indices.count) { k in
            autoreleasepool {
                let i = indices[k]
                // Only what is on this Mac: a search must not download the whole library.
                guard let image = PhotoLibrary.smallImage(of: assets[i], side: 512, network: false) else { return }
                // A tiny stand-in would look blurry although the photo is not.
                let bigEnough = max(image.width, image.height) >= 400
                let entry = Entry(modified: assets[i].modificationDate?.timeIntervalSince1970 ?? 0,
                                  sharpness: bigEnough ? PhotoJudge.sharpness(image) : 1_000_000,
                                  utility: PhotoJudge.isUtility(image))
                let series = inSeries(assets, i) || (i + 1 < assets.count && inSeries(assets, i + 1))
                let look = Look(entry: entry, print: series ? PhotoJudge.featurePrint(image) : nil)
                lock.lock(); result.value[i] = look; lock.unlock()
            }
        }
        return result.value
    }

    private static func suggestions(_ assets: [PHAsset], _ cache: [String: Entry]) -> [Item] {
        var items: [Item] = []
        var i = 0
        while i < assets.count {
            // A series: each photo nearly the same as the one before it.
            var j = i + 1
            while j < assets.count, let entry = cache[assets[j].localIdentifier],
                  entry.previous == assets[j - 1].localIdentifier,
                  let distance = entry.distance, distance <= PhotoJudge.similarLimit { j += 1 }
            let group = Array(assets[i..<j])
            i = j
            if group.count > 1 {
                func sharpness(_ asset: PHAsset) -> Float { cache[asset.localIdentifier]?.sharpness ?? 0 }
                guard let best = group.first(where: { $0.isFavorite })
                        ?? group.max(by: { sharpness($0) < sharpness($1) }) else { continue }
                let others = group.filter { $0 !== best && !$0.isFavorite }
                guard !others.isEmpty else { continue }
                items.append(Item(asset: best, note: best.isFavorite ? "Series of \(group.count): your favorite"
                                                                     : "Series of \(group.count): the sharpest one, keep it?"))
                items += others.map { Item(asset: $0, note: "Series of \(group.count): similar") }
                continue
            }
            let asset = group[0]
            guard !asset.isFavorite else { continue }
            if asset.mediaSubtypes.contains(.photoScreenshot) {
                if let date = asset.creationDate, Date().timeIntervalSince(date) > screenshotAge {
                    items.append(Item(asset: asset, note: "Old screenshot"))
                }
                continue
            }
            guard let entry = cache[asset.localIdentifier] else { continue }
            if entry.sharpness < PhotoJudge.blurLimit {
                items.append(Item(asset: asset, note: "Probably blurry"))
            } else if entry.utility {
                items.append(Item(asset: asset, note: "Receipt, document or note?"))
            }
        }
        return items
    }
}

import AppKit
import CoreImage
import ImageIO
import Photos

/// Loads thumbnails, screen-sized previews and full-resolution images, and renders crops.
///
/// Call the instance methods on the main thread; completions arrive on the main thread.
final class ImagePipeline {
    static let shared = ImagePipeline()

    /// Longest side of the screen-sized preview, in pixels.
    let previewMaxPixel: Int
    let ciContext = CIContext(options: [.cacheIntermediates: false])

    private let thumbs = NSCache<NSString, CGImage>()
    private let previews = NSCache<NSString, CGImage>()
    private let fulls = NSCache<NSString, CGImage>()
    private let thumbQueue = OperationQueue()
    private let previewQueue = DispatchQueue(label: "fotoschau.preview", qos: .userInitiated, attributes: .concurrent)
    private let fullQueue = DispatchQueue(label: "fotoschau.full", qos: .userInitiated)
    private let renderQueue = DispatchQueue(label: "fotoschau.render", qos: .userInitiated)

    private let lock = NSLock()
    private var sizes: [String: CGSize] = [:]
    private var metadata: [String: [String: Any]] = [:]
    private var wantedFull: String?
    private var pendingPreviews: [String: [(CGImage?, CGSize?) -> Void]] = [:]   // main thread only

    /// A preview on its way from the Photos library (main thread only).
    private struct LibraryRequest {
        var ticket: Int
        var id: PHImageRequestID = PHInvalidImageRequestID
        /// What is on this Mac right away, shown until the better version is there.
        var quick: CGImage?
        var waiting: [(quick: (CGImage) -> Void, done: (CGImage?, CGSize?) -> Void)]
    }
    private var libraryRequests: [String: LibraryRequest] = [:]
    private var lastTicket = 0

    private init() {
        thumbs.countLimit = 4000
        previews.countLimit = 10
        fulls.countLimit = 2
        thumbQueue.maxConcurrentOperationCount = 4
        thumbQueue.qualityOfService = .userInitiated
        let longest = NSScreen.screens.map { max($0.frame.width, $0.frame.height) * $0.backingScaleFactor }.max() ?? 3024
        previewMaxPixel = Int(min(max(longest, 1600), 6144))
    }

    // MARK: - Thumbnails (sidebar)

    func cachedThumbnail(for url: URL) -> CGImage? {
        thumbs.object(forKey: url.path as NSString)
    }

    /// The returned operation can be cancelled as long as the thumbnail is not needed any more.
    @discardableResult
    func thumbnail(for url: URL, completion: @escaping (CGImage?) -> Void) -> Operation? {
        let key = url.path as NSString
        if let image = thumbs.object(forKey: key) {
            completion(image)
            return nil
        }
        let operation = BlockOperation { [weak self] in
            let image: CGImage?
            if let asset = PhotoLibrary.shared.asset(for: url) {
                image = PhotoLibrary.smallImage(of: asset, side: 320, network: true)
            } else {
                image = ImagePipeline.decode(url: url, maxPixel: 320, preferEmbedded: true)
            }
            if let image { self?.thumbs.setObject(image, forKey: key) }
            DispatchQueue.main.async { completion(image) }
        }
        thumbQueue.addOperation(operation)
        return operation
    }

    // MARK: - Screen-sized previews

    /// A cached preview with the full-resolution size of the photo, if both are known.
    func cachedPreview(for url: URL) -> (image: CGImage, size: CGSize)? {
        guard let image = previews.object(forKey: url.path as NSString), let size = knownSize(of: url) else { return nil }
        return (image, size)
    }

    /// `quick`: library photos only, a smaller version that is there at once while the good one loads.
    func preview(for url: URL, quick: @escaping (CGImage) -> Void = { _ in },
                 completion: @escaping (CGImage?, CGSize?) -> Void) {
        loadPreview(url, qos: .userInitiated, quick: quick, completion: completion)
    }

    func prefetchPreview(for url: URL) {
        guard previews.object(forKey: url.path as NSString) == nil else { return }
        loadPreview(url, qos: .utility, quick: { _ in }) { _, _ in }
    }

    /// The viewer moved on: library photos that are not near any more need not come from iCloud.
    func cancelLibraryPreviews(except urls: [URL]) {
        let wanted = Set(urls.map(\.path))
        for (key, request) in libraryRequests where !wanted.contains(key) {
            libraryRequests.removeValue(forKey: key)
            PHImageManager.default().cancelImageRequest(request.id)
        }
    }

    private func loadLibraryPreview(_ asset: PHAsset, key: String, quick: @escaping (CGImage) -> Void,
                                    completion: @escaping (CGImage?, CGSize?) -> Void) {
        if let running = libraryRequests[key] {
            libraryRequests[key]?.waiting.append((quick, completion))
            if let image = running.quick { quick(image) }
            return
        }
        lastTicket += 1
        let ticket = lastTicket
        libraryRequests[key] = LibraryRequest(ticket: ticket, waiting: [(quick, completion)])
        let size = CGSize(width: asset.pixelWidth, height: asset.pixelHeight)
        storeMeta(key, size: size, props: nil)
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        let id = PHImageManager.default().requestImage(
            for: asset, targetSize: CGSize(width: previewMaxPixel, height: previewMaxPixel),
            contentMode: .aspectFit, options: options
        ) { [weak self] image, info in
            let isQuick = (info?[PHImageResultIsDegradedKey] as? Bool) ?? false
            let cgImage = image?.cgImage(forProposedRect: nil, context: nil, hints: nil)
            Self.onMain {
                guard let self, let request = self.libraryRequests[key], request.ticket == ticket else { return }
                if isQuick {
                    guard let cgImage else { return }
                    self.libraryRequests[key]?.quick = cgImage
                    for waiting in request.waiting { waiting.quick(cgImage) }
                } else {
                    self.libraryRequests.removeValue(forKey: key)
                    if let cgImage { self.previews.setObject(cgImage, forKey: key as NSString) }
                    for waiting in request.waiting { waiting.done(cgImage, size) }
                }
            }
        }
        if libraryRequests[key]?.ticket == ticket { libraryRequests[key]?.id = id }
    }

    private static func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }

    private func loadPreview(_ url: URL, qos: DispatchQoS, quick: @escaping (CGImage) -> Void,
                             completion: @escaping (CGImage?, CGSize?) -> Void) {
        let key = url.path
        if let cached = cachedPreview(for: url) {
            completion(cached.image, cached.size)
            return
        }
        if let asset = PhotoLibrary.shared.asset(for: url) {
            loadLibraryPreview(asset, key: key, quick: quick, completion: completion)
            return
        }
        if pendingPreviews[key] != nil {
            pendingPreviews[key]?.append(completion)
            return
        }
        pendingPreviews[key] = [completion]
        let maxPixel = previewMaxPixel
        previewQueue.async(qos: qos) { [weak self] in
            guard let self else { return }
            var image: CGImage?
            var size: CGSize?
            if let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) {
                let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any]
                size = props.flatMap { ImagePipeline.orientedSize(from: $0) }
                image = ImagePipeline.decode(source: source, maxPixel: maxPixel, preferEmbedded: true)
                if size == nil, let image { size = CGSize(width: image.width, height: image.height) }
                self.storeMeta(key, size: size, props: props)
            }
            if let image { self.previews.setObject(image, forKey: key as NSString) }
            DispatchQueue.main.async {
                let waiting = self.pendingPreviews.removeValue(forKey: key) ?? []
                for done in waiting { done(image, size) }
            }
        }
    }

    // MARK: - Full resolution (zoom, export)

    func cachedFull(for url: URL) -> CGImage? {
        fulls.object(forKey: url.path as NSString)
    }

    /// Loads the full-resolution image. Only the most recent request is decoded;
    /// older ones that have not started yet complete with nil.
    func full(for url: URL, size: CGSize, completion: @escaping (CGImage?) -> Void) {
        let key = url.path
        if let image = fulls.object(forKey: key as NSString) {
            completion(image)
            return
        }
        lock.lock(); wantedFull = key; lock.unlock()
        let longest = max(size.width, size.height)
        let maxPixel = longest > 0 ? Int(min(16384, longest).rounded()) : 16384
        fullQueue.async { [weak self] in
            guard let self else { return }
            self.lock.lock(); let stillWanted = self.wantedFull == key; self.lock.unlock()
            guard stillWanted else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            let image: CGImage?
            if let asset = PhotoLibrary.shared.asset(for: url) {
                image = PhotoLibrary.fullImage(of: asset, maxPixel: maxPixel)
            } else {
                image = ImagePipeline.decode(url: url, maxPixel: maxPixel, preferEmbedded: false)
            }
            if let image { self.fulls.setObject(image, forKey: key as NSString) }
            DispatchQueue.main.async { completion(image) }
        }
    }

    // MARK: - Metadata

    func knownSize(of url: URL) -> CGSize? {
        lock.lock(); defer { lock.unlock() }
        return sizes[url.path]
    }

    /// Image properties (EXIF, TIFF, GPS …) if they have been read already.
    func cachedProperties(for url: URL) -> [String: Any]? {
        lock.lock(); defer { lock.unlock() }
        return metadata[url.path]
    }

    func properties(for url: URL, completion: @escaping ([String: Any]?) -> Void) {
        if let props = cachedProperties(for: url) {
            completion(props)
            return
        }
        previewQueue.async { [weak self] in
            var props: [String: Any]?
            if let asset = PhotoLibrary.shared.asset(for: url) {
                props = PhotoLibrary.properties(of: asset)
                self?.storeMeta(url.path, size: nil, props: props)
            } else if let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) {
                props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any]
                let size = props.flatMap { ImagePipeline.orientedSize(from: $0) }
                self?.storeMeta(url.path, size: size, props: props)
            }
            DispatchQueue.main.async { completion(props) }
        }
    }

    private func storeMeta(_ key: String, size: CGSize?, props: [String: Any]?) {
        lock.lock()
        if let size { sizes[key] = size }
        if let props { metadata[key] = props }
        lock.unlock()
    }

    // MARK: - Crop rendering

    /// Applies `edit` to `base`, which may be any downscaled version of the photo
    /// whose full-resolution (oriented) size is `fullSize`.
    func render(_ base: CGImage, edit: PhotoEdit, fullSize: CGSize, highBitDepth: Bool = false) -> CGImage? {
        guard fullSize.width > 0, fullSize.height > 0 else { return nil }
        let w = CGFloat(base.width)
        let h = CGFloat(base.height)
        let s = w / fullSize.width
        var image = CIImage(cgImage: base).clampedToExtent()
        let rotation = CGAffineTransform(translationX: -w / 2, y: -h / 2)
            .concatenating(CGAffineTransform(rotationAngle: edit.radians))
        image = image.transformed(by: rotation)
        let crop = CGRect(x: edit.crop.minX * s, y: edit.crop.minY * s,
                          width: edit.crop.width * s, height: edit.crop.height * s)
        image = image.cropped(to: crop)
            .transformed(by: CGAffineTransform(translationX: -crop.minX, y: -crop.minY))
        let output = CGRect(x: 0, y: 0, width: max(1, crop.width.rounded()), height: max(1, crop.height.rounded()))
        var colorSpace = base.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!
        if colorSpace.model != .rgb {
            colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        }
        return ciContext.createCGImage(image, from: output,
                                       format: highBitDepth ? .RGBA16 : .RGBA8,
                                       colorSpace: colorSpace)
    }

    func renderAsync(_ base: CGImage, edit: PhotoEdit, fullSize: CGSize, completion: @escaping (CGImage?) -> Void) {
        renderQueue.async { [weak self] in
            let image = self?.render(base, edit: edit, fullSize: fullSize)
            DispatchQueue.main.async { completion(image) }
        }
    }

    // MARK: - Decoding helpers (any thread)

    static func pixelSize(of url: URL) -> CGSize? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any] else { return nil }
        return orientedSize(from: props)
    }

    /// Pixel size after applying the EXIF orientation.
    static func orientedSize(from props: [String: Any]) -> CGSize? {
        let width = (props[kCGImagePropertyPixelWidth as String] as? NSNumber)?.doubleValue ?? 0
        let height = (props[kCGImagePropertyPixelHeight as String] as? NSNumber)?.doubleValue ?? 0
        guard width > 0, height > 0 else { return nil }
        let orientation = (props[kCGImagePropertyOrientation as String] as? NSNumber)?.intValue ?? 1
        if (5...8).contains(orientation) {
            return CGSize(width: height, height: width)
        }
        return CGSize(width: width, height: height)
    }

    static func decode(url: URL, maxPixel: Int, preferEmbedded: Bool) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        return decode(source: source, maxPixel: maxPixel, preferEmbedded: preferEmbedded)
    }

    /// Oriented image whose longest side is at most `maxPixel` (never upscaled).
    /// With `preferEmbedded` a preview embedded in the file (RAW, HEIC) is used when it is large enough.
    static func decode(source: CGImageSource, maxPixel: Int, preferEmbedded: Bool) -> CGImage? {
        func make(always: Bool) -> CGImage? {
            var options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: max(1, maxPixel),
            ]
            if always {
                options[kCGImageSourceCreateThumbnailFromImageAlways] = true
            } else {
                options[kCGImageSourceCreateThumbnailFromImageIfAbsent] = true
            }
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        }
        if preferEmbedded, let embedded = make(always: false),
           Double(max(embedded.width, embedded.height)) >= Double(maxPixel) * 0.9 {
            return embedded
        }
        return make(always: true)
    }
}

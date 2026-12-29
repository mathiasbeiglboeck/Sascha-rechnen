import Photos
import UIKit

/// One photo in the pager: pinch or double tap to zoom (double tap: 100 % at that spot, like double-click on the
/// Mac); all pixels load only once zoomed in.
final class PhotoCell: UICollectionViewCell, UIScrollViewDelegate {
    static let reuseID = "PhotoCell"

    /// Options shared by the cell and the cache in front of it (they must match for the cache to help).
    static let requestOptions: PHImageRequestOptions = {
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        return options
    }()

    private let scrollView = UIScrollView()
    private let imageView = UIImageView()
    private weak var manager: PHCachingImageManager?
    private var asset: PHAsset?
    private(set) var assetID: String?
    private var requestID = PHInvalidImageRequestID
    private var fullRequestID = PHInvalidImageRequestID
    private var pixelSize = CGSize.zero
    private var hasFullImage = false
    private var lastBoundsSize = CGSize.zero
    var onSingleTap: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        scrollView.delegate = self
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.showsVerticalScrollIndicator = false
        scrollView.decelerationRate = .fast
        scrollView.contentInsetAdjustmentBehavior = .never
        scrollView.minimumZoomScale = 1
        scrollView.maximumZoomScale = 4
        scrollView.frame = contentView.bounds
        scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        contentView.addSubview(scrollView)
        imageView.contentMode = .scaleToFill
        imageView.clipsToBounds = true
        scrollView.addSubview(imageView)

        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        doubleTap.numberOfTapsRequired = 2
        scrollView.addGestureRecognizer(doubleTap)
        let singleTap = UITapGestureRecognizer(target: self, action: #selector(singleTapped))
        singleTap.require(toFail: doubleTap)
        scrollView.addGestureRecognizer(singleTap)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var isZoomedIn: Bool { scrollView.zoomScale > 1.01 }

    func configure(asset: PHAsset, manager: PHCachingImageManager, targetSize: CGSize) {
        cancelRequests()
        self.asset = asset
        self.manager = manager
        assetID = asset.localIdentifier
        pixelSize = CGSize(width: asset.pixelWidth, height: asset.pixelHeight)
        hasFullImage = false
        imageView.image = nil
        lastBoundsSize = .zero
        setNeedsLayout()
        let id = asset.localIdentifier
        requestID = manager.requestImage(for: asset, targetSize: targetSize, contentMode: .aspectFit,
                                         options: Self.requestOptions) { [weak self] image, _ in
            Self.onMain {
                guard let self, self.assetID == id, !self.hasFullImage, let image else { return }
                self.imageView.image = image
                if self.pixelSize.width <= 0 { self.lastBoundsSize = .zero; self.setNeedsLayout() }
            }
        }
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        cancelRequests()
        assetID = nil
        asset = nil
        imageView.image = nil
        hasFullImage = false
        scrollView.zoomScale = 1
    }

    private func cancelRequests() {
        if requestID != PHInvalidImageRequestID { manager?.cancelImageRequest(requestID) }
        if fullRequestID != PHInvalidImageRequestID { manager?.cancelImageRequest(fullRequestID) }
        requestID = PHInvalidImageRequestID
        fullRequestID = PHInvalidImageRequestID
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if scrollView.bounds.size != lastBoundsSize {
            lastBoundsSize = scrollView.bounds.size
            fitImage()
        }
    }

    /// Whole photo in view, zoom back to 1.
    private func fitImage() {
        let bounds = scrollView.bounds.size
        guard bounds.width > 0, bounds.height > 0 else { return }
        var size = pixelSize
        if size.width <= 0 || size.height <= 0 { size = imageView.image?.size ?? bounds }
        let scale = min(bounds.width / size.width, bounds.height / size.height)
        let fitted = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        scrollView.zoomScale = 1
        imageView.frame = CGRect(origin: .zero, size: fitted)
        scrollView.contentSize = fitted
        let screenScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        scrollView.maximumZoomScale = max(4, fullPixelZoom(screenScale: screenScale) * 2)
        centerImage()
    }

    /// The zoom at which one photo pixel is one screen pixel.
    private func fullPixelZoom(screenScale: CGFloat) -> CGFloat {
        guard pixelSize.width > 0, imageView.bounds.width > 0 else { return 2 }
        return pixelSize.width / (imageView.bounds.width * screenScale)
    }

    private func centerImage() {
        let bounds = scrollView.bounds.size
        let content = scrollView.contentSize
        let x = max(0, (bounds.width - content.width) / 2)
        let y = max(0, (bounds.height - content.height) / 2)
        scrollView.contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    // MARK: - Zoom

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        centerImage()
        if scrollView.zoomScale > 1.05 { loadFullImage() }
    }

    func zoomOut() {
        scrollView.setZoomScale(1, animated: true)
    }

    @objc private func doubleTapped(_ gesture: UITapGestureRecognizer) {
        if isZoomedIn {
            scrollView.setZoomScale(1, animated: true)
            return
        }
        let screenScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        let target = min(scrollView.maximumZoomScale, max(2, fullPixelZoom(screenScale: screenScale)))
        let point = gesture.location(in: imageView)
        let width = scrollView.bounds.width / target
        let height = scrollView.bounds.height / target
        scrollView.zoom(to: CGRect(x: point.x - width / 2, y: point.y - height / 2, width: width, height: height),
                        animated: true)
    }

    @objc private func singleTapped() { onSingleTap?() }

    /// All pixels (at most 8192 on the long side), once zoomed in. May come from iCloud.
    private func loadFullImage() {
        guard !hasFullImage, fullRequestID == PHInvalidImageRequestID, let asset, let manager else { return }
        var target = pixelSize
        let longSide = max(target.width, target.height)
        if longSide > 8192 {
            let factor = 8192 / longSide
            target = CGSize(width: (target.width * factor).rounded(), height: (target.height * factor).rounded())
        }
        if target.width <= 0 || target.height <= 0 { target = PHImageManagerMaximumSize }
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .exact
        options.isNetworkAccessAllowed = true
        let id = asset.localIdentifier
        fullRequestID = manager.requestImage(for: asset, targetSize: target, contentMode: .aspectFit,
                                             options: options) { [weak self] image, info in
            Self.onMain {
                guard let self, self.assetID == id else { return }
                let degraded = (info?[PHImageResultIsDegradedKey] as? Bool) ?? false
                guard let image, !degraded else { return }
                self.hasFullImage = true
                self.imageView.image = image
            }
        }
    }

    private static func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }
}

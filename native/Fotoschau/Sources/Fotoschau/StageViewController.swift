import AppKit

/// Keeps the image centred while it is smaller than the visible area.
final class CenteringClipView: NSClipView {
    override func constrainBoundsRect(_ proposedBounds: NSRect) -> NSRect {
        var rect = super.constrainBoundsRect(proposedBounds)
        guard let document = documentView else { return rect }
        let frame = document.frame
        if rect.width > frame.width {
            rect.origin.x = frame.midX - rect.width / 2
        }
        if rect.height > frame.height {
            rect.origin.y = frame.midY - rect.height / 2
        }
        return rect
    }
}

/// Shows one CGImage, stretched to its frame. Its frame is the photo's size in
/// full-resolution pixels; the scroll view's magnification does the zooming.
final class ImageCanvasView: NSView {
    var image: CGImage? {
        didSet { needsDisplay = true }
    }
    var isPannable = false {
        didSet { window?.invalidateCursorRects(for: self) }
    }
    var onDoubleClick: ((NSPoint) -> Void)?
    private var lastDragPoint: NSPoint?
    private var pushedCursor = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var wantsUpdateLayer: Bool { true }
    override var isOpaque: Bool { false }

    override func updateLayer() {
        guard let layer else { return }
        layer.contents = image
        layer.contentsGravity = .resize
        layer.minificationFilter = .trilinear
        layer.magnificationFilter = .linear
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func resetCursorRects() {
        if isPannable { addCursorRect(visibleRect, cursor: .openHand) }
    }

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            onDoubleClick?(convert(event.locationInWindow, from: nil))
            return
        }
        lastDragPoint = event.locationInWindow
        if isPannable {
            NSCursor.closedHand.push()
            pushedCursor = true
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard isPannable, let last = lastDragPoint, let scrollView = enclosingScrollView else { return }
        let point = event.locationInWindow
        lastDragPoint = point
        let clip = scrollView.contentView
        let magnification = scrollView.magnification
        var origin = clip.bounds.origin
        origin.x -= (point.x - last.x) / magnification
        origin.y -= (point.y - last.y) / magnification
        let constrained = clip.constrainBoundsRect(NSRect(origin: origin, size: clip.bounds.size))
        clip.scroll(to: constrained.origin)
        scrollView.reflectScrolledClipView(clip)
    }

    override func mouseUp(with event: NSEvent) {
        if pushedCursor {
            NSCursor.pop()
            pushedCursor = false
        }
        lastDragPoint = nil
    }
}

/// Short messages ("100%", "✓ Auswahl") at the bottom of the photo.
final class HUDView: NSView {
    private let label = NSTextField(labelWithString: "")
    private let background = NSVisualEffectView()
    private var hideWork: DispatchWorkItem?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        background.material = .hudWindow
        background.blendingMode = .withinWindow
        background.state = .active
        background.wantsLayer = true
        background.layer?.cornerRadius = 10
        background.translatesAutoresizingMaskIntoConstraints = false
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.textColor = .white
        label.alignment = .center
        label.lineBreakMode = .byTruncatingMiddle
        label.translatesAutoresizingMaskIntoConstraints = false
        background.addReadabilityShade(cornerRadius: 10)
        background.addSubview(label)
        addSubview(background)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: background.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: background.trailingAnchor, constant: -16),
            label.topAnchor.constraint(equalTo: background.topAnchor, constant: 8),
            label.bottomAnchor.constraint(equalTo: background.bottomAnchor, constant: -8),
            background.centerXAnchor.constraint(equalTo: centerXAnchor),
            background.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -28),
            background.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -40),
        ])
        alphaValue = 0
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private(set) var currentText = ""

    func show(_ text: String, duration: TimeInterval = 1.3) {
        currentText = text
        label.stringValue = text
        hideWork?.cancel()
        alphaValue = 1
        let work = DispatchWorkItem { [weak self] in
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.35
                self?.animator().alphaValue = 0
            }
        }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: work)
    }

    func hide() {
        hideWork?.cancel()
        currentText = ""
        alphaValue = 0
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// Mark in the top right corner: "✓ Auswahl", favorite, marked for deletion, why it is suggested.
final class BadgeView: NSView {
    private let label: NSTextField

    init(text: String = "", color: NSColor) {
        label = NSTextField(labelWithString: text)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = color.withAlphaComponent(0.85).cgColor
        layer?.cornerRadius = 8
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        label.textColor = .white
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            label.topAnchor.constraint(equalTo: topAnchor, constant: 4),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var text: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// The right-hand side: the photo with zoom and pan, plus overlays.
final class StageViewController: NSViewController {
    let scrollView = NSScrollView()
    let canvas = ImageCanvasView(frame: .zero)
    let hud = HUDView(frame: .zero)
    let info = InfoOverlayView(frame: .zero)
    private let badge = BadgeView(text: "✓ Auswahl", color: .systemGreen)
    private let favoriteBadge = BadgeView(text: "♥ Favorite", color: .systemPink)
    private let markedBadge = BadgeView(text: "✕ Marked for deletion", color: .systemRed)
    private let noteBadge = BadgeView(color: .systemBlue)
    private let badges = NSStackView()
    private let messageLabel = NSTextField(labelWithString: "")

    /// The photo is zoomed, but every pixel is not there yet.
    var onNeedsFull: (() -> Void)?

    /// True while the photo is shown "fit to window".
    private(set) var isFit = true
    private var previewImage: CGImage?
    private var fullImage: CGImage?
    private(set) var contentSize = CGSize.zero
    private var lastLayoutSize = CGSize.zero
    /// Where a running zoom animation ends (nil: none is running). Keys pressed meanwhile
    /// count from there, not from the half-way value; otherwise quick presses get lost.
    private var zoomTarget: CGFloat?
    private var zoomLevel: CGFloat { zoomTarget ?? scrollView.magnification }

    override func loadView() {
        let root = NSView()
        root.wantsLayer = true
        root.layer?.backgroundColor = NSColor(white: 0.11, alpha: 1).cgColor

        let clip = CenteringClipView()
        clip.drawsBackground = false
        scrollView.contentView = clip
        scrollView.documentView = canvas
        scrollView.drawsBackground = false
        scrollView.hasHorizontalScroller = true
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.scrollerStyle = .overlay
        scrollView.allowsMagnification = true
        scrollView.minMagnification = 0.01
        scrollView.maxMagnification = 8
        scrollView.usesPredominantAxisScrolling = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(scrollView)

        messageLabel.font = .systemFont(ofSize: 15)
        messageLabel.textColor = .secondaryLabelColor
        messageLabel.isHidden = true
        messageLabel.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(messageLabel)

        for overlay in [info, badges, hud] as [NSView] {
            overlay.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(overlay)
        }
        badges.orientation = .vertical
        badges.alignment = .trailing
        badges.spacing = 6
        for view in [badge, favoriteBadge, markedBadge, noteBadge] {
            view.isHidden = true
            badges.addArrangedSubview(view)
        }

        NSLayoutConstraint.activate([
            scrollView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            scrollView.topAnchor.constraint(equalTo: root.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            messageLabel.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            messageLabel.centerYAnchor.constraint(equalTo: root.centerYAnchor),
            info.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            info.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            info.topAnchor.constraint(equalTo: root.topAnchor),
            info.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            hud.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            hud.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            hud.topAnchor.constraint(equalTo: root.topAnchor),
            hud.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            badges.topAnchor.constraint(equalTo: root.topAnchor, constant: 14),
            badges.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -14),
        ])
        view = root

        canvas.onDoubleClick = { [weak self] point in self?.doubleClicked(at: point) }
        NotificationCenter.default.addObserver(self, selector: #selector(liveMagnifyStarted(_:)),
                                               name: NSScrollView.willStartLiveMagnifyNotification, object: scrollView)
        NotificationCenter.default.addObserver(self, selector: #selector(liveMagnifyEnded(_:)),
                                               name: NSScrollView.didEndLiveMagnifyNotification, object: scrollView)
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        let size = scrollView.contentSize
        guard size != lastLayoutSize else { return }
        lastLayoutSize = size
        if isFit {
            applyFit(animated: false)
        } else {
            setZoomLimits(fit: fitMagnification(), keeping: scrollView.magnification)
        }
    }

    // MARK: - Content

    /// Shows a new image. `size` is what it represents in full-resolution pixels.
    func show(image: CGImage?, contentSize size: CGSize, resetZoom: Bool) {
        messageLabel.isHidden = true
        previewImage = image
        fullImage = nil
        contentSize = size
        canvas.frame = NSRect(origin: .zero, size: size)
        if resetZoom || isFit {
            applyFit(animated: false)
        } else {
            updateResolution()
        }
    }

    /// The full-resolution version (used as soon as the photo is zoomed). nil = the preview is enough.
    func setFullImage(_ image: CGImage?) {
        fullImage = image
        updateResolution()
    }

    func showMessage(_ text: String) {
        previewImage = nil
        fullImage = nil
        canvas.image = nil
        messageLabel.stringValue = text
        messageLabel.isHidden = false
    }

    func setAuswahlBadge(_ visible: Bool) {
        badge.isHidden = !visible
    }

    /// Favorite, marked for deletion and the reason of a suggestion.
    func setLibraryBadges(of photo: Photo?) {
        favoriteBadge.isHidden = photo?.isFavorite != true
        markedBadge.isHidden = photo?.isMarked != true
        noteBadge.text = photo?.note ?? ""
        noteBadge.isHidden = photo?.note == nil
    }

    func setFullScreen(_ on: Bool) {
        view.layer?.backgroundColor = (on ? NSColor.black : NSColor(white: 0.11, alpha: 1)).cgColor
    }

    private func updateResolution() {
        let wantsFull = !isFit
        canvas.image = (wantsFull ? fullImage : nil) ?? previewImage
        canvas.isPannable = !isFit
        if wantsFull && fullImage == nil { onNeedsFull?() }
    }

    // MARK: - Zoom

    var backingScale: CGFloat {
        view.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    }

    /// Magnification at which one image pixel is one screen pixel.
    var actualSizeMagnification: CGFloat { 1 / backingScale }

    func fitMagnification() -> CGFloat {
        let available = scrollView.contentSize
        guard contentSize.width > 0, contentSize.height > 0, available.width > 0, available.height > 0 else { return 1 }
        return min(available.width / contentSize.width, available.height / contentSize.height)
    }

    /// Zoom in percent of the actual pixel size.
    var zoomPercent: Int {
        Int((scrollView.magnification / actualSizeMagnification * 100).rounded())
    }

    var isAtActualSize: Bool { isActualSize(scrollView.magnification) }

    private func isActualSize(_ magnification: CGFloat) -> Bool {
        abs(magnification - actualSizeMagnification) < 0.0005
    }

    func applyFit(animated: Bool) {
        let fit = fitMagnification()
        setZoomLimits(fit: fit)
        isFit = true
        updateResolution()
        setZoom(fit, animated: animated)
    }

    /// Photos smaller than the window are enlarged to fit; only for them 100 % is below "fit".
    func zoom(to target: CGFloat, centeredAt point: NSPoint? = nil, animated: Bool = true) {
        let fit = fitMagnification()
        let lower = min(fit, actualSizeMagnification)
        let magnification = min(max(target, lower), max(fit, actualSizeMagnification * 4))
        if abs(magnification - fit) <= fit * 0.0001 {
            applyFit(animated: animated)
            return
        }
        setZoomLimits(fit: fit)
        isFit = false
        updateResolution()
        setZoom(magnification, centeredAt: point, animated: animated)
    }

    /// From the whole photo (or 100 % if that is smaller) to 400 %. The order matters: AppKit
    /// throws as soon as min > max, which happened when a very small photo (fit > old maximum) was shown.
    private func setZoomLimits(fit: CGFloat, keeping current: CGFloat? = nil) {
        var lower = min(fit, actualSizeMagnification)
        var upper = max(fit, actualSizeMagnification * 4)
        if let current {
            lower = min(lower, current)
            upper = max(upper, current)
        }
        scrollView.maxMagnification = max(scrollView.maxMagnification, upper)
        scrollView.minMagnification = lower
        scrollView.maxMagnification = upper
    }

    /// Every zoom change goes through here, always with the same AppKit call. When two animations
    /// overlap (quick key presses), the newer one wins only if both use this call, and a plain
    /// `magnification = …` loses against an animation that is still running.
    private func setZoom(_ magnification: CGFloat, centeredAt point: NSPoint? = nil, animated: Bool) {
        let clip = scrollView.contentView
        let center = point ?? NSPoint(x: clip.bounds.midX, y: clip.bounds.midY)
        if animated || zoomTarget != nil {
            zoomTarget = animated ? magnification : nil
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = animated ? 0.15 : 0      // 0 stops the running animation
                self.scrollView.animator().setMagnification(magnification, centeredAt: center)
            }, completionHandler: { [weak self] in
                if self?.zoomTarget == magnification { self?.zoomTarget = nil }
            })
        }
        if !animated { scrollView.setMagnification(magnification, centeredAt: center) }
    }

    /// + : one step closer, at most 100 % (photos smaller than the window: at most "fit").
    func zoomIn() {
        let fit = fitMagnification()
        if !isFit && zoomLevel < fit * 0.999 {
            applyFit(animated: true)        // a small photo at 100 %: + enlarges it to the window
            hud.show("\(Int((fit / actualSizeMagnification * 100).rounded())) %")
            return
        }
        let limit = max(fit, actualSizeMagnification)
        let current = isFit ? fit : zoomLevel
        guard current < limit * 0.999 else {
            hud.show("\(Int((limit / actualSizeMagnification * 100).rounded())) %")
            return
        }
        var next = current * 1.5
        if next >= limit * 0.9 { next = limit }
        zoom(to: next)
        hud.show("\(Int((next / actualSizeMagnification * 100).rounded())) %")
    }

    /// − : one step back, at most to the whole photo.
    func zoomOut() {
        guard !isFit else { return }
        let fit = fitMagnification()
        guard zoomLevel > fit * 1.0001 else {      // a small photo at 100 % is already below "fit"
            hud.show("\(Int((zoomLevel / actualSizeMagnification * 100).rounded())) %")
            return
        }
        var next = zoomLevel / 1.5
        if next <= fit * 1.1 { next = fit }
        if next <= fit * 1.0001 {
            applyFit(animated: true)
            hud.show("Fit")
        } else {
            zoom(to: next)
            hud.show("\(Int((next / actualSizeMagnification * 100).rounded())) %")
        }
    }

    /// O : straight to 100 %; pressed again, back to the whole photo.
    func toggleActualSize() {
        if !isFit && isActualSize(zoomLevel) {
            applyFit(animated: true)
            hud.show("Fit")
        } else {
            zoom(to: actualSizeMagnification)
            hud.show("100 %")
        }
    }

    private func doubleClicked(at point: NSPoint) {
        if isFit {
            zoom(to: actualSizeMagnification, centeredAt: point)
            hud.show("100 %")
        } else {
            applyFit(animated: true)
            hud.show("Fit")
        }
    }

    @objc private func liveMagnifyStarted(_ note: Notification) {
        zoomTarget = nil
        if fullImage != nil {
            canvas.image = fullImage
        }
    }

    @objc private func liveMagnifyEnded(_ note: Notification) {
        let fit = fitMagnification()
        isFit = abs(scrollView.magnification - fit) <= fit * 0.001
        updateResolution()
    }
}

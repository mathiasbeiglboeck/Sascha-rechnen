import AppKit

enum CropAspect: Int, CaseIterable {
    case free, original, square, r3x2, r4x3, r5x4, r7x5, r16x9

    var title: String {
        switch self {
        case .free: return "Free"
        case .original: return "Original"
        case .square: return "Square"
        case .r3x2: return "3 : 2"
        case .r4x3: return "4 : 3"
        case .r5x4: return "5 : 4"
        case .r7x5: return "7 : 5"
        case .r16x9: return "16 : 9"
        }
    }

    /// Landscape ratio (≥ 1), nil for free.
    func landscapeRatio(originalAspect: CGFloat) -> CGFloat? {
        switch self {
        case .free: return nil
        case .original: return max(originalAspect, 1 / originalAspect)
        case .square: return 1
        case .r3x2: return 3.0 / 2.0
        case .r4x3: return 4.0 / 3.0
        case .r5x4: return 5.0 / 4.0
        case .r7x5: return 7.0 / 5.0
        case .r16x9: return 16.0 / 9.0
        }
    }
}

/// Key K: a frame to crop and straighten the photo.
///
/// Drag the edges or corners to crop, drag inside to move the frame, drag outside
/// to rotate, ⌘-drag along a line that should be level, or use the slider, ← →
/// (Shift: 1°) or the trackpad rotation gesture. Return / K = done, Esc = cancel.
final class CropEditorView: NSView {
    enum Handle {
        case move, rotate, horizon, resize(Edges)
    }

    struct Edges: OptionSet {
        let rawValue: Int
        static let left = Edges(rawValue: 1)
        static let right = Edges(rawValue: 2)
        static let bottom = Edges(rawValue: 4)
        static let top = Edges(rawValue: 8)
    }

    /// (edit or nil for "no crop", committed?)
    var onFinish: ((PhotoEdit?, Bool) -> Void)?

    private(set) var imageSize = CGSize(width: 1, height: 1)
    private(set) var quarterTurns = 0
    private(set) var angle: Double = 0
    private(set) var crop = CGRect.zero
    private(set) var aspect: CropAspect = .free
    private var portrait = false
    private var cropIsAuto = true

    private let imageHost = NSView()
    private let imageLayer = CALayer()
    private let overlay = CropOverlayView()
    private let toolbar = NSVisualEffectView()
    private let hint = NSTextField(labelWithString:
        "Drag edges to crop · drag outside the frame to rotate · ⌘-drag along the horizon · Return = done · Esc = cancel")
    private let aspectPopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let slider = NSSlider(value: 0, minValue: -45, maxValue: 45, target: nil, action: nil)
    private let angleLabel = NSTextField(labelWithString: "0.0°")
    private let toolbarHeight: CGFloat = 52

    /// Points per full-resolution pixel, and where the image centre is (view coordinates).
    private(set) var scale: CGFloat = 1
    private(set) var origin = CGPoint.zero

    private(set) var showFineGrid = false {
        didSet { overlay.needsDisplay = true }
    }
    private var fineGridOff: DispatchWorkItem?

    // Drag state
    private var dragHandle: Handle?
    private var dragStartPoint = CGPoint.zero
    private var dragStartCrop = CGRect.zero
    private var dragStartAngle: Double = 0
    private var dragStartPointerAngle: CGFloat = 0
    private var rotationCenter = CGPoint.zero
    private(set) var horizonLine: (CGPoint, CGPoint)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor(white: 0.07, alpha: 1).cgColor

        let hostLayer = CALayer()
        imageHost.layer = hostLayer
        imageHost.wantsLayer = true
        imageHost.frame = bounds
        imageHost.autoresizingMask = [.width, .height]
        imageLayer.contentsGravity = .resize
        imageLayer.minificationFilter = .trilinear
        hostLayer.addSublayer(imageLayer)
        addSubview(imageHost)

        overlay.editor = self
        overlay.frame = bounds
        overlay.autoresizingMask = [.width, .height]
        addSubview(overlay)

        buildToolbar()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var acceptsFirstResponder: Bool { true }

    // MARK: - Set-up

    func configure(image: CGImage, imageSize: CGSize, edit: PhotoEdit?) {
        self.imageSize = imageSize
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        imageLayer.contents = image
        CATransaction.commit()
        aspect = .free
        if let edit {
            quarterTurns = ((edit.quarterTurns % 4) + 4) % 4
            angle = edit.angle
            crop = edit.crop
            cropIsAuto = false
            portrait = edit.crop.height > edit.crop.width
        } else {
            quarterTurns = 0
            angle = 0
            crop = geometry.fullRect
            cropIsAuto = true
            portrait = imageSize.height > imageSize.width
        }
        syncControls()
        updateDisplay()
    }

    private func buildToolbar() {
        toolbar.material = .hudWindow
        toolbar.blendingMode = .withinWindow
        toolbar.state = .active
        toolbar.wantsLayer = true
        toolbar.layer?.cornerRadius = 12
        toolbar.translatesAutoresizingMaskIntoConstraints = false
        addSubview(toolbar)

        aspectPopup.addItems(withTitles: CropAspect.allCases.map { $0.title })
        aspectPopup.target = self
        aspectPopup.action = #selector(aspectChanged(_:))
        aspectPopup.controlSize = .small
        aspectPopup.toolTip = "Aspect ratio"

        let swap = NSButton(title: "⇄", target: self, action: #selector(swapTapped(_:)))
        swap.controlSize = .small
        swap.toolTip = "Swap portrait / landscape (X)"

        let straightenLabel = NSTextField(labelWithString: "Straighten")
        straightenLabel.font = .systemFont(ofSize: 11)
        straightenLabel.textColor = .secondaryLabelColor

        slider.target = self
        slider.action = #selector(sliderChanged(_:))
        slider.isContinuous = true
        slider.controlSize = .small
        slider.widthAnchor.constraint(equalToConstant: 160).isActive = true

        angleLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        angleLabel.alignment = .right
        angleLabel.widthAnchor.constraint(equalToConstant: 44).isActive = true

        let rotate = NSButton(title: "↻ 90°", target: self, action: #selector(rotateTapped(_:)))
        rotate.controlSize = .small
        rotate.toolTip = "Rotate 90° clockwise (R)"
        let reset = NSButton(title: "Reset", target: self, action: #selector(resetTapped(_:)))
        reset.controlSize = .small
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelTapped(_:)))
        cancel.controlSize = .small
        let done = NSButton(title: "Done", target: self, action: #selector(doneTapped(_:)))
        done.controlSize = .small
        done.keyEquivalent = "\r"

        let stack = NSStackView(views: [aspectPopup, swap, straightenLabel, slider, angleLabel, rotate, reset, cancel, done])
        stack.orientation = .horizontal
        stack.spacing = 8
        stack.setCustomSpacing(18, after: swap)
        stack.setCustomSpacing(18, after: angleLabel)
        stack.setCustomSpacing(18, after: reset)
        stack.setVisibilityPriority(.detachOnlyIfNecessary, for: straightenLabel)
        stack.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
        stack.translatesAutoresizingMaskIntoConstraints = false
        toolbar.addSubview(stack)

        hint.font = .systemFont(ofSize: 11)
        hint.textColor = .secondaryLabelColor
        hint.alignment = .center
        hint.lineBreakMode = .byTruncatingTail
        hint.translatesAutoresizingMaskIntoConstraints = false
        addSubview(hint)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: toolbar.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: toolbar.trailingAnchor),
            stack.topAnchor.constraint(equalTo: toolbar.topAnchor),
            stack.bottomAnchor.constraint(equalTo: toolbar.bottomAnchor),
            toolbar.centerXAnchor.constraint(equalTo: centerXAnchor),
            toolbar.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            toolbar.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            hint.centerXAnchor.constraint(equalTo: centerXAnchor),
            hint.bottomAnchor.constraint(equalTo: toolbar.topAnchor, constant: -6),
            hint.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
        ])
    }

    // MARK: - Geometry

    var radians: CGFloat {
        CGFloat(Double(quarterTurns) * Double.pi / 2 + angle * Double.pi / 180)
    }

    var geometry: CropGeometry {
        CropGeometry(imageSize: imageSize, radians: radians)
    }

    /// Size of the image after the quarter turns (the box the photo occupies without fine rotation).
    private var rotatedBounds: CGSize {
        quarterTurns % 2 == 0 ? imageSize : CGSize(width: imageSize.height, height: imageSize.width)
    }

    private var lockedRatio: CGFloat? {
        guard let landscape = aspect.landscapeRatio(originalAspect: rotatedBounds.width / rotatedBounds.height) else { return nil }
        return portrait ? 1 / landscape : landscape
    }

    private func autoCrop() -> CGRect {
        geometry.largestCenteredRect(aspect: lockedRatio ?? rotatedBounds.width / rotatedBounds.height)
    }

    var cropInView: CGRect {
        CGRect(x: origin.x + crop.minX * scale, y: origin.y + crop.minY * scale,
               width: crop.width * scale, height: crop.height * scale)
    }

    override func layout() {
        super.layout()
        updateDisplay()
    }

    private func updateDisplay() {
        let margin: CGFloat = 36
        let bottom = toolbarHeight + 12 + 24
        let area = NSRect(x: margin, y: bottom + 8,
                          width: max(10, bounds.width - 2 * margin),
                          height: max(10, bounds.height - bottom - 8 - margin))
        let box = rotatedBounds
        scale = max(0.0001, min(area.width / box.width, area.height / box.height))
        origin = CGPoint(x: area.midX, y: area.midY)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        imageLayer.bounds = CGRect(x: 0, y: 0, width: imageSize.width * scale, height: imageSize.height * scale)
        imageLayer.position = origin
        imageLayer.setAffineTransform(CGAffineTransform(rotationAngle: radians))
        CATransaction.commit()
        overlay.needsDisplay = true
    }

    private func syncControls(skipSlider: Bool = false) {
        if !skipSlider { slider.doubleValue = angle }
        angleLabel.stringValue = String(format: "%.1f°", angle)
        aspectPopup.selectItem(at: aspect.rawValue)
    }

    // MARK: - Changes

    func setAngle(_ value: Double, fromSlider: Bool = false) {
        angle = (min(45, max(-45, value)) * 100).rounded() / 100
        if cropIsAuto {
            crop = autoCrop()
        } else {
            crop = geometry.fitted(crop)
        }
        updateDisplay()
        syncControls(skipSlider: fromSlider)
    }

    func rotateQuarter(clockwise: Bool) {
        quarterTurns = (quarterTurns + (clockwise ? 3 : 1)) % 4
        if lockedRatio != nil && aspect != .square { portrait.toggle() }
        cropIsAuto = true
        crop = autoCrop()
        updateDisplay()
        syncControls()
    }

    func setAspect(_ newAspect: CropAspect) {
        aspect = newAspect
        if newAspect == .original {
            portrait = rotatedBounds.height > rotatedBounds.width
        } else {
            portrait = crop.height > crop.width
        }
        cropIsAuto = true
        crop = autoCrop()
        overlay.needsDisplay = true
        syncControls()
    }

    func swapOrientation() {
        if aspect == .free {
            let swapped = CropGeometry.rect(center: CGPoint(x: crop.midX, y: crop.midY), width: crop.height, height: crop.width)
            crop = geometry.fitted(swapped)
            cropIsAuto = false
        } else if aspect != .square {
            portrait.toggle()
            cropIsAuto = true
            crop = autoCrop()
        }
        overlay.needsDisplay = true
    }

    func reset() {
        quarterTurns = 0
        angle = 0
        aspect = .free
        portrait = imageSize.height > imageSize.width
        cropIsAuto = true
        crop = geometry.fullRect
        updateDisplay()
        syncControls()
    }

    /// The edit to store, nil when the photo is unchanged.
    func currentEdit() -> PhotoEdit? {
        let full = CropGeometry(imageSize: imageSize, radians: 0).fullRect
        let unchanged = quarterTurns == 0 && abs(angle) < 0.005
            && abs(crop.minX - full.minX) < 1 && abs(crop.minY - full.minY) < 1
            && abs(crop.maxX - full.maxX) < 1 && abs(crop.maxY - full.maxY) < 1
        return unchanged ? nil : PhotoEdit(quarterTurns: quarterTurns, angle: angle, crop: crop)
    }

    func commit() { onFinish?(currentEdit(), true) }
    func cancel() { onFinish?(nil, false) }

    private func flashFineGrid() {
        showFineGrid = true
        fineGridOff?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.dragHandle == nil else { return }
            self.showFineGrid = false
        }
        fineGridOff = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: work)
    }

    func gestureRotate(by degrees: Double) {
        setAngle(angle + degrees)
        flashFineGrid()
    }

    // MARK: - Keys (called by the window controller while cropping)

    func handleKey(_ event: NSEvent) -> Bool {
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if mods.contains(.command) || mods.contains(.control) { return false }
        let step = mods.contains(.shift) ? 1.0 : 0.1
        switch event.keyCode {
        case 36, 76: commit(); return true
        case 53: cancel(); return true
        case 123: setAngle(angle + step); flashFineGrid(); return true
        case 124: setAngle(angle - step); flashFineGrid(); return true
        default: break
        }
        switch event.charactersIgnoringModifiers ?? "" {
        case "k", "K": commit()
        case "r": rotateQuarter(clockwise: true)
        case "R", "l", "L": rotateQuarter(clockwise: false)
        case "x", "X": swapOrientation()
        default: break
        }
        return true
    }

    // MARK: - Mouse (called by the overlay)

    func handle(at p: CGPoint) -> Handle {
        let r = cropInView
        let tolerance: CGFloat = 12
        let withinX = p.x >= r.minX - tolerance && p.x <= r.maxX + tolerance
        let withinY = p.y >= r.minY - tolerance && p.y <= r.maxY + tolerance
        var edges: Edges = []
        if withinY {
            if abs(p.x - r.minX) <= tolerance { edges.insert(.left) } else if abs(p.x - r.maxX) <= tolerance { edges.insert(.right) }
        }
        if withinX {
            if abs(p.y - r.minY) <= tolerance { edges.insert(.bottom) } else if abs(p.y - r.maxY) <= tolerance { edges.insert(.top) }
        }
        if !edges.isEmpty { return .resize(edges) }
        if r.contains(p) { return .move }
        return .rotate
    }

    func beginDrag(at p: CGPoint, command: Bool) {
        dragStartPoint = p
        dragStartCrop = crop
        dragStartAngle = angle
        if command {
            dragHandle = .horizon
            horizonLine = (p, p)
            return
        }
        let hit = handle(at: p)
        dragHandle = hit
        if case .rotate = hit {
            let r = cropInView
            rotationCenter = CGPoint(x: r.midX, y: r.midY)
            dragStartPointerAngle = atan2(p.y - rotationCenter.y, p.x - rotationCenter.x)
            showFineGrid = true
        }
    }

    func continueDrag(to p: CGPoint) {
        guard let handle = dragHandle else { return }
        let delta = CGVector(dx: (p.x - dragStartPoint.x) / scale, dy: (p.y - dragStartPoint.y) / scale)
        switch handle {
        case .move:
            crop = moved(by: delta)
            cropIsAuto = false
        case .resize(let edges):
            crop = resized(edges, by: delta)
            cropIsAuto = false
        case .rotate:
            let pointer = atan2(p.y - rotationCenter.y, p.x - rotationCenter.x)
            var degrees = Double((pointer - dragStartPointerAngle) * 180 / .pi)
            while degrees > 180 { degrees -= 360 }
            while degrees < -180 { degrees += 360 }
            setAngle(dragStartAngle + degrees)
            return
        case .horizon:
            horizonLine = (dragStartPoint, p)
        }
        overlay.needsDisplay = true
    }

    func endDrag(at p: CGPoint) {
        if case .horizon? = dragHandle, let line = horizonLine {
            let dx = line.1.x - line.0.x
            let dy = line.1.y - line.0.y
            if hypot(dx, dy) > 20 {
                var lineAngle = Double(atan2(dy, dx) * 180 / .pi)      // (-180, 180]
                if lineAngle > 90 { lineAngle -= 180 } else if lineAngle <= -90 { lineAngle += 180 }
                // Make the line level, or plumb if it is closer to vertical.
                let correction: Double
                if abs(lineAngle) <= 45 {
                    correction = -lineAngle
                } else {
                    correction = lineAngle > 0 ? 90 - lineAngle : -90 - lineAngle
                }
                setAngle(angle + correction)
            }
            horizonLine = nil
        }
        dragHandle = nil
        showFineGrid = false
        overlay.needsDisplay = true
    }

    private func moved(by d: CGVector) -> CGRect {
        let g = geometry
        var r = crop
        let start = dragStartCrop
        r = g.clamp(from: r, to: CGRect(x: start.minX + d.dx, y: r.minY, width: r.width, height: r.height))
        r = g.clamp(from: r, to: CGRect(x: r.minX, y: start.minY + d.dy, width: r.width, height: r.height))
        return r
    }

    private func resized(_ edges: Edges, by d: CGVector) -> CGRect {
        let s = dragStartCrop
        let g = geometry
        let minSide = max(24 / scale, 8)
        let horizontal = edges.contains(.left) || edges.contains(.right)
        let vertical = edges.contains(.top) || edges.contains(.bottom)

        if let ratio = lockedRatio {
            let desired: CGRect
            if horizontal && vertical {
                // Corner: the opposite corner stays put.
                let anchorX = edges.contains(.left) ? s.maxX : s.minX
                let anchorY = edges.contains(.bottom) ? s.maxY : s.minY
                let pointerX = (edges.contains(.left) ? s.minX : s.maxX) + d.dx
                let pointerY = (edges.contains(.bottom) ? s.minY : s.maxY) + d.dy
                var w = max(edges.contains(.left) ? anchorX - pointerX : pointerX - anchorX, minSide)
                var h = max(edges.contains(.bottom) ? anchorY - pointerY : pointerY - anchorY, minSide)
                if w / ratio >= h { h = w / ratio } else { w = h * ratio }
                desired = CGRect(x: edges.contains(.left) ? anchorX - w : anchorX,
                                 y: edges.contains(.bottom) ? anchorY - h : anchorY,
                                 width: w, height: h)
            } else if horizontal {
                let fixed = edges.contains(.left) ? s.maxX : s.minX
                let moving = (edges.contains(.left) ? s.minX : s.maxX) + d.dx
                let w = max(edges.contains(.left) ? fixed - moving : moving - fixed, minSide)
                let h = w / ratio
                desired = CGRect(x: edges.contains(.left) ? fixed - w : fixed, y: s.midY - h / 2, width: w, height: h)
            } else {
                let fixed = edges.contains(.bottom) ? s.maxY : s.minY
                let moving = (edges.contains(.bottom) ? s.minY : s.maxY) + d.dy
                let h = max(edges.contains(.bottom) ? fixed - moving : moving - fixed, minSide)
                let w = h * ratio
                desired = CGRect(x: s.midX - w / 2, y: edges.contains(.bottom) ? fixed - h : fixed, width: w, height: h)
            }
            return g.clamp(from: crop, to: desired)
        }

        var minX = s.minX, maxX = s.maxX, minY = s.minY, maxY = s.maxY
        if edges.contains(.left) { minX = min(s.minX + d.dx, s.maxX - minSide) }
        if edges.contains(.right) { maxX = max(s.maxX + d.dx, s.minX + minSide) }
        if edges.contains(.bottom) { minY = min(s.minY + d.dy, s.maxY - minSide) }
        if edges.contains(.top) { maxY = max(s.maxY + d.dy, s.minY + minSide) }
        // x first, then y: the frame can slide along the border of the rotated photo.
        var r = crop
        r = g.clamp(from: r, to: CGRect(x: minX, y: r.minY, width: maxX - minX, height: r.height))
        r = g.clamp(from: r, to: CGRect(x: r.minX, y: minY, width: r.width, height: maxY - minY))
        return r
    }

    // MARK: - Toolbar actions

    @objc private func aspectChanged(_ sender: NSPopUpButton) {
        setAspect(CropAspect(rawValue: sender.indexOfSelectedItem) ?? .free)
    }

    @objc private func swapTapped(_ sender: Any?) { swapOrientation() }

    @objc private func sliderChanged(_ sender: NSSlider) {
        setAngle(sender.doubleValue, fromSlider: true)
        flashFineGrid()
    }

    @objc private func rotateTapped(_ sender: Any?) { rotateQuarter(clockwise: true) }
    @objc private func resetTapped(_ sender: Any?) { reset() }
    @objc private func cancelTapped(_ sender: Any?) { cancel() }
    @objc private func doneTapped(_ sender: Any?) { commit() }
}

/// Draws the frame, the grid and the darkened outside, and takes the mouse.
final class CropOverlayView: NSView {
    weak var editor: CropEditorView?
    private var trackingArea: NSTrackingArea?

    private static let rotateCursor: NSCursor = {
        let config = NSImage.SymbolConfiguration(pointSize: 15, weight: .bold)
            .applying(NSImage.SymbolConfiguration(paletteColors: [.white]))
        guard let symbol = NSImage(systemSymbolName: "arrow.triangle.2.circlepath", accessibilityDescription: nil)?
            .withSymbolConfiguration(config) else { return .crosshair }
        let size = NSSize(width: symbol.size.width + 6, height: symbol.size.height + 6)
        let image = NSImage(size: size, flipped: false) { rect in
            let shadow = NSShadow()
            shadow.shadowColor = NSColor.black.withAlphaComponent(0.9)
            shadow.shadowBlurRadius = 2
            shadow.shadowOffset = .zero
            shadow.set()
            symbol.draw(in: rect.insetBy(dx: 3, dy: 3))
            return true
        }
        return NSCursor(image: image, hotSpot: NSPoint(x: size.width / 2, y: size.height / 2))
    }()

    override var isFlipped: Bool { false }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let trackingArea { removeTrackingArea(trackingArea) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseMoved, .activeInKeyWindow, .inVisibleRect, .cursorUpdate],
                                  owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseMoved(with event: NSEvent) {
        updateCursor(at: convert(event.locationInWindow, from: nil), command: event.modifierFlags.contains(.command))
    }

    override func cursorUpdate(with event: NSEvent) {
        updateCursor(at: convert(event.locationInWindow, from: nil), command: event.modifierFlags.contains(.command))
    }

    private func updateCursor(at p: CGPoint, command: Bool) {
        guard let editor else { return }
        if command {
            NSCursor.crosshair.set()
            return
        }
        switch editor.handle(at: p) {
        case .move:
            NSCursor.openHand.set()
        case .rotate:
            Self.rotateCursor.set()
        case .horizon:
            NSCursor.crosshair.set()
        case .resize(let edges):
            let horizontal = edges.contains(.left) || edges.contains(.right)
            let vertical = edges.contains(.top) || edges.contains(.bottom)
            if horizontal && vertical {
                NSCursor.crosshair.set()
            } else if horizontal {
                NSCursor.resizeLeftRight.set()
            } else {
                NSCursor.resizeUpDown.set()
            }
        }
    }

    override func mouseDown(with event: NSEvent) {
        guard let editor else { return }
        let p = convert(event.locationInWindow, from: nil)
        if event.clickCount == 2, editor.cropInView.contains(p) {
            editor.commit()
            return
        }
        editor.beginDrag(at: p, command: event.modifierFlags.contains(.command))
    }

    override func mouseDragged(with event: NSEvent) {
        editor?.continueDrag(to: convert(event.locationInWindow, from: nil))
    }

    override func mouseUp(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        editor?.endDrag(at: p)
        updateCursor(at: p, command: event.modifierFlags.contains(.command))
    }

    override func rotate(with event: NSEvent) {
        editor?.gestureRotate(by: Double(event.rotation))
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let editor else { return }
        let r = editor.cropInView

        // Darken everything outside the frame.
        let dim = NSBezierPath(rect: bounds)
        dim.append(NSBezierPath(rect: r))
        dim.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.62).setFill()
        dim.fill()

        // Grid: thirds, finer while rotating.
        let divisions = editor.showFineGrid ? 9 : 3
        let grid = NSBezierPath()
        grid.lineWidth = 0.75
        for i in 1..<divisions {
            let x = r.minX + r.width * CGFloat(i) / CGFloat(divisions)
            let y = r.minY + r.height * CGFloat(i) / CGFloat(divisions)
            grid.move(to: NSPoint(x: x, y: r.minY))
            grid.line(to: NSPoint(x: x, y: r.maxY))
            grid.move(to: NSPoint(x: r.minX, y: y))
            grid.line(to: NSPoint(x: r.maxX, y: y))
        }
        NSColor.white.withAlphaComponent(editor.showFineGrid ? 0.3 : 0.4).setStroke()
        grid.stroke()

        // Frame.
        let border = NSBezierPath(rect: r.insetBy(dx: 0.5, dy: 0.5))
        border.lineWidth = 1
        NSColor.white.withAlphaComponent(0.9).setStroke()
        border.stroke()

        // Corner handles.
        let length = min(22, r.width / 3, r.height / 3)
        let corners = NSBezierPath()
        corners.lineWidth = 4
        corners.lineCapStyle = .square
        let o: CGFloat = 2
        corners.move(to: NSPoint(x: r.minX - o, y: r.minY - o + length))
        corners.line(to: NSPoint(x: r.minX - o, y: r.minY - o))
        corners.line(to: NSPoint(x: r.minX - o + length, y: r.minY - o))
        corners.move(to: NSPoint(x: r.maxX + o - length, y: r.minY - o))
        corners.line(to: NSPoint(x: r.maxX + o, y: r.minY - o))
        corners.line(to: NSPoint(x: r.maxX + o, y: r.minY - o + length))
        corners.move(to: NSPoint(x: r.maxX + o, y: r.maxY + o - length))
        corners.line(to: NSPoint(x: r.maxX + o, y: r.maxY + o))
        corners.line(to: NSPoint(x: r.maxX + o - length, y: r.maxY + o))
        corners.move(to: NSPoint(x: r.minX - o + length, y: r.maxY + o))
        corners.line(to: NSPoint(x: r.minX - o, y: r.maxY + o))
        corners.line(to: NSPoint(x: r.minX - o, y: r.maxY + o - length))
        // Edge handles.
        let half = min(14, r.width / 6, r.height / 6)
        corners.move(to: NSPoint(x: r.midX - half, y: r.minY - o))
        corners.line(to: NSPoint(x: r.midX + half, y: r.minY - o))
        corners.move(to: NSPoint(x: r.midX - half, y: r.maxY + o))
        corners.line(to: NSPoint(x: r.midX + half, y: r.maxY + o))
        corners.move(to: NSPoint(x: r.minX - o, y: r.midY - half))
        corners.line(to: NSPoint(x: r.minX - o, y: r.midY + half))
        corners.move(to: NSPoint(x: r.maxX + o, y: r.midY - half))
        corners.line(to: NSPoint(x: r.maxX + o, y: r.midY + half))
        NSColor.white.setStroke()
        corners.stroke()

        // Line drawn with ⌘ for straightening.
        if let line = editor.horizonLine {
            let path = NSBezierPath()
            path.move(to: line.0)
            path.line(to: line.1)
            path.lineWidth = 2
            path.setLineDash([8, 5], count: 2, phase: 0)
            NSColor.systemYellow.setStroke()
            path.stroke()
        }
    }
}

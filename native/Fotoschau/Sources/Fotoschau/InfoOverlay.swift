import AppKit
import ImageIO

/// What key E shows: all metadata, then one short line, then nothing.
struct PhotoInfo {
    /// Aperture · shutter · ISO · focal length · white balance.
    var shortLine: String
    /// Readable summary (label, value).
    var summary: [(String, String)]
    /// Every EXIF / TIFF / GPS field, by group: (group, [(label, value)]).
    var allGroups: [(String, [(String, String)])]
}

enum ExifFormatter {
    static func info(for photo: Photo, props: [String: Any]?) -> PhotoInfo {
        let props = props ?? [:]
        let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
        let tiff = props[kCGImagePropertyTIFFDictionary as String] as? [String: Any] ?? [:]
        let aux = props[kCGImagePropertyExifAuxDictionary as String] as? [String: Any] ?? [:]
        let gps = props[kCGImagePropertyGPSDictionary as String] as? [String: Any] ?? [:]

        let aperture = number(exif[kCGImagePropertyExifFNumber as String]).map(formatAperture)
        let shutter = number(exif[kCGImagePropertyExifExposureTime as String]).map(formatShutter)
        let iso = (exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber])?.first.map { "ISO \($0.intValue)" }
        let focal = number(exif[kCGImagePropertyExifFocalLength as String]).map { formatFocal($0) }
        let focal35 = number(exif[kCGImagePropertyExifFocalLenIn35mmFilm as String])
        let whiteBalance = formatWhiteBalance(exif)

        var shortParts: [String] = []
        if let aperture { shortParts.append(aperture) }
        if let shutter { shortParts.append(shutter) }
        if let iso { shortParts.append(iso) }
        if let focal { shortParts.append(focal) }
        if let whiteBalance { shortParts.append("WB \(whiteBalance)") }
        let shortLine = shortParts.isEmpty ? "No exposure data" : shortParts.joined(separator: "   ·   ")

        var summary: [(String, String)] = []
        func add(_ label: String, _ value: String?) {
            if let value, !value.isEmpty { summary.append((label, value)) }
        }
        add("File", photo.fileName)
        if photo.pixelSize != .zero {
            let w = Int(photo.pixelSize.width), h = Int(photo.pixelSize.height)
            add("Size", String(format: "%d × %d  (%.1f MP)", w, h, Double(w * h) / 1_000_000))
        }
        if let bytes = (try? photo.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize {
            add("File size", ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file))
        }
        add("Date", formatDate(exif[kCGImagePropertyExifDateTimeOriginal as String] as? String
                                ?? tiff[kCGImagePropertyTIFFDateTime as String] as? String))
        add("Camera", camera(make: tiff[kCGImagePropertyTIFFMake as String] as? String,
                             model: tiff[kCGImagePropertyTIFFModel as String] as? String))
        add("Lens", (exif[kCGImagePropertyExifLensModel as String] as? String)
                ?? (aux[kCGImagePropertyExifAuxLensModel as String] as? String))
        add("Aperture", aperture)
        add("Shutter", shutter)
        add("ISO", iso.map { String($0.dropFirst(4)) })
        if let focal {
            if let focal35, focal35 > 0, formatFocal(focal35) != focal {
                add("Focal length", "\(focal)  (\(formatFocal(focal35)) full-frame equiv.)")
            } else {
                add("Focal length", focal)
            }
        }
        add("White balance", whiteBalance)
        if let bias = number(exif[kCGImagePropertyExifExposureBiasValue as String]) {
            add("Exposure comp.", String(format: "%+.1f EV", bias).replacingOccurrences(of: "+0.0", with: "0"))
        }
        add("Program", int(exif[kCGImagePropertyExifExposureProgram as String]).flatMap { exposurePrograms[$0] })
        add("Metering", int(exif[kCGImagePropertyExifMeteringMode as String]).flatMap { meteringModes[$0] })
        if let flash = int(exif[kCGImagePropertyExifFlash as String]) {
            add("Flash", flash & 1 == 1 ? "Fired" : "Did not fire")
        }
        add("Colour profile", props[kCGImagePropertyProfileName as String] as? String)
        add("GPS", formatGPS(gps))
        add("Software", tiff[kCGImagePropertyTIFFSoftware as String] as? String)
        add("Artist", tiff[kCGImagePropertyTIFFArtist as String] as? String)
        add("Copyright", tiff[kCGImagePropertyTIFFCopyright as String] as? String)
        if summary.count <= 3 && exif.isEmpty {
            summary.append(("EXIF", "none in this file"))
        }

        var groups: [(String, [(String, String)])] = []
        for (group, dict) in [("EXIF", exif), ("TIFF", tiff), ("EXIF AUX", aux), ("GPS", gps)] {
            var fields: [(String, String)] = []
            for key in dict.keys.sorted() {
                guard let value = describe(dict[key]) else { continue }
                fields.append((prettyKey(key), value))
            }
            if !fields.isEmpty { groups.append((group, fields)) }
        }
        return PhotoInfo(shortLine: shortLine, summary: summary, allGroups: groups)
    }

    // MARK: - Formatting

    private static func number(_ value: Any?) -> Double? {
        if let n = value as? NSNumber { return n.doubleValue }
        if let a = value as? [NSNumber], let first = a.first { return first.doubleValue }
        return nil
    }

    private static func int(_ value: Any?) -> Int? {
        number(value).map { Int($0) }
    }

    static func formatAperture(_ f: Double) -> String {
        f >= 10 ? String(format: "f/%.0f", f) : String(format: "f/%.1f", f)
    }

    static func formatShutter(_ t: Double) -> String {
        guard t > 0 else { return "" }
        if t < 0.3 {
            return "1/\(Int((1 / t).rounded())) s"
        }
        if t == t.rounded() { return "\(Int(t)) s" }
        return String(format: "%.1f s", t)
    }

    static func formatFocal(_ mm: Double) -> String {
        mm == mm.rounded() ? "\(Int(mm)) mm" : String(format: "%.1f mm", mm)
    }

    private static func formatWhiteBalance(_ exif: [String: Any]) -> String? {
        let mode = int(exif[kCGImagePropertyExifWhiteBalance as String])
        let light = int(exif[kCGImagePropertyExifLightSource as String]).flatMap { lightSources[$0] }
        switch (mode, light) {
        case (nil, nil): return nil
        case (let m?, nil): return m == 1 ? "Manual" : "Auto"
        case (nil, let l?): return l
        case (let m?, let l?): return (m == 1 ? "Manual" : "Auto") + " (\(l))"
        }
    }

    private static func camera(make: String?, model: String?) -> String? {
        let make = make?.trimmingCharacters(in: .whitespaces) ?? ""
        let model = model?.trimmingCharacters(in: .whitespaces) ?? ""
        if model.isEmpty { return make.isEmpty ? nil : make }
        if make.isEmpty || model.lowercased().hasPrefix(make.lowercased().components(separatedBy: " ").first ?? "") {
            return model
        }
        return "\(make) \(model)"
    }

    private static func formatDate(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy:MM:dd HH:mm:ss"
        guard let date = parser.date(from: raw) else { return raw }
        return DateFormatter.localizedString(from: date, dateStyle: .medium, timeStyle: .short)
    }

    private static func formatGPS(_ gps: [String: Any]) -> String? {
        guard let lat = number(gps[kCGImagePropertyGPSLatitude as String]),
              let lon = number(gps[kCGImagePropertyGPSLongitude as String]) else { return nil }
        let latRef = gps[kCGImagePropertyGPSLatitudeRef as String] as? String ?? "N"
        let lonRef = gps[kCGImagePropertyGPSLongitudeRef as String] as? String ?? "E"
        var text = String(format: "%.5f° %@, %.5f° %@", lat, latRef, lon, lonRef)
        if let alt = number(gps[kCGImagePropertyGPSAltitude as String]) {
            let below = int(gps[kCGImagePropertyGPSAltitudeRef as String]) == 1
            text += String(format: ", %@%.0f m", below ? "−" : "", alt)
        }
        return text
    }

    private static func describe(_ value: Any?) -> String? {
        switch value {
        case let s as String:
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { return nil }
            return trimmed.count > 120 ? String(trimmed.prefix(120)) + "…" : trimmed
        case let n as NSNumber:
            let d = n.doubleValue
            if d == d.rounded() && abs(d) < 1e12 { return "\(Int(d))" }
            return String(format: "%.4g", d)
        case let a as [Any]:
            let parts = a.prefix(12).compactMap { describe($0) }
            return parts.isEmpty ? nil : parts.joined(separator: ", ") + (a.count > 12 ? ", …" : "")
        default:
            return nil
        }
    }

    /// "ExposureBiasValue" → "Exposure Bias Value", "ISOSpeedRatings" → "ISO Speed Ratings".
    private static func prettyKey(_ key: String) -> String {
        var out = ""
        let chars = Array(key)
        for (i, c) in chars.enumerated() {
            if i > 0, c.isUppercase {
                let prev = chars[i - 1]
                let next: Character? = i + 1 < chars.count ? chars[i + 1] : nil
                if prev.isLowercase || prev.isNumber || (prev.isUppercase && (next?.isLowercase ?? false)) {
                    out.append(" ")
                }
            }
            out.append(c)
        }
        return out
    }

    private static let exposurePrograms: [Int: String] = [
        1: "Manual", 2: "Program", 3: "Aperture priority", 4: "Shutter priority",
        5: "Creative", 6: "Action", 7: "Portrait", 8: "Landscape",
    ]
    private static let meteringModes: [Int: String] = [
        1: "Average", 2: "Centre-weighted", 3: "Spot", 4: "Multi-spot", 5: "Matrix", 6: "Partial",
    ]
    private static let lightSources: [Int: String] = [
        1: "Daylight", 2: "Fluorescent", 3: "Tungsten", 4: "Flash", 9: "Fine weather", 10: "Cloudy",
        11: "Shade", 12: "Daylight fluorescent", 13: "Day white fluorescent", 14: "Cool white fluorescent",
        15: "White fluorescent", 16: "Warm white fluorescent", 17: "Standard light A", 18: "Standard light B",
        19: "Standard light C", 20: "D55", 21: "D65", 22: "D75", 23: "D50", 24: "Studio tungsten",
    ]
}

/// Overlay on the photo for key E.
final class InfoOverlayView: NSView {
    enum Mode: Int {
        case off, full, short
        var next: Mode {
            switch self {
            case .off: return .full
            case .full: return .short
            case .short: return .off
            }
        }
    }

    var mode: Mode = .off {
        didSet { applyMode() }
    }

    private let shortPill = NSVisualEffectView()
    private let shortLabel = NSTextField(labelWithString: "")
    private let panel = NSVisualEffectView()
    private let textScroll = NSTextView.scrollableTextView()
    private var panelHeight: NSLayoutConstraint!

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setUpShortPill()
        setUpPanel()
        applyMode()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private var textView: NSTextView { textScroll.documentView as! NSTextView }

    private func setUpShortPill() {
        shortPill.material = .hudWindow
        shortPill.blendingMode = .withinWindow
        shortPill.state = .active
        shortPill.wantsLayer = true
        shortPill.layer?.cornerRadius = 9
        shortPill.translatesAutoresizingMaskIntoConstraints = false
        shortLabel.font = .monospacedDigitSystemFont(ofSize: 14, weight: .medium)
        shortLabel.textColor = .white
        shortLabel.translatesAutoresizingMaskIntoConstraints = false
        shortPill.addReadabilityShade(cornerRadius: 9)
        shortPill.addSubview(shortLabel)
        addSubview(shortPill)
        NSLayoutConstraint.activate([
            shortLabel.leadingAnchor.constraint(equalTo: shortPill.leadingAnchor, constant: 14),
            shortLabel.trailingAnchor.constraint(equalTo: shortPill.trailingAnchor, constant: -14),
            shortLabel.topAnchor.constraint(equalTo: shortPill.topAnchor, constant: 7),
            shortLabel.bottomAnchor.constraint(equalTo: shortPill.bottomAnchor, constant: -7),
            shortPill.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            shortPill.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -16),
        ])
    }

    private func setUpPanel() {
        panel.material = .hudWindow
        panel.blendingMode = .withinWindow
        panel.state = .active
        panel.wantsLayer = true
        panel.layer?.cornerRadius = 12
        panel.translatesAutoresizingMaskIntoConstraints = false
        textScroll.drawsBackground = false
        textScroll.hasVerticalScroller = true
        textScroll.autohidesScrollers = true
        textScroll.scrollerStyle = .overlay
        textScroll.translatesAutoresizingMaskIntoConstraints = false
        textView.drawsBackground = false
        textView.isEditable = false
        textView.isSelectable = true
        textView.textContainerInset = NSSize(width: 6, height: 10)
        panel.addReadabilityShade(cornerRadius: 12)
        panel.addSubview(textScroll)
        addSubview(panel)
        panelHeight = panel.heightAnchor.constraint(equalToConstant: 200)
        // Below .windowSizeStayPut (500): long EXIF data scrolls instead of making the window taller than the screen.
        panelHeight.priority = .defaultLow
        NSLayoutConstraint.activate([
            textScroll.leadingAnchor.constraint(equalTo: panel.leadingAnchor, constant: 6),
            textScroll.trailingAnchor.constraint(equalTo: panel.trailingAnchor, constant: -6),
            textScroll.topAnchor.constraint(equalTo: panel.topAnchor, constant: 4),
            textScroll.bottomAnchor.constraint(equalTo: panel.bottomAnchor, constant: -4),
            panel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            panel.topAnchor.constraint(equalTo: topAnchor, constant: 16),
            panel.widthAnchor.constraint(equalToConstant: 400),
            panel.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -16),
            panelHeight,
        ])
    }

    func setInfo(_ info: PhotoInfo?) {
        guard let info else {
            shortLabel.stringValue = ""
            textView.textStorage?.setAttributedString(NSAttributedString(string: ""))
            return
        }
        shortLabel.stringValue = info.shortLine
        let text = NSMutableAttributedString()
        let paragraph = NSMutableParagraphStyle()
        paragraph.tabStops = [NSTextTab(textAlignment: .left, location: 120, options: [:])]
        paragraph.headIndent = 120
        paragraph.paragraphSpacing = 3
        let labelAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor.white.withAlphaComponent(0.75), .paragraphStyle: paragraph,
        ]
        let valueAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.white, .paragraphStyle: paragraph,
        ]
        let headerAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .semibold), .foregroundColor: NSColor.white.withAlphaComponent(0.7),
        ]
        for (label, value) in info.summary {
            text.append(NSAttributedString(string: label + "\t", attributes: labelAttrs))
            text.append(NSAttributedString(string: value + "\n", attributes: valueAttrs))
        }
        if !info.allGroups.isEmpty {
            let wide = NSMutableParagraphStyle()
            wide.tabStops = [NSTextTab(textAlignment: .left, location: 190, options: [:])]
            wide.headIndent = 190
            wide.paragraphSpacing = 2
            let smallLabel = labelAttrs.merging([.font: NSFont.systemFont(ofSize: 11), .paragraphStyle: wide]) { $1 }
            let smallValue = valueAttrs.merging([.font: NSFont.systemFont(ofSize: 11), .paragraphStyle: wide]) { $1 }
            for (group, fields) in info.allGroups {
                text.append(NSAttributedString(string: "\n" + group + "\n", attributes: headerAttrs))
                for (label, value) in fields {
                    text.append(NSAttributedString(string: label + "\t", attributes: smallLabel))
                    text.append(NSAttributedString(string: value + "\n", attributes: smallValue))
                }
            }
        }
        textView.textStorage?.setAttributedString(text)
        updatePanelHeight()
    }

    private func updatePanelHeight() {
        guard let layoutManager = textView.layoutManager, let container = textView.textContainer else { return }
        layoutManager.ensureLayout(for: container)
        let used = layoutManager.usedRect(for: container).height
        panelHeight.constant = used + textView.textContainerInset.height * 2 + 10
        textView.scroll(.zero)
    }

    private func applyMode() {
        shortPill.isHidden = mode != .short
        panel.isHidden = mode != .full
    }

    /// Only the metadata panel takes clicks (to scroll and select text); the photo stays usable.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard mode == .full, !panel.isHidden else { return nil }
        let local = convert(point, from: superview)
        return panel.frame.contains(local) ? super.hitTest(point) : nil
    }
}

extension NSView {
    /// Darkens the photo behind an overlay (call before adding the text): the HUD material alone is too
    /// bright on colourful and white photos. Black at 50 % keeps white text at about 7 : 1 and the 75 %
    /// labels at about 5 : 1 even on a white photo (measured on the Mac, build 117).
    func addReadabilityShade(cornerRadius: CGFloat) {
        let shade = NSView()
        shade.wantsLayer = true
        shade.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.5).cgColor
        shade.layer?.cornerRadius = cornerRadius
        shade.translatesAutoresizingMaskIntoConstraints = false
        addSubview(shade)
        NSLayoutConstraint.activate([
            shade.leadingAnchor.constraint(equalTo: leadingAnchor),
            shade.trailingAnchor.constraint(equalTo: trailingAnchor),
            shade.topAnchor.constraint(equalTo: topAnchor),
            shade.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }
}

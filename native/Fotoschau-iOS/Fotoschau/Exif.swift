import CoreLocation
import Foundation
import ImageIO
import Photos

/// The EXIF data of one photo: the short line (as on the Mac: aperture · shutter · ISO · focal length · white
/// balance), a readable summary and every field.
struct PhotoInfo {
    var shortParts: [String]
    var summary: [(String, String)]
    var allGroups: [(String, [(String, String)])]
    /// The file could not be read (offline and only in iCloud): try again later.
    var unavailable = false

    static func line(_ parts: [String], compact: Bool) -> String {
        parts.isEmpty ? "No exposure data" : parts.joined(separator: compact ? "  ·  " : "   ·   ")
    }

    func shortLine(compact: Bool) -> String {
        unavailable ? "EXIF not available (offline?)" : Self.line(shortParts, compact: compact)
    }
}

enum ExifFormatter {
    static func info(asset: PHAsset?, fileName: String?, byteCount: Int?, props: [String: Any]?) -> PhotoInfo {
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
        if let shutter, !shutter.isEmpty { shortParts.append(shutter) }
        if let iso { shortParts.append(iso) }
        if let focal { shortParts.append(focal) }
        if let whiteBalance { shortParts.append("WB \(whiteBalance)") }

        var summary: [(String, String)] = []
        func add(_ label: String, _ value: String?) {
            if let value, !value.isEmpty { summary.append((label, value)) }
        }
        add("File", fileName)
        if let asset, asset.pixelWidth > 0 {
            let w = asset.pixelWidth, h = asset.pixelHeight
            add("Size", String(format: "%ld × %ld  (%.1f MP)", w, h, Double(w * h) / 1_000_000))
        }
        if let byteCount {
            add("File size", ByteCountFormatter.string(fromByteCount: Int64(byteCount), countStyle: .file))
        }
        let exifDate = formatDate(exif[kCGImagePropertyExifDateTimeOriginal as String] as? String
                                  ?? tiff[kCGImagePropertyTIFFDateTime as String] as? String)
        add("Date", exifDate ?? asset?.creationDate.map { Format.date($0) })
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
        add("GPS", formatGPS(gps) ?? asset?.location.map {
            String(format: "%.5f°, %.5f°", $0.coordinate.latitude, $0.coordinate.longitude)
        })
        add("Software", tiff[kCGImagePropertyTIFFSoftware as String] as? String)
        add("Artist", tiff[kCGImagePropertyTIFFArtist as String] as? String)
        add("Copyright", tiff[kCGImagePropertyTIFFCopyright as String] as? String)
        if exif.isEmpty {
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
        return PhotoInfo(shortParts: shortParts, summary: summary, allGroups: groups)
    }

    // MARK: - Formatting (as in the Mac app)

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
        return Format.date(date)
    }

    private static func formatGPS(_ gps: [String: Any]) -> String? {
        guard let lat = number(gps[kCGImagePropertyGPSLatitude as String]),
              let lon = number(gps[kCGImagePropertyGPSLongitude as String]) else { return nil }
        let latRef = gps[kCGImagePropertyGPSLatitudeRef as String] as? String ?? "N"
        let lonRef = gps[kCGImagePropertyGPSLongitudeRef as String] as? String ?? "E"
        var text = String(format: "%.5f°\u{00A0}%@, %.5f°\u{00A0}%@", lat, latRef, lon, lonRef)
        if let alt = number(gps[kCGImagePropertyGPSAltitude as String]) {
            let below = int(gps[kCGImagePropertyGPSAltitudeRef as String]) == 1
            text += String(format: ", %@%.0f\u{00A0}m", below ? "−" : "", alt)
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

enum ExifParser {
    /// Image properties from the start of a file (`complete` false: only once the EXIF block is in) or from all of it.
    static func properties(of data: Data, complete: Bool) -> [String: Any]? {
        if complete {
            guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
                  CGImageSourceGetCount(source) > 0 else { return nil }
            return CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any]
        }
        let source = CGImageSourceCreateIncremental(nil)
        CGImageSourceUpdateData(source, data as CFData, false)
        guard CGImageSourceGetCount(source) > 0,
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any] else { return nil }
        let wanted: [CFString] = [kCGImagePropertyExifExposureTime, kCGImagePropertyExifFNumber,
                                  kCGImagePropertyExifISOSpeedRatings]
        return wanted.contains { exif[$0 as String] != nil } ? props : nil
    }
}

/// One running read of a photo's file. The data arrives in pieces on a PhotoKit queue.
private final class ExifJob: @unchecked Sendable {
    var requestID: PHAssetResourceDataRequestID?   // main thread
    private let lock = NSLock()
    private var data = Data()
    private var finished = false
    private var nextTry = 48 * 1024

    /// Collects a piece; returns the properties once the start of the file is enough (only once).
    func append(_ chunk: Data) -> [String: Any]? {
        lock.lock()
        defer { lock.unlock() }
        guard !finished else { return nil }
        data.append(chunk)
        guard data.count >= nextTry, data.count <= 6 * 1024 * 1024 else { return nil }
        nextTry = data.count + 192 * 1024
        guard let props = ExifParser.properties(of: data, complete: false) else { return nil }
        finished = true
        data = Data()
        return props
    }

    /// The whole file, or nil when the start of it already did.
    func complete() -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard !finished else { return nil }
        finished = true
        return data
    }
}

/// Reads the EXIF data of library photos: only the start of the file where possible (also for photos that are
/// only in iCloud), the current photo first, then a few neighbours. Main thread.
final class ExifLoader {
    static let shared = ExifLoader()

    private var cache: [String: PhotoInfo] = [:]
    private var cacheOrder: [String] = []
    private let cacheLimit = 400
    private var shortCache: [String: [String]] = [:]
    private var saveScheduled = false
    private let shortCacheURL = SupportFolder.file("exif-short.json")

    private var running: [String: ExifJob] = [:]
    private var queue: [PHAsset] = []
    private var waiters: [String: [(PhotoInfo) -> Void]] = [:]
    private let maxRunning = 2

    private init() {
        if let data = try? Data(contentsOf: shortCacheURL),
           let saved = try? JSONDecoder().decode([String: [String]].self, from: data) {
            shortCache = saved
        }
    }

    func cachedInfo(for id: String) -> PhotoInfo? { cache[id] }

    /// The short line from an earlier launch (shown at once while the full data loads).
    func cachedShortParts(for id: String) -> [String]? { cache[id]?.shortParts ?? shortCache[id] }

    /// Calls back on the main thread once the EXIF data is read (at once if it is known).
    func info(for asset: PHAsset, completion: @escaping (PhotoInfo) -> Void) {
        let id = asset.localIdentifier
        if let info = cache[id] {
            completion(info)
            return
        }
        waiters[id, default: []].append(completion)
        if running[id] != nil { return }
        queue.removeAll { $0.localIdentifier == id }
        queue.insert(asset, at: 0)
        pump()
    }

    /// Reads ahead, after what was asked for directly.
    func prefetch(_ assets: [PHAsset]) {
        for asset in assets {
            let id = asset.localIdentifier
            if cache[id] != nil || running[id] != nil || queue.contains(where: { $0.localIdentifier == id }) { continue }
            queue.append(asset)
        }
        pump()
    }

    /// Drops waiting read-aheads that are no longer near (running reads go on).
    func keepQueued(only ids: Set<String>) {
        queue.removeAll { !ids.contains($0.localIdentifier) && waiters[$0.localIdentifier] == nil }
    }

    private func pump() {
        while running.count < maxRunning, !queue.isEmpty {
            start(queue.removeFirst(), network: false)
        }
    }

    private func start(_ asset: PHAsset, network: Bool) {
        let id = asset.localIdentifier
        let resources = PHAssetResource.assetResources(for: asset)
        guard let resource = resources.first(where: { $0.type == .photo })
                ?? resources.first(where: { $0.type == .fullSizePhoto })
                ?? resources.first else {
            finish(asset, fileName: nil, props: nil, byteCount: nil, failed: false)
            return
        }
        let job = ExifJob()
        running[id] = job
        let fileName = resource.originalFilename
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = network
        let manager = PHAssetResourceManager.default()
        let requestID = manager.requestData(for: resource, options: options, dataReceivedHandler: { [weak self] chunk in
            guard let props = job.append(chunk) else { return }
            DispatchQueue.main.async {
                if let requestID = job.requestID { manager.cancelDataRequest(requestID) }
                self?.finish(asset, fileName: fileName, props: props, byteCount: nil, failed: false)
            }
        }, completionHandler: { [weak self] error in
            guard let data = job.complete() else { return }
            DispatchQueue.main.async {
                guard let self else { return }
                if error != nil {
                    if !network {
                        // Not on this device: read it from iCloud.
                        self.running[id] = nil
                        self.start(asset, network: true)
                    } else {
                        self.finish(asset, fileName: fileName, props: nil, byteCount: nil, failed: true)
                    }
                    return
                }
                let props = ExifParser.properties(of: data, complete: true)
                self.finish(asset, fileName: fileName, props: props, byteCount: data.count, failed: false)
            }
        })
        job.requestID = requestID
    }

    private func finish(_ asset: PHAsset, fileName: String?, props: [String: Any]?, byteCount: Int?, failed: Bool) {
        let id = asset.localIdentifier
        running[id] = nil
        var info = ExifFormatter.info(asset: asset, fileName: fileName, byteCount: byteCount, props: props)
        if failed {
            info.unavailable = true
        } else {
            remember(info, for: id)
        }
        let callbacks = waiters.removeValue(forKey: id) ?? []
        for callback in callbacks { callback(info) }
        pump()
    }

    private func remember(_ info: PhotoInfo, for id: String) {
        if cache[id] == nil {
            cacheOrder.append(id)
            if cacheOrder.count > cacheLimit {
                cache[cacheOrder.removeFirst()] = nil
            }
        }
        cache[id] = info
        if shortCache[id] != info.shortParts {
            shortCache[id] = info.shortParts
            scheduleSave()
        }
    }

    private func scheduleSave() {
        guard !saveScheduled else { return }
        saveScheduled = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self else { return }
            self.saveScheduled = false
            let snapshot = self.shortCache
            let url = self.shortCacheURL
            DispatchQueue.global(qos: .utility).async {
                if let data = try? JSONEncoder().encode(snapshot) {
                    try? data.write(to: url, options: .atomic)
                }
            }
        }
    }
}

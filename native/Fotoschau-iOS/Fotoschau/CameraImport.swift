import CryptoKit
import ImageCaptureCore
import Photos
import UIKit
import UniformTypeIdentifiers

// Photos and videos from a camera on the USB-C port or from a card reader, as on the Mac (CardImport.swift there):
// every file is read from the card, copied into the library, read back from the library and compared (SHA-256).
// Only what is identical counts as imported, and only then, and only when asked, the file leaves the card.

/// What counts on a card and what belongs together. Pure functions, also checked by the self-test.
enum CardRules {
    enum Kind { case photo, video }

    /// `path`: names from the top of the card down to the file, e.g. ["DCIM", "100MSDCF", "DSC00001.JPG"].
    /// `standard`: the card has a DCIM folder or Sony's M4ROOT; then only those count.
    static func kind(path: [String], uti: String?, standard: Bool) -> Kind? {
        guard let name = path.last, !name.isEmpty, !name.hasPrefix(".") else { return nil }
        let folders = path.dropLast().map { $0.uppercased() }
        // Sony keeps a thumbnail (THMBNL) and maybe a small proxy copy (SUB) of every video: no media of their own.
        if folders.contains("THMBNL") || folders.contains("SUB") { return nil }
        let ext = (name as NSString).pathExtension
        guard let type = uti.flatMap({ UTType($0) }) ?? UTType(filenameExtension: ext) else { return nil }
        let isVideo = type.conforms(to: .movie)
        guard isVideo || type.conforms(to: .image) else { return nil }
        if standard && !folders.contains("DCIM") && Array(folders.suffix(2)) != ["M4ROOT", "CLIP"] { return nil }
        return isVideo ? .video : .photo
    }

    static func isStandard(path: [String]) -> Bool {
        path.dropLast().contains { ["DCIM", "M4ROOT"].contains($0.uppercased()) }
    }

    /// Sony: C0001.MP4 in M4ROOT/CLIP has its description, thumbnail and proxy. Useless without the video, so they
    /// leave the card with it.
    static func companions(of path: [String]) -> [[String]] {
        let folders = path.dropLast().map { $0.uppercased() }
        guard path.count >= 3, Array(folders.suffix(2)) == ["M4ROOT", "CLIP"], let name = path.last else { return [] }
        let clip = (name as NSString).deletingPathExtension
        let top = Array(path.dropLast(2))
        return [top + ["CLIP", clip + "M01.XML"], top + ["THMBNL", clip + "T01.JPG"], top + ["SUB", clip + "S03.MP4"]]
    }

    static func pathKey(_ path: [String]) -> String {
        path.map { $0.uppercased() }.joined(separator: "/")
    }

    /// The exact time of a Sony video, from its XML: <CreationDate value="2026-08-10T09:15:00+02:00"/>.
    static func sonyCreationDate(xml: String) -> Date? {
        guard let range = xml.range(of: #"<CreationDate value="[^"]+""#, options: .regularExpression) else { return nil }
        let parts = xml[range].split(separator: "\"")
        return parts.count > 1 ? ISO8601DateFormatter().date(from: String(parts[1])) : nil
    }

    /// The same moment, although one of the clocks may be in another time zone (whole quarters of an hour).
    static func sameMoment(_ a: Date, _ b: Date, tolerance: TimeInterval = 3) -> Bool {
        let rest = abs(a.timeIntervalSince(b)).truncatingRemainder(dividingBy: 900)
        return min(rest, 900 - rest) < tolerance
    }

    /// Recognises a file imported before without reading it again. Only used to skip it, never to delete it.
    /// (Whole hours are left out: the dates on a card have no time zone.)
    static func key(name: String, size: Int64, modified: Date?) -> String {
        let second = modified.map { Int($0.timeIntervalSince1970.rounded(.down)) % 3600 } ?? -1
        return Hashing.hex(SHA256.hash(data: Data("\(name.uppercased()) \(size) \(second)".utf8)))
    }
}

/// A photo or video on the card, as the camera describes it (read on the main thread).
struct CardFile {
    let item: ICCameraFile
    let name: String
    let path: [String]
    let isVideo: Bool
    let size: Int64
    /// When it was taken, as the camera says (for finding it in the library).
    var taken: Date?
    /// Sony videos: the exact time from the XML next to it (becomes the date in the library).
    var exactDate: Date?
    let modified: Date?
    let width: Int
    let height: Int
    let duration: Double
    let companions: [ICCameraItem]
    let sonyXML: ICCameraFile?

    var key: String { CardRules.key(name: name, size: size, modified: modified) }
}

/// What the card holds, compared with the library (before anything is read).
struct CardScan {
    var total = 0
    var newPhotos = 0
    var newVideos = 0
    var newPhotoBytes: Int64 = 0
    var newVideoBytes: Int64 = 0
    /// Will be compared again, byte for byte, before anything is deleted.
    var inLibrary = 0
    /// Imported before and deleted from the library since: neither imported again nor deleted.
    var removedInLibrary = 0

    var newCount: Int { newPhotos + newVideos }
}

struct ImportReport {
    var photos: [String] = []       // library ids of the new photos, oldest first
    var videos = 0
    var already = 0
    var deleted = 0
    var removedInLibrary = 0
    /// "Delete from Card" only: not in the library yet, so left on the card.
    var leftNew = 0
    var problems: [String] = []
    var stopped = false
    var deleting = false

    var lines: [String] {
        var lines: [String] = []
        let new = [photos.isEmpty ? nil : Format.photos(photos.count), videos == 0 ? nil : Format.videos(videos)]
            .compactMap { $0 }
        lines.append(new.isEmpty ? "Nothing new imported." : "Imported " + new.joined(separator: " and ") + ".")
        if deleting {
            lines.append(deleted == 0 ? "Nothing deleted from the card."
                         : "\(Format.files(deleted)) deleted from the card, each only after its copy in the library was found identical.")
        }
        if already > 0 { lines.append("\(Format.files(already)) \(already == 1 ? "was" : "were") already in your library.") }
        if removedInLibrary > 0 {
            lines.append("\(Format.files(removedInLibrary)) imported before and deleted from your library since: left on the card.")
        }
        if leftNew > 0 { lines.append("\(Format.files(leftNew)) not in your library yet: left on the card.") }
        if stopped { lines.append("Stopped before the end.") }
        if !problems.isEmpty {
            lines.append(problems.count == 1 ? "1 problem (the file stays on the card):"
                         : "\(problems.count) problems (the files stay on the card):")
            lines += problems.prefix(6).map { "• " + $0 }
            if problems.count > 6 { lines.append("• …") }
        }
        return lines
    }

    /// One line for a message at the bottom of the photo.
    var shortText: String {
        var text = lines[0]
        if deleting && deleted > 0 { text += " \(Format.files(deleted)) deleted from the card." }
        if !problems.isEmpty { text += " \(problems.count) problem\(problems.count == 1 ? "" : "s")." }
        return text
    }
}

enum ImportError: LocalizedError {
    case failed(String)
    var errorDescription: String? {
        switch self {
        case .failed(let text): return text
        }
    }
}

/// Remembers what was imported, so something that stayed on the card is not imported twice. One line per entry:
/// the SHA-256 of the content or `CardFile.key`, then the library id (the same file format as on the Mac).
final class ImportHistory: @unchecked Sendable {
    private var entries: [String: String] = [:]
    private let fileURL: URL
    private let lock = NSLock()

    init(fileURL: URL = SupportFolder.file("imported.txt")) {
        self.fileURL = fileURL
        for line in ((try? String(contentsOf: fileURL, encoding: .utf8)) ?? "").split(separator: "\n") {
            let parts = line.split(separator: " ", maxSplits: 1)
            if parts.count == 2 { entries[String(parts[0])] = String(parts[1]) }
        }
    }

    subscript(hashOrKey: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return entries[hashOrKey]
    }

    func remember(key: String, hash: String, id: String) {
        lock.lock()
        defer { lock.unlock() }
        let new = [hash, key].filter { entries[$0] != id }
        guard !new.isEmpty else { return }
        new.forEach { entries[$0] = id }
        let lines = Data(new.map { "\($0) \(id)\n" }.joined().utf8)
        if let handle = try? FileHandle(forWritingTo: fileURL) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: lines)
        } else {
            try? lines.write(to: fileURL)
        }
    }
}

/// The library as the importer sees it. Blocking calls: never on the main thread.
final class ImportLibrary {
    private var filenames: [String: String] = [:]

    static func exists(_ id: String) -> Bool {
        PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).count == 1
    }

    /// The file as it was imported (not an edited version).
    static func original(of asset: PHAsset) -> PHAssetResource? {
        let resources = PHAssetResource.assetResources(for: asset)
        return resources.first { $0.type == .photo || $0.type == .video } ?? resources.first
    }

    /// Same file name and the same length (video), or the same size and taken at the same moment (photo).
    /// Only a candidate: the hash decides.
    func find(_ file: CardFile) -> String? {
        guard let taken = file.taken ?? file.modified else { return nil }
        let options = PHFetchOptions()
        options.includeHiddenAssets = true
        // A day and a bit in both directions covers all time zones.
        options.predicate = NSPredicate(format: "creationDate > %@ AND creationDate < %@",
                                        taken.addingTimeInterval(-26 * 3600) as NSDate,
                                        taken.addingTimeInterval(26 * 3600) as NSDate)
        let result = PHAsset.fetchAssets(with: file.isVideo ? .video : .image, options: options)
        var found: String?
        result.enumerateObjects { asset, _, stop in
            guard Self.matches(asset, file, taken: taken) else { return }
            let id = asset.localIdentifier
            let name = self.filenames[id] ?? Self.original(of: asset)?.originalFilename ?? ""
            self.filenames[id] = name
            if name.caseInsensitiveCompare(file.name) == .orderedSame {
                found = id
                stop.pointee = true
            }
        }
        return found
    }

    private static func matches(_ asset: PHAsset, _ file: CardFile, taken: Date) -> Bool {
        if file.isVideo {
            return file.duration <= 0 || abs(asset.duration - file.duration) < 0.5
        }
        let sizeKnown = file.width > 0 && file.height > 0
        let sameSize = !sizeKnown || Set([asset.pixelWidth, asset.pixelHeight]) == Set([file.width, file.height])
        return sameSize && asset.creationDate.map { CardRules.sameMoment($0, taken) } == true
    }

    /// SHA-256 of the file in the library, read back from Photos (from iCloud if it is no longer on this device).
    static func storedHash(_ id: String) -> String? {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
              let resource = original(of: asset) else { return nil }
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        let hasher = HashBox()
        let failed = Box(false)
        let finished = DispatchSemaphore(value: 0)
        PHAssetResourceManager.default().requestData(for: resource, options: options, dataReceivedHandler: { data in
            hasher.update(data)
        }, completionHandler: { error in
            failed.value = error != nil
            finished.signal()
        })
        // Long videos may have to come back from iCloud first.
        guard finished.wait(timeout: .now() + 1800) == .success, !failed.value, hasher.byteCount > 0 else { return nil }
        return hasher.finish()
    }

    /// Photos takes over the copy (moves it into the library). Returns the new id.
    static func add(copy: URL, name: String, isVideo: Bool, taken: Date?) throws -> String {
        let id = Box<String?>(nil)
        try PHPhotoLibrary.shared().performChangesAndWait {
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = name
            options.shouldMoveFile = true
            let request = PHAssetCreationRequest.forAsset()
            request.addResource(with: isVideo ? .video : .photo, fileURL: copy, options: options)
            if let taken { request.creationDate = taken }
            id.value = request.placeholderForCreatedAsset?.localIdentifier
        }
        guard let created = id.value else { throw ImportError.failed("Photos did not take it.") }
        return created
    }
}

/// Reads, copies, compares and (when asked) deletes. `run` blocks: call it on the import queue.
final class CardImporter: @unchecked Sendable {
    static let pieceSize: Int64 = 8 * 1024 * 1024
    static let tempPrefix = "Fotoschau-import-"

    private let lock = NSLock()
    private var cancelled = false

    func cancel() {
        lock.lock()
        cancelled = true
        lock.unlock()
    }

    private var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    /// `delete`: take each file off the card once its copy in the library is identical.
    /// `importNew` false: only delete what is in the library already ("Delete from Card").
    /// `progress`: number of the file, its name, and how much of everything is done (0…1).
    func run(_ files: [CardFile], device: ICCameraDevice, history: ImportHistory, delete: Bool, importNew: Bool,
             progress: @escaping (Int, String, Double) -> Void) -> ImportReport {
        Self.removeLeftovers()
        let library = ImportLibrary()
        var report = ImportReport()
        report.deleting = delete
        let total = Double(max(1, files.reduce(Int64(0)) { $0 + $1.size }))
        var before: Int64 = 0
        for (number, file) in files.enumerated() {
            progress(number, file.name, Double(before) / total)
            let start = Double(before)
            before += file.size
            if isCancelled {
                report.stopped = true
                break
            }
            do {
                // Imported before, and it stays on the card anyway: no need to read it again.
                if !delete, let known = history[file.key] {
                    if ImportLibrary.exists(known) { report.already += 1 } else { report.removedInLibrary += 1 }
                    continue
                }
                // Reading the card (compare, copy) is nearly all of the work.
                let hash = try read(file, into: nil, checkEnd: true) { bytes in
                    progress(number, file.name, (start + Double(bytes) / 2) / total)
                }
                try handle(file, hash, device: device, history: history, library: library, delete: delete,
                           importNew: importNew, report: &report) { bytes in
                    progress(number, file.name, (start + Double(file.size) / 2 + Double(bytes) / 2) / total)
                }
            } catch is CancellationError {
                report.stopped = true
                break
            } catch {
                report.problems.append("\(file.name): \(error.localizedDescription)")
            }
        }
        return report
    }

    private func handle(_ file: CardFile, _ hash: String, device: ICCameraDevice, history: ImportHistory,
                        library: ImportLibrary, delete: Bool, importNew: Bool, report: inout ImportReport,
                        copyProgress: (Int64) -> Void) throws {
        var id: String?
        var isCompared = false
        if let known = history[hash] {
            history.remember(key: file.key, hash: hash, id: known)
            guard ImportLibrary.exists(known) else {
                report.removedInLibrary += 1
                return
            }
            id = known
        } else if let found = library.find(file) {
            guard let stored = ImportLibrary.storedHash(found) else {
                report.problems.append("\(file.name): seems to be in your library already, but its copy there could not be checked.")
                return
            }
            // Not identical: another version of it, so this one is imported as well.
            if stored == hash {
                id = found
                isCompared = true
            }
        }
        if id != nil {
            report.already += 1
            guard isCompared || delete else { return }
        } else if !importNew {
            report.leftNew += 1
            return
        }
        let isNew = id == nil
        let stored = try id ?? copyIntoLibrary(file, expecting: hash, progress: copyProgress)
        guard isCompared || ImportLibrary.storedHash(stored) == hash else {
            report.problems.append("\(file.name): the copy in the library is not identical or could not be read.")
            return
        }
        history.remember(key: file.key, hash: hash, id: stored)
        if isNew && file.isVideo { report.videos += 1 }
        if isNew && !file.isVideo { report.photos.append(stored) }
        guard delete else { return }
        try Self.deleteFromCard(file, device: device)
        report.deleted += 1
    }

    /// A second, separate reading of the card becomes the copy that Photos takes over: so a bad reading can never
    /// end up in the library unnoticed.
    private func copyIntoLibrary(_ file: CardFile, expecting hash: String, progress: (Int64) -> Void) throws -> String {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent(Self.tempPrefix + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        if let free = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            .volumeAvailableCapacityForImportantUsage, free < file.size + 1_000_000_000 {
            throw ImportError.failed("There is not enough free space on this device.")
        }
        let copy = folder.appendingPathComponent(file.name)
        let copied = try read(file, into: copy, checkEnd: false, progress: progress)
        guard copied == hash else { throw ImportError.failed("The card gave different data when read a second time.") }
        return try ImportLibrary.add(copy: copy, name: file.name, isVideo: file.isVideo,
                                     taken: file.isVideo ? file.exactDate : nil)
    }

    /// Reads the whole file from the card in pieces, writes it to `copy` if given, returns its SHA-256.
    private func read(_ file: CardFile, into copy: URL?, checkEnd: Bool, progress: (Int64) -> Void) throws -> String {
        guard file.size > 0 else { throw ImportError.failed("The card reports it as empty.") }
        let hasher = HashBox()
        var handle: FileHandle?
        if let copy {
            guard FileManager.default.createFile(atPath: copy.path, contents: nil) else {
                throw ImportError.failed("Could not write a copy on this device.")
            }
            handle = try FileHandle(forWritingTo: copy)
        }
        defer { try? handle?.close() }
        var offset: Int64 = 0
        while offset < file.size {
            if isCancelled { throw CancellationError() }
            let length = min(Self.pieceSize, file.size - offset)
            try autoreleasepool {
                let data = try Self.readPiece(file.item, offset: offset, length: length)
                guard !data.isEmpty else { throw ImportError.failed("The card stopped sending the file.") }
                hasher.update(data)
                try handle?.write(contentsOf: data)
                offset += Int64(data.count)
            }
            progress(offset)
        }
        // The size the card reported must be the whole file: nothing may come after it.
        if checkEnd, let rest = try? Self.readPiece(file.item, offset: file.size, length: 1), !rest.isEmpty {
            throw ImportError.failed("The file on the card is longer than the card says.")
        }
        return hasher.finish()
    }

    /// One piece of a file on the card. The request goes out on the main thread; this thread waits.
    static func readPiece(_ item: ICCameraFile, offset: Int64, length: Int64) throws -> Data {
        let result = Box<(Data?, Error?)>((nil, nil))
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.main.async {
            item.requestReadData(atOffset: off_t(offset), length: off_t(length)) { data, error in
                result.value = (data, error)
                done.signal()
            }
        }
        guard done.wait(timeout: .now() + 120) == .success else { throw ImportError.failed("The card did not answer.") }
        if let error = result.value.1 { throw error }
        return result.value.0 ?? Data()
    }

    /// Deletes the file (and, for a Sony video, what belongs to it) from the card.
    private static func deleteFromCard(_ file: CardFile, device: ICCameraDevice) throws {
        let items: [ICCameraItem] = [file.item] + file.companions
        let result = Box<(gone: Bool, error: Error?)>((false, nil))
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.main.async {
            _ = device.requestDeleteFiles(items, deleteFailed: { failed in
                Log.line("card: could not delete \(failed.values.compactMap { $0.name }) (\(failed.keys.map { $0.rawValue }))")
            }, completion: { outcome, error in
                let gone = outcome[.successful] ?? []
                result.value = (gone.contains { $0 === file.item || $0.name == file.name }, error)
                done.signal()
            })
        }
        guard done.wait(timeout: .now() + 120) == .success else {
            throw ImportError.failed("The card did not confirm the deletion.")
        }
        guard result.value.gone else {
            throw ImportError.failed("Imported, but the card did not delete it" +
                                     (result.value.error.map { ": \($0.localizedDescription)" } ?? "."))
        }
    }

    /// Copies left over from an import during which the app was stopped (videos can be large).
    static func removeLeftovers() {
        let folder = FileManager.default.temporaryDirectory
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasPrefix(tempPrefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }
}

/// Watches for a camera or card on the USB-C port (only while Fotoschau is open: iPadOS starts no app by itself),
/// reads what is on it and runs the import. Main thread.
final class CameraImport: NSObject, ICDeviceBrowserDelegate, ICCameraDeviceDelegate {
    static let shared = CameraImport()

    enum Phase {
        case idle       // nothing connected
        case reading    // reading what is on the card
        case ready      // `scan` tells what is new
        case running    // importing
        case done       // `report` tells what happened
    }

    private var browser: ICDeviceBrowser?
    private(set) var device: ICCameraDevice?
    private(set) var phase: Phase = .idle
    private(set) var files: [CardFile] = []
    private(set) var scan = CardScan()
    private(set) var report: ImportReport?
    private(set) var running: (number: Int, total: Int, name: String, fraction: Double) = (0, 0, "", 0)
    private(set) var sessionProblem: String?
    private var askedFor: Set<String> = []
    private var reportSeen = true
    private var importer: CardImporter?
    private var scanNumber = 0
    private var started = false
    private var backgroundTask = UIBackgroundTaskIdentifier.invalid
    private let history = ImportHistory()
    private let queue = DispatchQueue(label: "de.beiglboeck.fotoschau.import", qos: .userInitiated)

    var deviceName: String { device?.name ?? "Camera" }

    /// Something to show: a camera or card is connected, or an import is running or has a result.
    var hasCamera: Bool { device != nil || phase == .running || (phase == .done && report != nil) }

    var isLocked: Bool { device?.isLocked ?? false }

    var canDelete: Bool {
        guard let device, !device.isLocked else { return false }
        return device.capabilities.contains(ICDeviceCapability.cameraDeviceCanDeleteOneFile.rawValue)
    }

    private var deviceKey: String? { device.map { $0.uuidString ?? $0.name ?? "camera" } }

    /// New photos or videos on a card that was just connected: ask once per connection.
    var wantsToAsk: Bool {
        guard phase == .ready, scan.newCount > 0, let key = deviceKey else { return false }
        return !askedFor.contains(key)
    }

    func didAsk() {
        if let key = deviceKey { askedFor.insert(key) }
    }

    func buttonText(compact: Bool) -> String {
        switch phase {
        case .idle:
            return ""
        case .reading:
            return compact ? "…" : "Reading card …"
        case .ready:
            if scan.newCount > 0 { return compact ? Format.number(scan.newCount) : "\(Format.number(scan.newCount)) new" }
            return compact ? "" : "Card"
        case .running:
            let text = "\(Format.number(running.number + 1))/\(Format.number(running.total))"
            return compact ? text : "Importing \(text)"
        case .done:
            return compact ? "✓" : "Imported"
        }
    }

    // MARK: - Watching

    func start() {
        guard !started else { return }
        started = true
        CardImporter.removeLeftovers()
        let browser = ICDeviceBrowser()
        browser.delegate = self
        let mask = ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue
        if let typeMask = ICDeviceTypeMask(rawValue: mask) { browser.browsedDeviceTypeMask = typeMask }
        self.browser = browser
        // iOS asks once whether Fotoschau may see what is on connected cameras.
        browser.requestContentsAuthorization { status in
            DispatchQueue.main.async {
                Log.line("camera contents access: \(status.rawValue)")
                browser.start()
            }
        }
    }

    func appDidBecomeActive() {
        guard started, let device else { return }
        if !device.hasOpenSession { device.requestOpenSession() }
        changed()
    }

    func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        guard let camera = device as? ICCameraDevice else { return }
        // An iPhone or iPad on the cable is no camera card.
        if camera.usbVendorID == 0x05AC {
            Log.line("camera: \(camera.name ?? "Apple device") left alone")
            return
        }
        guard self.device == nil, phase != .running else { return }
        Log.line("camera: \(camera.name ?? "?") connected (\(camera.transportType ?? "?"))")
        self.device = camera
        camera.delegate = self
        files = []
        scan = CardScan()
        sessionProblem = nil
        if phase != .done { phase = .reading }
        changed()
        camera.requestOpenSession()
    }

    func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        removed(device)
    }

    func didRemove(_ device: ICDevice) {
        removed(device)
    }

    private func removed(_ device: ICDevice) {
        guard device === self.device else { return }
        Log.line("camera: disconnected")
        if let key = deviceKey { askedFor.remove(key) }
        importer?.cancel()
        self.device = nil
        files = []
        scan = CardScan()
        if phase == .reading || phase == .ready { phase = .idle }
        changed()
    }

    func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {
        guard device === self.device, let error else { return }
        Log.line("camera: session failed: \(error.localizedDescription)")
        sessionProblem = error.localizedDescription
        changed()
    }

    func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}

    func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
        guard device === self.device else { return }
        rescan()
    }

    /// Photos taken while it is connected, or files deleted: look again.
    func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {
        guard camera === device, phase == .ready else { return }
        scheduleRescan()
    }

    func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {
        guard camera === device, phase == .ready else { return }
        scheduleRescan()
    }

    func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem,
                      error: Error?) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem,
                      error: Error?) {}
    func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) { changed() }
    func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
    func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
    func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}
    func cameraDevice(_ camera: ICCameraDevice, didCompleteDeleteFilesWithError error: Error?) {}

    // MARK: - Reading the card

    private var rescanPending = false

    private func scheduleRescan() {
        guard !rescanPending else { return }
        rescanPending = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            self?.rescanPending = false
            self?.rescan()
        }
    }

    private func rescan() {
        guard let device, phase != .running, phase != .done else { return }
        scanNumber += 1
        let number = scanNumber
        phase = .reading
        changed()
        let found = Self.collect(device)
        let history = self.history
        queue.async {
            let (checked, scan) = Self.check(found, history: history)
            DispatchQueue.main.async {
                guard number == self.scanNumber, self.device === device, self.phase == .reading else { return }
                self.files = checked
                self.scan = scan
                self.phase = .ready
                Log.line("camera: \(scan.total) files, \(scan.newCount) new, \(scan.inLibrary) in the library")
                self.changed()
            }
        }
    }

    /// Every photo and video on the card, oldest first.
    private static func collect(_ device: ICCameraDevice) -> [CardFile] {
        var all: [ICCameraItem] = []
        func walk(_ items: [ICCameraItem]?) {
            for item in items ?? [] {
                all.append(item)
                if let folder = item as? ICCameraFolder { walk(folder.contents) }
            }
        }
        walk(device.contents)
        var byPath: [String: ICCameraItem] = [:]
        var paths: [ObjectIdentifier: [String]] = [:]
        for item in all {
            let path = path(of: item)
            paths[ObjectIdentifier(item)] = path
            byPath[CardRules.pathKey(path)] = item
        }
        // Some cameras list their files only flat.
        var candidates = all.compactMap { $0 as? ICCameraFile }
        for case let file as ICCameraFile in device.mediaFiles ?? [] where paths[ObjectIdentifier(file)] == nil {
            paths[ObjectIdentifier(file)] = path(of: file)
            candidates.append(file)
        }
        let standard = paths.values.contains { CardRules.isStandard(path: $0) }
        var files: [CardFile] = []
        for file in candidates {
            let path = paths[ObjectIdentifier(file)] ?? [file.name ?? ""]
            guard let kind = CardRules.kind(path: path, uti: file.uti, standard: standard) else { continue }
            let companions = CardRules.companions(of: path).compactMap { byPath[CardRules.pathKey($0)] }
            let xml = companions.first { $0.name?.uppercased().hasSuffix("M01.XML") == true } as? ICCameraFile
            files.append(CardFile(item: file, name: file.name ?? "?", path: path, isVideo: kind == .video,
                                  size: Int64(file.fileSize),
                                  taken: file.exifCreationDate ?? file.creationDate ?? file.fileCreationDate,
                                  exactDate: nil, modified: file.fileModificationDate ?? file.modificationDate,
                                  width: file.width, height: file.height, duration: file.duration,
                                  companions: companions, sonyXML: xml))
        }
        return files.sorted { ($0.taken ?? .distantPast) < ($1.taken ?? .distantPast) }
    }

    private static func path(of item: ICCameraItem) -> [String] {
        var names: [String] = []
        var current: ICCameraItem? = item
        while let this = current, names.count < 32 {
            names.insert(this.name ?? "", at: 0)
            current = this.parentFolder
        }
        return names
    }

    /// Compares with the import history and the library. Background queue.
    private static func check(_ found: [CardFile], history: ImportHistory) -> ([CardFile], CardScan) {
        var files = found
        let library = ImportLibrary()
        var scan = CardScan()
        scan.total = files.count
        for index in files.indices {
            if let xml = files[index].sonyXML, xml.fileSize > 0, xml.fileSize < 1_000_000,
               let data = try? CardImporter.readPiece(xml, offset: 0, length: Int64(xml.fileSize)),
               let text = String(data: data, encoding: .utf8), let exact = CardRules.sonyCreationDate(xml: text) {
                files[index].exactDate = exact
                files[index].taken = exact
            }
            let file = files[index]
            if let known = history[file.key] {
                if ImportLibrary.exists(known) { scan.inLibrary += 1 } else { scan.removedInLibrary += 1 }
            } else if library.find(file) != nil {
                scan.inLibrary += 1
            } else if file.isVideo {
                scan.newVideos += 1
                scan.newVideoBytes += file.size
            } else {
                scan.newPhotos += 1
                scan.newPhotoBytes += file.size
            }
        }
        return (files, scan)
    }

    // MARK: - Importing

    /// `deleting`: Mathias pressed "Import and Delete from Card" (or "Delete from Card", then `importNew` is false).
    func startImport(deleting: Bool, includeVideos: Bool, importNew: Bool = true) {
        guard let device, phase == .ready else { return }
        let chosen = files.filter { includeVideos || !$0.isVideo }
        guard !chosen.isEmpty else { return }
        let importer = CardImporter()
        self.importer = importer
        phase = .running
        report = nil
        running = (0, chosen.count, chosen[0].name, 0)
        changed()
        UIApplication.shared.isIdleTimerDisabled = true
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Card import") { [weak self] in
            self?.endBackgroundTask()
        }
        let history = self.history
        let go = { [weak self] in
            guard let self else { return }
            self.queue.async {
                let report = importer.run(chosen, device: device, history: history, delete: deleting,
                                          importNew: importNew) { number, name, fraction in
                    DispatchQueue.main.async {
                        guard self.phase == .running else { return }
                        self.running = (number, chosen.count, name, fraction)
                        self.changed()
                    }
                }
                DispatchQueue.main.async { self.finished(report) }
            }
        }
        // Deleting may need the right to control the camera (iOS asks once).
        if deleting, let browser {
            browser.requestControlAuthorization { status in
                DispatchQueue.main.async {
                    Log.line("camera control access: \(status.rawValue)")
                    go()
                }
            }
        } else {
            go()
        }
    }

    func stop() {
        importer?.cancel()
    }

    private func finished(_ report: ImportReport) {
        importer = nil
        UIApplication.shared.isIdleTimerDisabled = false
        endBackgroundTask()
        self.report = report
        reportSeen = false
        phase = .done
        Log.line("camera: " + report.lines.joined(separator: " "))
        changed()
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }

    /// The report was on the screen.
    func markReportSeen() {
        reportSeen = true
    }

    /// The report nobody has seen yet (shown as a message at the bottom of the photo).
    func takeUnseenReport() -> ImportReport? {
        guard phase == .done, !reportSeen, let report else { return nil }
        reportSeen = true
        return report
    }

    /// "Done": back to what is on the card now.
    func closeReport() {
        guard phase == .done else { return }
        report = nil
        reportSeen = true
        phase = device == nil ? .idle : .reading
        changed()
        if device != nil { rescan() }
    }

    private func changed() {
        NotificationCenter.default.post(name: .cameraImportDidChange, object: self)
    }
}

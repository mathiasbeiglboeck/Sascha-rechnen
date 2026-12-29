import AppKit
import AVFoundation
import CryptoKit
import DiskArbitration
import ImageIO
import IOKit
import Photos
import UniformTypeIdentifiers

/// A photo or a video on the card.
struct CardItem {
    let url: URL
    let isVideo: Bool
    let size: Int64
    let modified: Date
    var name: String { url.lastPathComponent }

    /// Recognises a file that was imported before without reading it again. Only used to skip it, never to
    /// delete it. (Whole hours are left out: the dates on a card have no time zone.)
    var key: String {
        let second = Int(modified.timeIntervalSince1970) % 3600
        return CardImporter.text(SHA256.hash(data: Data("\(name) \(size) \(second)".utf8)))
    }

    /// What a Sony camera keeps besides a video (C0001.MP4): its description, its thumbnail and, if switched
    /// on, a small proxy copy. Useless without the video, so they leave the card with it.
    var companions: [URL] {
        let clips = url.deletingLastPathComponent(), sony = clips.deletingLastPathComponent()
        guard isVideo, clips.lastPathComponent == "CLIP", sony.lastPathComponent == "M4ROOT" else { return [] }
        let clip = url.deletingPathExtension().lastPathComponent
        return ["CLIP/\(clip)M01.XML", "THMBNL/\(clip)T01.JPG", "SUB/\(clip)S03.MP4"].map { sony.appendingPathComponent($0) }
    }
}

/// A camera memory card: a volume with a DCIM folder (photos) or Sony's PRIVATE/M4ROOT (videos).
struct CameraCard {
    let root: URL
    var name: String { root.lastPathComponent }

    /// Photos, and videos of most cameras.
    private static let photoFolder = "DCIM"
    /// Videos of Sony cameras. The small proxy copies are next to it in SUB and are left out.
    private static let sonyVideoFolder = "PRIVATE/M4ROOT/CLIP"

    static func isCard(_ volume: URL) -> Bool {
        [photoFolder, "PRIVATE/M4ROOT"].contains { isFolder(volume.appendingPathComponent($0)) }
    }

    private static func isFolder(_ url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && isDirectory.boolValue
    }

    /// A real card, not a backup disk that also has a DCIM folder. Only for these Fotoschau asks by itself.
    var isRemovable: Bool {
        (try? root.resourceValues(forKeys: [.volumeIsRemovableKey]))?.volumeIsRemovable ?? false
    }

    private var isReadOnly: Bool {
        (try? root.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly ?? false
    }

    /// Why nothing may be deleted from it; nil when it may.
    var keepsFiles: String? {
        if !isRemovable { return "“\(name)” is a disk, not a camera card, so nothing is deleted from it." }
        if isReadOnly { return "The card is write-protected (its small lock switch), so everything stays on it." }
        return nil
    }

    /// Cards in the Mac, real ones first. Reads the disks: call off the main thread.
    static func mounted() -> [CameraCard] {
        let cards = (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil,
                                                           options: [.skipHiddenVolumes]) ?? [])
            .filter { $0.path.hasPrefix("/Volumes/") && isCard($0) }
            .map { CameraCard(root: $0) }
        return cards.filter(\.isRemovable) + cards.filter { !$0.isRemovable }
    }

    /// Blocking: call off the main thread. nil: the card or the cable can be pulled out.
    func eject() -> Error? {
        func volumes() -> [URL] {
            FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil, options: []) ?? []
        }
        func isRoot(_ volume: URL) -> Bool { volume.standardizedFileURL.path == root.standardizedFileURL.path }
        func unmount(_ volume: URL, _ options: FileManager.UnmountOptions) -> Error? {
            let result = Box<Error?>(PhotoLibrary.LibraryError.failed("It did not answer.")), finished = DispatchSemaphore(value: 0)
            FileManager.default.unmountVolume(at: volume, options: options) { error in
                result.value = error
                finished.signal()
            }
            _ = finished.wait(timeout: .now() + 20)
            return result.value
        }
        // A Sony on the cable also shows a small read-only disk of its own (PMHOME). If that one stays, macOS
        // complains when the cable is pulled out.
        if let serial = USBDevice(volume: root)?.serial {
            for volume in volumes() where !isRoot(volume) && CameraCard(root: volume).isReadOnly
                && USBDevice(volume: volume)?.serial == serial {
                _ = unmount(volume, [.withoutUI])
            }
        }
        var problem: Error?
        for attempt in 0..<4 {
            // Right after the import a file may still be open somewhere.
            if attempt > 0 { Thread.sleep(forTimeInterval: 1) }
            problem = unmount(root, [.allPartitionsAndEjectDisk, .withoutUI])
            if problem == nil || !volumes().contains(where: isRoot) { return nil }
        }
        return problem
    }

    /// All photos, then all videos, each ordered by name.
    /// Throws when Fotoschau may not read the card.
    func items() throws -> [CardItem] {
        var found: [CardItem] = []
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        for folder in [Self.photoFolder, Self.sonyVideoFolder].map({ root.appendingPathComponent($0, isDirectory: true) })
        where Self.isFolder(folder) {
            _ = try FileManager.default.contentsOfDirectory(atPath: folder.path)
            let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: Array(keys),
                                                       options: [.skipsHiddenFiles])
            while let url = files?.nextObject() as? URL {
                guard !url.lastPathComponent.hasPrefix("."),
                      let values = try? url.resourceValues(forKeys: keys),
                      values.isRegularFile == true else { continue }
                let isVideo = UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) ?? false
                guard isVideo || PhotoCollector.isImage(url) || url.pathExtension.lowercased() == "hif" else { continue }
                found.append(CardItem(url: url, isVideo: isVideo, size: Int64(values.fileSize ?? 0),
                                      modified: values.contentModificationDate ?? .distantPast))
            }
        }
        found.sort { $0.url.path.localizedStandardCompare($1.url.path) == .orderedAscending }
        return found.filter { !$0.isVideo } + found.filter(\.isVideo)
    }
}

/// When a photo or video was taken, and how long a video is.
enum CaptureInfo {
    /// The camera's clock in the photo, read as UTC (its time zone may not be known).
    static func date(ofPhoto props: [String: Any]) -> Date? {
        let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any]
        guard let text = exif?[kCGImagePropertyExifDateTimeOriginal as String] as? String else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        return formatter.date(from: text)
    }

    /// Sony writes a small file next to each video (C0001.MP4 → C0001M01.XML) with the exact time.
    static func date(ofVideo url: URL) -> Date? {
        let sidecar = url.deletingPathExtension().path + "M01.XML"
        guard let text = try? String(contentsOfFile: sidecar, encoding: .utf8),
              let range = text.range(of: #"<CreationDate value="[^"]+""#, options: .regularExpression) else { return nil }
        let parts = text[range].split(separator: "\"")
        return parts.count > 1 ? ISO8601DateFormatter().date(from: String(parts[1])) : nil
    }

    /// The same moment, although one of the clocks may be set to another time zone (full quarters of an hour).
    static func sameMoment(_ a: Date, _ b: Date) -> Bool {
        let rest = abs(a.timeIntervalSince(b)).truncatingRemainder(dividingBy: 900)
        return min(rest, 900 - rest) < 2
    }

    /// Length in seconds, and whether macOS can play it. Blocking: call from an ordinary queue.
    static func video(_ url: URL) -> (duration: Double, isPlayable: Bool)? {
        let result = Box<(duration: Double, isPlayable: Bool)?>(nil)
        let finished = DispatchSemaphore(value: 0)
        Task.detached {
            if let (duration, isPlayable) = try? await AVURLAsset(url: url).load(.duration, .isPlayable) {
                result.value = (duration: duration.seconds, isPlayable: isPlayable)
            }
            finished.signal()
        }
        guard finished.wait(timeout: .now() + 60) == .success else { return nil }
        return result.value
    }
}

/// Where the photos and videos go: the Photos library, or a folder in the self-test. Blocking calls.
protocol PhotoDestination {
    /// Stores a copy and returns its id.
    func add(_ item: CardItem) throws -> String
    func exists(_ id: String) -> Bool
    /// Something stored that seems to be this photo or video (imported earlier by other means).
    func find(_ item: CardItem) -> String?
    /// SHA-256 of the original stored there now; nil when it can't be read.
    func storedHash(_ id: String) -> String?
    /// False when the library might only point to the file on the card.
    func hasOwnFile(_ id: String, apartFrom file: URL) -> Bool
}

final class LibraryDestination: PhotoDestination {
    private var filenames: [String: String] = [:]
    private static let copyPrefix = "Fotoschau-import-"

    /// Copies left over from an import during which Fotoschau was quit (videos can be large) go away.
    init() {
        let folder = FileManager.default.temporaryDirectory
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasPrefix(Self.copyPrefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    func add(_ item: CardItem) throws -> String {
        if item.isVideo, CaptureInfo.video(item.url)?.isPlayable != true {
            throw PhotoLibrary.LibraryError.failed("macOS can't play this video format.")
        }
        // From a copy on this Mac that Photos takes over: so the library can never point to the card.
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent(Self.copyPrefix + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        if let free = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            .volumeAvailableCapacityForImportantUsage, free < item.size + 2_000_000_000 {
            throw PhotoLibrary.LibraryError.failed("There is not enough free space on this Mac.")
        }
        let copy = folder.appendingPathComponent(item.name)
        try FileManager.default.copyItem(at: item.url, to: copy)

        let taken = item.isVideo ? CaptureInfo.date(ofVideo: item.url) : nil
        let id = Box<String?>(nil)
        try PHPhotoLibrary.shared().performChangesAndWait {
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = item.name
            options.shouldMoveFile = true
            let request = PHAssetCreationRequest.forAsset()
            request.addResource(with: item.isVideo ? .video : .photo, fileURL: copy, options: options)
            if let taken { request.creationDate = taken }
            id.value = request.placeholderForCreatedAsset?.localIdentifier
        }
        guard let created = id.value else { throw PhotoLibrary.LibraryError.failed("Photos did not take it.") }
        return created
    }

    func exists(_ id: String) -> Bool {
        PhotoLibrary.fetch([id]).count == 1
    }

    /// Same file name and the same length (video), or the same size and taken at the same moment (photo).
    /// Only a candidate: the hash decides.
    func find(_ item: CardItem) -> String? {
        let taken: Date
        let matches: (PHAsset) -> Bool
        if item.isVideo {
            guard let video = CaptureInfo.video(item.url) else { return nil }
            taken = CaptureInfo.date(ofVideo: item.url) ?? item.modified
            matches = { abs($0.duration - video.duration) < 0.2 }
        } else {
            guard let source = CGImageSourceCreateWithURL(item.url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
                  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
                  let size = ImagePipeline.orientedSize(from: props), let date = CaptureInfo.date(ofPhoto: props) else { return nil }
            taken = date
            matches = { asset in
                Set([asset.pixelWidth, asset.pixelHeight]) == Set([Int(size.width), Int(size.height)])
                    && asset.creationDate.map { CaptureInfo.sameMoment($0, date) } == true
            }
        }
        // A day and a bit in both directions covers all time zones.
        let options = PHFetchOptions()
        options.includeHiddenAssets = true
        options.predicate = NSPredicate(format: "creationDate > %@ AND creationDate < %@",
                                        taken.addingTimeInterval(-26 * 3600) as NSDate,
                                        taken.addingTimeInterval(26 * 3600) as NSDate)
        for asset in PhotoLibrary.array(PHAsset.fetchAssets(with: item.isVideo ? .video : .image, options: options))
        where matches(asset) {
            let id = asset.localIdentifier
            let name = filenames[id] ?? PhotoLibrary.originalFilename(of: asset) ?? ""
            filenames[id] = name
            if name.caseInsensitiveCompare(item.name) == .orderedSame { return id }
        }
        return nil
    }

    func storedHash(_ id: String) -> String? {
        guard let asset = PhotoLibrary.fetch([id]).firstObject, let resource = PhotoLibrary.original(of: asset) else { return nil }
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true       // imported earlier and meanwhile only in iCloud
        let hasher = Box(SHA256())
        let failed = Box(false)
        let finished = DispatchSemaphore(value: 0)
        PHAssetResourceManager.default().requestData(for: resource, options: options, dataReceivedHandler: { data in
            hasher.value.update(data: data)
        }, completionHandler: { error in
            failed.value = error != nil
            finished.signal()
        })
        // Long videos may have to come back from iCloud first.
        guard finished.wait(timeout: .now() + 1800) == .success, !failed.value else { return nil }
        return CardImporter.text(hasher.value.finalize())
    }

    /// Photos can also be set to leave files where they are and only point to them.
    func hasOwnFile(_ id: String, apartFrom file: URL) -> Bool {
        guard let asset = PhotoLibrary.fetch([id]).firstObject else { return false }
        let options = PHContentEditingInputRequestOptions()
        options.isNetworkAccessAllowed = true
        options.canHandleAdjustmentData = { _ in true }      // the original, not an edited version
        let stored = Box<URL?>(nil)
        let finished = DispatchSemaphore(value: 0)
        asset.requestContentEditingInput(with: options) { input, _ in
            stored.value = input?.fullSizeImageURL ?? (input?.audiovisualAsset as? AVURLAsset)?.url
            finished.signal()
        }
        guard finished.wait(timeout: .now() + 300) == .success, let url = stored.value,
              let own = try? url.resourceValues(forKeys: [.volumeURLKey]).volume,
              let card = try? file.resourceValues(forKeys: [.volumeURLKey]).volume else { return false }
        return own.standardizedFileURL.path != card.standardizedFileURL.path
    }
}

/// Remembers what was imported, so something that stayed on the card is not imported twice. Two lines
/// each: the SHA-256 of the content and `CardItem.key`, both with the library id.
final class ImportHistory {
    private var entries: [String: String] = [:]
    private let fileURL: URL

    init(fileURL: URL = SupportFolder.file("imported.txt")) {
        self.fileURL = fileURL
        for line in ((try? String(contentsOf: fileURL, encoding: .utf8)) ?? "").split(separator: "\n") {
            let parts = line.split(separator: " ", maxSplits: 1)
            if parts.count == 2 { entries[String(parts[0])] = String(parts[1]) }
        }
    }

    subscript(hashOrKey: String) -> String? { entries[hashOrKey] }

    func remember(_ item: CardItem, _ hash: String, _ id: String) {
        let new = [hash, item.key].filter { entries[$0] != id }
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

/// Copies photos and videos from a card, reads each copy back and compares it with the file on the card
/// (SHA-256). Only what is identical counts as imported, and only then the file on the card may be
/// deleted. Anything that goes wrong leaves it on the card.
final class CardImporter {
    struct Report {
        var photos: [String] = []       // library ids of the new photos
        var videos = 0
        var already = 0
        var deleted = 0
        var problems: [String] = []
        /// Imported earlier and deleted from the library since: neither imported again nor deleted.
        var removedInLibrary = 0
        var stopped = false
    }

    private let lock = NSLock()
    private var cancelled = false
    func cancel() { lock.lock(); cancelled = true; lock.unlock() }
    private var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }

    static func text(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }

    /// `onChunk` gets the number of bytes read so far and may throw to stop.
    static func hash(of file: URL, onChunk: (Int64) throws -> Void = { _ in }) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hasher = SHA256()
        var bytes: Int64 = 0
        while true {
            let isLast = try autoreleasepool { () -> Bool in
                guard let data = try handle.read(upToCount: 4 << 20), !data.isEmpty else { return true }
                hasher.update(data: data)
                bytes += Int64(data.count)
                return false
            }
            if isLast { return text(hasher.finalize()) }
            try onChunk(bytes)
        }
    }

    /// Blocking: call off the main thread. `delete`: take each file off the card once its copy is safe.
    /// `progress`: number of the file, its name, and how much of everything is done (0…1).
    func run(_ items: [CardItem], to destination: PhotoDestination, history: ImportHistory,
             delete: Bool, progress: (Int, String, Double) -> Void) -> Report {
        var report = Report()
        let total = Double(max(1, items.reduce(0) { $0 + $1.size }))
        var before: Int64 = 0
        for (number, item) in items.enumerated() {
            progress(number, item.name, Double(before) / total)
            let start = before
            before += item.size
            let isStopped = autoreleasepool { () -> Bool in
                do {
                    if isCancelled { return true }
                    // Imported before, and it stays on the card anyway: no need to read it again.
                    if !delete, let known = history[item.key] {
                        if destination.exists(known) { report.already += 1 } else { report.removedInLibrary += 1 }
                        return false
                    }
                    // Reading the card twice (compare, copy) is nearly all of the work.
                    let hash = try Self.hash(of: item.url) { bytes in
                        if isCancelled { throw CancellationError() }
                        progress(number, item.name, (Double(start) + Double(bytes) / 2) / total)
                    }
                    try handle(item, hash, destination, history, delete, &report)
                    return false
                } catch is CancellationError {
                    return true
                } catch {
                    report.problems.append("\(item.name): \(error.localizedDescription)")
                    return false
                }
            }
            if isStopped {
                report.stopped = true
                break
            }
        }
        return report
    }

    private func handle(_ item: CardItem, _ hash: String, _ destination: PhotoDestination, _ history: ImportHistory,
                        _ delete: Bool, _ report: inout Report) throws {
        var id: String?
        var isCompared = false
        if let known = history[hash] {
            history.remember(item, hash, known)
            guard destination.exists(known) else {
                report.removedInLibrary += 1
                return
            }
            id = known
        } else if let found = destination.find(item) {
            guard let stored = destination.storedHash(found), destination.hasOwnFile(found, apartFrom: item.url) else {
                report.problems.append("\(item.name): seems to be in your library already, but its copy there could not be checked.")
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
        }
        let isNew = id == nil
        let stored = try id ?? destination.add(item)
        guard isCompared || destination.storedHash(stored) == hash else {
            report.problems.append("\(item.name): the copy in the library is not identical or could not be read.")
            return
        }
        history.remember(item, hash, stored)
        if isNew && item.isVideo { report.videos += 1 }
        if isNew && !item.isVideo { report.photos.append(stored) }
        guard delete else { return }
        try FileManager.default.removeItem(at: item.url)
        report.deleted += 1
        item.companions.forEach { try? FileManager.default.removeItem(at: $0) }
    }
}

/// The USB device behind a volume.
struct USBDevice {
    let name: String
    let serial: String

    init(name: String, serial: String) {
        self.name = name
        self.serial = serial
    }

    /// nil when the volume is not connected by USB, such as a card in the Mac's own slot.
    init?(volume: URL) {
        guard let session = DASessionCreate(nil), let disk = DADiskCreateFromVolumePath(nil, session, volume as CFURL) else { return nil }
        let media = DADiskCopyIOMedia(disk)
        guard media != 0 else { return nil }
        defer { IOObjectRelease(media) }
        func text(_ key: String) -> String? {
            IORegistryEntrySearchCFProperty(media, kIOServicePlane, key as CFString, nil,
                                            IOOptionBits(kIORegistryIterateParents | kIORegistryIterateRecursively)) as? String
        }
        guard let name = text("USB Product Name") ?? text("kUSBProductString"),
              let serial = text("USB Serial Number") ?? text("kUSBSerialNumberString"), !serial.isEmpty else { return nil }
        self.init(name: name, serial: serial)
    }

    /// Mathias' own camera: the first Sony A7C II that was connected. From then on only its serial number counts.
    var isOwnCamera: Bool {
        let key = "ownCamera", defaults = CardAction.settings
        if let own = defaults.string(forKey: key) { return own == serial }
        guard name.contains("ILCE-7CM2") else { return false }
        defaults.set(serial, forKey: key)
        return true
    }
}

/// What happens when a camera or a card is connected (menu Fotoschau). Without asking only for Mathias' own
/// camera on the USB cable; cards, sticks and other cameras are always asked about. That his camera's card is
/// emptied without asking, once each copy was compared, is his decision of 29 December 2026.
enum CardAction: String, CaseIterable {
    case ask, importOnly, importAndDelete, nothing

    /// Also read by the helper, which opens Fotoschau when a card is inserted.
    private static let key = "cardAction"
    /// Another place in the self-test.
    static var settings = UserDefaults.standard

    static var current: CardAction {
        get { settings.string(forKey: key).flatMap { CardAction(rawValue: $0) } ?? .importAndDelete }
        set { settings.set(newValue.rawValue, forKey: key) }
    }

    var title: String {
        switch self {
        case .ask: return "Ask What to Do"
        case .importOnly: return "Import from My Sony Without Asking"
        case .importAndDelete: return "Import from My Sony and Delete from Card Without Asking"
        case .nothing: return "Do Nothing"
        }
    }

    /// Without asking: may it be deleted from the card? nil: ask first.
    static func deletesUnasked(_ device: USBDevice?) -> Bool? {
        guard current == .importOnly || current == .importAndDelete, let device, device.isOwnCamera else { return nil }
        return current == .importAndDelete
    }
}

/// The questions and the progress window around `CardImporter`. Main thread.
final class CardImportController {
    static let shared = CardImportController()

    private(set) var isBusy = false

    /// Looks for a card and imports or asks (`CardAction`). `automatic`: a card was just inserted (says nothing
    /// if it is empty); otherwise it always asks.
    /// `volume`: which one, if known.
    /// `onDone(ids)`: the imported photos should be shown; nil: nothing to show.
    func start(automatic: Bool, volume: URL? = nil, onDone: @escaping ([String]?) -> Void) {
        guard !isBusy else {
            // Another one is being imported or a message is open: this card comes after that.
            if automatic {
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.start(automatic: true, volume: volume, onDone: onDone) }
            }
            return
        }
        isBusy = true
        let finish: ([String]?) -> Void = { [weak self] ids in
            self?.isBusy = false
            onDone(ids)
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let card = CameraCard.mounted().first {
                ($0.isRemovable || !automatic)
                    && (volume == nil || $0.root.standardizedFileURL.path == volume?.standardizedFileURL.path)
            }
            let items = card.map { card in Result { try card.items() } }
            let device = card.flatMap { USBDevice(volume: $0.root) }
            DispatchQueue.main.async {
                guard let card, let items else {
                    if !automatic {
                        self.message("No camera card found", "Insert the memory card, or connect the camera with a USB cable and choose “MSC” on it (not “MTP”). If it is connected already, disconnect it and connect it once more.")
                    }
                    finish(nil)
                    return
                }
                switch items {
                case .failure(let error):
                    self.message("“\(card.name)” can't be read",
                                 "\(error.localizedDescription)\n\nIf macOS did not allow it: Privacy & Security → Files & Folders → Fotoschau → Removable Volumes.")
                    finish(nil)
                case .success(let items) where items.isEmpty:
                    if !automatic { self.message("Nothing to import from “\(card.name)”", "There are no photos or videos on the card.") }
                    finish(nil)
                case .success(let items):
                    if automatic, let deletes = CardAction.deletesUnasked(device) {
                        self.run(card, items, deletes: deletes && card.keepsFiles == nil, automatic: true, finish)
                    } else {
                        self.ask(card, items, finish)
                    }
                }
            }
        }
    }

    private static func count(_ photos: Int, _ videos: Int) -> String {
        let parts = [photos == 0 ? nil : photos == 1 ? "1 photo" : "\(photos) photos",
                     videos == 0 ? nil : videos == 1 ? "1 video" : "\(videos) videos"]
        return parts.compactMap { $0 }.joined(separator: " and ")
    }

    /// The question before the import, with a checkbox for the videos. `keepsFiles`: why nothing may be deleted.
    static func question(_ items: [CardItem], card: String, keepsFiles: String?) -> (alert: NSAlert, withVideos: NSButton) {
        let photos = items.filter { !$0.isVideo }, videos = items.filter(\.isVideo)
        let alert = NSAlert()
        alert.messageText = "Import \(count(photos.count, videos.count)) from “\(card)”?"
        alert.informativeText = "They go into your Photos library; what is already there is not imported again. Each copy is read back and compared.\n\n"
            + (keepsFiles ?? "“Import and Delete” deletes each photo and video from the card once its copy is safe. That can't be undone.")
        let size = ByteCountFormatter.string(fromByteCount: videos.reduce(0) { $0 + $1.size }, countStyle: .file)
        let withVideos = NSButton(checkboxWithTitle: "Include \(count(0, videos.count)) (\(size))", target: nil, action: nil)
        withVideos.state = .on
        if !videos.isEmpty && !photos.isEmpty { alert.accessoryView = withVideos }
        if keepsFiles == nil { alert.addButton(withTitle: "Import and Delete from Card") }
        alert.addButton(withTitle: "Import Only")
        alert.addButton(withTitle: "Cancel")
        // Only a click: the question may pop up while something is being typed.
        alert.buttons.first?.keyEquivalent = ""
        return (alert, withVideos)
    }

    private func ask(_ card: CameraCard, _ items: [CardItem], _ finish: @escaping ([String]?) -> Void) {
        Self.comeForward()
        let (alert, withVideos) = Self.question(items, card: card.name, keepsFiles: card.keepsFiles)
        let choice = Self.title(alert.runModal(), alert)
        guard choice != "Cancel" else {
            finish(nil)
            return
        }
        let chosen = withVideos.state == .on ? items : items.filter { !$0.isVideo }
        run(card, chosen, deletes: choice == "Import and Delete from Card", automatic: false, finish)
    }

    private func run(_ card: CameraCard, _ items: [CardItem], deletes: Bool, automatic: Bool,
                     _ finish: @escaping ([String]?) -> Void) {
        PhotoLibrary.shared.authorize { allowed in
            if allowed {
                self.importItems(card, items, deletes: deletes, automatic: automatic, finish)
            } else {
                PhotoLibrary.showPermissionHelp()
                finish(nil)
            }
        }
    }

    private func importItems(_ card: CameraCard, _ items: [CardItem], deletes: Bool, automatic: Bool,
                             _ finish: @escaping ([String]?) -> Void) {
        Self.comeForward()
        let importer = CardImporter()
        // Videos can take a while: the Mac must not go to sleep meanwhile.
        let activity = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Importing from the camera card")
        let panel = ProgressPanel(title: "Importing from “\(card.name)”") { importer.cancel() }
        DispatchQueue.global(qos: .userInitiated).async {
            let report = importer.run(items, to: LibraryDestination(), history: ImportHistory(),
                                      delete: deletes) { number, name, fraction in
                DispatchQueue.main.async { panel.update("\(number + 1) of \(items.count)   \(name)", fraction: fraction) }
            }
            // Nothing is left on the card: eject it, then the camera can be unplugged right away. (Not otherwise:
            // should the camera show its card again after that, the import must not start over and over.)
            let isEmptied = automatic && report.deleted == items.count
            if isEmptied { DispatchQueue.main.async { panel.finish("Ejecting the card …") } }
            let isEjected = isEmptied && card.eject() == nil
            DispatchQueue.main.async {
                ProcessInfo.processInfo.endActivity(activity)
                // Nothing to tell: say so for a moment, there is nothing to click.
                if automatic && !report.stopped && report.problems.isEmpty && report.deleted == 0
                    && report.photos.isEmpty && report.videos == 0 {
                    panel.finish("Nothing new on “\(card.name)”.")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                        panel.close()
                        finish(nil)
                    }
                    return
                }
                panel.close()
                self.show(report, card, deletes: deletes, automatic: automatic, isEjected: isEjected, finish)
            }
        }
    }

    /// What was imported and what was deleted. `isEjected`: that happened already, only unplugging is left.
    static func result(_ report: CardImporter.Report, deletes: Bool, automatic: Bool, isEjected: Bool) -> NSAlert {
        let new = count(report.photos.count, report.videos)
        var lines = [new.isEmpty ? "Nothing new was imported." : "\(new) imported and compared."]
        if report.already > 0 { lines.append("\(report.already) already in your library.") }
        if deletes {
            lines.append("\(report.deleted) deleted from the card.")
            if report.removedInLibrary > 0 {
                lines.append("\(report.removedInLibrary) you had deleted from the library after an earlier import; they are still on the card.")
            }
        }
        if !report.problems.isEmpty {
            lines.append("\nNot imported or not deleted because of a problem (all still on the card): \(report.problems.count)")
            lines += report.problems.prefix(5)
        }
        if report.deleted > 0 && !automatic {
            lines.append("\nIf the camera reports a problem with its image database: “Recover Image DB” in its menu. That deletes no photos or videos.")
        }
        if isEjected { lines.append("\nYou can unplug the camera now.") }
        let alert = NSAlert()
        alert.alertStyle = report.problems.isEmpty ? .informational : .warning
        alert.messageText = report.stopped ? "Import stopped" : "Import finished"
        alert.informativeText = lines.joined(separator: "\n")
        alert.addButton(withTitle: isEjected ? "OK" : "Eject Card")
        if !report.photos.isEmpty { alert.addButton(withTitle: isEjected ? "Show Photos" : "Eject and Show Photos") }
        if !isEjected { alert.addButton(withTitle: "Leave Card In") }
        return alert
    }

    private func show(_ report: CardImporter.Report, _ card: CameraCard, deletes: Bool, automatic: Bool,
                      isEjected: Bool, _ finish: @escaping ([String]?) -> Void) {
        let alert = Self.result(report, deletes: deletes, automatic: automatic, isEjected: isEjected)
        let choice = Self.title(alert.runModal(), alert)
        let shown = choice.hasSuffix("Show Photos") ? report.photos : nil
        guard choice.hasPrefix("Eject") else {
            finish(shown)
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let problem = card.eject()
            DispatchQueue.main.async {
                if let problem { self.message("The card could not be ejected", problem.localizedDescription) }
                finish(shown)
            }
        }
    }

    /// Also when Fotoschau is hidden (⌘H): the camera was just connected.
    private static func comeForward() {
        NSApp.unhide(nil)
        NSApp.activate()
    }

    private static func title(_ response: NSApplication.ModalResponse, _ alert: NSAlert) -> String {
        let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
        return alert.buttons.indices.contains(index) ? alert.buttons[index].title : "Cancel"
    }

    private func message(_ title: String, _ text: String) {
        Self.comeForward()
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.runModal()
    }
}

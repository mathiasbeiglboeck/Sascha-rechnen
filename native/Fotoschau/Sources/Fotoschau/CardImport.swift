import AppKit
import CryptoKit
import ImageIO
import Photos

/// A camera memory card: a volume with a DCIM folder.
struct CameraCard {
    let root: URL
    var name: String { root.lastPathComponent }
    private var dcim: URL { root.appendingPathComponent("DCIM", isDirectory: true) }

    static func hasPhotosFolder(_ volume: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: volume.appendingPathComponent("DCIM").path,
                                              isDirectory: &isDirectory) && isDirectory.boolValue
    }

    /// A real card, not a backup disk that also has a DCIM folder. Only for these Fotoschau asks by itself.
    var isRemovable: Bool {
        (try? root.resourceValues(forKeys: [.volumeIsRemovableKey]))?.volumeIsRemovable ?? false
    }

    /// The lock switch of the card is on.
    var isReadOnly: Bool {
        (try? root.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly ?? false
    }

    /// Cards in the Mac, real ones first. Reads the disks: call off the main thread.
    static func mounted() -> [CameraCard] {
        let cards = (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil,
                                                           options: [.skipHiddenVolumes]) ?? [])
            .filter { $0.path.hasPrefix("/Volumes/") && hasPhotosFolder($0) }
            .map { CameraCard(root: $0) }
        return cards.filter(\.isRemovable) + cards.filter { !$0.isRemovable }
    }

    /// Photos in DCIM, ordered by name. Anything else (videos) stays untouched.
    /// Throws when Fotoschau may not read the card.
    func photos() throws -> [URL] {
        _ = try FileManager.default.contentsOfDirectory(atPath: dcim.path)
        let files = FileManager.default.enumerator(at: dcim, includingPropertiesForKeys: [.isRegularFileKey],
                                                   options: [.skipsHiddenFiles])
        var found: [URL] = []
        while let url = files?.nextObject() as? URL {
            guard !url.lastPathComponent.hasPrefix("."),
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
                  PhotoCollector.isImage(url) || url.pathExtension.lowercased() == "hif" else { continue }
            found.append(url)
        }
        return found.sorted { $0.path.localizedStandardCompare($1.path) == .orderedAscending }
    }
}

/// Where the photos go: the Photos library, or a folder in the self-test. Blocking calls.
protocol PhotoDestination {
    /// Stores a copy and returns its id.
    func add(_ file: URL) throws -> String
    func exists(_ id: String) -> Bool
    /// A stored photo that seems to be this file (imported earlier by other means).
    func find(_ file: URL) -> String?
    /// SHA-256 of the original stored there now; nil when it can't be read.
    func storedHash(_ id: String) -> String?
    /// False when the stored photo might only point to the file on the card.
    func hasOwnFile(_ id: String, apartFrom file: URL) -> Bool
}

final class LibraryDestination: PhotoDestination {
    private var filenames: [String: String] = [:]

    func add(_ file: URL) throws -> String {
        // From a copy on this Mac that Photos takes over: so the library can never point to the card.
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("Fotoschau-import-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let copy = folder.appendingPathComponent(file.lastPathComponent)
        try FileManager.default.copyItem(at: file, to: copy)

        let id = Box<String?>(nil)
        try PHPhotoLibrary.shared().performChangesAndWait {
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = file.lastPathComponent
            options.shouldMoveFile = true
            let request = PHAssetCreationRequest.forAsset()
            request.addResource(with: .photo, fileURL: copy, options: options)
            id.value = request.placeholderForCreatedAsset?.localIdentifier
        }
        guard let created = id.value else { throw PhotoLibrary.LibraryError.failed("Photos did not take the photo.") }
        return created
    }

    func exists(_ id: String) -> Bool {
        PhotoLibrary.fetch([id]).count == 1
    }

    /// Same file name, same number of pixels and taken at (about) the same time. The hash decides later.
    func find(_ file: URL) -> String? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              let size = ImagePipeline.orientedSize(from: props),
              let taken = Self.captureDate(props) else { return nil }
        // The camera's time zone may not be known: a day and a bit in both directions covers them all.
        let options = PHFetchOptions()
        options.includeHiddenAssets = true
        options.predicate = NSPredicate(format: "creationDate > %@ AND creationDate < %@",
                                        taken.addingTimeInterval(-26 * 3600) as NSDate,
                                        taken.addingTimeInterval(26 * 3600) as NSDate)
        for asset in PhotoLibrary.array(PHAsset.fetchAssets(with: .image, options: options)) {
            guard Set([asset.pixelWidth, asset.pixelHeight]) == Set([Int(size.width), Int(size.height)]) else { continue }
            let id = asset.localIdentifier
            let name = filenames[id] ?? PhotoLibrary.originalFilename(of: asset) ?? ""
            filenames[id] = name
            if name.caseInsensitiveCompare(file.lastPathComponent) == .orderedSame { return id }
        }
        return nil
    }

    /// When the photo was taken by the camera's clock (read as UTC).
    static func captureDate(_ props: [String: Any]) -> Date? {
        let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any]
        guard let text = exif?[kCGImagePropertyExifDateTimeOriginal as String] as? String else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        return formatter.date(from: text)
    }

    func storedHash(_ id: String) -> String? {
        guard let asset = PhotoLibrary.fetch([id]).firstObject,
              let resource = PHAssetResource.assetResources(for: asset).first(where: { $0.type == .photo }) else { return nil }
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
        guard finished.wait(timeout: .now() + 300) == .success, !failed.value else { return nil }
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
            stored.value = input?.fullSizeImageURL
            finished.signal()
        }
        guard finished.wait(timeout: .now() + 300) == .success, let url = stored.value,
              let own = try? url.resourceValues(forKeys: [.volumeURLKey]).volume,
              let card = try? file.resourceValues(forKeys: [.volumeURLKey]).volume else { return false }
        return own.standardizedFileURL.path != card.standardizedFileURL.path
    }
}

/// Remembers what was imported (one line per photo: SHA-256 and library id), so a photo that stayed on
/// the card is not imported twice.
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

    subscript(hash: String) -> String? { entries[hash] }

    func remember(_ hash: String, _ id: String) {
        guard entries[hash] != id else { return }
        entries[hash] = id
        let line = Data("\(hash) \(id)\n".utf8)
        if let handle = try? FileHandle(forWritingTo: fileURL) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: line)
        } else {
            try? line.write(to: fileURL)
        }
    }
}

/// Copies photos from a card, reads each copy back, compares it with the file on the card (SHA-256) and
/// only then deletes that file. Anything that goes wrong leaves the photo on the card.
final class CardImporter {
    struct Report {
        var imported: [String] = []     // library ids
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

    static func hash(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hasher = SHA256()
        while true {
            let isLast = try autoreleasepool { () -> Bool in
                guard let data = try handle.read(upToCount: 4 << 20), !data.isEmpty else { return true }
                hasher.update(data: data)
                return false
            }
            if isLast { return text(hasher.finalize()) }
        }
    }

    /// Blocking: call off the main thread.
    func run(_ files: [URL], to destination: PhotoDestination, history: ImportHistory, deleteFromCard: Bool,
             progress: (Int, String) -> Void) -> Report {
        var report = Report()
        for (number, file) in files.enumerated() {
            if isCancelled {
                report.stopped = true
                break
            }
            progress(number, file.lastPathComponent)
            autoreleasepool {
                do {
                    try handle(file, destination, history, deleteFromCard, &report)
                } catch {
                    report.problems.append("\(file.lastPathComponent): \(error.localizedDescription)")
                }
            }
        }
        return report
    }

    private func handle(_ file: URL, _ destination: PhotoDestination, _ history: ImportHistory,
                        _ deleteFromCard: Bool, _ report: inout Report) throws {
        let hash = try Self.hash(of: file)
        let id: String
        if let known = history[hash] {
            guard destination.exists(known) else {
                report.removedInLibrary += 1
                return
            }
            id = known
            report.already += 1
        } else if let found = destination.find(file) {
            report.already += 1
            guard deleteFromCard else { return }
            guard destination.hasOwnFile(found, apartFrom: file) else {
                report.problems.append("\(file.lastPathComponent): already in your library, but its copy there could not be checked.")
                return
            }
            id = found
        } else {
            id = try destination.add(file)
            history.remember(hash, id)
            report.imported.append(id)
        }
        guard deleteFromCard else { return }
        guard destination.storedHash(id) == hash else {
            report.problems.append("\(file.lastPathComponent): the copy in the library is not identical or could not be read.")
            return
        }
        history.remember(hash, id)
        try FileManager.default.removeItem(at: file)
        report.deleted += 1
    }
}

/// The questions and the progress window around `CardImporter`. Main thread.
final class CardImportController {
    static let shared = CardImportController()
    /// Also read by the helper, which opens Fotoschau when a card is inserted.
    private static let promptOffKey = "cardPromptOff"

    static var asksOnInsert: Bool {
        get { !UserDefaults.standard.bool(forKey: promptOffKey) }
        set { UserDefaults.standard.set(!newValue, forKey: promptOffKey) }
    }

    private(set) var isBusy = false

    /// Looks for a card and asks. `automatic`: a card was just inserted (says nothing if it has no photos);
    /// `volume`: which one, if known.
    /// `onDone(ids)`: the imported photos should be shown; nil: nothing to show.
    func start(automatic: Bool, volume: URL? = nil, onDone: @escaping ([String]?) -> Void) {
        guard !isBusy else { return }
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
            let files = card.map { card in Result { try card.photos() } }
            DispatchQueue.main.async {
                guard let card, let files else {
                    if !automatic {
                        self.message("No camera card found", "Insert the memory card of the camera and try again.")
                    }
                    finish(nil)
                    return
                }
                switch files {
                case .failure(let error):
                    self.message("“\(card.name)” can't be read",
                                 "\(error.localizedDescription)\n\nIf macOS did not allow it: Privacy & Security → Files & Folders → Fotoschau → Removable Volumes.")
                    finish(nil)
                case .success(let files) where files.isEmpty:
                    if !automatic { self.message("No photos on “\(card.name)”", "There are no photos in its DCIM folder.") }
                    finish(nil)
                case .success(let files):
                    self.ask(card, files, finish)
                }
            }
        }
    }

    private func ask(_ card: CameraCard, _ files: [URL], _ finish: @escaping ([String]?) -> Void) {
        NSApp.activate()
        let locked = card.isReadOnly
        let alert = NSAlert()
        alert.messageText = "Import \(files.count == 1 ? "1 photo" : "\(files.count) photos") from “\(card.name)”?"
        alert.informativeText = locked
            ? "They go into your Photos library. The card is write-protected (its small lock switch), so the photos stay on it."
            : "They go into your Photos library; those already there are not imported again. Each copy is read back and compared before the photo is deleted from the card. What is deleted there can't be brought back. Videos stay on the card."
        if !locked { alert.addButton(withTitle: "Import and Delete from Card") }
        alert.addButton(withTitle: "Import Only")
        alert.addButton(withTitle: "Cancel")
        // Only a click: the question may pop up while something is being typed.
        alert.buttons.first?.keyEquivalent = ""
        let choice = Self.title(alert.runModal(), alert)
        guard choice != "Cancel" else {
            finish(nil)
            return
        }
        PhotoLibrary.shared.authorize { allowed in
            guard allowed else {
                PhotoLibrary.showPermissionHelp()
                finish(nil)
                return
            }
            self.run(card, files, deletes: choice == "Import and Delete from Card", finish)
        }
    }

    private func run(_ card: CameraCard, _ files: [URL], deletes: Bool, _ finish: @escaping ([String]?) -> Void) {
        let importer = CardImporter()
        let panel = ProgressPanel(title: "Importing from “\(card.name)”") { importer.cancel() }
        DispatchQueue.global(qos: .userInitiated).async {
            let report = importer.run(files, to: LibraryDestination(), history: ImportHistory(),
                                      deleteFromCard: deletes) { number, name in
                DispatchQueue.main.async {
                    panel.update("\(number + 1) of \(files.count)   \(name)", fraction: Double(number) / Double(files.count))
                }
            }
            DispatchQueue.main.async {
                panel.close()
                self.show(report, card, deletes: deletes, finish)
            }
        }
    }

    private func show(_ report: CardImporter.Report, _ card: CameraCard, deletes: Bool,
                      _ finish: @escaping ([String]?) -> Void) {
        var lines = ["\(report.imported.count) imported."]
        if report.already > 0 { lines.append("\(report.already) were already in your library.") }
        if deletes { lines.append("\(report.deleted) compared and deleted from the card.") }
        if report.removedInLibrary > 0 {
            lines.append("\(report.removedInLibrary) you had deleted from the library after an earlier import; they are still on the card.")
        }
        if !report.problems.isEmpty {
            lines.append("\nStill on the card because of a problem: \(report.problems.count)")
            lines += report.problems.prefix(5)
        }
        if report.deleted > 0 {
            lines.append("\nIf the camera reports a problem with its image database: “Recover Image DB” in its menu. That deletes no photos.")
        }
        let alert = NSAlert()
        alert.alertStyle = report.problems.isEmpty ? .informational : .warning
        alert.messageText = report.stopped ? "Import stopped" : "Import finished"
        alert.informativeText = lines.joined(separator: "\n")
        alert.addButton(withTitle: "Eject Card")
        if !report.imported.isEmpty { alert.addButton(withTitle: "Eject and Show Photos") }
        alert.addButton(withTitle: "Leave Card In")
        let choice = Self.title(alert.runModal(), alert)
        if choice.hasPrefix("Eject") {
            do {
                try NSWorkspace.shared.unmountAndEjectDevice(at: card.root)
            } catch {
                message("The card could not be ejected", error.localizedDescription)
            }
        }
        finish(choice == "Eject and Show Photos" ? report.imported : nil)
    }

    private static func title(_ response: NSApplication.ModalResponse, _ alert: NSAlert) -> String {
        let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
        return alert.buttons.indices.contains(index) ? alert.buttons[index].title : "Cancel"
    }

    private func message(_ title: String, _ text: String) {
        NSApp.activate()
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.runModal()
    }
}

import AppKit
import UniformTypeIdentifiers

/// Where a photo can go with S.
struct ShareTarget {
    let title: String
    /// The letter that chooses it while the share bar is open.
    let key: String
    let icon: NSImage?
    /// macOS' own service or the app's share extension: opens a window right here.
    var service: NSSharingService?
    /// An app without a share extension: it comes to the front with the photo.
    var app: URL?

    /// Whether the app itself opens such a file (WhatsApp does), as with "Open With" in Finder.
    func opens(_ file: URL) -> Bool {
        guard let app else { return false }
        return NSWorkspace.shared.urlsForApplications(toOpen: file)
            .contains { $0.standardizedFileURL.path == app.standardizedFileURL.path }
    }

    /// WhatsApp, Signal and Telegram as far as they are on this Mac, then macOS' own ways. "Other" (neither
    /// `service` nor `app`) opens macOS' share menu.
    static func all() -> [ShareTarget] {
        let messengers = [
            ("WhatsApp", "w", ["net.whatsapp.WhatsApp"]),
            ("Signal", "s", ["org.whispersystems.signal-desktop"]),
            ("Telegram", "t", ["ru.keepcoder.Telegram", "com.tdesktop.Telegram", "org.telegram.desktop"]),
        ]
        var targets = messengers.compactMap { title, key, ids -> ShareTarget? in
            guard let app = ids.compactMap(NSWorkspace.shared.urlForApplication(withBundleIdentifier:)).first else { return nil }
            return ShareTarget(title: title, key: key, icon: NSWorkspace.shared.icon(forFile: app.path),
                               service: shareExtension(of: app), app: app)
        }
        for (title, key, name) in [("AirDrop", "a", NSSharingService.Name.sendViaAirDrop), ("Mail", "e", .composeEmail),
                                   ("Messages", "m", .composeMessage)] {
            guard let service = NSSharingService(named: name) else { continue }
            targets.append(ShareTarget(title: title, key: key, icon: service.image, service: service))
        }
        let more = NSImage(systemSymbolName: "ellipsis.circle", accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 36, weight: .light)
                .applying(NSImage.SymbolConfiguration(paletteColors: [.white])))
        targets.append(ShareTarget(title: "Other …", key: "o", icon: more))
        return targets
    }

    /// The share extension inside the app, unless it is switched off in System Settings.
    private static func shareExtension(of app: URL) -> NSSharingService? {
        let folder = app.appendingPathComponent("Contents/PlugIns", isDirectory: true)
        let plugIns = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for plugIn in plugIns.compactMap(Bundle.init(url:)) {
            guard let info = plugIn.infoDictionary?["NSExtension"] as? [String: Any],
                  info["NSExtensionPointIdentifier"] as? String == "com.apple.share-services",
                  let id = plugIn.bundleIdentifier else { continue }
            if let service = NSSharingService(named: NSSharingService.Name(rawValue: id)) { return service }
        }
        return nil
    }
}

/// The file that goes out: a copy in the temporary folder, with the crop and the turn. JPEG, PNG and GIF stay
/// what they are; everything else (HEIC, RAW …) becomes a JPEG, which every messenger and every recipient can open.
enum ShareFile {
    private static let queue = DispatchQueue(label: "fotoschau.share", qos: .userInitiated)

    /// Completion on the main thread.
    static func make(of photo: Photo, completion: @escaping (Result<URL, Error>) -> Void) {
        let source = photo.url, edit = photo.edit, asset = photo.asset
        func done(_ result: Result<URL, Error>) { DispatchQueue.main.async { completion(result) } }
        queue.async {
            do {
                let folder = try newFolder()
                guard let asset else {
                    done(.success(try copy(source, edit: edit, into: folder)))
                    return
                }
                let exported = folder.appendingPathComponent("library", isDirectory: true)
                try FileManager.default.createDirectory(at: exported, withIntermediateDirectories: true)
                PhotoLibrary.shared.exportFile(of: asset, into: exported) { result in
                    done(Result { try copy(try result.get(), edit: nil, into: folder) })
                }
            } catch {
                done(.failure(error))
            }
        }
    }

    private static func newFolder() throws -> URL {
        let manager = FileManager.default
        let all = manager.temporaryDirectory.appendingPathComponent("Fotoschau-share", isDirectory: true)
        // Not right after sharing: the other app may still be reading, or the photo may be pasted later.
        for old in (try? manager.contentsOfDirectory(at: all, includingPropertiesForKeys: [.creationDateKey])) ?? [] {
            let made = (try? old.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? Date()
            if made.timeIntervalSinceNow < -24 * 3600 { try? manager.removeItem(at: old) }
        }
        let folder = all.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private static func copy(_ source: URL, edit: PhotoEdit?, into folder: URL) throws -> URL {
        let type = UTType(filenameExtension: source.pathExtension.lowercased())
        let isCommon = [UTType.jpeg, .png, .gif].contains { type?.conforms(to: $0) == true }
        if edit == nil && isCommon {
            let file = folder.appendingPathComponent(source.lastPathComponent)
            try FileManager.default.copyItem(at: source, to: file)
            return file
        }
        guard let size = ImagePipeline.pixelSize(of: source) else { throw ImageExporter.ExportError.unreadable }
        let whole = PhotoEdit(quarterTurns: 0, angle: 0, crop: CropGeometry(imageSize: size, radians: 0).fullRect)
        let file = folder.appendingPathComponent(source.deletingPathExtension().lastPathComponent)
            .appendingPathExtension(isCommon ? ImageExporter.exportExtension(for: source) : "jpg")
        try ImageExporter.export(source: source, edit: edit ?? whole, fullSize: size, to: file, as: isCommon ? nil : .jpeg)
        return file
    }

    /// The file, as Finder copies it, and the picture itself for apps that take no files.
    static func put(_ file: URL, on pasteboard: NSPasteboard) {
        let item = NSPasteboardItem()
        item.setString(file.absoluteString, forType: .fileURL)
        if let type = UTType(filenameExtension: file.pathExtension), let data = try? Data(contentsOf: file) {
            item.setData(data, forType: NSPasteboard.PasteboardType(type.identifier))
        }
        pasteboard.clearContents()
        pasteboard.writeObjects([item])
    }
}

/// Hands the photo to another app.
final class PhotoSharer: NSObject, NSSharingServiceDelegate, NSSharingServicePickerDelegate {
    /// Self-test: only told what would be shared, nothing leaves Fotoschau.
    static var testRecorder: ((ShareTarget, URL) -> Void)?

    private weak var view: NSView?
    private let say: (String, TimeInterval) -> Void
    /// Kept until they are done.
    private var service: NSSharingService?
    private var picker: NSSharingServicePicker?

    /// `view`: windows of other apps open on its window. `say` shows a short message there.
    init(view: NSView, say: @escaping (String, TimeInterval) -> Void) {
        self.view = view
        self.say = say
    }

    func share(_ file: URL, with target: ShareTarget) {
        if let recorder = Self.testRecorder {
            recorder(target, file)
        } else if let service = target.service, service.canPerform(withItems: [file]) {
            service.delegate = self
            self.service = service
            service.perform(withItems: [file])
        } else if let app = target.app {
            hand(file, to: app, of: target)
        } else if let view, target.service == nil {
            let picker = NSSharingServicePicker(items: [file])
            picker.delegate = self
            self.picker = picker
            picker.show(relativeTo: NSRect(x: view.bounds.midX - 1, y: 40, width: 2, height: 2), of: view, preferredEdge: .maxY)
        } else {
            say("\(target.title) does not take this photo", 3)
        }
    }

    /// The app opens the photo itself, if it can. The photo is copied in any case: ⌘V in the chat works everywhere.
    private func hand(_ file: URL, to app: URL, of target: ShareTarget) {
        ShareFile.put(file, on: .general)
        let opens = target.opens(file)
        let done: (NSRunningApplication?, Error?) -> Void = { [weak self] _, error in
            DispatchQueue.main.async {
                if let error {
                    self?.say("Could not open \(target.title): \(error.localizedDescription)", 5)
                } else {
                    PasteHint.show(opens ? "Choose the chat in \(target.title)  ·  if the photo is not there: ⌘V"
                                         : "Photo copied: open the chat, then ⌘V")
                }
            }
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.addsToRecentItems = false     // the copy in the temporary folder is of no use there
        if opens {
            NSWorkspace.shared.open([file], withApplicationAt: app, configuration: configuration, completionHandler: done)
        } else {
            NSWorkspace.shared.openApplication(at: app, configuration: configuration, completionHandler: done)
        }
    }

    // MARK: - NSSharingServiceDelegate

    func sharingService(_ sharingService: NSSharingService, sourceWindowForShareItems items: [Any],
                        sharingContentScope: UnsafeMutablePointer<NSSharingService.SharingContentScope>) -> NSWindow? {
        view?.window
    }

    func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) {
        service = nil
        say("Handed to \(sharingService.title)", 1.5)
    }

    func sharingService(_ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error) {
        service = nil
        if (error as? CocoaError)?.code == .userCancelled { return }
        say("Could not share: \(error.localizedDescription)", 5)
    }

    // MARK: - NSSharingServicePickerDelegate

    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker,
                              delegateFor sharingService: NSSharingService) -> NSSharingServiceDelegate? {
        self
    }
}

/// Key S: a bar over the photo with the apps to share with. A click or the letter below chooses one.
final class ShareBarView: NSView {
    let targets: [ShareTarget]
    private let onChoose: (ShareTarget) -> Void
    private let onClose: () -> Void

    init(targets: [ShareTarget], onChoose: @escaping (ShareTarget) -> Void, onClose: @escaping () -> Void) {
        self.targets = targets
        self.onChoose = onChoose
        self.onClose = onClose
        super.init(frame: .zero)
        let background = NSVisualEffectView()
        background.material = .hudWindow
        background.blendingMode = .withinWindow
        background.state = .active
        background.wantsLayer = true
        background.layer?.cornerRadius = 16
        background.addReadabilityShade(cornerRadius: 16)
        let row = NSStackView(views: targets.map { target in ShareButton(target) { onChoose(target) } })
        row.spacing = 2
        row.edgeInsets = NSEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        for (inner, outer) in [(background, self), (row, background)] as [(NSView, NSView)] {
            inner.translatesAutoresizingMaskIntoConstraints = false
            outer.addSubview(inner)
            NSLayoutConstraint.activate([
                inner.leadingAnchor.constraint(equalTo: outer.leadingAnchor),
                inner.trailingAnchor.constraint(equalTo: outer.trailingAnchor),
                inner.topAnchor.constraint(equalTo: outer.topAnchor),
                inner.bottomAnchor.constraint(equalTo: outer.bottomAnchor),
            ])
        }
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Clicks between the buttons must not reach the photo.
    override func mouseDown(with event: NSEvent) {}

    /// True when the key belongs to the bar. (Any other key closes it and does what it always does.)
    func handleKey(_ event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return false }
        if event.isARepeat { return true }      // S held down a little longer must not choose Signal
        if event.keyCode == 53 {
            onClose()
            return true
        }
        let letter = event.charactersIgnoringModifiers?.lowercased()
        if let target = targets.first(where: { $0.key == letter }) {
            onChoose(target)
            return true
        }
        guard letter == "s" else { return false }
        onClose()       // no Signal on this Mac: a second S closes the bar again
        return true
    }
}

private final class ShareButton: NSView {
    private let action: () -> Void

    init(_ target: ShareTarget, action: @escaping () -> Void) {
        self.action = action
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 10
        let icon = NSImageView(image: target.icon ?? NSImage())
        icon.imageScaling = .scaleProportionallyUpOrDown
        let title = NSTextField(labelWithString: target.title)
        title.font = .systemFont(ofSize: 12, weight: .medium)
        title.textColor = .white
        let key = NSTextField(labelWithString: target.key.uppercased())
        key.font = .monospacedSystemFont(ofSize: 12, weight: .semibold)
        key.textColor = NSColor.white.withAlphaComponent(0.75)
        let stack = NSStackView(views: [icon, title, key])
        stack.orientation = .vertical
        stack.spacing = 4
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 82),
            icon.widthAnchor.constraint(equalToConstant: 48),
            icon.heightAnchor.constraint(equalToConstant: 48),
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
        ])
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel("Share with \(target.title)")
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// The whole button takes the click, not its icon or its text.
    override func hitTest(_ point: NSPoint) -> NSView? { super.hitTest(point) == nil ? nil : self }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        layer?.backgroundColor = NSColor.white.withAlphaComponent(0.25).cgColor
    }

    override func mouseUp(with event: NSEvent) {
        layer?.backgroundColor = nil
        if bounds.contains(convert(event.locationInWindow, from: nil)) { action() }
    }

    override func accessibilityPerformPress() -> Bool {
        action()
        return true
    }
}

/// Says over the other app for a few seconds how the copied photo gets into the chat.
enum PasteHint {
    private static var panel: NSPanel?

    static func show(_ text: String) {
        panel?.close()
        let label = NSTextField(labelWithString: text)
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.textColor = .white
        label.sizeToFit()
        let size = NSSize(width: label.frame.width + 40, height: label.frame.height + 24)
        let hint = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel],
                           backing: .buffered, defer: false)
        hint.isReleasedWhenClosed = false
        hint.isOpaque = false
        hint.backgroundColor = .clear
        hint.level = .statusBar
        hint.hidesOnDeactivate = false
        hint.ignoresMouseEvents = true
        hint.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let background = NSView(frame: NSRect(origin: .zero, size: size))
        background.wantsLayer = true
        background.layer?.backgroundColor = NSColor(white: 0.1, alpha: 0.92).cgColor
        background.layer?.cornerRadius = 12
        label.setFrameOrigin(NSPoint(x: 20, y: 12))
        background.addSubview(label)
        hint.contentView = background
        let screen = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        hint.setFrameOrigin(NSPoint(x: screen.midX - size.width / 2, y: screen.maxY - size.height - 12))
        hint.orderFrontRegardless()
        panel = hint
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) {
            guard panel === hint else { return }
            hint.close()
            panel = nil
        }
    }
}

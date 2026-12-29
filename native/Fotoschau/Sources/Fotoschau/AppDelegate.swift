import AppKit
import Photos
import UniformTypeIdentifiers

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private(set) var viewer: ViewerWindowController?
    private var welcome: WelcomeWindowController?
    private var openedFiles = false
    private var pendingOpen: [URL] = []
    let isSelfTest = CommandLine.arguments.contains("--selftest")

    func applicationWillFinishLaunching(_ notification: Notification) {
        UserDefaults.standard.register(defaults: ["NSQuitAlwaysKeepsWindows": false])
        NSWindow.allowsAutomaticWindowTabbing = false
        NSApp.appearance = NSAppearance(named: .darkAqua)
        NSApp.mainMenu = MainMenu.build(target: self)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if isSelfTest {
            SelfTest.start(delegate: self)
            return
        }
        HelperService.setUpOnLaunch()
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didMountNotification, object: nil, queue: .main
        ) { [weak self] note in
            // After sleep macOS mounts a card again that was in the Mac all the time: no question then.
            guard let self, CardAction.current != .nothing, Date().timeIntervalSince(self.lastWake) > 20,
                  let volume = note.userInfo?[NSWorkspace.volumeURLUserInfoKey] as? URL else { return }
            DispatchQueue.global(qos: .userInitiated).async {
                guard CameraCard(root: volume).isRemovable, CameraCard.isCard(volume) else { return }
                DispatchQueue.main.async { self.importCard(automatic: true, volume: volume) }
            }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.lastWake = Date() }
        // The helper opened Fotoschau because a camera or a card was connected ("--card=/Volumes/Untitled").
        if let argument = CommandLine.arguments.first(where: { $0.hasPrefix("--card") }) {
            openedForCard = true
            importCard(automatic: true, volume: argument.split(separator: "=", maxSplits: 1).dropFirst().first
                .map { URL(fileURLWithPath: String($0), isDirectory: true) })
            return
        }
        // Opened with photos (Finder, Dock, "Open With")? Then no welcome window.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let self, !self.openedFiles, self.viewer == nil else { return }
            self.showWelcome(nil)
        }
    }

    func application(_ sender: NSApplication, open urls: [URL]) {
        openedFiles = true
        // A big selection may arrive in several pieces: gather them for a moment.
        let isFirst = pendingOpen.isEmpty
        pendingOpen.append(contentsOf: urls)
        guard isFirst else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            let all = self.pendingOpen
            self.pendingOpen = []
            self.openFiles(all)
        }
    }

    // MARK: - Photos library and camera card

    private var lastWake = Date.distantPast
    /// Opened by the helper for a card, nothing else was shown since: quits when the import is over.
    private var openedForCard = false

    private func importCard(automatic: Bool, volume: URL? = nil) {
        CardImportController.shared.start(automatic: automatic, volume: volume) { [weak self] ids in
            guard let self else { return }
            if let ids {
                self.showLibrary(PhotoLibrary.shared.assets(withIDs: ids).map(PhotoLibrary.shared.photo(for:)), title: "Imported")
            } else if self.openedForCard && !NSApp.windows.contains(where: { $0.isVisible || $0.isMiniaturized }) {
                NSApp.terminate(nil)
            }
        }
    }

    @objc func importFromCard(_ sender: Any?) { importCard(automatic: false) }

    @objc func chooseCardAction(_ sender: NSMenuItem) {
        guard let action = (sender.representedObject as? String).flatMap({ CardAction(rawValue: $0) }) else { return }
        if action == .importAndDelete && CardAction.current != action {
            let alert = NSAlert()
            alert.messageText = "Delete from the card every time without asking?"
            alert.informativeText = "Each photo and video is deleted from the card once its copy in your Photos library was compared with it and is identical. That can't be undone."
            alert.addButton(withTitle: "Turn On")
            alert.addButton(withTitle: "Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        CardAction.current = action
    }

    private func withLibrary(_ action: @escaping () -> Void) {
        PhotoLibrary.shared.authorize { allowed in
            if allowed { action() } else { PhotoLibrary.showPermissionHelp() }
        }
    }

    func showLibrary(_ photos: [Photo], title: String, startAt: Int = 0, wholeLibrary: Bool = false) {
        show { $0.load(photos: photos, title: title, startAt: startAt, wholeLibrary: wholeLibrary) }
    }

    /// The whole library, oldest first, at the photo that was shown last.
    @objc func openLibrary(_ sender: Any?) {
        withLibrary {
            DispatchQueue.global(qos: .userInitiated).async {
                let assets = PhotoLibrary.shared.allAssets()
                DispatchQueue.main.async {
                    // With access to selected photos only, a missing photo need not be gone.
                    if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized {
                        DeletionMarks.shared.keepOnly(Set(assets.map(\.localIdentifier)))
                    }
                    let last = ViewerWindowController.lastLibraryPosition
                    let start = assets.firstIndex { $0.localIdentifier == last } ?? 0
                    self.showLibrary(assets.map(PhotoLibrary.shared.photo(for:)), title: "Photos Library",
                                     startAt: start, wholeLibrary: true)
                }
            }
        }
    }

    @objc func showMarked(_ sender: Any?) {
        withLibrary {
            let assets = PhotoLibrary.shared.assets(withIDs: Array(DeletionMarks.shared.ids))
            self.showLibrary(assets.map(PhotoLibrary.shared.photo(for:)), title: "Marked for Deletion")
        }
    }

    private var cleanupScan: CleanupScan?

    @objc func suggestDeletions(_ sender: Any?) {
        guard cleanupScan == nil else { return }
        withLibrary {
            guard self.cleanupScan == nil else { return }
            let scan = CleanupScan()
            self.cleanupScan = scan
            let panel = ProgressPanel(title: "Looking for photos to delete") { scan.cancel() }
            scan.run(progress: { done, total in
                panel.update("\(done) of \(total) photos  ·  Stop shows what was found so far",
                             fraction: total > 0 ? Double(done) / Double(total) : 0)
            }, completion: { items, cloudOnly in
                panel.close()
                defer { self.cleanupScan = nil }
                if items.isEmpty || cloudOnly > 0 {
                    let alert = NSAlert()
                    alert.messageText = items.isEmpty ? "No suggestions" : "\(items.count) photos to look at"
                    if cloudOnly > 0 {
                        alert.informativeText = "\(cloudOnly) photos were left out because they are only in iCloud, not on this Mac."
                    }
                    alert.runModal()
                }
                guard !items.isEmpty else { return }
                let photos = items.map { item -> Photo in
                    let photo = PhotoLibrary.shared.photo(for: item.asset)
                    photo.note = item.note
                    return photo
                }
                self.showLibrary(photos, title: "Suggestions")
            })
        }
    }

    private func openFiles(_ urls: [URL]) {
        let images = PhotoCollector.collect(urls)
        guard !images.isEmpty else {
            NSSound.beep()
            if viewer == nil { showWelcome(nil) }
            return
        }
        showViewer(with: images)
    }

    func showViewer(with urls: [URL]) {
        show { $0.load(urls) }
    }

    private func show(_ load: (ViewerWindowController) -> Void) {
        openedForCard = false
        let controller: ViewerWindowController
        if let viewer {
            controller = viewer
        } else {
            controller = ViewerWindowController()
            controller.onClose = { [weak self] in self?.viewer = nil }
            viewer = controller
        }
        load(controller)
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
        welcome?.close()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Closing a progress window must not end the app before its result is shown.
        !isSelfTest && !CardImportController.shared.isBusy && cleanupScan == nil
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard HelperService.isReplacing else { return .terminateNow }
        // Not .terminateLater: called from a block on the main queue it would block the ones that replace the helper.
        HelperService.onReplaced = { NSApp.terminate(nil) }
        return .terminateCancel
    }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // Return in Finder hands the photos over and then lets Finder open Fotoschau to bring it
        // forward: that reopen can come while the photos are still being gathered.
        if !flag && pendingOpen.isEmpty { showWelcome(nil) }
        return true
    }

    // MARK: - Menu actions

    @objc func showWelcome(_ sender: Any?) {
        if welcome == nil { welcome = WelcomeWindowController() }
        welcome?.showWindow(nil)
        welcome?.window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    @objc func openDocument(_ sender: Any?) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.image, .folder]
        panel.message = "Choose photos (or a folder)"
        guard panel.runModal() == .OK else { return }
        let images = PhotoCollector.collect(panel.urls)
        if images.isEmpty { NSSound.beep() } else { showViewer(with: images) }
    }

    @objc func showAuswahlFolder(_ sender: Any?) {
        Auswahl.shared.revealInFinder()
    }

    @objc func toggleFinderReturn(_ sender: Any?) {
        if HelperService.isOn {
            HelperService.disable()
        } else {
            HelperService.enable()
        }
    }

    @objc func zoomInAction(_ sender: Any?) { viewer?.stage.zoomIn() }
    @objc func zoomOutAction(_ sender: Any?) { viewer?.stage.zoomOut() }
    @objc func actualSizeAction(_ sender: Any?) { viewer?.stage.toggleActualSize() }
    @objc func cropAction(_ sender: Any?) { viewer?.beginCrop() }
    @objc func turnLeftAction(_ sender: Any?) { viewer?.turnQuarter(clockwise: false) }
    @objc func turnRightAction(_ sender: Any?) { viewer?.turnQuarter(clockwise: true) }
    @objc func addToAuswahlAction(_ sender: Any?) { viewer?.addToAuswahl() }
    @objc func removeFromAuswahlAction(_ sender: Any?) { viewer?.removeFromAuswahl() }
    @objc func infoAction(_ sender: Any?) { viewer?.cycleInfo() }
    @objc func shareAction(_ sender: Any?) { viewer?.toggleShareBar() }
    @objc func nextAction(_ sender: Any?) { viewer?.step(1) }
    @objc func previousAction(_ sender: Any?) { viewer?.step(-1) }
    @objc func fullScreenAction(_ sender: Any?) { viewer?.toggleFullScreen() }
    @objc func favoriteAction(_ sender: Any?) { viewer?.toggleFavorite() }
    @objc func deleteMarkedAction(_ sender: Any?) { viewer?.deleteMarked() }
    @objc func moveToTrashAction(_ sender: Any?) { viewer?.moveCurrentToTrash() }
    @objc func putBackAction(_ sender: Any?) { viewer?.putBackFromTrash() }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(toggleFinderReturn(_:)):
            menuItem.state = HelperService.isOn ? .on : .off
            return true
        case #selector(chooseCardAction(_:)):
            menuItem.state = menuItem.representedObject as? String == CardAction.current.rawValue ? .on : .off
            return true
        case #selector(suggestDeletions(_:)):
            return cleanupScan == nil
        case #selector(showMarked(_:)):
            return !DeletionMarks.shared.ids.isEmpty
        case #selector(favoriteAction(_:)):
            return viewer?.current != nil && viewer?.isLibrary == true
        case #selector(deleteMarkedAction(_:)):
            return viewer?.isLibrary == true && !DeletionMarks.shared.ids.isEmpty
        case #selector(zoomInAction(_:)), #selector(zoomOutAction(_:)), #selector(actualSizeAction(_:)),
             #selector(cropAction(_:)), #selector(turnLeftAction(_:)), #selector(turnRightAction(_:)),
             #selector(addToAuswahlAction(_:)), #selector(removeFromAuswahlAction(_:)),
             #selector(infoAction(_:)), #selector(nextAction(_:)), #selector(previousAction(_:)),
             #selector(fullScreenAction(_:)), #selector(shareAction(_:)):
            // Not while another app's share window is open on the viewer: its letters are not for the photo.
            return viewer?.current != nil && viewer?.window?.attachedSheet == nil
        case #selector(moveToTrashAction(_:)):
            guard let viewer, NSApp.keyWindow === viewer.window, viewer.cropEditor == nil else { return false }
            menuItem.title = viewer.isLibrary ? "Mark for Deletion" : "Move to Trash"
            return viewer.current != nil
        case #selector(putBackAction(_:)):
            guard let viewer, NSApp.keyWindow === viewer.window, viewer.cropEditor == nil else { return false }
            menuItem.title = viewer.isLibrary ? "Undo Mark for Deletion" : "Undo Move to Trash"
            return viewer.canPutBack
        default:
            return true
        }
    }
}

enum MainMenu {
    static func build(target: AppDelegate) -> NSMenu {
        let main = NSMenu()

        let app = NSMenu(title: "Fotoschau")
        app.addItem(withTitle: "About Fotoschau", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(item("Open Photos with Return in Finder", #selector(AppDelegate.toggleFinderReturn(_:)), "", target: target))
        let card = NSMenu(title: "When a Camera Is Connected")
        for action in CardAction.allCases {
            let choice = item(action.title, #selector(AppDelegate.chooseCardAction(_:)), "", target: target)
            choice.representedObject = action.rawValue
            card.addItem(choice)
        }
        card.addItem(.separator())
        card.addItem(withTitle: "Cards and Other Cameras: Always Asks", action: nil, keyEquivalent: "")
        add(card, to: app)
        app.addItem(item("Keyboard Shortcuts and Setup", #selector(AppDelegate.showWelcome(_:)), "", target: target))
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Fotoschau", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Fotoschau", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        add(app, to: main)

        let file = NSMenu(title: "File")
        file.addItem(item("Open…", #selector(AppDelegate.openDocument(_:)), "o", modifiers: [.command], target: target))
        file.addItem(.separator())
        file.addItem(item("Photos Library", #selector(AppDelegate.openLibrary(_:)), "l", modifiers: [.command], target: target))
        file.addItem(item("Suggest Photos to Delete…", #selector(AppDelegate.suggestDeletions(_:)), "d", modifiers: [.command], target: target))
        file.addItem(item("Show Marked Photos", #selector(AppDelegate.showMarked(_:)), "m", modifiers: [.command, .shift], target: target))
        file.addItem(item("Import from Camera Card…", #selector(AppDelegate.importFromCard(_:)), "i", modifiers: [.command], target: target))
        file.addItem(.separator())
        file.addItem(item("Show Auswahl Folder", #selector(AppDelegate.showAuswahlFolder(_:)), "a", modifiers: [.command, .shift], target: target))
        file.addItem(.separator())
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        add(file, to: main)

        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo Move to Trash", #selector(AppDelegate.putBackAction(_:)), "z", modifiers: [.command], target: target))
        edit.addItem(.separator())
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        add(edit, to: main)

        let view = NSMenu(title: "View")
        view.addItem(item("Full Screen", #selector(AppDelegate.fullScreenAction(_:)), "f", modifiers: [.command], target: target))
        view.addItem(.separator())
        view.addItem(item("Zoom In", #selector(AppDelegate.zoomInAction(_:)), "+", target: target))
        view.addItem(item("Zoom Out", #selector(AppDelegate.zoomOutAction(_:)), "-", target: target))
        view.addItem(item("100 % / Fit", #selector(AppDelegate.actualSizeAction(_:)), "o", target: target))
        view.addItem(.separator())
        view.addItem(item("Photo Info (EXIF)", #selector(AppDelegate.infoAction(_:)), "e", target: target))
        add(view, to: main)

        let photo = NSMenu(title: "Photo")
        photo.addItem(item("Next", #selector(AppDelegate.nextAction(_:)), "\u{F703}", target: target))
        photo.addItem(item("Previous", #selector(AppDelegate.previousAction(_:)), "\u{F702}", target: target))
        photo.addItem(.separator())
        photo.addItem(item("Crop and Straighten…", #selector(AppDelegate.cropAction(_:)), "k", target: target))
        photo.addItem(item("Turn Left", #selector(AppDelegate.turnLeftAction(_:)), "l", target: target))
        photo.addItem(item("Turn Right", #selector(AppDelegate.turnRightAction(_:)), "r", target: target))
        photo.addItem(.separator())
        photo.addItem(item("Copy to Auswahl", #selector(AppDelegate.addToAuswahlAction(_:)), "a", target: target))
        photo.addItem(item("Remove from Auswahl", #selector(AppDelegate.removeFromAuswahlAction(_:)), "a", modifiers: [.shift], target: target))
        photo.addItem(item("Share…", #selector(AppDelegate.shareAction(_:)), "s", target: target))
        photo.addItem(.separator())
        photo.addItem(item("Favorite", #selector(AppDelegate.favoriteAction(_:)), "f", target: target))
        photo.addItem(.separator())
        photo.addItem(item("Move to Trash", #selector(AppDelegate.moveToTrashAction(_:)), "\u{8}", target: target))
        photo.addItem(item("Delete Marked Photos…", #selector(AppDelegate.deleteMarkedAction(_:)), "\u{8}", modifiers: [.command], target: target))
        add(photo, to: main)

        let window = NSMenu(title: "Window")
        window.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        add(window, to: main)
        NSApp.windowsMenu = window

        return main
    }

    private static func item(_ title: String, _ action: Selector, _ key: String,
                             modifiers: NSEvent.ModifierFlags = [], target: AnyObject) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        item.target = target
        return item
    }

    private static func add(_ menu: NSMenu, to main: NSMenu) {
        let holder = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        holder.submenu = menu
        main.addItem(holder)
    }
}

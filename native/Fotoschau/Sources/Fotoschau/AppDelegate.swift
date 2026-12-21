import AppKit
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
        let controller: ViewerWindowController
        if let viewer {
            controller = viewer
        } else {
            controller = ViewerWindowController()
            controller.onClose = { [weak self] in self?.viewer = nil }
            viewer = controller
        }
        controller.load(urls)
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
        welcome?.close()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        !isSelfTest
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
    @objc func nextAction(_ sender: Any?) { viewer?.step(1) }
    @objc func previousAction(_ sender: Any?) { viewer?.step(-1) }
    @objc func fullScreenAction(_ sender: Any?) { viewer?.toggleFullScreen() }
    @objc func moveToTrashAction(_ sender: Any?) { viewer?.moveCurrentToTrash() }
    @objc func putBackAction(_ sender: Any?) { viewer?.putBackFromTrash() }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(toggleFinderReturn(_:)):
            menuItem.state = HelperService.isOn ? .on : .off
            return true
        case #selector(zoomInAction(_:)), #selector(zoomOutAction(_:)), #selector(actualSizeAction(_:)),
             #selector(cropAction(_:)), #selector(turnLeftAction(_:)), #selector(turnRightAction(_:)),
             #selector(addToAuswahlAction(_:)), #selector(removeFromAuswahlAction(_:)),
             #selector(infoAction(_:)), #selector(nextAction(_:)), #selector(previousAction(_:)),
             #selector(fullScreenAction(_:)):
            return viewer?.current != nil
        case #selector(moveToTrashAction(_:)):
            guard let viewer, NSApp.keyWindow === viewer.window, viewer.cropEditor == nil else { return false }
            return viewer.current != nil
        case #selector(putBackAction(_:)):
            guard let viewer, NSApp.keyWindow === viewer.window, viewer.cropEditor == nil else { return false }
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
        photo.addItem(.separator())
        photo.addItem(item("Move to Trash", #selector(AppDelegate.moveToTrashAction(_:)), "\u{8}", target: target))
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

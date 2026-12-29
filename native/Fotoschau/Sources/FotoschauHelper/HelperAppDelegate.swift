import AppKit
import ApplicationServices

final class HelperAppDelegate: NSObject, NSApplicationDelegate {
    private let frontmost = FrontmostTracker()
    private var keyTap: ReturnKeyTap?
    private var pollTimer: Timer?
    private var isPrimary = false
    private var tapFailures = 0
    private var openingUntil = Date.distantPast
    private var lastWake = Date.distantPast
    /// True while Finder is asked again after "The Finder is busy" (one Return at a time).
    private var askingFinderAgain = false
    private var isCheckingAutomation = false
    /// How often Finder is asked for the selection while it answers "busy", and how far apart.
    private static let busyTries = 5
    private static let busyPause: TimeInterval = 0.3

    /// Fotoschau.app – this helper lives in Fotoschau.app/Contents/Library/LoginItems.
    private lazy var mainAppURL: URL = {
        let inside = Bundle.main.bundleURL
            .deletingLastPathComponent()    // LoginItems
            .deletingLastPathComponent()    // Library
            .deletingLastPathComponent()    // Contents
            .deletingLastPathComponent()    // Fotoschau.app
        if Bundle(url: inside)?.bundleIdentifier == "de.beiglboeck.fotoschau" { return inside }
        return NSWorkspace.shared.urlForApplication(withBundleIdentifier: "de.beiglboeck.fotoschau") ?? inside
    }()

    /// A helper that started before this one (lower process id). On the first launch several start
    /// at the same moment (login item, Fotoschau, its setup window): the oldest one stays, the others
    /// quit. Checked at launch and on every poll, because a helper that is just starting may not be
    /// listed yet.
    private func olderInstance() -> NSRunningApplication? {
        let me = ProcessInfo.processInfo.processIdentifier
        return NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
            .filter { $0.processIdentifier < me && !$0.isTerminated }
            .min { $0.processIdentifier < $1.processIdentifier }
    }

    /// Quits without touching the status file: it belongs to the helper that stays.
    private func quitForOlder(_ older: NSRunningApplication) {
        HelperLog.write("Helper pid \(older.processIdentifier) started earlier – pid \(ProcessInfo.processInfo.processIdentifier) quits.")
        isPrimary = false
        keyTap?.stop()
        NSApp.terminate(nil)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let me = ProcessInfo.processInfo.processIdentifier
        if let older = olderInstance() {
            quitForOlder(older)
            return
        }
        isPrimary = true
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        HelperLog.write("Helper \(version) started (pid \(me)), Fotoschau: \(mainAppURL.path)")

        keyTap = ReturnKeyTap(frontmost: frontmost) { [weak self] finderPID in
            self?.returnPressedInFinder(finderPID: finderPID)
        }
        frontmost.onChange = { [weak self] in
            guard let self else { return }
            self.updateKeyTap()
            // Maybe it was allowed in System Settings meanwhile.
            if self.finderIsInFront && HelperStatus.shared.automation == "denied" { self.checkFinderAutomation(ask: false) }
        }
        askForAccessibilityOnce()
        HelperStatus.shared.publish(force: true)
        poll()
        let timer = Timer(timeInterval: 2, repeats: true) { [weak self] _ in self?.poll() }
        timer.tolerance = 0.5
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            self?.lastWake = Date()
            self?.poll()
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didMountNotification, object: nil, queue: .main
        ) { [weak self] note in
            // After sleep macOS mounts a card again that was in the Mac all the time: no question then.
            guard let self, Date().timeIntervalSince(self.lastWake) > 20,
                  let volume = note.userInfo?[NSWorkspace.volumeURLUserInfoKey] as? URL else { return }
            // Only whether the folders are there. What is in them reads Fotoschau: it has the permission for
            // cards, the helper would have to ask for its own.
            DispatchQueue.global(qos: .userInitiated).async {
                let removable = (try? volume.resourceValues(forKeys: [.volumeIsRemovableKey]))?.volumeIsRemovable ?? false
                let isCard = ["DCIM", "PRIVATE/M4ROOT"].contains {
                    FileManager.default.fileExists(atPath: volume.appendingPathComponent($0).path)
                }
                guard removable, isCard else { return }
                DispatchQueue.main.async { self.cardInserted(volume) }
            }
        }
    }

    /// A camera or its card was connected: Fotoschau imports or asks. (A running Fotoschau notices itself.)
    private func cardInserted(_ volume: URL) {
        guard isPrimary,
              UserDefaults(suiteName: "de.beiglboeck.fotoschau")?.string(forKey: "cardAction") != "nothing",
              !Self.fotoschauIsOpen else { return }
        HelperLog.write("Camera card inserted – opening Fotoschau.")
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.arguments = ["--card=" + volume.path]     // one word: macOS would open a separate path as a file
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: mainAppURL, configuration: configuration) { _, error in
            if let error { HelperLog.write("Could not open Fotoschau for the card: \(error.localizedDescription)") }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard isPrimary else { return }
        keyTap?.stop()
        HelperStatus.shared.tapActive = false
        HelperStatus.shared.publish()
        HelperLog.write("Helper quits.")
    }

    /// The first time: macOS' own question "… would like to control this computer using
    /// accessibility features" (with a button to the switch in System Settings).
    private func askForAccessibilityOnce() {
        guard !AXIsProcessTrusted() else { return }
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: "askedForAccessibility") else { return }
        defaults.set(true, forKey: "askedForAccessibility")
        HelperLog.write("Asking for Accessibility.")
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    private var finderIsInFront: Bool { frontmost.current.bundleID == ReturnKeyTap.finderBundleID }

    /// Keys pass through the helper only while Finder is in front, and not at all when Finder may not be asked
    /// for the selection.
    private func updateKeyTap() {
        keyTap?.setListening(finderIsInFront && HelperStatus.shared.automation != "denied")
    }

    /// Finder may take seconds to answer. Meanwhile the main thread waits and would not notice that another app
    /// came to the front: after one second no keys pass through the helper any more, until the next `poll`.
    private func askingFinder<Answer>(_ ask: () -> Answer) -> Answer {
        let tooLong = DispatchWorkItem { [keyTap] in keyTap?.setListening(false) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 1, execute: tooLong)
        defer { tooLong.cancel() }
        return ask()
    }

    /// Every 2 s: key watcher ready when Accessibility is allowed, gone as soon as it is taken away
    /// (an active tap without the permission could stall the keyboard).
    private func poll() {
        guard let keyTap else { return }
        if let older = olderInstance() {
            quitForOlder(older)
            return
        }
        if !FileManager.default.fileExists(atPath: mainAppURL.path) {
            HelperLog.write("Fotoschau.app is gone – quitting.")
            NSApp.terminate(nil)
            return
        }
        let trusted = AXIsProcessTrusted()
        if trusted {
            if !keyTap.isRunning {
                if keyTap.start() {
                    tapFailures = 0
                    HelperLog.write("Return key watcher ready (on only while Finder is in front).")
                    checkFinderAutomation(ask: true)
                } else {
                    tapFailures += 1
                    if tapFailures == 1 || tapFailures % 30 == 0 {
                        HelperLog.write("Could not start the key watcher (try \(tapFailures)).")
                    }
                }
            }
        } else if keyTap.isRunning {
            keyTap.stop()
            HelperLog.write("Accessibility was switched off – key watcher off.")
        }
        frontmost.refresh()
        updateKeyTap()
        let status = HelperStatus.shared
        status.trusted = trusted
        status.tapActive = keyTap.isRunning
        status.publish()
        // Fotoschau's window tells how to switch it on: notice when that was done.
        if keyTap.isRunning && status.automation == "denied" && Self.fotoschauIsOpen { checkFinderAutomation(ask: false) }
    }

    /// `ask`: "Fotoschau Helper wants to control Finder" right away, not at the first Return.
    private func checkFinderAutomation(ask: Bool) {
        guard !isCheckingAutomation else { return }
        isCheckingAutomation = true
        DispatchQueue.global(qos: .utility).async {
            let answer = FinderBridge.automationPermission(ask: ask)
            DispatchQueue.main.async {
                self.isCheckingAutomation = false
                if ask || answer != HelperStatus.shared.automation { HelperLog.write("Finder automation: \(answer)") }
                HelperStatus.shared.automation = answer
                HelperStatus.shared.publish()
                self.updateKeyTap()
            }
        }
    }

    /// Return was pressed in Finder (the key press is held back): open the selected photos,
    /// or hand the Return back to Finder if there are none.
    private func returnPressedInFinder(finderPID: pid_t) {
        if Date() < openingUntil || askingFinderAgain { return }      // still busy with the last one
        askFinderForSelection(finderPID: finderPID, attempt: 1, started: Date())
    }

    /// Finder sometimes answers "The Finder is busy" for a moment (seen on the Air on the very
    /// first Return): then it is asked again, up to `busyTries` times, before Return goes back to it.
    private func askFinderForSelection(finderPID: pid_t, attempt: Int, started: Date) {
        let status = HelperStatus.shared
        let result = askingFinder { FinderBridge.selection() }
        let elapsed = Int(Date().timeIntervalSince(started) * 1000)
        let busyNote = attempt > 1 ? ", Finder was busy, answered at try \(attempt)" : ""
        switch result {
        case .failure(let error):
            if error.isBusy && attempt < Self.busyTries {
                askingFinderAgain = true
                DispatchQueue.main.asyncAfter(deadline: .now() + Self.busyPause) { [weak self] in
                    self?.askFinderForSelection(finderPID: finderPID, attempt: attempt + 1, started: started)
                }
                return
            }
            askingFinderAgain = false
            HelperLog.write("Finder selection failed at try \(attempt) after \(elapsed) ms: \(error) – Return handed back to Finder.")
            if error.isNotPermitted {
                status.automation = "denied"
                status.publish()
                updateKeyTap()
            }
            ReturnKeyTap.repostReturn(to: finderPID)
        case .success(let urls):
            askingFinderAgain = false
            if status.automation != "allowed" {
                status.automation = "allowed"
                status.publish()
            }
            let photos = urls.filter(FinderBridge.isPhoto)
            guard !photos.isEmpty else {
                HelperLog.write("Return in Finder: no photos among \(urls.count) selected\(busyNote) – Return handed back to Finder.")
                ReturnKeyTap.repostReturn(to: finderPID)     // e.g. a folder: Finder renames as usual
                return
            }
            HelperLog.write("Opening \(photos.count) photo(s) of \(urls.count) selected (\(elapsed) ms\(busyNote)).")
            openingUntil = Date().addingTimeInterval(1)
            openInFotoschau(photos)
        }
    }

    /// Hands the photos straight to Fotoschau. (Letting Finder open them made Finder ask
    /// "Are you sure you want to open 46 items?" for many photos.) Then Fotoschau has to come to
    /// the front: by itself if macOS allows it, otherwise Finder opens Fotoschau.app.
    private func openInFotoschau(_ photos: [URL]) {
        let appURL = mainAppURL
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.open(photos, withApplicationAt: appURL, configuration: configuration) { [weak self] _, error in
            DispatchQueue.main.async {
                guard let self else { return }
                if let error {
                    HelperLog.write("Handing the photos to Fotoschau failed (\(error.localizedDescription)) – Finder opens them.")
                    if let finderError = self.askingFinder({ FinderBridge.open(photos, with: appURL) }) {
                        HelperLog.write("Finder could not open them either (\(finderError)).")
                    }
                    return
                }
                self.bringFotoschauForward(appURL, attempt: 1)
            }
        }
    }

    /// A moment after the handover (Fotoschau gathers the photos for 0.15 s): is Fotoschau in
    /// front? If not, Finder opens Fotoschau.app, which brings it forward.
    private func bringFotoschauForward(_ appURL: URL, attempt: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self else { return }
            if HelperAppDelegate.fotoschauIsInFront {
                if attempt == 1 { HelperLog.write("Fotoschau came to the front by itself.") }
                return
            }
            if let error = self.askingFinder({ FinderBridge.bringToFront(appURL) }) {
                if error.isBusy && attempt < 3 {
                    self.bringFotoschauForward(appURL, attempt: attempt + 1)
                } else {
                    HelperLog.write("Finder could not bring Fotoschau to the front (\(error)).")
                }
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                if HelperAppDelegate.fotoschauIsInFront {
                    HelperLog.write("Finder brought Fotoschau to the front.")
                } else {
                    let front = NSWorkspace.shared.frontmostApplication?.localizedName ?? "?"
                    HelperLog.write("Fotoschau did not come to the front (in front: \(front)).")
                }
            }
        }
    }

    private static var fotoschauIsOpen: Bool {
        !NSRunningApplication.runningApplications(withBundleIdentifier: "de.beiglboeck.fotoschau").isEmpty
    }

    private static var fotoschauIsInFront: Bool {
        NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "de.beiglboeck.fotoschau"
    }
}

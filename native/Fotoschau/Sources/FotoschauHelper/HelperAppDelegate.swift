import AppKit
import ApplicationServices

final class HelperAppDelegate: NSObject, NSApplicationDelegate {
    private let frontmost = FrontmostTracker()
    private var keyTap: ReturnKeyTap?
    private var pollTimer: Timer?
    private var isPrimary = false
    private var tapFailures = 0
    private var openingUntil = Date.distantPast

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
        askForAccessibilityOnce()
        HelperStatus.shared.publish(force: true)
        poll()
        let timer = Timer(timeInterval: 2, repeats: true) { [weak self] _ in self?.poll() }
        timer.tolerance = 0.5
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.poll() }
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

    /// Every 2 s: key watcher on when Accessibility is allowed, off as soon as it is taken away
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
                    HelperLog.write("Return key watcher on.")
                    checkFinderAutomation()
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
        let status = HelperStatus.shared
        status.trusted = trusted
        status.tapActive = keyTap.isRunning
        status.publish()
    }

    /// Asks "Fotoschau Helper wants to control Finder" right away, not at the first Return.
    private func checkFinderAutomation() {
        DispatchQueue.global(qos: .utility).async {
            let answer = FinderBridge.automationPermission(ask: true)
            DispatchQueue.main.async {
                HelperLog.write("Finder automation: \(answer)")
                HelperStatus.shared.automation = answer
                HelperStatus.shared.publish()
            }
        }
    }

    /// Return was pressed in Finder (the key press is held back): open the selected photos,
    /// or hand the Return back to Finder if there are none.
    private func returnPressedInFinder(finderPID: pid_t) {
        if Date() < openingUntil { return }      // still busy with the last one
        let status = HelperStatus.shared
        switch FinderBridge.selection() {
        case .failure(let error):
            HelperLog.write("Finder selection failed: \(error)")
            if error.isNotPermitted {
                status.automation = "denied"
                status.publish()
            }
            ReturnKeyTap.repostReturn(to: finderPID)
        case .success(let urls):
            if status.automation != "allowed" {
                status.automation = "allowed"
                status.publish()
            }
            let photos = urls.filter(FinderBridge.isPhoto)
            guard !photos.isEmpty else {
                HelperLog.write("Return in Finder: no photos among \(urls.count) selected – Return handed back to Finder.")
                ReturnKeyTap.repostReturn(to: finderPID)     // e.g. a folder: Finder renames as usual
                return
            }
            HelperLog.write("Opening \(photos.count) photo(s) of \(urls.count) selected.")
            openingUntil = Date().addingTimeInterval(1)
            if let error = FinderBridge.open(photos, with: mainAppURL) {
                HelperLog.write("Finder could not open them (\(error)) – opening directly.")
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = true
                NSWorkspace.shared.open(photos, withApplicationAt: mainAppURL, configuration: configuration) { _, error in
                    if let error { HelperLog.write("Opening failed: \(error.localizedDescription)") }
                }
            }
        }
    }
}

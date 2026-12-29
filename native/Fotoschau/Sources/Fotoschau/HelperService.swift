import AppKit
import ServiceManagement

/// The small background helper (Contents/Library/LoginItems/FotoschauHelper.app) that
/// turns Return in Finder into "open the selected photos in Fotoschau".
enum HelperService {
    static let bundleID = "de.beiglboeck.fotoschau.helper"

    static var service: SMAppService { SMAppService.loginItem(identifier: bundleID) }

    static var helperURL: URL {
        Bundle.main.bundleURL.appendingPathComponent("Contents/Library/LoginItems/FotoschauHelper.app")
    }

    /// The user wants Return in Finder (switched on at the first launch, menu Fotoschau to change).
    static var isOn: Bool { UserDefaults.standard.bool(forKey: onKey) }
    private static let onKey = "finderReturnOn"

    /// Registered as a login item (starts at login).
    static var isEnabled: Bool { service.status == .enabled }
    static var needsApproval: Bool { service.status == .requiresApproval }

    static var isRunning: Bool {
        !NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).isEmpty
    }

    /// First launch: switch the helper on (that is what the app is for). Later: make sure it runs.
    static func setUpOnLaunch() {
        let defaults = UserDefaults.standard
        if !defaults.bool(forKey: "helperConfigured") {
            defaults.set(true, forKey: "helperConfigured")
            enable()
        } else {
            if isOn && !isEnabled && !needsApproval { register() }
            replaceOutdatedHelper()
        }
    }

    /// True while the old helper is gone and the new one not started yet. Quitting then would leave the Mac
    /// without a helper, so Fotoschau waits for `onReplaced`.
    private(set) static var isReplacing = false
    static var onReplaced: (() -> Void)?

    /// After an update the helper of the old version keeps running if macOS started it at login. It
    /// makes room for the new one; otherwise the new one would leave the work to it and quit.
    private static func replaceOutdatedHelper() {
        let outdated = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).filter { app in
            guard let started = startTime(of: app.processIdentifier), let built = helperBuildDate else { return false }
            return started < built
        }
        guard isOn, !outdated.isEmpty else {
            ensureRunning()
            return
        }
        isReplacing = true
        outdated.forEach { $0.terminate() }
        waitUntilGone(outdated, tries: 25)
    }

    private static func waitUntilGone(_ apps: [NSRunningApplication], tries: Int) {
        guard tries > 0, apps.contains(where: { !$0.isTerminated }) else {
            ensureRunning {
                isReplacing = false
                onReplaced?()
            }
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { waitUntilGone(apps, tries: tries - 1) }
    }

    private static var helperBuildDate: Date? {
        let file = helperURL.appendingPathComponent("Contents/MacOS/FotoschauHelper")
        return (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    }

    private static func startTime(of pid: pid_t) -> Date? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0, size > 0 else { return nil }
        let start = info.kp_proc.p_un.__p_starttime
        return Date(timeIntervalSince1970: Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000)
    }

    static func enable() {
        UserDefaults.standard.set(true, forKey: onKey)
        register()
        ensureRunning()
    }

    private static func register() {
        guard service.status != .enabled else { return }
        do {
            try service.register()
        } catch {
            NSLog("Fotoschau: could not register the helper as a login item: \(error.localizedDescription)")
        }
    }

    static func disable() {
        UserDefaults.standard.set(false, forKey: onKey)
        try? service.unregister()
        for app in NSRunningApplication.runningApplications(withBundleIdentifier: bundleID) {
            app.terminate()
        }
    }

    /// Starts the helper now (also when macOS did not accept it as a login item:
    /// then it runs from the moment Fotoschau is opened).
    static func ensureRunning(then done: @escaping () -> Void = {}) {
        guard isOn, !isRunning else {
            done()
            return
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        configuration.addsToRecentItems = false
        NSWorkspace.shared.openApplication(at: helperURL, configuration: configuration) { _, error in
            if let error { NSLog("Fotoschau: could not start the helper: \(error.localizedDescription)") }
            DispatchQueue.main.async(execute: done)
        }
    }

    /// What the helper reports about itself (Accessibility, Finder automation).
    struct Status {
        var trusted = false
        var tapActive = false
        var automation = "unknown"
        var updated: Date?
    }

    static var statusFileURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Fotoschau/helper-status.plist")
    }

    static func readStatus() -> Status {
        guard let dict = NSDictionary(contentsOf: statusFileURL) as? [String: Any] else { return Status() }
        return Status(trusted: dict["trusted"] as? Bool ?? false,
                      tapActive: dict["tapActive"] as? Bool ?? false,
                      automation: dict["automation"] as? String ?? "unknown",
                      updated: dict["updated"] as? Date)
    }

    static func openAccessibilitySettings() {
        open("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
    }

    static func openAutomationSettings() {
        open("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation")
    }

    private static func open(_ string: String) {
        if let url = URL(string: string) { NSWorkspace.shared.open(url) }
    }
}

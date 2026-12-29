import AppKit

/// Which app is in front, readable from the key-watcher thread.
final class FrontmostTracker {
    private let lock = NSLock()
    private var bundleID: String?
    private var pid: pid_t = 0
    private var observer: NSObjectProtocol?
    /// Another app came to the front (main thread).
    var onChange: (() -> Void)?

    init() {
        refresh()
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            self?.set(note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
            self?.onChange?()
        }
    }

    /// In case a notification was missed (main thread).
    func refresh() { set(NSWorkspace.shared.frontmostApplication) }

    deinit {
        if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer) }
    }

    /// Bundle identifier and process id of the frontmost app (any thread).
    var current: (bundleID: String?, pid: pid_t) {
        lock.lock()
        defer { lock.unlock() }
        return (bundleID, pid)
    }

    private func set(_ app: NSRunningApplication?) {
        lock.lock()
        bundleID = app?.bundleIdentifier
        pid = app?.processIdentifier ?? 0
        lock.unlock()
    }
}

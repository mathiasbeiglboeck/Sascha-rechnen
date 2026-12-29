import AppKit
import ApplicationServices

/// Watches the keyboard (an event tap, needs Accessibility) and catches Return
/// while Finder is in front and not busy with a text field (renaming, search),
/// a dialog or a sheet. Caught presses go to `onReturn` on the main thread;
/// the press itself is held back from Finder. The tap runs on its own thread,
/// so the helper's main thread (AppleScript) can never slow down typing. And it is
/// only on while Finder is in front (`setListening`): what is typed in other apps
/// never passes through here.
final class ReturnKeyTap {
    /// Marks key events the helper posts itself (Return handed back to Finder).
    static let marker: Int64 = 0x466F_746F   // "Foto"
    static let finderBundleID = "com.apple.finder"
    private static let returnKey: Int64 = 36
    private static let keypadEnterKey: Int64 = 76

    private let frontmost: FrontmostTracker
    private let onReturn: (pid_t) -> Void

    private let lock = NSLock()
    private var port: CFMachPort?
    private var runLoop: CFRunLoop?
    private var isListening = false
    /// Only touched on the tap thread.
    private var lastHandled: UInt64 = 0
    private var lastPassLog: UInt64 = 0

    init(frontmost: FrontmostTracker, onReturn: @escaping (pid_t) -> Void) {
        self.frontmost = frontmost
        self.onReturn = onReturn
        // Never wait long for Finder's accessibility answers (default would be 6 s).
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.25)
    }

    var isRunning: Bool {
        lock.lock()
        defer { lock.unlock() }
        return port != nil
    }

    /// On while Finder is in front, off in every other app.
    func setListening(_ on: Bool) {
        lock.lock()
        defer { lock.unlock() }
        guard on != isListening else { return }
        isListening = on
        // Its thread not ready yet: `setRunLoop` switches it on.
        if let port, runLoop != nil { CGEvent.tapEnable(tap: port, enable: on) }
    }

    /// Creates the tap (still off). Fails (false) without Accessibility permission.
    func start() -> Bool {
        if isRunning { return true }
        let mask = CGEventMask(1) << CGEventMask(CGEventType.keyDown.rawValue)
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap,
                                          place: .headInsertEventTap,
                                          options: .defaultTap,
                                          eventsOfInterest: mask,
                                          callback: returnKeyTapCallback,
                                          userInfo: Unmanaged.passUnretained(self).toOpaque()) else {
            return false
        }
        CGEvent.tapEnable(tap: tap, enable: false)      // macOS creates it switched on
        lock.lock()
        port = tap
        runLoop = nil
        lock.unlock()
        guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0) else {
            stop()
            return false
        }
        let thread = Thread { [weak self] in
            guard let loop = CFRunLoopGetCurrent() else { return }
            CFRunLoopAddSource(loop, source, .commonModes)
            self?.setRunLoop(loop)
            CFRunLoopRun()
        }
        thread.name = "Fotoschau Return key"
        thread.qualityOfService = .userInteractive
        thread.start()
        return true
    }

    func stop() {
        lock.lock()
        let tap = port
        let loop = runLoop
        port = nil
        runLoop = nil
        lock.unlock()
        if let tap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
        }
        if let loop { CFRunLoopStop(loop) }
    }

    private func setRunLoop(_ loop: CFRunLoop) {
        lock.lock()
        runLoop = loop
        lock.unlock()
        reenable()
    }

    /// Never switches it off here: macOS reports that as well, and this would answer again.
    private func reenable() {
        lock.lock()
        defer { lock.unlock() }
        if let port, isListening { CGEvent.tapEnable(tap: port, enable: true) }
    }

    /// Runs on the tap thread for every key press while Finder is in front: keep it quick.
    fileprivate func handle(type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        let pass = Unmanaged.passUnretained(event)
        switch type {
        case .tapDisabledByTimeout, .tapDisabledByUserInput:
            reenable()
            return pass
        case .keyDown:
            break
        default:
            return pass
        }
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        guard key == Self.returnKey || key == Self.keypadEnterKey else { return pass }
        guard event.getIntegerValueField(.eventSourceUserData) != Self.marker else { return pass }
        let modifiers: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]
        guard event.flags.intersection(modifiers).isEmpty else { return pass }
        let front = frontmost.current
        guard front.bundleID == Self.finderBundleID, front.pid > 0 else { return pass }
        // Return in Spotlight or another floating field is not for Finder.
        if let owner = FinderFocus.keyboardOwner, owner != front.pid { return pass }
        // Renaming, typing in the search field, a dialog or sheet: Return belongs to Finder.
        let now = DispatchTime.now().uptimeNanoseconds
        if let reason = FinderFocus.reasonToLeaveReturn(pid: front.pid) {
            if now &- lastPassLog > 2_000_000_000 {     // at most one line every 2 s
                lastPassLog = now
                HelperLog.write("Return left to Finder: \(reason).")
            }
            return pass
        }

        let sinceLast = now &- lastHandled
        if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 {
            // Return held down right after opening: don't let the repeats start a rename.
            return sinceLast < 1_000_000_000 ? nil : pass
        }
        if sinceLast < 400_000_000 { return nil }   // pressed twice quickly: open once
        lastHandled = now
        let pid = front.pid
        let handler = onReturn
        DispatchQueue.main.async { handler(pid) }
        return nil
    }

    /// Hands a Return back to Finder (when the selection holds no photos, Finder renames as usual).
    static func repostReturn(to pid: pid_t) {
        let source = CGEventSource(stateID: .hidSystemState)
        for isDown in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(returnKey),
                                      keyDown: isDown) else { continue }
            event.flags = []
            event.setIntegerValueField(.eventSourceUserData, value: marker)
            event.postToPid(pid)
        }
    }
}

/// C callback of the event tap; `refcon` is the ReturnKeyTap.
private func returnKeyTapCallback(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent,
                                  refcon: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
    guard let refcon else { return Unmanaged.passUnretained(event) }
    let watcher = Unmanaged<ReturnKeyTap>.fromOpaque(refcon).takeUnretainedValue()
    return watcher.handle(type: type, event: event)
}

/// Asks Finder (through accessibility) where the keyboard focus is.
enum FinderFocus {
    /// Focused elements for which Return keeps its normal meaning.
    private static let ownReturnRoles: Set<String> = [
        "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXButton", "AXPopUpButton",
        "AXMenuButton", "AXCheckBox", "AXRadioButton", "AXMenuItem", "AXMenu", "AXMenuBar",
        "AXMenuBarItem", "AXSlider", "AXIncrementor", "AXSheet", "AXDisclosureTriangle",
        "AXSegmentedControl", "AXDateField", "AXColorWell",
    ]
    private static let dialogSubroles: Set<String> = ["AXDialog", "AXSystemDialog", "AXFloatingWindow"]

    /// The app that gets the keys now. Spotlight and other floating fields get them although Finder stays in
    /// front, and `FrontmostTracker` can be late while the helper waits for Finder. nil: no answer.
    static var keyboardOwner: pid_t? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute as CFString,
                                            &value) == .success,
              let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        var pid: pid_t = 0
        return AXUIElementGetPid(value as! AXUIElement, &pid) == .success ? pid : nil
    }

    /// Why Return stays with Finder (text field, dialog, sheet – or no clear answer), for the log;
    /// nil: Fotoschau takes it.
    static func reasonToLeaveReturn(pid: pid_t) -> String? {
        let app = AXUIElementCreateApplication(pid)
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &value)
        if error == .noValue { return nil }            // nothing focused: the desktop or an empty window
        guard error == .success, let value, CFGetTypeID(value) == AXUIElementGetTypeID() else {
            return "no answer about the focus (AX error \(error.rawValue))"
        }
        var element = value as! AXUIElement

        let deadline = DispatchTime.now() + 0.5         // meanwhile every key waits
        for depth in 0..<12 {
            guard DispatchTime.now() < deadline else { return "Finder answers too slowly" }
            let (roleError, role) = string(element, kAXRoleAttribute)
            guard roleError == .success, let role else { return "no role (AX error \(roleError.rawValue))" }
            let (_, subrole) = string(element, kAXSubroleAttribute)
            if depth == 0 {
                if ownReturnRoles.contains(role) || subrole == "AXSearchField" {
                    return "focus on \(role)\(subrole.map { "/" + $0 } ?? "")"
                }
            }
            if role == "AXSheet" { return "a sheet is open" }
            if role == "AXWindow" {
                if let subrole, dialogSubroles.contains(subrole) { return "window \(subrole)" }
                return nil
            }
            if role == "AXApplication" { return nil }
            var parent: CFTypeRef?
            let parentError = AXUIElementCopyAttributeValue(element, kAXParentAttribute as CFString, &parent)
            if parentError == .noValue { return nil }
            guard parentError == .success, let parent, CFGetTypeID(parent) == AXUIElementGetTypeID() else {
                return "no parent of \(role) (AX error \(parentError.rawValue))"
            }
            element = parent as! AXUIElement
        }
        return nil
    }

    private static func string(_ element: AXUIElement, _ attribute: String) -> (AXError, String?) {
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
        return (error, value as? String)
    }
}

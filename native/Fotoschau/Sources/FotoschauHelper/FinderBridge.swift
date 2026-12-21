import AppKit
import CoreServices
import UniformTypeIdentifiers

/// Talks to Finder with Apple Events. macOS counts the helper's requests as Fotoschau's own (it is
/// Fotoschau's login item), so the permission is "Fotoschau → Finder" and the main app's Info.plist
/// must carry NSAppleEventsUsageDescription; without it tccd refuses without asking.
/// Main thread only (NSAppleScript).
enum FinderBridge {
    struct ScriptError: Error, CustomStringConvertible {
        var code: Int
        var message: String
        var description: String { "\(message) (\(code))" }
        /// The user said no to "“Fotoschau” wants access to control “Finder”".
        var isNotPermitted: Bool { code == -1743 }
        /// "The Finder is busy." (errFinderIsBusy): Finder is in the middle of something for a
        /// moment; asking again a little later usually works.
        var isBusy: Bool { code == -15260 }
    }

    /// What is selected in Finder (front window or desktop). Finder itself turns the items
    /// into URLs, so the helper never touches the files (no extra privacy questions).
    /// A Finder that hangs gets 5 s per request (instead of AppleScript's 2 minutes).
    static func selection() -> Result<[URL], ScriptError> {
        let source = """
        set theURLs to {}
        with timeout of 5 seconds
            tell application id "com.apple.finder"
                repeat with theItem in (get selection)
                    set end of theURLs to (URL of (contents of theItem))
                end repeat
            end tell
        end timeout
        return theURLs
        """
        switch run(source) {
        case .failure(let error):
            return .failure(error)
        case .success(let result):
            var urls: [URL] = []
            let count = result.numberOfItems
            if count > 0 {
                for index in 1...count {
                    if let text = result.atIndex(index)?.stringValue,
                       let url = URL(string: text), url.isFileURL {
                        urls.append(url)
                    }
                }
            }
            return .success(urls)
        }
    }

    /// Lets Finder open the photos with Fotoschau. Finder is the active app, so it may
    /// bring Fotoschau to the front (a background helper is not allowed to).
    static func open(_ urls: [URL], with appURL: URL) -> ScriptError? {
        // File URLs, not aliases: Finder resolves them (aliases would be resolved here).
        var lines = ["set theApp to (POSIX file \(quoted(appURL.path))) as alias", "set theFiles to {}"]
        for url in urls {
            lines.append("set end of theFiles to (POSIX file \(quoted(url.path)))")
        }
        lines.append("tell application id \"com.apple.finder\" to open theFiles using theApp")
        switch run(lines.joined(separator: "\n")) {
        case .failure(let error): return error
        case .success: return nil
        }
    }

    /// May the helper control Finder? Asks once if macOS has no answer yet ("ask").
    /// Blocks while the question is on screen: call it off the main thread.
    static func automationPermission(ask: Bool) -> String {
        let target = NSAppleEventDescriptor(bundleIdentifier: "com.apple.finder")
        let anyEvent: AEEventClass = 0x2A2A_2A2A   // typeWildCard '****'
        let status = AEDeterminePermissionToAutomateTarget(target.aeDesc, anyEvent, AEEventID(anyEvent), ask)
        switch status {
        case 0: return "allowed"
        case -1743: return "denied"            // errAEEventNotPermitted
        default: return "unknown"              // -1744 (not asked yet), -600 (Finder not running) …
        }
    }

    /// Photos are images ImageIO can read (not folders, not SVG). Decided by the name alone.
    static func isPhoto(_ url: URL) -> Bool {
        guard !url.hasDirectoryPath,
              let type = UTType(filenameExtension: url.pathExtension.lowercased()) else { return false }
        return type.conforms(to: .image) && !type.conforms(to: .svg)
    }

    private static func run(_ source: String) -> Result<NSAppleEventDescriptor, ScriptError> {
        guard let script = NSAppleScript(source: source) else {
            return .failure(ScriptError(code: 0, message: "could not create the script"))
        }
        var errorInfo: NSDictionary?
        let result: NSAppleEventDescriptor? = script.executeAndReturnError(&errorInfo)
        if let errorInfo {
            let code = (errorInfo[NSAppleScript.errorNumber] as? NSNumber)?.intValue ?? 0
            let message = errorInfo[NSAppleScript.errorMessage] as? String ?? "AppleScript error"
            return .failure(ScriptError(code: code, message: message))
        }
        guard let result else { return .failure(ScriptError(code: 0, message: "no answer from Finder")) }
        return .success(result)
    }

    /// An AppleScript string literal.
    private static func quoted(_ text: String) -> String {
        "\"" + text.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
    }
}

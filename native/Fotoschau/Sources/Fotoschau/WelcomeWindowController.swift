import AppKit
import ServiceManagement

/// Shown when Fotoschau is opened without photos: how it works, the keys, and
/// whether "Return in Finder" is ready (with a button for what is missing).
final class WelcomeWindowController: NSWindowController, NSWindowDelegate {
    private let statusIcon = NSTextField(labelWithString: "")
    private let statusText = NSTextField(wrappingLabelWithString: "")
    private let statusButton = NSButton(title: "", target: nil, action: nil)
    private var timer: Timer?
    private var buttonAction: (() -> Void)?

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 600),
                              styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Fotoschau"
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        super.init(window: window)
        window.delegate = self
        window.contentView = buildContent()
        window.center()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func showWindow(_ sender: Any?) {
        super.showWindow(sender)
        refreshStatus()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.refreshStatus()
        }
    }

    func windowWillClose(_ notification: Notification) {
        timer?.invalidate()
        timer = nil
    }

    private func buildContent() -> NSView {
        let title = NSTextField(labelWithString: "Fotoschau")
        title.font = .systemFont(ofSize: 26, weight: .bold)

        let intro = NSTextField(wrappingLabelWithString:
            "Select photos in Finder and press Return – they open here. Copies you pick with A go to the folder “Auswahl” on your Desktop. Cropping never changes your originals; only ⌫ moves a photo to the Trash (⌘Z puts it back).")
        intro.font = .systemFont(ofSize: 13)
        intro.textColor = .secondaryLabelColor

        statusIcon.font = .systemFont(ofSize: 20)
        statusText.font = .systemFont(ofSize: 13)
        statusButton.target = self
        statusButton.action = #selector(statusButtonTapped(_:))
        let statusRow = NSStackView(views: [statusIcon, statusText, statusButton])
        statusRow.orientation = .horizontal
        statusRow.alignment = .centerY
        statusRow.spacing = 10
        statusText.setContentHuggingPriority(.defaultLow, for: .horizontal)
        statusText.preferredMaxLayoutWidth = 330

        let rows: [(String, String)] = [
            ("Return", "in Finder: open the selected photos"),
            ("← →  or  Space", "previous / next photo"),
            ("⌘F  ·  Esc", "full screen  ·  back to the thumbnails"),
            ("+  ·  −", "zoom in (up to 100 %)  ·  zoom out"),
            ("O", "100 % at once; again: whole photo"),
            ("double-click", "100 % at that spot; drag to move"),
            ("K", "crop and straighten (Return = done, Esc = cancel)"),
            ("L  ·  R", "turn the photo left  ·  right (90°)"),
            ("A  ·  ⇧A", "copy to “Auswahl”  ·  remove the copy again"),
            ("S  ·  ⌘C", "share: WhatsApp, Signal, Telegram …  ·  copy"),
            ("E", "photo info (EXIF); again: short line; again: off"),
            ("⌫  ·  ⌘Z", "move the photo to the Trash  ·  put it back"),
            ("⌘L  ·  ⌘D", "Photos library  ·  suggest photos to delete"),
            ("F", "in the library: favorite on / off"),
            ("⌫  ·  ⌘⌫", "in the library: mark  ·  delete all marked photos"),
            ("⌘I", "import from the camera card"),
        ]
        let grid = NSGridView(views: rows.map { (key, text) -> [NSView] in
            let keyLabel = NSTextField(labelWithString: key)
            keyLabel.font = .monospacedSystemFont(ofSize: 13, weight: .semibold)
            keyLabel.alignment = .right
            let textLabel = NSTextField(labelWithString: text)
            textLabel.font = .systemFont(ofSize: 13)
            return [keyLabel, textLabel]
        })
        grid.rowSpacing = 7
        grid.columnSpacing = 14
        grid.column(at: 0).xPlacement = .trailing

        let open = NSButton(title: "Open Photos…", target: NSApp.delegate, action: #selector(AppDelegate.openDocument(_:)))
        open.keyEquivalent = "\r"
        let auswahl = NSButton(title: "Show Auswahl Folder", target: NSApp.delegate, action: #selector(AppDelegate.showAuswahlFolder(_:)))
        let library = NSButton(title: "Photos Library", target: NSApp.delegate, action: #selector(AppDelegate.openLibrary(_:)))
        let buttons = NSStackView(views: [auswahl, library, open])
        buttons.orientation = .horizontal
        buttons.spacing = 10

        let stack = NSStackView(views: [title, intro, statusRow, grid, buttons])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 18
        stack.setCustomSpacing(8, after: title)
        stack.edgeInsets = NSEdgeInsets(top: 28, left: 32, bottom: 26, right: 32)
        stack.translatesAutoresizingMaskIntoConstraints = false
        intro.preferredMaxLayoutWidth = 490

        let content = NSView()
        content.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            stack.topAnchor.constraint(equalTo: content.topAnchor),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            content.widthAnchor.constraint(equalToConstant: 560),
            buttons.trailingAnchor.constraint(equalTo: stack.trailingAnchor, constant: -32),
        ])
        return content
    }

    private func refreshStatus() {
        let status = HelperService.readStatus()
        if !HelperService.isOn {
            show("⚪️", "Return in Finder is switched off.", button: "Switch On") {
                HelperService.enable()
            }
        } else if HelperService.needsApproval {
            show("⚠️", "macOS needs your OK to run the Fotoschau helper in the background (Login Items).",
                 button: "Open Login Items") {
                SMAppService.openSystemSettingsLoginItems()
            }
        } else if !HelperService.isRunning {
            show("⏳", "Starting the Fotoschau helper …", button: nil, action: nil)
            HelperService.ensureRunning()
        } else if !status.trusted {
            show("⚠️", "One step left: switch on “Fotoschau Helper” under Privacy & Security → Accessibility.",
                 button: "Open Settings") {
                HelperService.openAccessibilitySettings()
            }
        } else if status.automation == "denied" {
            show("⚠️", "Fotoschau may not ask Finder for the selection: under Privacy & Security → Automation, switch on “Finder” below “Fotoschau” or “Fotoschau Helper”.",
                 button: "Open Settings") {
                HelperService.openAutomationSettings()
            }
        } else if status.tapActive {
            let note = HelperService.isEnabled ? "" : " (It starts when you open Fotoschau.)"
            show("✅", "Return in Finder is ready: select photos and press Return." + note, button: nil, action: nil)
        } else {
            show("⏳", "The helper is getting ready …", button: nil, action: nil)
        }
    }

    private func show(_ icon: String, _ text: String, button: String?, action: (() -> Void)?) {
        statusIcon.stringValue = icon
        statusText.stringValue = text
        statusButton.isHidden = button == nil
        statusButton.title = button ?? ""
        buttonAction = action
    }

    @objc private func statusButtonTapped(_ sender: Any?) {
        buttonAction?()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.refreshStatus() }
    }
}

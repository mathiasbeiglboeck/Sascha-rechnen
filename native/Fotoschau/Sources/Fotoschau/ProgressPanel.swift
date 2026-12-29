import AppKit

/// Small window with a text, a bar and Cancel, for the card import and the search for suggestions.
final class ProgressPanel: NSObject {
    private let window: NSWindow
    private let label = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator()
    private let button = NSButton(title: "Stop", target: nil, action: nil)
    private let onCancel: () -> Void

    init(title: String, onCancel: @escaping () -> Void) {
        self.onCancel = onCancel
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 440, height: 120),
                          styleMask: [.titled], backing: .buffered, defer: false)
        super.init()
        window.title = title
        window.isReleasedWhenClosed = false
        label.lineBreakMode = .byTruncatingMiddle
        label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        bar.isIndeterminate = false
        bar.minValue = 0
        bar.maxValue = 1
        button.target = self
        button.action = #selector(cancel)
        let stack = NSStackView(views: [label, bar, button])
        stack.orientation = .vertical
        stack.alignment = .trailing
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 18, left: 20, bottom: 16, right: 20)
        window.contentView = stack
        NSLayoutConstraint.activate([
            stack.widthAnchor.constraint(equalToConstant: 440),
            label.widthAnchor.constraint(equalToConstant: 400),
            bar.widthAnchor.constraint(equalToConstant: 400),
        ])
        window.center()
        window.makeKeyAndOrderFront(nil)
        window.orderFrontRegardless()       // the camera may be connected while another app is in front
    }

    func update(_ text: String, fraction: Double) {
        label.stringValue = text
        bar.doubleValue = fraction
    }

    /// Done: only this text, nothing left to stop.
    func finish(_ text: String) {
        update(text, fraction: 1)
        button.isHidden = true
    }

    func close() { window.close() }

    @objc private func cancel() {
        button.isEnabled = false
        button.title = "Stopping …"
        onCancel()
    }
}

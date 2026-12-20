import AppKit

// Fotoschau has no storyboard or nib: the app is set up in code.
let application = NSApplication.shared
let appDelegate = AppDelegate()
application.delegate = appDelegate
_ = application.setActivationPolicy(.regular)
application.run()

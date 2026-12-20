import AppKit

// Fotoschau Helper: a tiny background app (no Dock icon, no windows) inside
// Fotoschau.app/Contents/Library/LoginItems. It turns Return in Finder into
// "open the selected photos in Fotoschau". Started at login (SMAppService).
let application = NSApplication.shared
let helperDelegate = HelperAppDelegate()
application.delegate = helperDelegate
_ = application.setActivationPolicy(.accessory)
application.run()

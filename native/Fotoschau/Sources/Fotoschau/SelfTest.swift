import AppKit
import AVFoundation
import ImageIO

/// `Fotoschau --selftest <photos folder> <output folder>`
///
/// Opens the photos, drives the viewer with simulated keys and checks zoom, EXIF,
/// crop, Auswahl, ⌫/⌘Z, L/R and sharing (nothing is handed to another app), then the Photos library and
/// the card import with stand-ins (never the real library or a real card). Writes report.json and PNG snapshots into the output folder.
/// Auswahl, the crop store and the Trash point into the output folder, not to the Desktop
/// or the real Trash; photos moved away with ⌫ are put back before the test ends.
enum SelfTest {
    private static var entries: [[String: Any]] = []
    private static var outDir = URL(fileURLWithPath: NSTemporaryDirectory())
    private static weak var delegate: AppDelegate?
    private static var failures = 0
    private static var values: [String: Any] = [:]
    /// The app's settings before the test; put back at the end (window frame, E mode, Auswahl used).
    private static var savedSettings: [String: Any]?
    private static var settingsDomain: String { Bundle.main.bundleIdentifier ?? "Fotoschau" }

    static func start(delegate appDelegate: AppDelegate) {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--selftest"), args.count > i + 2 else {
            print("usage: Fotoschau --selftest <photos folder> <output folder>")
            exit(2)
        }
        let input = URL(fileURLWithPath: args[i + 1])
        outDir = URL(fileURLWithPath: args[i + 2])
        try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
        savedSettings = UserDefaults.standard.persistentDomain(forName: settingsDomain)
        Auswahl.shared.folderURL = outDir.appendingPathComponent("Auswahl", isDirectory: true)
        Auswahl.shared.usesTrash = false
        try? FileManager.default.removeItem(at: Auswahl.shared.folderURL)
        try? FileManager.default.removeItem(at: outDir.appendingPathComponent("edits.json"))
        EditStore.shared.useFile(outDir.appendingPathComponent("edits.json"))
        PhotoTrash.shared.testFolder = testTrash
        delegate = appDelegate
        // Never the real library, marks or import history.
        PhotoLibrary.shared.isTest = true
        let marksFile = outDir.appendingPathComponent("marks.json")
        try? FileManager.default.removeItem(at: marksFile)
        DeletionMarks.shared.useFile(marksFile)

        let urls = PhotoCollector.collect([input])
        check("photos found", urls.count >= 2, "\(urls.count) photos in \(input.path)")
        guard !urls.isEmpty else {
            finish()
            return
        }
        UserDefaults.standard.set(InfoOverlayView.Mode.off.rawValue, forKey: "infoMode")
        appDelegate.showViewer(with: urls)
        run(steps() + shareSteps() + librarySteps())
    }

    private static var viewer: ViewerWindowController? { delegate?.viewer }
    /// Stands in for the Trash; never emptied by the test (a photo left there would be lost otherwise).
    private static var testTrash: URL { outDir.appendingPathComponent("Trash", isDirectory: true) }
    private static var stage: StageViewController? { viewer?.stage }
    /// Really fitted on screen, not only marked as fitted.
    private static var isFitted: Bool {
        guard let stage else { return false }
        return stage.isFit && abs(stage.scrollView.magnification - stage.fitMagnification()) < 0.0005
    }

    private static func steps() -> [(TimeInterval, () -> Void)] {
        [
            (2.5, {
                check("preview loaded", viewer?.basePreview != nil, "pixel size \(viewer?.current?.pixelSize ?? .zero)")
                check("starts fitted", isFitted, "zoom \(stage?.zoomPercent ?? -1) %")
                snapshot("01-fit")
            }),
            (0.2, { press("+") }),
            (0.6, { values["zoom1"] = stage?.zoomPercent ?? -1; press("+") }),
            (0.6, { values["zoom2"] = stage?.zoomPercent ?? -1; press("+") }),
            (0.6, { values["zoom3"] = stage?.zoomPercent ?? -1; press("+") }),
            (1.2, {
                let steps = "\(values["zoom1"] ?? "-") → \(values["zoom2"] ?? "-") → \(values["zoom3"] ?? "-") → \(stage?.zoomPercent ?? -1) %"
                check("+ stops at 100 %", stage?.isAtActualSize == true && stage?.isFit == false, steps)
                snapshot("02-zoom-100")
                press("o")
            }),
            (0.6, {
                check("O goes back to fit", isFitted, "zoom \(stage?.zoomPercent ?? -1) %")
                press("o")
            }),
            (0.6, {
                check("O jumps to 100 %", stage?.isAtActualSize == true, "zoom \(stage?.zoomPercent ?? -1) %")
                press("-")
            }),
            (0.6, {
                let percent = stage?.zoomPercent ?? -1
                check("− zooms out", percent < 100 && stage?.isFit == false || stage?.isFit == true, "zoom \(percent) %")
                press("-"); press("-"); press("-")
            }),
            (0.8, {
                check("− ends at fit", isFitted, "zoom \(stage?.zoomPercent ?? -1) %")
                press("e")
            }),
            (0.8, {
                check("E shows all EXIF", stage?.info.mode == .full, "mode \(stage?.info.mode.rawValue ?? -1)")
                snapshot("03-exif-full")
                press("e")
            }),
            (0.6, {
                check("E again shows the short line", stage?.info.mode == .short, "mode \(stage?.info.mode.rawValue ?? -1)")
                snapshot("04-exif-short")
                press("e")
            }),
            (0.4, {
                check("E a third time hides it", stage?.info.mode == .off, "mode \(stage?.info.mode.rawValue ?? -1)")
                press("k")
            }),
            (0.8, {
                guard let editor = viewer?.cropEditor else {
                    check("K opens the crop frame", false, "no editor")
                    return
                }
                check("K opens the crop frame", true, "")
                editor.setAngle(4)
                editor.setAspect(.r3x2)
                let inside = editor.geometry.contains(editor.crop)
                check("crop stays inside the rotated photo", inside, "crop \(editor.crop)")
                snapshot("05-crop-frame")
                press("\r", keyCode: 36)
            }),
            (1.5, {
                let edit = viewer?.current?.edit
                check("Return applies the crop", edit != nil && viewer?.cropEditor == nil,
                      "edit \(String(describing: edit))")
                if let edit { values["cropSize"] = NSStringFromSize(edit.crop.size) }
                snapshot("06-cropped")
                press("a")
            }),
            (3.0, {
                guard let photo = viewer?.current, let copy = photo.auswahlURL,
                      FileManager.default.fileExists(atPath: copy.path) else {
                    check("A copies the cropped photo to Auswahl", false, "no copy")
                    return
                }
                let size = ImagePipeline.pixelSize(of: copy) ?? .zero
                let expected = photo.edit?.crop.size ?? .zero
                let ok = abs(size.width - expected.width.rounded()) <= 2 && abs(size.height - expected.height.rounded()) <= 2
                check("A copies the cropped photo to Auswahl", ok, "\(copy.lastPathComponent): \(size), expected \(expected)")
                check("copy remembers its original", Auswahl.readSource(of: copy) == photo.url.path, "")
                press("\u{F703}", keyCode: 124)
            }),
            (1.5, {
                check("→ shows the next photo", viewer?.index == 1, "index \(viewer?.index ?? -1)")
                press("a")
            }),
            (2.5, {
                guard let photo = viewer?.current, let copy = photo.auswahlURL else {
                    check("A copies an uncropped photo unchanged", false, "no copy")
                    return
                }
                let same = FileManager.default.contentsEqual(atPath: copy.path, andPath: photo.url.path)
                check("A copies an uncropped photo unchanged", same, copy.lastPathComponent)
                values["removedCopy"] = copy.path
                press("A", modifiers: [.shift])
            }),
            (1.5, {
                let path = values["removedCopy"] as? String ?? ""
                check("⇧A removes the copy", viewer?.current?.auswahlURL == nil && !FileManager.default.fileExists(atPath: path), path)
                press("\u{F702}", keyCode: 123)
            }),
            (1.2, {
                check("← goes back", viewer?.index == 0, "index \(viewer?.index ?? -1)")
                press("k")
            }),
            (0.6, {
                check("K opens the frame with the stored crop", viewer?.cropEditor?.angle == 4, "angle \(viewer?.cropEditor?.angle ?? -99)")
                press("\u{1B}", keyCode: 53)
            }),
            (0.5, {
                check("Esc cancels", viewer?.cropEditor == nil && viewer?.current?.edit != nil, "")
                if let viewer, let photo = viewer.current { viewer.apply(edit: nil, to: photo) }
            }),
            (3.0, {
                guard let photo = viewer?.current, let copy = photo.auswahlURL else {
                    check("removing the crop restores the original in Auswahl", false, "no copy")
                    return
                }
                let same = FileManager.default.contentsEqual(atPath: copy.path, andPath: photo.url.path)
                check("removing the crop restores the original in Auswahl", same, copy.lastPathComponent)
                snapshot("07-uncropped")
                press("\u{F72B}", keyCode: 119)     // End: the last photo (a small one, if there is one)
            }),
            (1.5, {
                guard let stage, let viewer, viewer.index == viewer.photos.count - 1 else {
                    check("End shows the last photo", false, "index \(viewer?.index ?? -1)")
                    return
                }
                let small = stage.fitMagnification() > stage.actualSizeMagnification * 1.01
                values["small"] = small
                guard small else { return }
                check("a small photo is enlarged to the window", isFitted, "zoom \(stage.zoomPercent) %")
                press("o")
            }),
            (0.8, {
                guard values["small"] as? Bool == true else { return }
                check("O shows a small photo at 100 %", stage?.zoomPercent == 100 && stage?.isFit == false,
                      "zoom \(stage?.zoomPercent ?? -1) %")
                snapshot("08-small-100")
                press("+")
            }),
            (0.8, {
                if values["small"] as? Bool == true {
                    check("+ enlarges it to the window again", isFitted, "zoom \(stage?.zoomPercent ?? -1) %")
                }
                press("\u{F729}", keyCode: 115)     // Home: the first photo
            }),
            (1.2, {
                guard let viewer, let photo = viewer.current, viewer.photos.count >= 3 else {
                    check("⌫ moves the photo to the Trash", false, "needs 3 photos, \(viewer?.photos.count ?? 0) open")
                    return
                }
                values["count"] = viewer.photos.count
                values["trashed"] = photo.url.path
                values["next"] = viewer.photos[1].url.path
                values["copy"] = photo.auswahlURL?.path ?? ""
                press("\u{7F}", keyCode: 51)        // ⌫
            }),
            (1.2, {
                guard let viewer, let count = values["count"] as? Int else { return }
                let path = values["trashed"] as? String ?? ""
                let inTrash = viewer.lastTrashedURL.map { FileManager.default.fileExists(atPath: $0.path) } ?? false
                check("⌫ moves the photo to the Trash",
                      !FileManager.default.fileExists(atPath: path) && inTrash && viewer.photos.count == count - 1,
                      "\(viewer.photos.count) of \(count) left, now in \(viewer.lastTrashedURL?.path ?? "-")")
                check("⌫ then shows the next photo",
                      viewer.index == 0 && viewer.current?.url.path == values["next"] as? String, viewer.current?.name ?? "-")
                let copy = values["copy"] as? String ?? ""
                if !copy.isEmpty {
                    check("its copy in Auswahl stays", FileManager.default.fileExists(atPath: copy), copy)
                }
                snapshot("09-trashed")
                press("z", keyCode: 6, modifiers: [.command])
            }),
            (1.2, {
                guard let viewer, let count = values["count"] as? Int else { return }
                let path = values["trashed"] as? String ?? ""
                check("⌘Z puts it back in its place",
                      FileManager.default.fileExists(atPath: path) && viewer.photos.count == count
                          && viewer.index == 0 && viewer.current?.url.path == path,
                      viewer.current?.name ?? "-")
                press("k")
            }),
            (0.8, {
                guard values["count"] != nil else { return }
                guard viewer?.cropEditor != nil else {
                    // Without the frame ⌫ would really move the photo away: don't press it.
                    check("⌫ does nothing while cropping", false, "the crop frame did not open")
                    values["cropChecked"] = true
                    return
                }
                press("\u{7F}", keyCode: 51)
            }),
            (0.5, {
                guard let count = values["count"] as? Int else { return }
                if values["cropChecked"] == nil {
                    check("⌫ does nothing while cropping", viewer?.photos.count == count && viewer?.cropEditor != nil,
                          "\(viewer?.photos.count ?? 0) photos")
                    press("\u{1B}", keyCode: 53)
                }
                press("\u{F72B}", keyCode: 119)     // End
            }),
            (1.2, {
                guard let viewer, values["count"] != nil else { return }
                values["last"] = viewer.current?.url.path ?? ""
                press("\u{7F}", keyCode: 51)
            }),
            (1.2, {
                guard let viewer, let count = values["count"] as? Int else { return }
                check("⌫ on the last photo shows the one before", viewer.photos.count == count - 1 && viewer.index == count - 2,
                      "index \(viewer.index) of \(viewer.photos.count)")
                press("z", keyCode: 6, modifiers: [.command])
            }),
            (1.2, {
                guard let viewer, let count = values["count"] as? Int else { return }
                check("⌘Z puts the last photo back at the end",
                      viewer.photos.count == count && viewer.index == count - 1
                          && viewer.current?.url.path == values["last"] as? String,
                      "index \(viewer.index) of \(viewer.photos.count)")
                press("\u{F729}", keyCode: 115)     // Home: the first photo (it has a copy in Auswahl)
            }),
            (1.2, {
                guard let photo = viewer?.current, photo.edit == nil, photo.ensurePixelSize() != .zero else {
                    check("R turns the photo right", false, "first photo not ready or still edited")
                    return
                }
                values["size"] = NSStringFromSize(photo.pixelSize)
                press("r")
            }),
            (3.0, {
                guard let photo = viewer?.current, let sizeText = values["size"] as? String else { return }
                let size = NSSizeFromString(sizeText)
                let turned = CGSize(width: size.height, height: size.width)
                check("R turns the photo right", photo.edit?.quarterTurns == 3 && photo.displaySize == turned,
                      "edit \(String(describing: photo.edit))")
                if let copy = photo.auswahlURL {
                    let copySize = ImagePipeline.pixelSize(of: copy) ?? .zero
                    check("its copy in Auswahl is turned too",
                          abs(copySize.width - turned.width) <= 2 && abs(copySize.height - turned.height) <= 2,
                          "\(copy.lastPathComponent): \(copySize)")
                }
                snapshot("10-turned-right")
                press("l")
            }),
            (3.0, {
                guard let viewer, let photo = viewer.current, let sizeText = values["size"] as? String else { return }
                check("L turns it back", photo.edit == nil, "edit \(String(describing: photo.edit))")
                if let copy = photo.auswahlURL {
                    check("the copy is the original again",
                          FileManager.default.contentsEqual(atPath: copy.path, andPath: photo.url.path), copy.lastPathComponent)
                }
                // A crop that is not centred must stay the same part of the photo.
                let size = NSSizeFromString(sizeText)
                let cropped = PhotoEdit(quarterTurns: 0, angle: 0,
                                        crop: CGRect(x: 0, y: 0, width: size.width / 2, height: size.height / 2))
                values["cropped"] = cropped
                viewer.apply(edit: cropped, to: photo)
                press("r")
            }),
            (0.8, {
                guard let photo = viewer?.current, let sizeText = values["size"] as? String else { return }
                let size = NSSizeFromString(sizeText)
                let expected = PhotoEdit(quarterTurns: 3, angle: 0,
                                         crop: CGRect(x: 0, y: -size.width / 2, width: size.height / 2, height: size.width / 2))
                check("the crop turns with the photo", photo.edit == expected, "edit \(String(describing: photo.edit))")
                press("l")
            }),
            (0.8, {
                guard let viewer, let photo = viewer.current else { return }
                check("R then L gives the same crop back", photo.edit == values["cropped"] as? PhotoEdit,
                      "edit \(String(describing: photo.edit))")
                viewer.apply(edit: nil, to: photo)
            }),
            (4.0, {
                // Lets the copy in Auswahl be rewritten before the test ends.
                guard let photo = viewer?.current, let copy = photo.auswahlURL else { return }
                check("the copy in Auswahl is the original at the end",
                      FileManager.default.contentsEqual(atPath: copy.path, andPath: photo.url.path), copy.lastPathComponent)
            }),
        ]
    }

    // MARK: - Helpers

    private static func run(_ steps: [(TimeInterval, () -> Void)]) {
        guard let first = steps.first else {
            finish()
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + first.0) {
            first.1()
            run(Array(steps.dropFirst()))
        }
    }

    private static func press(_ chars: String, keyCode: UInt16 = 0, modifiers: NSEvent.ModifierFlags = [],
                              isRepeat: Bool = false) {
        guard let viewer, let window = viewer.window,
              let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers,
                                           timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil,
                                           characters: chars, charactersIgnoringModifiers: chars,
                                           isARepeat: isRepeat, keyCode: keyCode) else { return }
        _ = viewer.handleKey(event)
    }

    private static func check(_ name: String, _ ok: Bool, _ detail: String) {
        if !ok { failures += 1 }
        entries.append(["check": name, "ok": ok, "detail": detail])
        print("\(ok ? "PASS" : "FAIL")  \(name)  \(detail)")
    }

    private static func snapshot(_ name: String) {
        guard let window = viewer?.window, let view = window.contentView, let layer = view.layer else { return }
        view.layoutSubtreeIfNeeded()
        view.displayIfNeeded()
        let scale = window.backingScaleFactor
        let width = Int(view.bounds.width * scale)
        let height = Int(view.bounds.height * scale)
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
        context.setFillColor(NSColor.black.cgColor)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        layer.render(in: context)
        guard let image = context.makeImage() else { return }
        let url = outDir.appendingPathComponent("\(name).png")
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else { return }
        CGImageDestinationAddImage(destination, image, nil)
        _ = CGImageDestinationFinalize(destination)
    }

    /// A question that is not on screen, as a picture.
    private static func snapshot(_ alert: NSAlert, _ name: String) {
        alert.layout()
        guard let view = alert.window.contentView, let picture = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: picture)
        try? picture.representation(using: .png, properties: [:])?.write(to: outDir.appendingPathComponent("\(name).png"))
    }

    // MARK: - Share

    /// Chooses the first app in the share bar.
    private static func shareFirst() {
        values["shared"] = nil
        press("s")
        press(viewer?.shareBar?.targets.first?.key ?? "")
    }

    private static func shareSteps() -> [(TimeInterval, () -> Void)] {
        [
            (0.2, {
                PhotoSharer.testRecorder = { target, file in
                    values["sharedWith"] = target.title
                    values["shared"] = file
                }
                press("s")
            }),
            (0.8, {
                let targets = viewer?.shareBar?.targets ?? []
                let photo = viewer?.current?.url
                let ways = targets.map { target -> String in
                    let way = target.service != nil ? "window here"
                        : photo.map(target.opens) == true ? "opens the photo"
                        : target.app != nil ? "copy, then ⌘V" : "share menu"
                    return "\(target.key.uppercased()) \(target.title) (\(way))"
                }
                check("S opens the share bar, each app has a letter of its own",
                      targets.count >= 2 && Set(targets.map(\.key)).count == targets.count, ways.joined(separator: ", "))
                snapshot("33-share-bar")
                press("s", isRepeat: true)
                check("S held down chooses nothing", viewer?.shareBar != nil && values["shared"] == nil, "")
                press("\u{1B}", keyCode: 53)
                check("Esc closes the share bar", viewer?.shareBar == nil && !(viewer?.isFullScreen ?? true), "")
                press("s")
                press("s")
                check("a second S closes it too (or chooses Signal, if it is installed)", viewer?.shareBar == nil, "")
                press("s")
                press("\u{F703}", keyCode: 124)
                check("→ closes it and shows the next photo", viewer?.shareBar == nil && viewer?.index == 1,
                      "index \(viewer?.index ?? -1)")
                press("\u{F702}", keyCode: 123)
            }),
            (1.2, { shareFirst() }),
            (1.5, {
                guard let viewer, let photo = viewer.current else { return }
                let file = values["shared"] as? URL
                check("its letter shares an identical copy, not the original itself",
                      file.map { $0 != photo.url && FileManager.default.contentsEqual(atPath: $0.path, andPath: photo.url.path) } ?? false,
                      "\(values["sharedWith"] ?? "-"): \(file?.lastPathComponent ?? "-")")
                if let file {
                    let board = NSPasteboard(name: NSPasteboard.Name("de.beiglboeck.fotoschau.selftest"))
                    ShareFile.put(file, on: board)
                    let pasted = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])?.first as? URL
                    let picture = board.data(forType: NSPasteboard.PasteboardType("public.jpeg"))
                    check("a copied photo can be pasted as a file and as a picture",
                          pasted?.path == file.path && picture == (try? Data(contentsOf: file)),
                          "\(pasted?.lastPathComponent ?? "-"), \(picture?.count ?? 0) bytes")
                    board.releaseGlobally()
                }
                let size = photo.ensurePixelSize()
                viewer.apply(edit: PhotoEdit(quarterTurns: 1, angle: 0, crop: CGRect(x: 0, y: 0, width: size.height / 2, height: size.width / 4)),
                             to: photo)
                shareFirst()
            }),
            (4.0, {
                guard let viewer, let photo = viewer.current, let edit = photo.edit else { return }
                let size = (values["shared"] as? URL).flatMap(ImagePipeline.pixelSize(of:)) ?? .zero
                check("a cropped and turned photo is shared as it looks",
                      abs(size.width - edit.crop.width) <= 2 && abs(size.height - edit.crop.height) <= 2,
                      "\(size), expected \(edit.crop.size)")
                viewer.apply(edit: nil, to: photo)
                // Photos from the iPhone are HEIC, which not every messenger takes.
                let heic = outDir.appendingPathComponent("share-test.heic")
                guard let image = ImagePipeline.decode(url: photo.url, maxPixel: 1200, preferEmbedded: false),
                      let destination = CGImageDestinationCreateWithURL(heic as CFURL, "public.heic" as CFString, 1, nil) else { return }
                CGImageDestinationAddImage(destination, image, nil)
                guard CGImageDestinationFinalize(destination) else { return }
                values["heicSize"] = NSStringFromSize(NSSize(width: image.width, height: image.height))
                ShareFile.make(of: Photo(url: heic)) { values["heic"] = try? $0.get() }
            }),
            (4.0, {
                let file = values["heic"] as? URL
                let size = file.flatMap(ImagePipeline.pixelSize(of:)) ?? .zero
                check("a HEIC photo goes out as a JPEG of the same size",
                      file?.pathExtension == "jpg" && NSStringFromSize(size) == values["heicSize"] as? String,
                      "\(file?.lastPathComponent ?? "-") \(size), expected \(values["heicSize"] ?? "-")")
                for case let file as URL in [values["heic"], values["shared"]].compactMap({ $0 }) {
                    try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
                }
            }),
        ]
    }

    // MARK: - Photos library and camera card (with stand-ins)

    private static func librarySteps() -> [(TimeInterval, () -> Void)] {
        [
            (0.2, {
                viewer?.putBackAll()
                let urls = viewer?.photos.map(\.url) ?? []
                let photos = urls.enumerated().map { Photo(url: $1, libraryID: "test-\($0)") }
                values["library"] = photos
                delegate?.showLibrary(photos, title: "Test Library")
            }),
            (1.0, {
                press("f")
                check("F makes a favorite", library.first?.isFavorite == true, "")
                snapshot("20-library-favorite")
                press("\u{7F}", keyCode: 51)
                check("⌫ in the library marks and goes on",
                      library.first?.isMarked == true && viewer?.index == 1 && DeletionMarks.shared.ids == ["test-0"],
                      "photo \((viewer?.index ?? -1) + 1), marks \(DeletionMarks.shared.ids)")
            }),
            (1.0, {
                snapshot("21-library-marked")
                press("z", keyCode: 6, modifiers: [.command])
                check("⌘Z takes the mark back", library.first?.isMarked == false && viewer?.index == 0
                      && DeletionMarks.shared.ids.isEmpty, "photo \((viewer?.index ?? -1) + 1)")
                press("k")
                check("K does nothing in the library", viewer?.cropEditor == nil, "")
                press("r")
                check("R does nothing in the library", viewer?.current?.edit == nil, "")
                press("\u{7F}", keyCode: 51)
                press("\u{7F}", keyCode: 51, modifiers: [.command])
                let files = library.filter { FileManager.default.fileExists(atPath: $0.url.path) }.count
                check("⌘⌫ deletes the marked photo from the list, no file is touched",
                      viewer?.photos.count == library.count - 1 && DeletionMarks.shared.ids.isEmpty && files == library.count,
                      "\(viewer?.photos.count ?? -1) of \(library.count) left, \(files) files")
            }),
            (0.5, { judgeChecks() }),
            (0.2, { cardActionChecks(); cardChecks() }),
        ]
    }

    private static var library: [Photo] { values["library"] as? [Photo] ?? [] }

    /// A blurred copy must be recognised, a slightly moved copy must count as similar, another photo must not.
    private static func judgeChecks() {
        let images = library.prefix(12).compactMap { photo in
            ImagePipeline.decode(url: photo.url, maxPixel: 512, preferEmbedded: false).map { (photo.name, $0) }
        }
        var sharpOK = 0, similarOK = 0
        var sharpText: [String] = [], similarText: [String] = []
        for (i, (name, image)) in images.enumerated() {
            let input = CIImage(cgImage: image)
            let soft = input.clampedToExtent().applyingGaussianBlur(sigma: 5).cropped(to: input.extent)
            guard let blurred = ImagePipeline.shared.ciContext.createCGImage(soft, from: input.extent),
                  let moved = image.cropping(to: CGRect(x: image.width / 25, y: image.height / 40,
                                                        width: image.width * 24 / 25, height: image.height * 39 / 40)),
                  let own = PhotoJudge.featurePrint(image), let near = PhotoJudge.featurePrint(moved),
                  let other = PhotoJudge.featurePrint(images[(i + 1) % images.count].1),
                  let toNear = PhotoJudge.distance(own, near), let toOther = PhotoJudge.distance(own, other) else {
                similarText.append("\(name): could not be judged")
                continue
            }
            let a = PhotoJudge.sharpness(image), b = PhotoJudge.sharpness(blurred)
            if a >= PhotoJudge.blurLimit && b < PhotoJudge.blurLimit { sharpOK += 1 }
            if toNear <= PhotoJudge.similarLimit && toOther > PhotoJudge.similarLimit { similarOK += 1 }
            sharpText.append(String(format: "%@ %.0f → %.0f", name, a, b))
            similarText.append(String(format: "%@ moved %.2f, next %.2f, document %@", name, toNear, toOther,
                                      PhotoJudge.isUtility(image) ? "yes" : "no"))
        }
        check("blurred copies are recognised", !images.isEmpty && sharpOK == images.count, sharpText.joined(separator: "; "))
        check("similar photos are recognised", !images.isEmpty && similarOK == images.count, similarText.joined(separator: "; "))
    }

    /// Stands in for the Photos library in the card test.
    private struct FolderDestination: PhotoDestination {
        let folder: URL
        /// Adding this file stores a damaged copy.
        var damaged: String?
        /// The library only points to the card.
        var pointsToCard = false

        func add(_ item: CardItem) throws -> String {
            var data = try Data(contentsOf: item.url)
            if item.name == damaged { data.removeLast() }
            try data.write(to: folder.appendingPathComponent(item.name))
            return item.name
        }
        func exists(_ id: String) -> Bool { FileManager.default.fileExists(atPath: folder.appendingPathComponent(id).path) }
        func find(_ item: CardItem) -> String? { exists(item.name) ? item.name : nil }
        func storedHash(_ id: String) -> String? { try? CardImporter.hash(of: folder.appendingPathComponent(id)) }
        func hasOwnFile(_ id: String, apartFrom file: URL) -> Bool { !pointsToCard }
    }

    /// One second of video that gets brighter, as a real MP4.
    private static func makeVideo(at url: URL) throws {
        let failed = CocoaError(.fileWriteUnknown)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 320, AVVideoHeightKey: 240,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 240,
        ])
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? failed }
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<25 {
            var tries = 0
            while !input.isReadyForMoreMediaData {
                tries += 1
                guard tries < 1000 else { throw failed }
                Thread.sleep(forTimeInterval: 0.005)
            }
            var made: CVPixelBuffer?
            guard let pool = adaptor.pixelBufferPool,
                  CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let buffer = made else { throw failed }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let base = CVPixelBufferGetBaseAddress(buffer) {
                memset(base, Int32(frame * 10), CVPixelBufferGetBytesPerRow(buffer) * 240)
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(frame), timescale: 25)) else {
                throw writer.error ?? failed
            }
        }
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(value: 25, timescale: 25))
        let finished = DispatchSemaphore(value: 0)
        writer.finishWriting { finished.signal() }
        guard finished.wait(timeout: .now() + 20) == .success, writer.status == .completed else { throw writer.error ?? failed }
    }

    /// Without asking only Mathias' own camera on the USB cable.
    private static func cardActionChecks() {
        // Settings of its own: a test that breaks off must not leave a made-up camera behind as Mathias' own.
        let name = "de.beiglboeck.fotoschau.selftest"
        guard let settings = UserDefaults(suiteName: name) else { return check("settings for the camera test", false, "") }
        settings.removePersistentDomain(forName: name)
        CardAction.settings = settings
        defer {
            CardAction.settings = .standard
            settings.removePersistentDomain(forName: name)
        }
        let own = USBDevice(name: "ILCE-7CM2", serial: "A1"), same = USBDevice(name: "ILCE-7CM2", serial: "B2")
        let stick = USBDevice(name: "Flash Disk", serial: "C3")
        check("a USB stick is never imported without asking", CardAction.deletesUnasked(stick) == nil, "")
        check("the card of the own Sony A7C II is imported and emptied without asking",
              CardAction.deletesUnasked(own) == true, "\(CardAction.current)")
        check("another Sony A7C II, a stick and a card in the Mac's slot: ask",
              CardAction.deletesUnasked(same) == nil && CardAction.deletesUnasked(stick) == nil && CardAction.deletesUnasked(nil) == nil
              && USBDevice(volume: URL(fileURLWithPath: "/")) == nil, "")
        CardAction.current = .importOnly
        check("“Import Without Asking” deletes nothing, and only the own camera is not asked about",
              CardAction.deletesUnasked(own) == false && CardAction.deletesUnasked(same) == nil && CardAction.deletesUnasked(nil) == nil, "")
        CardAction.current = .ask
        check("“Ask What to Do” asks also about the own camera", CardAction.deletesUnasked(own) == nil, "")
    }

    /// The card import on a made-up card. What must never happen: something leaves the card without a
    /// complete copy in the library.
    private static func cardChecks() {
        let manager = FileManager.default
        let samples = library.prefix(3).map(\.url)
        guard samples.count >= 2 else { return }
        let root = outDir.appendingPathComponent("card-test-\(UUID().uuidString)", isDirectory: true)
        let card = CameraCard(root: root)
        let shots = root.appendingPathComponent("DCIM/100MSDCF", isDirectory: true)
        let sony = root.appendingPathComponent("PRIVATE/M4ROOT", isDirectory: true)
        let film = root.appendingPathComponent("film.mp4"), clip = "C0001.MP4"
        var round = 0
        /// All photos and the video on the card again, and an empty library.
        func fresh() throws -> (URL, ImportHistory) {
            round += 1
            for folder in [shots, sony] where manager.fileExists(atPath: folder.path) { try manager.removeItem(at: folder) }
            for folder in [shots] + ["CLIP", "SUB", "THMBNL"].map({ sony.appendingPathComponent($0, isDirectory: true) }) {
                try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            }
            for sample in samples { try manager.copyItem(at: sample, to: shots.appendingPathComponent(sample.lastPathComponent)) }
            try Data("junk".utf8).write(to: shots.appendingPathComponent("._" + samples[0].lastPathComponent))
            try manager.copyItem(at: film, to: sony.appendingPathComponent("CLIP/" + clip))
            try manager.copyItem(at: film, to: sony.appendingPathComponent("SUB/C0001S03.MP4"))
            try Data("thumbnail".utf8).write(to: sony.appendingPathComponent("THMBNL/C0001T01.JPG"))
            for name in ["C0001M01.XML", "C0002M01.XML"] {
                try Data("<NonRealTimeMeta><Duration value=\"25\"/><CreationDate value=\"2026-12-24T19:03:05+01:00\"/></NonRealTimeMeta>".utf8)
                    .write(to: sony.appendingPathComponent("CLIP/" + name))
            }
            let folder = root.appendingPathComponent("library-\(round)", isDirectory: true)
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            return (folder, ImportHistory(fileURL: root.appendingPathComponent("imported-\(round).txt")))
        }
        /// Photos and videos that are still on the card.
        func left() -> [String] { ((try? card.items()) ?? []).map(\.name) }
        /// Everything in the camera's video folders.
        func sonyFiles() -> [String] {
            ((try? manager.subpathsOfDirectory(atPath: sony.path)) ?? []).filter { $0.contains("/") }.sorted()
        }
        func run(_ destination: FolderDestination, _ history: ImportHistory, delete: Bool) throws -> CardImporter.Report {
            CardImporter().run(try card.items(), to: destination, history: history, delete: delete) { _, _, _ in }
        }
        let first = samples[0].lastPathComponent, all = samples.count + 1
        let moment = Date(timeIntervalSince1970: 1_798_135_385)        // 24.12.2026 18:03:05 UTC
        do {
            try manager.createDirectory(at: root, withIntermediateDirectories: true)
            try makeVideo(at: film)
            var (folder, history) = try fresh()
            let items = try card.items()
            check("the card is recognised: photos and the video, not its small proxy copy",
                  CameraCard.isCard(root) && items.count == all && items.last?.name == clip
                  && items.filter(\.isVideo).count == 1, items.map(\.name).joined(separator: ", "))
            let info = CaptureInfo.video(film)
            check("length of the video", info?.isPlayable == true && abs((info?.duration ?? 0) - 1) < 0.1,
                  "\(info?.duration ?? -1) s, playable \(info?.isPlayable ?? false)")
            let exif = [kCGImagePropertyExifDictionary as String: [kCGImagePropertyExifDateTimeOriginal as String: "2026:12:24 18:03:05"]]
            let shot = CaptureInfo.date(ofPhoto: exif), filmed = CaptureInfo.date(ofVideo: items[all - 1].url)
            check("the capture times are read", shot == moment && filmed == moment,
                  "\(shot?.description ?? "none"), video \(filmed?.description ?? "none")")
            check("the same moment in another time zone is recognised",
                  CaptureInfo.sameMoment(moment, moment.addingTimeInterval(3600.5))
                  && !CaptureInfo.sameMoment(moment, moment.addingTimeInterval(3607)), "")

            let question = CardImportController.question(items, card: "Untitled", keepsFiles: nil).alert
            snapshot(question, "30-card-question")
            check("the question about the card has no default button",
                  question.buttons.map(\.title) == ["Import and Delete from Card", "Import Only", "Cancel"]
                  && question.buttons[0].keyEquivalent.isEmpty && question.buttons[1].keyEquivalent.isEmpty,
                  question.messageText + " " + question.informativeText)
            let disk = CardImportController.question(items, card: "Backup", keepsFiles: card.keepsFiles).alert
            snapshot(disk, "31-disk-question")
            check("a disk with camera folders (a backup): nothing can be deleted from it",
                  disk.buttons.map(\.title) == ["Import Only", "Cancel"], disk.informativeText)

            var done = CardImporter.Report()
            done.photos = ["1", "2"]
            done.videos = 1
            done.deleted = 3
            let result = CardImportController.result(done, deletes: true, automatic: true, isEjected: true)
            snapshot(result, "32-result")
            check("the result when the card was emptied and ejected", result.buttons.map(\.title) == ["OK", "Show Photos"],
                  result.messageText + " " + result.informativeText)
            done.problems = ["C0001.MP4: test"]
            let half = CardImportController.result(done, deletes: true, automatic: true, isEjected: false)
            check("the result when something stayed on the card",
                  half.buttons.map(\.title) == ["Eject Card", "Eject and Show Photos", "Leave Card In"], half.informativeText)

            var report = try run(FolderDestination(folder: folder), history, delete: false)
            check("import only leaves the card alone", report.photos.count == samples.count && report.videos == 1
                  && report.deleted == 0 && report.problems.isEmpty && left().count == all && sonyFiles().count == 5,
                  "\(report.photos.count) photos, \(report.videos) video, \(left().count) still on the card, \(report.problems)")
            // Progress comes once for each file, and again for every part that is read.
            var calls = 0
            report = CardImporter().run(items, to: FolderDestination(folder: folder), history: history, delete: false) { _, _, _ in
                calls += 1
            }
            check("the next “Import Only” reads nothing again", report.already == all && calls == all,
                  "\(report.already) already there, \(calls) progress calls")
            let old = root.appendingPathComponent("imported-old.txt"), hash = try CardImporter.hash(of: film)
            try Data("\(hash) \(clip)\n".utf8).write(to: old)
            let known = ImportHistory(fileURL: old), isNewKey = known[items[all - 1].key] == nil
            report = CardImporter().run([items[all - 1]], to: FolderDestination(folder: folder), history: known, delete: false) { _, _, _ in }
            check("a video with another date is recognised by its content, and then by its name",
                  report.already == 1 && isNewKey && known[items[all - 1].key] == clip, "")

            history = ImportHistory(fileURL: root.appendingPathComponent("imported-\(round).txt"))
            try Data("x".utf8).write(to: folder.appendingPathComponent(first))
            report = try run(FolderDestination(folder: folder), history, delete: true)
            check("nothing is imported twice, and a photo with a broken copy stays on the card",
                  report.photos.isEmpty && report.videos == 0 && report.deleted == all - 1
                  && report.problems.count == 1 && left() == [first],
                  "\(report.deleted) deleted, left: \(left()), \(report.problems)")

            try manager.removeItem(at: folder.appendingPathComponent(first))
            report = try run(FolderDestination(folder: folder), history, delete: true)
            check("a photo deleted from the library is neither imported again nor deleted from the card",
                  report.removedInLibrary == 1 && report.photos.isEmpty && left() == [first], "left: \(left())")

            (folder, history) = try fresh()
            report = try run(FolderDestination(folder: folder, damaged: first), history, delete: true)
            check("import and delete: only complete copies leave the card",
                  report.photos.count == samples.count - 1 && report.videos == 1 && report.deleted == all - 1
                  && report.problems.count == 1 && left() == [first], "\(report.deleted) deleted, left: \(left())")
            let copies = samples.dropFirst().map { ($0, $0.lastPathComponent) } + [(film, clip)]
            check("the copies are identical, also the video", copies.allSatisfy {
                manager.contentsEqual(atPath: $0.0.path, andPath: folder.appendingPathComponent($0.1).path)
            }, "")
            check("the video's small extra files leave the card with it, nothing else does",
                  sonyFiles() == ["CLIP/C0002M01.XML"], sonyFiles().joined(separator: ", "))
            report = try run(FolderDestination(folder: folder), history, delete: true)
            check("the next try replaces the broken copy and then deletes the photo from the card",
                  report.photos.count == 1 && report.deleted == 1 && left().isEmpty, "\(report.problems)")

            (folder, history) = try fresh()
            report = try run(FolderDestination(folder: folder, damaged: clip), history, delete: true)
            check("a video with a broken copy stays on the card with its extra files",
                  report.videos == 0 && report.deleted == samples.count && report.problems.count == 1
                  && left() == [clip] && sonyFiles().count == 5, "left: \(left()), \(sonyFiles().count) files, \(report.problems)")

            (folder, history) = try fresh()
            for (file, name) in samples.map({ ($0, $0.lastPathComponent) }) + [(film, clip)] {
                try manager.copyItem(at: file, to: folder.appendingPathComponent(name))
            }
            report = try run(FolderDestination(folder: folder, pointsToCard: true), history, delete: true)
            check("a library that only points to the card keeps everything there",
                  report.deleted == 0 && report.problems.count == all && left().count == all, "\(report.problems.count) problems")
            report = try run(FolderDestination(folder: folder), history, delete: true)
            check("what was imported earlier by other means is recognised, compared and deleted from the card",
                  report.photos.isEmpty && report.videos == 0 && report.already == all && report.deleted == all && left().isEmpty,
                  "\(report.already) already there, \(report.deleted) deleted")

            (folder, history) = try fresh()
            let importer = CardImporter()
            report = importer.run(try card.items(), to: FolderDestination(folder: folder), history: history, delete: true) { number, _, _ in
                if number == 1 { importer.cancel() }
            }
            check("Stop stops: the rest stays on the card", report.stopped && report.deleted == 1 && left().count == all - 1,
                  "\(report.deleted) deleted, \(left().count) left")
        } catch {
            check("card test runs", false, error.localizedDescription)
        }
        try? manager.removeItem(at: root)
    }

    private static func finish() {
        viewer?.putBackAll()
        let left = ((try? FileManager.default.contentsOfDirectory(atPath: testTrash.path)) ?? []).filter { !$0.hasPrefix(".") }
        check("every test photo is back in its folder", left.isEmpty, left.joined(separator: ", "))
        let report: [String: Any] = [
            "failures": failures,
            "checks": entries,
            "screen": NSScreen.main.map { "\($0.frame.size) @\($0.backingScaleFactor)x" } ?? "?",
            "previewMaxPixel": ImagePipeline.shared.previewMaxPixel,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: outDir.appendingPathComponent("report.json"))
        }
        print("SELFTEST DONE: \(entries.count) checks, \(failures) failed. Report: \(outDir.path)/report.json")
        _ = viewer?.window?.setFrameAutosaveName("")
        if let savedSettings {
            UserDefaults.standard.setPersistentDomain(savedSettings, forName: settingsDomain)
        } else {
            UserDefaults.standard.removePersistentDomain(forName: settingsDomain)
        }
        UserDefaults.standard.synchronize()
        NSApp.terminate(nil)
    }
}

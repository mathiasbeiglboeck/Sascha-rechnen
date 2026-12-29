import ImageIO
import Photos
import UIKit
import UniformTypeIdentifiers

/// Started with `-selftest` (simulator, after the photos in TestPhotos/ were added with `simctl addmedia`).
/// Uses its own deletion marks, and deleting only pretends (with `-selftest-realdelete` iOS would ask).
/// Writes Documents/selftest/log.txt (PASS/FAIL per check, at the end "DONE pass=N fail=M") and screenshots.
final class SelfTest {
    static var isRequested: Bool { ProcessInfo.processInfo.arguments.contains("-selftest") }
    private static var realDelete: Bool { ProcessInfo.processInfo.arguments.contains("-selftest-realdelete") }
    private static var current: SelfTest?
    private static let marksFile = SupportFolder.file("selftest-marks.json")

    /// Before the library is loaded.
    static func prepare() {
        try? FileManager.default.removeItem(at: marksFile)
        DeletionMarks.shared.useFile(marksFile)
        PhotoStore.shared.pretendDeletes = !realDelete
        UserDefaults.standard.set(ExifMode.short.rawValue, forKey: "exifMode")
        UserDefaults.standard.removeObject(forKey: "lastAssetID")
    }

    static func run(viewer: ViewerController) {
        let test = SelfTest(viewer: viewer)
        current = test
        test.start()
    }

    /// The short EXIF line each test photo must show (TestPhotos/expected.txt).
    private static let expected: [Int: String] = [
        1: "f/2.8 · 1/250 s · ISO 100 · 35 mm · WB Auto",
        2: "f/8.0 · 1/1000 s · ISO 200 · 24 mm · WB Manual (Daylight)",
        3: "f/11 · 2 s · ISO 6400 · 70 mm · WB Auto",
        4: "f/1.8 · 1/60 s · ISO 800 · 50 mm · WB Auto",
        5: "f/4.0 · 1/125 s · ISO 400 · 200 mm · WB Auto (Cloudy)",
        6: "No exposure data",
    ]

    private let viewer: ViewerController
    /// Kept: while the overview covers the viewer, the viewer has no window.
    private weak var window: UIWindow?
    private let folder: URL
    private var pass = 0
    private var fail = 0
    private var shots = 0
    private var finished = false
    private var ids: [Int: String] = [:]

    private init(viewer: ViewerController) {
        self.viewer = viewer
        folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("selftest", isDirectory: true)
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    // MARK: - Running

    private typealias Step = (@escaping () -> Void) -> Void

    private func start() {
        window = viewer.view.window
        log(BuildInfo.text)
        let size = viewer.view.bounds.size
        log("\(UIDevice.current.model) iOS \(UIDevice.current.systemVersion), \(Int(size.width))×\(Int(size.height)) pt, "
            + "\(PhotoStore.shared.count) photos, pretend deletes: \(PhotoStore.shared.pretendDeletes)")
        let steps: [Step] = [findPhotos, exifLines, marking, gridAndDelete, panelAndFavorite, sharing, turning,
                             cardRules, importPath]
        after(300) { [self] in
            if !finished {
                log("FAIL timeout: the self-test did not finish within 5 minutes")
                fail += 1
                finish()
            }
        }
        run(steps[...])
    }

    private func run(_ steps: ArraySlice<Step>) {
        guard !finished else { return }
        guard let step = steps.first else {
            finish()
            return
        }
        step { [self] in after(0.3) { self.run(steps.dropFirst()) } }
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        log("DONE pass=\(pass) fail=\(fail)")
    }

    // MARK: - Steps

    private func findPhotos(_ next: @escaping () -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            var found: [Int: String] = [:]
            var unnamed: [PHAsset] = []
            PhotoStore.fetchAll().enumerateObjects { asset, _, _ in
                let name = ImportLibrary.original(of: asset)?.originalFilename ?? ""
                if let n = Self.testNumber(name) {
                    if found[n] == nil { found[n] = asset.localIdentifier }
                } else {
                    unnamed.append(asset)
                }
            }
            // simctl may have renamed them: then the number is in the EXIF image description.
            if found.count < 6 {
                for asset in unnamed.suffix(60) {
                    if let n = Self.descriptionNumber(of: asset), found[n] == nil { found[n] = asset.localIdentifier }
                }
            }
            DispatchQueue.main.async {
                self.ids = found
                self.check(found.count == 6, "the six test photos are in the library",
                           "found \(found.keys.sorted()) among \(PhotoStore.shared.count)")
                next()
            }
        }
    }

    private func exifLines(_ next: @escaping () -> Void) {
        func one(_ numbers: ArraySlice<Int>) {
            guard let n = numbers.first else {
                next()
                return
            }
            guard let id = ids[n], let want = Self.expected[n] else {
                one(numbers.dropFirst())
                return
            }
            viewer.show(assetID: id)
            poll(10, until: { Self.normalized(self.viewer.exifLineText) == want }) { ok in
                self.check(ok, "EXIF line of test photo \(n)",
                           "shows “\(self.viewer.exifLineText)”, expected “\(want)”")
                if n == 1 {
                    self.after(1.0) {
                        self.snapshot("viewer")
                        one(numbers.dropFirst())
                    }
                } else {
                    one(numbers.dropFirst())
                }
            }
        }
        one(Array(1...6)[...])
    }

    private func marking(_ next: @escaping () -> Void) {
        let marks = DeletionMarks.shared
        guard let id2 = ids[2], let index2 = PhotoStore.shared.index(of: id2) else {
            check(false, "marking: test photo 2 missing")
            next()
            return
        }
        marks.removeAll()
        viewer.show(assetID: id2)
        viewer.toggleMark()
        check(marks.contains(id2), "the trash button marks the photo, without a question")
        let nextIndex = min(index2 + 1, PhotoStore.shared.count - 1)
        poll(2, until: { self.viewer.currentIndex == nextIndex }) { ok in
            self.check(ok, "after marking, the next photo comes",
                       "at \(self.viewer.currentIndex), expected \(nextIndex)")
            self.check(self.viewer.deleteButtonText == "Delete 1", "top right: “Delete 1”",
                       "“\(self.viewer.deleteButtonText)”")
            self.after(1.0) {
                self.snapshot("marked-next")
                self.viewer.show(assetID: id2)
                self.viewer.toggleMark()
                self.check(!marks.contains(id2) && self.viewer.currentAssetID == id2,
                           "the trash button on a marked photo takes the mark away and stays")
                self.check(self.viewer.deleteButtonText.isEmpty, "no “Delete” button without marks",
                           "“\(self.viewer.deleteButtonText)”")
                for n in [3, 4, 5] {
                    if let id = self.ids[n] {
                        self.viewer.show(assetID: id)
                        self.viewer.toggleMark()
                    }
                }
                self.check(marks.count == 3 && self.viewer.deleteButtonText == "Delete 3", "three marked: “Delete 3”",
                           "\(marks.count) marked, “\(self.viewer.deleteButtonText)”")
                self.viewer.undoLastMark()
                self.check(marks.count == 2 && self.ids[5].map { !marks.contains($0) } == true,
                           "⌘Z takes back the last mark")
                if let id5 = self.ids[5] {
                    self.viewer.show(assetID: id5)
                    self.viewer.toggleMark()
                }
                let saved = (try? JSONDecoder().decode([String].self, from: Data(contentsOf: Self.marksFile))) ?? []
                self.check(Set(saved) == marks.ids && saved.count == 3, "the marks are kept for the next launch",
                           "\(saved.count) saved")
                next()
            }
        }
    }

    private func gridAndDelete(_ next: @escaping () -> Void) {
        let marks = DeletionMarks.shared
        let grid = viewer.openGrid(tab: .marked)
        poll(4, until: { grid.view.window != nil && grid.itemCount == marks.count }) { ok in
            self.check(ok, "the overview “Marked” shows the marked photos", "\(grid.itemCount) of \(marks.count)")
            self.after(1.2) {
                self.snapshot("grid-marked")
                let before = marks.count
                grid.select(itemAt: 0)
                self.check(marks.count == before - 1, "a tap in “Marked” keeps the photo (takes the mark away)")
                grid.select(itemAt: 0)
                self.check(marks.count == before, "a second tap marks it again")
                grid.showTab(.all)
                self.after(1.2) {
                    self.snapshot("grid-all")
                    grid.dismiss(animated: false) {
                        let count = marks.count
                        self.viewer.deleteMarked(presenter: nil) { result in
                            switch result {
                            case .success(let n):
                                self.check(n == count, "“Delete \(count)” deletes all marked photos in one go", "\(n)")
                            case .failure(let error):
                                self.check(false, "delete the marked photos", error.localizedDescription)
                            }
                            self.check(marks.count == 0 && self.viewer.deleteButtonText.isEmpty,
                                       "no marks left after deleting")
                            self.check(self.viewer.toastText.contains("Recently Deleted"),
                                       "the message mentions “Recently Deleted”", self.viewer.toastText)
                            self.after(0.6) {
                                self.snapshot("deleted")
                                next()
                            }
                        }
                    }
                }
            }
        }
    }

    private func panelAndFavorite(_ next: @escaping () -> Void) {
        guard let id1 = ids[1] else {
            next()
            return
        }
        viewer.show(assetID: id1)
        viewer.setExifMode(.full)
        after(1.2) {
            self.snapshot("exif-all")
            self.viewer.setExifMode(.short)
            let favorite = { PHAsset.fetchAssets(withLocalIdentifiers: [id1], options: nil).firstObject?.isFavorite }
            let before = favorite() ?? false
            self.viewer.toggleFavorite { error in
                self.check(error == nil, "the heart sets a favorite", error?.localizedDescription ?? "")
                self.poll(5, until: { favorite() == !before }) { ok in
                    self.check(ok, "the library has the favorite")
                    self.after(0.6) {
                        self.snapshot("favorite")
                        self.viewer.toggleFavorite { _ in
                            self.poll(5, until: { favorite() == before }) { ok in
                                self.check(ok, "the favorite is taken back")
                                self.viewer.setChromeHidden(true)
                                self.after(0.8) {
                                    self.snapshot("photo-only")
                                    self.viewer.setChromeHidden(false)
                                    next()
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// The share button: the iOS share sheet with the photo's own file (the same bytes as in the library).
    private func sharing(_ next: @escaping () -> Void) {
        guard let id1 = ids[1], let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id1], options: nil).firstObject,
              let resource = ImportLibrary.original(of: asset) else {
            check(false, "share: test photo 1 missing")
            next()
            return
        }
        viewer.show(assetID: id1)
        let frames = viewer.bottomControlFrames
        let bounds = viewer.view.bounds
        var problems: [String] = []
        for (i, a) in frames.enumerated() {
            if !bounds.contains(a.frame) { problems.append("\(a.name) not fully on the screen") }
            for b in frames[(i + 1)...] where a.frame.insetBy(dx: 1, dy: 1).intersects(b.frame.insetBy(dx: 1, dy: 1)) {
                problems.append("\(a.name) overlaps \(b.name)")
            }
        }
        check(frames.contains { $0.name == "share button" } && problems.isEmpty,
              "the share button sits next to the others, nothing overlaps", problems.joined(separator: ", "))
        let sheet = { self.viewer.presentedViewController as? UIActivityViewController }
        viewer.share()
        poll(15, until: { sheet() != nil }) { ok in
            self.check(ok, "the share button opens the iOS share sheet")
            guard ok, let url = self.viewer.lastShareURL else {
                next()
                return
            }
            self.check(sheet()?.excludedActivityTypes?.contains(.saveToCameraRoll) == true,
                       "no “Save Image” in it (the photo is in the library already)")
            self.check(url.lastPathComponent == resource.originalFilename, "the shared file has the photo's own name",
                       "“\(url.lastPathComponent)”, in the library “\(resource.originalFilename)”")
            self.check(UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true,
                       "it goes out as a photo (WhatsApp, Signal and Telegram take photos)", url.pathExtension)
            DispatchQueue.global(qos: .userInitiated).async {
                let shared = try? Hashing.sha256(fileAt: url)
                let original = Self.sha256(of: resource)
                DispatchQueue.main.async {
                    self.check(shared != nil && shared == original,
                               "the shared file is the photo itself, byte for byte (with all EXIF data)",
                               "shared \(shared?.prefix(12) ?? "unreadable") · library \(original?.prefix(12) ?? "unreadable")")
                    self.after(2.0) {
                        // The sheet itself runs outside the app: build.sh takes this picture from the simulator.
                        self.log("SHOT share-sheet")
                        self.snapshot("share-sheet")
                        self.after(3.5) {
                            self.closeSheet {
                                self.viewer.share()
                                self.poll(15, until: { sheet() != nil }) { ok in
                                    let second = self.viewer.lastShareURL
                                    self.check(ok && second != url && !FileManager.default.fileExists(atPath: url.path),
                                               "sharing again replaces the earlier copy")
                                    self.after(1.0) { self.closeSheet(next) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func closeSheet(_ then: @escaping () -> Void) {
        guard let presented = viewer.presentedViewController else {
            then()
            return
        }
        presented.dismiss(animated: false) { self.after(0.5, then) }
    }

    private func turning(_ next: @escaping () -> Void) {
        guard let scene = viewer.view.window?.windowScene, let id4 = ids[4] else {
            next()
            return
        }
        viewer.show(assetID: id4)
        let portrait = viewer.view.bounds.height > viewer.view.bounds.width
        let isPortrait = { self.viewer.view.bounds.height > self.viewer.view.bounds.width }
        let turn = { (mask: UIInterfaceOrientationMask) in
            scene.requestGeometryUpdate(UIWindowScene.GeometryPreferences.iOS(interfaceOrientations: mask)) { error in
                self.log("turning: \(error.localizedDescription)")
            }
        }
        turn(portrait ? .landscapeRight : .portrait)
        poll(4, until: { isPortrait() != portrait }) { ok in
            guard ok else {
                self.log("SKIP turning: the simulator did not turn")
                next()
                return
            }
            self.after(1.2) {
                self.check(self.viewer.currentAssetID == id4, "turned: still the same photo")
                self.snapshot(portrait ? "landscape" : "portrait")
                turn(portrait ? .portrait : .landscapeRight)
                self.poll(4, until: { isPortrait() == portrait }) { _ in
                    self.after(1.2) {
                        self.check(self.viewer.currentAssetID == id4, "turned back: still the same photo")
                        next()
                    }
                }
            }
        }
    }

    private func cardRules(_ next: @escaping () -> Void) {
        typealias R = CardRules
        check(R.kind(path: ["DCIM", "100MSDCF", "DSC00001.JPG"], uti: "public.jpeg", standard: true) == .photo,
              "card: a photo in DCIM counts")
        check(R.kind(path: ["PRIVATE", "M4ROOT", "CLIP", "C0001.MP4"], uti: "public.mpeg-4", standard: true) == .video,
              "card: a Sony video counts")
        check(R.kind(path: ["PRIVATE", "M4ROOT", "THMBNL", "C0001T01.JPG"], uti: "public.jpeg", standard: true) == nil,
              "card: Sony thumbnails are left out")
        check(R.kind(path: ["PRIVATE", "M4ROOT", "SUB", "C0001S03.MP4"], uti: "public.mpeg-4", standard: true) == nil,
              "card: Sony proxy videos are left out")
        check(R.kind(path: ["DCIM", "100MSDCF", "._DSC00001.JPG"], uti: "public.jpeg", standard: true) == nil,
              "card: hidden files are left out")
        check(R.kind(path: ["PRIVATE", "M4ROOT", "CLIP", "C0001M01.XML"], uti: "public.xml", standard: true) == nil,
              "card: XML is no photo")
        check(R.kind(path: ["MISC", "a.jpg"], uti: nil, standard: true) == nil,
              "card with DCIM: other folders are left out")
        check(R.kind(path: ["Pictures", "a.jpg"], uti: nil, standard: false) == .photo,
              "card without DCIM: every photo counts")
        let companions = R.companions(of: ["PRIVATE", "M4ROOT", "CLIP", "C0001.MP4"]).map { $0.joined(separator: "/") }
        check(companions == ["PRIVATE/M4ROOT/CLIP/C0001M01.XML", "PRIVATE/M4ROOT/THMBNL/C0001T01.JPG",
                             "PRIVATE/M4ROOT/SUB/C0001S03.MP4"],
              "card: a Sony video takes its XML, thumbnail and proxy along", companions.joined(separator: ", "))
        check(R.companions(of: ["DCIM", "100MSDCF", "DSC00001.JPG"]).isEmpty, "card: a photo goes alone")
        let date = R.sonyCreationDate(xml: #"<Meta><CreationDate value="2026-08-10T09:15:00+02:00"/></Meta>"#)
        check(date == ISO8601DateFormatter().date(from: "2026-08-10T07:15:00Z"), "card: the time of a Sony video")
        let t = Date(timeIntervalSince1970: 1_786_000_000)
        check(R.sameMoment(t, t.addingTimeInterval(3600)) && R.sameMoment(t, t.addingTimeInterval(-5399)),
              "the same moment in another time zone")
        check(!R.sameMoment(t, t.addingTimeInterval(30)), "half a minute apart is another moment")
        check(R.key(name: "DSC00001.JPG", size: 100, modified: t)
              == R.key(name: "dsc00001.jpg", size: 100, modified: t.addingTimeInterval(7200)),
              "the quick key leaves out whole hours")
        check(R.key(name: "DSC00001.JPG", size: 100, modified: t) != R.key(name: "DSC00001.JPG", size: 101, modified: t),
              "the quick key depends on the size")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("selftest-history-\(UUID().uuidString)")
        ImportHistory(fileURL: url).remember(key: "key1", hash: "hash1", id: "id1")
        let again = ImportHistory(fileURL: url)
        check(again["key1"] == "id1" && again["hash1"] == "id1", "the import history is kept")
        try? FileManager.default.removeItem(at: url)
        next()
    }

    /// The way into the library that the card import takes: copy, add, read back, compare.
    private func importPath(_ next: @escaping () -> Void) {
        guard let id1 = ids[1], let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id1], options: nil).firstObject,
              let resource = ImportLibrary.original(of: asset) else {
            check(false, "import: test photo 1 missing")
            next()
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("selftest-\(UUID().uuidString)")
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let name = "fotoschau-importtest-\(UUID().uuidString.prefix(8)).jpg"
            let copy = folder.appendingPathComponent(name)
            let written = Box<Error?>(nil)
            let done = DispatchSemaphore(value: 0)
            PHAssetResourceManager.default().writeData(for: resource, toFile: copy, options: nil) { error in
                written.value = error
                done.signal()
            }
            var outcome = (ok: false, detail: "")
            if done.wait(timeout: .now() + 30) == .timedOut {
                outcome.detail = "the test photo could not be copied"
            } else if let error = written.value {
                outcome.detail = error.localizedDescription
            } else {
                do {
                    let hash = try Hashing.sha256(fileAt: copy)
                    let id = try ImportLibrary.add(copy: copy, name: name, isVideo: false, taken: nil)
                    let stored = ImportLibrary.storedHash(id)
                    outcome = (stored == hash, "file \(hash.prefix(12)) · library \(stored?.prefix(12) ?? "unreadable")")
                } catch {
                    outcome.detail = error.localizedDescription
                }
            }
            try? FileManager.default.removeItem(at: folder)
            DispatchQueue.main.async {
                self.check(outcome.ok, "import: the copy in the library is identical (read back, SHA-256)", outcome.detail)
                next()
            }
        }
    }

    // MARK: - Helpers

    private func check(_ ok: Bool, _ what: String, _ detail: @autoclosure () -> String = "") {
        if ok {
            pass += 1
            log("PASS \(what)")
        } else {
            fail += 1
            let text = detail()
            log("FAIL \(what)" + (text.isEmpty ? "" : ": \(text)"))
        }
    }

    private func log(_ text: String) {
        Log.line("selftest: " + text)
        let url = folder.appendingPathComponent("log.txt")
        let line = Data((text + "\n").utf8)
        if let handle = try? FileHandle(forWritingTo: url) {
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: line)
            try? handle.close()
        } else {
            try? line.write(to: url)
        }
    }

    private func snapshot(_ name: String) {
        guard let window = window ?? viewer.view.window else { return }
        shots += 1
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        try? image.pngData()?.write(to: folder.appendingPathComponent(String(format: "%02d-%@.png", shots, name)))
    }

    private func after(_ seconds: Double, _ work: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    /// Looks every tenth of a second until `condition` holds or the time is up.
    private func poll(_ seconds: Double, until condition: @escaping () -> Bool, then work: @escaping (Bool) -> Void) {
        let end = Date().addingTimeInterval(seconds)
        func look() {
            if condition() {
                work(true)
            } else if Date() > end {
                work(false)
            } else {
                after(0.1, look)
            }
        }
        look()
    }

    static func normalized(_ line: String) -> String {
        line.components(separatedBy: "·").map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: " · ")
    }

    /// fotoschau-test-3.jpg → 3
    static func testNumber(_ name: String) -> Int? {
        let lower = name.lowercased()
        guard lower.hasPrefix("fotoschau-test-") else { return nil }
        return Int(lower.dropFirst("fotoschau-test-".count).prefix { $0.isNumber })
    }

    /// SHA-256 of a file in the library (blocking).
    private static func sha256(of resource: PHAssetResource) -> String? {
        let hash = HashBox()
        let failed = Box(false)
        let done = DispatchSemaphore(value: 0)
        PHAssetResourceManager.default().requestData(for: resource, options: nil, dataReceivedHandler: { chunk in
            hash.update(chunk)
        }, completionHandler: { error in
            failed.value = error != nil
            done.signal()
        })
        guard done.wait(timeout: .now() + 30) == .success, !failed.value else { return nil }
        return hash.finish()
    }

    /// The number in the image description "fotoschau-test-N" (blocking).
    private static func descriptionNumber(of asset: PHAsset) -> Int? {
        guard let resource = ImportLibrary.original(of: asset) else { return nil }
        let data = Box(Data())
        let done = DispatchSemaphore(value: 0)
        PHAssetResourceManager.default().requestData(for: resource, options: nil, dataReceivedHandler: { chunk in
            data.value.append(chunk)
        }, completionHandler: { _ in done.signal() })
        guard done.wait(timeout: .now() + 10) == .success,
              let source = CGImageSourceCreateWithData(data.value as CFData, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              let tiff = props[kCGImagePropertyTIFFDictionary as String] as? [String: Any],
              let text = tiff[kCGImagePropertyTIFFImageDescription as String] as? String else { return nil }
        return testNumber(text)
    }
}

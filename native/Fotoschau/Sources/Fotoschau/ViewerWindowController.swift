import AppKit

/// The viewer window: thumbnails on the left, the photo on the right.
/// ⌘F (or the green button) switches to full screen with the photo alone, Esc goes back.
final class ViewerWindowController: NSWindowController, NSWindowDelegate {
    private let splitController = NSSplitViewController()
    let sidebar = ThumbnailSidebarController()
    let stage = StageViewController()
    private var sidebarItem: NSSplitViewItem!
    private var keyMonitor: Any?
    private let pipeline = ImagePipeline.shared

    private(set) var photos: [Photo] = []
    private(set) var index = 0
    private var generation = 0
    /// Unedited preview and full image of the current photo.
    private(set) var basePreview: CGImage?
    private var baseFull: CGImage?
    private var fullLoadWork: DispatchWorkItem?
    private(set) var cropEditor: CropEditorView?
    /// Photos moved to the Trash with ⌫, newest last; ⌘Z puts them back.
    private var trashed: [(photo: Photo, index: Int, trashURL: URL)] = []
    var canPutBack: Bool { isLibrary ? !markHistory.isEmpty : !trashed.isEmpty }
    /// Where the photo moved to the Trash last is now (self-test).
    var lastTrashedURL: URL? { trashed.last?.trashURL }
    private var infoMode: InfoOverlayView.Mode {
        get { InfoOverlayView.Mode(rawValue: UserDefaults.standard.integer(forKey: "infoMode")) ?? .off }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "infoMode") }
    }

    var onClose: (() -> Void)?

    var current: Photo? {
        photos.indices.contains(index) ? photos[index] : nil
    }

    var isFullScreen: Bool {
        window?.styleMask.contains(.fullScreen) ?? false
    }

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "Fotoschau"
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.collectionBehavior = [.fullScreenPrimary]
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)
        super.init(window: window)
        window.delegate = self

        sidebarItem = NSSplitViewItem(viewController: sidebar)
        sidebarItem.canCollapse = true
        sidebarItem.minimumThickness = 120
        sidebarItem.maximumThickness = 320
        sidebarItem.holdingPriority = NSLayoutConstraint.Priority(rawValue: 260)
        let stageItem = NSSplitViewItem(viewController: stage)
        stageItem.minimumThickness = 560
        splitController.addSplitViewItem(sidebarItem)
        splitController.addSplitViewItem(stageItem)
        splitController.splitView.dividerStyle = .thin
        window.contentViewController = splitController

        // Size after the content view controller is set (it resizes the window).
        window.minSize = NSSize(width: 800, height: 520)
        if !window.setFrameUsingName("FotoschauViewer") {
            let visible = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame
            let size = NSSize(width: visible.width * 0.88, height: visible.height * 0.9)
            window.setFrame(NSRect(x: visible.midX - size.width / 2, y: visible.midY - size.height / 2,
                                   width: size.width, height: size.height), display: false)
        }
        _ = window.setFrameAutosaveName("FotoschauViewer")
        splitController.splitView.setPosition(170, ofDividerAt: 0)

        sidebar.onSelect = { [weak self] row in
            guard let self, row != self.index else { return }
            self.commitCropIfActive()
            self.show(index: row)
        }
        stage.info.mode = infoMode
        stage.onNeedsFull = { [weak self] in self?.loadLibraryFull() }
        addShareButton(to: window)

        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let window = self.window, event.window === window else { return event }
            return self.handleKey(event) ? nil : event
        }
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    deinit {
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
    }

    // MARK: - Loading

    func load(_ urls: [URL]) {
        let photos = urls.map { Photo(url: $0) }
        for photo in photos {
            photo.edit = EditStore.shared.edit(for: photo.url)
        }
        load(photos: photos, title: nil, startAt: 0)
    }

    /// Set while photos of the Photos library are shown: what they are ("Photos Library", …).
    private(set) var libraryTitle: String?
    private var isWholeLibrary = false
    var isLibrary: Bool { libraryTitle != nil }
    /// Library photos marked with ⌫ in this window, newest last (⌘Z).
    private var markHistory: [Photo] = []
    private static let positionKey = "libraryPosition"
    static var lastLibraryPosition: String? { UserDefaults.standard.string(forKey: positionKey) }

    func load(photos newPhotos: [Photo], title: String?, startAt start: Int, wholeLibrary: Bool = false) {
        cancelCrop()
        trashed.removeAll()
        markHistory.removeAll()
        libraryTitle = title
        isWholeLibrary = wholeLibrary
        photos = newPhotos
        index = 0
        sidebar.photos = photos
        sidebar.reload()
        refreshAuswahlMarks()
        if photos.isEmpty { showEmpty() } else { show(index: start) }
    }

    private func refreshAuswahlMarks() {
        guard Auswahl.shared.hasBeenUsed else { return }
        Auswahl.shared.scan { [weak self] map in
            guard let self else { return }
            for (row, photo) in self.photos.enumerated() {
                let copy = map[photo.url.path]
                if copy != photo.auswahlURL {
                    photo.auswahlURL = copy
                    self.sidebar.reloadRow(row)
                }
            }
            self.stage.setAuswahlBadge(self.current?.auswahlURL != nil)
        }
    }

    func show(index newIndex: Int) {
        guard !photos.isEmpty else { return }
        closeShareBar()
        index = max(0, min(newIndex, photos.count - 1))
        generation += 1
        let gen = generation
        let photo = photos[index]
        basePreview = nil
        baseFull = nil
        quickShown = false
        if stage.hud.currentText == Self.loadingFull { stage.hud.hide() }
        fullLoadWork?.cancel()
        updateTitle()
        sidebar.select(index)
        stage.setAuswahlBadge(photo.auswahlURL != nil)
        stage.setLibraryBadges(of: photo)
        if isWholeLibrary, let id = photo.libraryID { UserDefaults.standard.set(id, forKey: Self.positionKey) }
        stage.info.setInfo(nil)
        if isFullScreen {
            stage.hud.show("\(index + 1) / \(photos.count)   ·   \(photo.name)")
        }

        if let cached = pipeline.cachedPreview(for: photo.url) {
            photo.pixelSize = cached.size
            present(preview: cached.image, for: photo, generation: gen)
        } else {
            if let thumb = pipeline.cachedThumbnail(for: photo.url), photo.edit == nil {
                let size = photo.pixelSize != .zero ? photo.pixelSize : CGSize(width: thumb.width, height: thumb.height)
                stage.show(image: thumb, contentSize: size, resetZoom: true)
            }
            pipeline.preview(for: photo.url, quick: { [weak self] image in
                guard let self, gen == self.generation, self.basePreview == nil else { return }
                self.stage.show(image: image, contentSize: photo.displaySize, resetZoom: !self.quickShown)
                self.quickShown = true
            }) { [weak self] image, size in
                guard let self, gen == self.generation else { return }
                if let size { photo.pixelSize = size }
                guard let image else {
                    if self.quickShown {
                        self.stage.hud.show("Only a small version is on this Mac, iCloud did not answer", duration: 3)
                        return
                    }
                    self.stage.showMessage("“\(photo.name)” can't be shown.")
                    return
                }
                self.present(preview: image, for: photo, generation: gen)
            }
        }
        updateInfo(for: photo, generation: gen)
        prefetchNeighbours()
    }

    private func present(preview: CGImage, for photo: Photo, generation gen: Int) {
        basePreview = preview
        let shown = photo.edit.flatMap { pipeline.render(preview, edit: $0, fullSize: photo.pixelSize) } ?? preview
        stage.show(image: shown, contentSize: photo.displaySize, resetZoom: !quickShown)
        if photo.asset == nil {
            scheduleFullLoad(for: photo, generation: gen)
        } else if !stage.isFit {
            loadLibraryFull()
        }
    }

    /// A smaller version of the library photo is on screen already (keep the zoom when the good one comes).
    private var quickShown = false
    private static let loadingFull = "Loading full resolution …"
    /// The photo (generation) whose every pixel was asked for.
    private var fullAskedFor = -1

    /// Library photos: every pixel only when zoomed, because it may have to come from iCloud.
    private func loadLibraryFull() {
        guard let photo = current, photo.asset != nil, basePreview != nil, baseFull == nil,
              fullAskedFor != generation else { return }
        scheduleFullLoad(for: photo, generation: generation)
    }

    /// The full-resolution image is loaded shortly after a photo is shown (not while flipping through quickly).
    private func scheduleFullLoad(for photo: Photo, generation gen: Int) {
        if let preview = basePreview, photo.pixelSize != .zero,
           CGFloat(preview.width) >= photo.pixelSize.width - 1 {
            baseFull = preview      // the preview already has every pixel
            stage.setFullImage(nil)
            return
        }
        fullAskedFor = gen
        if photo.asset != nil {
            // Until then a zoomed photo looks softer than it is: say so.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self] in
                guard let self, gen == self.generation, self.baseFull == nil, !self.stage.isFit else { return }
                self.stage.hud.show(Self.loadingFull, duration: 60)
            }
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self, gen == self.generation else { return }
            self.pipeline.full(for: photo.url, size: photo.pixelSize) { [weak self] image in
                guard let self, gen == self.generation else { return }
                if photo.asset != nil, !self.stage.isFit {
                    self.stage.hud.show(image == nil ? "Full resolution is not available, iCloud did not answer"
                                                     : "Full resolution", duration: image == nil ? 3 : 1)
                }
                guard let image else { return }
                self.baseFull = image
                if let edit = photo.edit {
                    self.pipeline.renderAsync(image, edit: edit, fullSize: photo.pixelSize) { [weak self] rendered in
                        guard let self, gen == self.generation else { return }
                        self.stage.setFullImage(rendered)
                    }
                } else {
                    self.stage.setFullImage(image)
                }
            }
        }
        fullLoadWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    private func prefetchNeighbours() {
        let near = [0, 1, 2, -1].map { index + $0 }.filter { photos.indices.contains($0) }.map { photos[$0].url }
        pipeline.cancelLibraryPreviews(except: near)
        for offset in [1, 2, -1] {
            let i = index + offset
            if photos.indices.contains(i) { pipeline.prefetchPreview(for: photos[i].url) }
        }
    }

    private func updateTitle() {
        guard let window, let photo = current else { return }
        window.title = photo.name
        var subtitle = "\(index + 1) of \(photos.count)"
        if let libraryTitle {
            subtitle = "\(libraryTitle)  ·  \(subtitle)"
            let marked = DeletionMarks.shared.ids.count
            if marked > 0 { subtitle += "  ·  \(marked) marked (⌘⌫ deletes them)" }
        }
        window.subtitle = subtitle
    }

    private func updateInfo(for photo: Photo, generation gen: Int) {
        if photo.asset != nil && pipeline.cachedProperties(for: photo.url) == nil {
            // Reading EXIF may download the original from iCloud: only when E is on, and not while flipping through.
            guard stage.info.mode != .off else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                guard let self, gen == self.generation else { return }
                self.loadInfo(for: photo, generation: gen)
            }
            return
        }
        loadInfo(for: photo, generation: gen)
    }

    private func loadInfo(for photo: Photo, generation gen: Int) {
        pipeline.properties(for: photo.url) { [weak self] props in
            guard let self, gen == self.generation else { return }
            photo.ensurePixelSize()
            self.stage.info.setInfo(ExifFormatter.info(for: photo, props: props))
        }
    }

    // MARK: - Keys

    /// Returns true when the key was used.
    func handleKey(_ event: NSEvent) -> Bool {
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let chars = event.charactersIgnoringModifiers ?? ""

        if let shareBar {
            if shareBar.handleKey(event) { return true }
            closeShareBar()
        }
        if mods == .command && chars.lowercased() == "f" {
            toggleFullScreen()
            return true
        }
        if let cropEditor {
            return cropEditor.handleKey(event)
        }
        if photos.isEmpty && !(mods == .command && chars.lowercased() == "z") {
            // Nothing left to show: only Esc (leave full screen) and ⌘Z (put back) do something.
            if event.keyCode == 53 && isFullScreen {
                window?.toggleFullScreen(nil)
                return true
            }
            return false
        }
        if mods == .command {
            if event.keyCode == 51 || event.keyCode == 117 {   // ⌘⌫ as in Finder
                if isLibrary { deleteMarked() } else { moveCurrentToTrash() }
                return true
            }
            switch chars.lowercased() {
            case "z": putBackFromTrash(); return true
            case "+", "=": stage.zoomIn(); return true
            case "-": stage.zoomOut(); return true
            case "0": stage.toggleActualSize(); return true
            default: return false
            }
        }
        if mods.contains(.command) || mods.contains(.control) || mods.contains(.option) {
            return false
        }

        switch event.keyCode {
        case 53:   // Esc
            if isFullScreen { window?.toggleFullScreen(nil) }
            return true
        case 123, 126: // ← ↑
            step(-1); return true
        case 124, 125: // → ↓
            step(1); return true
        case 49:   // space
            step(mods.contains(.shift) ? -1 : 1); return true
        case 115:  // Home
            show(index: 0); return true
        case 119:  // End
            show(index: photos.count - 1); return true
        case 51, 117:  // ⌫ (delete), ⌦ (forward delete)
            moveCurrentToTrash(); return true
        default:
            break
        }

        switch chars {
        case "+", "=":
            stage.zoomIn()
        case "-", "_":
            stage.zoomOut()
        case "o", "O", "0":
            stage.toggleActualSize()
        case "k", "K":
            beginCrop()
        case "l", "L":
            turnQuarter(clockwise: false)
        case "r", "R":
            turnQuarter(clockwise: true)
        case "a":
            addToAuswahl()
        case "A":
            removeFromAuswahl()
        case "e", "E":
            cycleInfo()
        case "f", "F":
            toggleFavorite()
        case "s", "S":
            toggleShareBar()
        default:
            return false
        }
        return true
    }

    func step(_ delta: Int) {
        guard !photos.isEmpty else { return }
        let target = index + delta
        if target < 0 || target >= photos.count {
            stage.hud.show(target < 0 ? "First photo" : "Last photo")
            return
        }
        NSCursor.setHiddenUntilMouseMoves(isFullScreen)
        show(index: target)
    }

    func toggleFullScreen() {
        cancelCrop()
        window?.toggleFullScreen(nil)
    }

    func cycleInfo() {
        let next = stage.info.mode.next
        stage.info.mode = next
        infoMode = next
        if let photo = current, photo.asset != nil { updateInfo(for: photo, generation: generation) }
    }

    // MARK: - Auswahl

    func addToAuswahl() {
        guard let photo = current else { return }
        if let copy = photo.auswahlURL, FileManager.default.fileExists(atPath: copy.path) {
            stage.hud.show("Already in Auswahl")
            return
        }
        photo.ensurePixelSize()
        stage.hud.show("Copying to Auswahl …", duration: 10)
        let row = index
        Auswahl.shared.add(photo) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let (copy, count)):
                photo.auswahlURL = copy
                Auswahl.shared.hasBeenUsed = true
                self.sidebar.reloadRow(row)
                if self.current === photo { self.stage.setAuswahlBadge(true) }
                self.stage.hud.show("✓ Auswahl  (\(count) \(count == 1 ? "photo" : "photos"))")
            case .failure(let error):
                self.stage.hud.show("Could not copy: \(error.localizedDescription)", duration: 5)
            }
        }
    }

    func removeFromAuswahl() {
        guard let photo = current, let copy = photo.auswahlURL else {
            stage.hud.show("Not in Auswahl")
            return
        }
        auswahlRefreshAgain.remove(ObjectIdentifier(photo))   // no rewrite after the copy is gone
        let row = index
        Auswahl.shared.remove(copy) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let count):
                photo.auswahlURL = nil
                self.sidebar.reloadRow(row)
                if self.current === photo { self.stage.setAuswahlBadge(false) }
                self.stage.hud.show("Removed from Auswahl  (\(count) left)")
            case .failure(let error):
                self.stage.hud.show("Could not remove: \(error.localizedDescription)", duration: 5)
            }
        }
    }

    // MARK: - Share

    private(set) var shareBar: ShareBarView?
    private lazy var sharer = PhotoSharer(view: stage.view) { [weak self] text, duration in
        self?.stage.hud.show(text, duration: duration)
    }

    /// S (or the button in the title bar): the apps the photo can go to.
    func toggleShareBar() {
        if shareBar != nil {
            closeShareBar()
            return
        }
        guard cropEditor == nil, current != nil else { return }
        let bar = ShareBarView(targets: ShareTarget.all(), onChoose: { [weak self] in self?.share(with: $0) },
                               onClose: { [weak self] in self?.closeShareBar() })
        bar.translatesAutoresizingMaskIntoConstraints = false
        stage.view.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.centerXAnchor.constraint(equalTo: stage.view.centerXAnchor),
            bar.bottomAnchor.constraint(equalTo: stage.view.bottomAnchor, constant: -28),
        ])
        stage.hud.hide()
        shareBar = bar
    }

    private func closeShareBar() {
        shareBar?.removeFromSuperview()
        shareBar = nil
    }

    private func share(with target: ShareTarget) {
        closeShareBar()
        makeShareFile { [weak self] in self?.sharer.share($0, with: target) }
    }

    /// ⌘C: the photo for any other app, ⌘V pastes it there.
    @objc func copy(_ sender: Any?) {
        makeShareFile { [weak self] in
            ShareFile.put($0, on: .general)
            self?.stage.hud.show("Copied  ·  ⌘V pastes the photo")
        }
    }

    private func makeShareFile(then use: @escaping (URL) -> Void) {
        guard cropEditor == nil, let photo = current else { return }
        // Only said when it takes a moment: a crop, or an original that is in iCloud.
        let notice = DispatchWorkItem { [weak self] in self?.stage.hud.show("Preparing the photo …", duration: 60) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: notice)
        ShareFile.make(of: photo) { [weak self] result in
            notice.cancel()
            guard let self else { return }
            self.stage.hud.hide()
            switch result {
            case .success(let file): use(file)
            case .failure(let error): self.stage.hud.show("Could not share: \(error.localizedDescription)", duration: 5)
            }
        }
    }

    private func addShareButton(to window: NSWindow) {
        let button = NSButton(image: NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: "Share") ?? NSImage(),
                              target: self, action: #selector(shareButtonClicked(_:)))
        button.isBordered = false
        button.toolTip = "Share (S)"
        button.setFrameSize(NSSize(width: 44, height: 28))
        let accessory = NSTitlebarAccessoryViewController()
        accessory.layoutAttribute = .trailing
        accessory.view = button
        window.addTitlebarAccessoryViewController(accessory)
    }

    @objc private func shareButtonClicked(_ sender: Any?) { toggleShareBar() }

    // MARK: - Trash

    /// ⌫: moves the current photo to the Trash and shows the next one. Its copy in Auswahl and its crop stay.
    func moveCurrentToTrash() {
        guard cropEditor == nil, let photo = current else { return }
        if isLibrary {
            toggleMark(photo)
            return
        }
        let row = index
        let trashURL: URL?
        do {
            trashURL = try PhotoTrash.shared.moveToTrash(photo.url)
        } catch {
            stage.hud.show("Could not move to Trash: \(error.localizedDescription)", duration: 5)
            return
        }
        if let trashURL {
            trashed.append((photo: photo, index: row, trashURL: trashURL))
        }
        photos.remove(at: row)
        sidebar.removeRow(row, photos: photos)
        if photos.isEmpty {
            showEmpty()
        } else {
            show(index: min(row, photos.count - 1))
        }
        let hasCopy = photo.auswahlURL.map { FileManager.default.fileExists(atPath: $0.path) } ?? false
        let copyNote = hasCopy ? " (its copy in Auswahl stays)" : ""
        let undoNote = trashURL != nil ? "  ·  ⌘Z puts it back" : ""
        stage.hud.show("Moved to Trash\(copyNote)\(undoNote)", duration: 2.5)
    }

    /// ⌘Z: puts the photo moved to the Trash last back into its folder and into the list.
    func putBackFromTrash() {
        guard cropEditor == nil else { return }
        if isLibrary {
            unmarkLast()
            return
        }
        guard let last = trashed.popLast() else {
            stage.hud.show("Nothing to put back")
            return
        }
        do {
            try PhotoTrash.shared.putBack(last.trashURL, to: last.photo.url)
        } catch {
            stage.hud.show("Could not put back “\(last.photo.name)”, it is still in the Trash: \(error.localizedDescription)",
                           duration: 5)
            return
        }
        let row = min(last.index, photos.count)
        photos.insert(last.photo, at: row)
        sidebar.insertRow(row, photos: photos)
        show(index: row)
        stage.hud.show("Put back: \(last.photo.name)")
    }

    /// Self-test: everything it moved away goes back before it quits.
    func putBackAll() {
        while canPutBack { putBackFromTrash() }
    }

    private func showEmpty() {
        closeShareBar()
        generation += 1
        index = 0
        basePreview = nil
        baseFull = nil
        fullLoadWork?.cancel()
        stage.info.setInfo(nil)
        stage.setAuswahlBadge(false)
        stage.setLibraryBadges(of: nil)
        stage.showMessage(canPutBack ? "No photos left  ·  ⌘Z puts the last one back" : "No photos left")
        window?.title = "Fotoschau"
        window?.subtitle = ""
    }

    /// Photos whose copy in Auswahl is being rewritten, and those changed again meanwhile.
    private var auswahlRefreshing = Set<ObjectIdentifier>()
    private var auswahlRefreshAgain = Set<ObjectIdentifier>()

    /// Rewrites the photo's copy in Auswahl with its current crop and turn. One rewrite at a time per
    /// photo; a change made meanwhile is written right after it (quick R R must not leave an old copy).
    private func refreshAuswahlCopy(of photo: Photo) {
        guard photo.auswahlURL != nil else { return }
        let key = ObjectIdentifier(photo)
        guard !auswahlRefreshing.contains(key) else {
            auswahlRefreshAgain.insert(key)
            return
        }
        auswahlRefreshing.insert(key)
        Auswahl.shared.refresh(photo) { [weak self] result in
            guard let self else { return }
            self.auswahlRefreshing.remove(key)
            if case .success(let copy) = result { photo.auswahlURL = copy }
            if self.auswahlRefreshAgain.remove(key) != nil {
                self.refreshAuswahlCopy(of: photo)
                return
            }
            if let row = self.photos.firstIndex(where: { $0 === photo }) { self.sidebar.reloadRow(row) }
            switch result {
            case .success:
                self.stage.hud.show(photo.edit == nil ? "Auswahl: original restored" : "Auswahl updated")
            case .failure(let error):
                self.stage.hud.show("Auswahl not updated: \(error.localizedDescription)", duration: 5)
            }
        }
    }

    // MARK: - Photos library

    private func refuseEditing() -> Bool {
        if isLibrary { stage.hud.show("Crop and turn work with photos opened from Finder", duration: 2.5) }
        return isLibrary
    }

    /// ⌫ in the library: marks the photo and goes on; on a marked photo it takes the mark away.
    private func toggleMark(_ photo: Photo) {
        guard let id = photo.libraryID else { return }
        photo.isMarked.toggle()
        DeletionMarks.shared.set(photo.isMarked, id)
        markHistory.removeAll { $0 === photo }
        sidebar.reloadRow(index)
        if photo.isMarked {
            markHistory.append(photo)
            if index + 1 < photos.count { show(index: index + 1) } else { stage.setLibraryBadges(of: photo); updateTitle() }
            stage.hud.show("Marked\(photo.isFavorite ? " (a favorite)" : "")  ·  ⌘Z takes it back", duration: 2)
        } else {
            stage.setLibraryBadges(of: photo)
            updateTitle()
            stage.hud.show("No longer marked")
        }
    }

    private func unmarkLast() {
        guard let photo = markHistory.popLast(), let id = photo.libraryID,
              let row = photos.firstIndex(where: { $0 === photo }) else {
            stage.hud.show("Nothing to take back")
            return
        }
        photo.isMarked = false
        DeletionMarks.shared.set(false, id)
        sidebar.reloadRow(row)
        show(index: row)
        stage.hud.show("No longer marked")
    }

    /// F: favorite on / off, as the heart in Photos.
    func toggleFavorite() {
        guard cropEditor == nil, let photo = current else { return }
        guard isLibrary else {
            stage.hud.show("Favorites belong to the Photos library (⌘L)", duration: 2.5)
            return
        }
        let on = !photo.isFavorite
        PhotoLibrary.shared.setFavorite(on, for: photo) { [weak self] error in
            guard let self else { return }
            if let error {
                self.stage.hud.show("Could not change: \(error.localizedDescription)", duration: 5)
                return
            }
            photo.isFavorite = on
            if let row = self.photos.firstIndex(where: { $0 === photo }) { self.sidebar.reloadRow(row) }
            if self.current === photo { self.stage.setLibraryBadges(of: photo) }
            self.stage.hud.show(on ? "♥ Favorite" : "No longer a favorite")
        }
    }

    /// ⌘⌫: deletes everything that is marked, also from earlier sittings. macOS asks once.
    func deleteMarked() {
        guard cropEditor == nil, isLibrary else { return }
        let ids = DeletionMarks.shared.ids
        guard !ids.isEmpty else {
            stage.hud.show("Nothing is marked: ⌫ marks a photo", duration: 2.5)
            return
        }
        PhotoLibrary.shared.delete(ids: Array(ids)) { [weak self] error in
            guard let self else { return }
            if let error {
                if case PhotoLibrary.LibraryError.cancelled = error {
                    self.stage.hud.show("Nothing deleted, the marks stay")
                } else {
                    self.stage.hud.show("Could not delete: \(error.localizedDescription)", duration: 5)
                }
                return
            }
            DeletionMarks.shared.remove(ids)
            self.markHistory.removeAll()
            guard self.isLibrary else { return }
            func isGone(_ photo: Photo) -> Bool { photo.libraryID.map(ids.contains) ?? false }
            let before = self.photos.prefix(self.index).filter { !isGone($0) }.count
            self.photos.removeAll(where: isGone)
            self.sidebar.photos = self.photos
            self.sidebar.reload()
            if self.photos.isEmpty { self.showEmpty() } else { self.show(index: min(before, self.photos.count - 1)) }
            self.stage.hud.show("\(ids.count) deleted  ·  30 days in “Recently Deleted” in Photos", duration: 3.5)
        }
    }

    // MARK: - Turn

    /// L / R: turns the photo by 90° to the left / right. Stored like a crop: the original file stays
    /// as it is, a copy in Auswahl is turned as well.
    func turnQuarter(clockwise: Bool) {
        guard cropEditor == nil, let photo = current, !refuseEditing() else { return }
        let size = photo.ensurePixelSize()
        guard size != .zero else {
            NSSound.beep()
            return
        }
        let edit = PhotoEdit.turned(photo.edit, imageSize: size, clockwise: clockwise)
        apply(edit: edit, to: photo, message: clockwise ? "Turned right" : "Turned left")
    }

    // MARK: - Crop

    func beginCrop() {
        guard !refuseEditing() else { return }
        guard cropEditor == nil, let photo = current, let base = basePreview else {
            NSSound.beep()
            return
        }
        guard photo.ensurePixelSize() != .zero else {
            NSSound.beep()
            return
        }
        closeShareBar()
        let editor = CropEditorView(frame: stage.view.bounds)
        editor.autoresizingMask = [.width, .height]
        editor.configure(image: base, imageSize: photo.pixelSize, edit: photo.edit)
        editor.onFinish = { [weak self] edit, committed in
            self?.finishCrop(edit: edit, committed: committed)
        }
        stage.view.addSubview(editor)
        cropEditor = editor
        window?.makeFirstResponder(editor)
    }

    func commitCropIfActive() {
        cropEditor?.commit()
    }

    func cancelCrop() {
        cropEditor?.cancel()
    }

    private func finishCrop(edit: PhotoEdit?, committed: Bool) {
        cropEditor?.removeFromSuperview()
        cropEditor = nil
        window?.makeFirstResponder(nil)
        guard committed, let photo = current, photo.edit != edit else { return }
        apply(edit: edit, to: photo)
    }

    func apply(edit: PhotoEdit?, to photo: Photo, message: String? = nil) {
        photo.edit = edit
        EditStore.shared.set(edit, for: photo.url)
        if let base = basePreview {
            let shown = edit.flatMap { pipeline.render(base, edit: $0, fullSize: photo.pixelSize) } ?? base
            stage.show(image: shown, contentSize: photo.displaySize, resetZoom: true)
        }
        stage.setFullImage(nil)
        let gen = generation
        if let full = baseFull {
            if let edit {
                pipeline.renderAsync(full, edit: edit, fullSize: photo.pixelSize) { [weak self] rendered in
                    // A newer turn or crop may have come in meanwhile.
                    guard let self, gen == self.generation, photo.edit == edit else { return }
                    self.stage.setFullImage(rendered)
                }
            } else if full !== basePreview {
                stage.setFullImage(full)
            }
        }
        sidebar.reloadRow(index)
        stage.hud.show(message ?? (edit == nil ? "Crop removed" : "Cropped"))
        refreshAuswahlCopy(of: photo)
    }

    // MARK: - Window

    func windowWillEnterFullScreen(_ notification: Notification) {
        cancelCrop()
        sidebarItem.isCollapsed = true
        stage.setFullScreen(true)
    }

    func windowDidEnterFullScreen(_ notification: Notification) {
        NSCursor.setHiddenUntilMouseMoves(true)
        if let photo = current {
            stage.hud.show("\(index + 1) / \(photos.count)   ·   \(photo.name)")
        }
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        cancelCrop()
        sidebarItem.isCollapsed = false
        stage.setFullScreen(false)
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        sidebar.select(index)
    }

    /// macOS can refuse full screen (e.g. while the screen is locked): undo the preparations.
    func windowDidFailToEnterFullScreen(_ window: NSWindow) {
        sidebarItem.isCollapsed = false
        stage.setFullScreen(false)
    }

    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        sidebarItem.isCollapsed = true
        stage.setFullScreen(true)
    }

    func windowWillClose(_ notification: Notification) {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
        onClose?()
    }
}

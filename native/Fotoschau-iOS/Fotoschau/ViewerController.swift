import Photos
import UIKit

enum ExifMode: Int {
    case off = 0
    case short = 1
    case full = 2
}

/// One photo at a time, swipe for the next. Trash button: mark without asking, the next photo comes;
/// "Delete N" (top right) deletes all marked photos with one question from iOS. Share button: the iOS share sheet
/// with the photo's own file.
final class ViewerController: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate,
    UICollectionViewDataSourcePrefetching {

    private let store = PhotoStore.shared
    private let marks = DeletionMarks.shared
    private let imageManager = PHCachingImageManager()
    private let layout = UICollectionViewFlowLayout()
    private lazy var collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    private static let gap: CGFloat = 24

    private(set) var currentIndex = 0
    private var shownID: String?
    private var animatingTo: Int?
    private var relayouting = false
    private var rotating = false
    private var lastPageSize = CGSize.zero
    private var lastMarkTime = Date.distantPast
    private var favoriteOverride: [String: Bool] = [:]
    private(set) var chromeHidden = false
    private var exifShownFor: String?
    private(set) var exifMode: ExifMode = .short

    private let topBar = UIView()
    private let bottomBar = UIView()
    private let gridButton = RoundButton(symbol: "square.grid.2x2", diameter: 46, pointSize: 18, label: "All photos")
    private let titleGlass = GlassView(cornerRadius: 14)
    private let dateLabel = UILabel()
    private let positionLabel = UILabel()
    private let topRight = UIStackView()
    private let cameraButton = PillButton(symbol: "sdcard", color: .systemYellow, textColor: .black)
    private let deleteButton = PillButton(symbol: "trash", color: .systemRed)
    private let buttonRow = UIStackView()
    private let infoButton = RoundButton(symbol: "info.circle", label: "EXIF data")
    private let shareButton = RoundButton(symbol: "square.and.arrow.up", label: "Share")
    private let favoriteButton = RoundButton(symbol: "heart", label: "Favorite")
    private let trashButton = RoundButton(symbol: "trash", diameter: 66, pointSize: 26, label: "Mark for deletion")
    private let exifPill = ExifPillView()
    private let exifPanel = ExifPanelView()
    private let badges = UIStackView()
    private let favoriteBadge = BadgeLabel(text: "♥ Favorite", color: .systemPink)
    private let markedBadge = BadgeLabel(text: "✕ Marked for deletion", color: .systemRed)
    private let toast = ToastView()
    private let emptyLabel = UILabel()
    private var regularConstraints: [NSLayoutConstraint] = []
    private var bottomBarBottom: NSLayoutConstraint!
    private var bottomBarTrailing: NSLayoutConstraint!
    private var compactConstraints: [NSLayoutConstraint] = []
    private var sharingID: String?
    /// The copy handed to the share sheet last (self-test).
    private(set) var lastShareURL: URL?

    private var isCompact: Bool { traitCollection.horizontalSizeClass == .compact }
    private var pageWidth: CGFloat { view.bounds.width + Self.gap }

    // MARK: - Setup

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        if let saved = UserDefaults.standard.object(forKey: "exifMode") as? Int, let mode = ExifMode(rawValue: saved) {
            exifMode = mode == .full ? .short : mode
        }
        setUpPager()
        setUpOverlays()
        PhotoSharing.removeLeftovers()
        NotificationCenter.default.addObserver(self, selector: #selector(storeChanged(_:)),
                                               name: .photoStoreDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(marksChanged),
                                               name: .marksDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(cameraChanged),
                                               name: .cameraImportDidChange, object: nil)
        // Back to the photo shown last time.
        if let id = UserDefaults.standard.string(forKey: "lastAssetID"), let index = store.index(of: id) {
            currentIndex = index
        } else {
            currentIndex = max(store.count - 1, 0)
        }
        applyExifMode()
        currentDidChange()
        registerForTraitChanges([UITraitHorizontalSizeClass.self]) { (self: ViewerController, _: UITraitCollection) in
            self.sizeClassChanged()
        }
    }

    private func setUpPager() {
        layout.scrollDirection = .horizontal
        layout.minimumLineSpacing = Self.gap
        layout.minimumInteritemSpacing = 0
        layout.sectionInset = UIEdgeInsets(top: 0, left: Self.gap / 2, bottom: 0, right: Self.gap / 2)
        collectionView.isPagingEnabled = true
        collectionView.backgroundColor = .black
        collectionView.showsHorizontalScrollIndicator = false
        collectionView.showsVerticalScrollIndicator = false
        collectionView.contentInsetAdjustmentBehavior = .never
        collectionView.register(PhotoCell.self, forCellWithReuseIdentifier: PhotoCell.reuseID)
        collectionView.dataSource = self
        collectionView.delegate = self
        collectionView.prefetchDataSource = self
        view.addSubview(collectionView)
    }

    private func setUpOverlays() {
        for container in [topBar, bottomBar] {
            container.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(container)
        }

        // Top: grid button, date and position, camera import and "Delete N".
        gridButton.addTarget(self, action: #selector(gridTapped), for: .touchUpInside)
        topBar.addSubview(gridButton)
        dateLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        dateLabel.textColor = .white
        dateLabel.textAlignment = .center
        dateLabel.adjustsFontSizeToFitWidth = true
        dateLabel.minimumScaleFactor = 0.75
        positionLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        positionLabel.textColor = UIColor.white.withAlphaComponent(0.75)
        positionLabel.textAlignment = .center
        // Narrow screens: the date leaves the middle first, and shrinks only if that is not enough.
        dateLabel.setContentCompressionResistancePriority(UILayoutPriority(600), for: .horizontal)
        positionLabel.setContentCompressionResistancePriority(UILayoutPriority(600), for: .horizontal)
        let titleStack = UIStackView(arrangedSubviews: [dateLabel, positionLabel])
        titleStack.axis = .vertical
        titleStack.alignment = .center
        titleStack.spacing = 1
        titleStack.translatesAutoresizingMaskIntoConstraints = false
        titleGlass.content.addSubview(titleStack)
        topBar.addSubview(titleGlass)
        cameraButton.addTarget(self, action: #selector(cameraTapped), for: .touchUpInside)
        deleteButton.addTarget(self, action: #selector(deleteTapped), for: .touchUpInside)
        topRight.axis = .horizontal
        topRight.spacing = 10
        topRight.alignment = .center
        topRight.translatesAutoresizingMaskIntoConstraints = false
        topRight.addArrangedSubview(cameraButton)
        topRight.addArrangedSubview(deleteButton)
        topBar.addSubview(topRight)

        // Bottom right: EXIF, share, favorite, trash.
        infoButton.addTarget(self, action: #selector(infoTapped), for: .touchUpInside)
        shareButton.addTarget(self, action: #selector(shareTapped), for: .touchUpInside)
        favoriteButton.addTarget(self, action: #selector(favoriteTapped), for: .touchUpInside)
        trashButton.addTarget(self, action: #selector(trashTapped), for: .touchUpInside)
        buttonRow.axis = .horizontal
        buttonRow.spacing = 14
        buttonRow.alignment = .center
        buttonRow.translatesAutoresizingMaskIntoConstraints = false
        for button in [infoButton, shareButton, favoriteButton, trashButton] { buttonRow.addArrangedSubview(button) }
        bottomBar.addSubview(buttonRow)

        // EXIF line, EXIF panel, badges, messages.
        exifPill.onTap = { [weak self] in self?.setExifMode(.full) }
        view.addSubview(exifPill)
        exifPanel.onClose = { [weak self] in self?.setExifMode(.short) }
        view.addSubview(exifPanel)
        badges.axis = .vertical
        badges.alignment = .trailing
        badges.spacing = 6
        badges.translatesAutoresizingMaskIntoConstraints = false
        badges.isUserInteractionEnabled = false
        badges.addArrangedSubview(favoriteBadge)
        badges.addArrangedSubview(markedBadge)
        view.addSubview(badges)
        view.addSubview(toast)
        emptyLabel.text = "No photos in your library."
        emptyLabel.font = .systemFont(ofSize: 17, weight: .medium)
        emptyLabel.textColor = UIColor.white.withAlphaComponent(0.6)
        emptyLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(emptyLabel)

        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
            topBar.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            topBar.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            topBar.heightAnchor.constraint(equalToConstant: 50),
            gridButton.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
            gridButton.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            titleStack.leadingAnchor.constraint(equalTo: titleGlass.content.leadingAnchor, constant: 16),
            titleStack.trailingAnchor.constraint(equalTo: titleGlass.content.trailingAnchor, constant: -16),
            titleStack.topAnchor.constraint(equalTo: titleGlass.content.topAnchor, constant: 6),
            titleStack.bottomAnchor.constraint(equalTo: titleGlass.content.bottomAnchor, constant: -6),
            titleGlass.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            titleGlass.leadingAnchor.constraint(greaterThanOrEqualTo: gridButton.trailingAnchor, constant: 10),
            titleGlass.trailingAnchor.constraint(lessThanOrEqualTo: topRight.leadingAnchor, constant: -10),
            topRight.trailingAnchor.constraint(equalTo: topBar.trailingAnchor),
            topRight.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),

            bottomBar.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            bottomBar.heightAnchor.constraint(equalToConstant: 70),
            buttonRow.trailingAnchor.constraint(equalTo: bottomBar.trailingAnchor),
            buttonRow.centerYAnchor.constraint(equalTo: bottomBar.centerYAnchor),

            exifPill.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            exifPanel.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            exifPanel.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 12),
            exifPanel.bottomAnchor.constraint(lessThanOrEqualTo: bottomBar.topAnchor, constant: -12),
            exifPanel.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -16),
            badges.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 12),
            badges.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            toast.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toast.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -32),
            emptyLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            emptyLabel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
        bottomBarBottom = bottomBar.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -14)
        bottomBarTrailing = bottomBar.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16)
        NSLayoutConstraint.activate([bottomBarBottom, bottomBarTrailing])
        let centered = titleGlass.centerXAnchor.constraint(equalTo: topBar.centerXAnchor)
        centered.priority = UILayoutPriority(500)
        centered.isActive = true
        let panelWidth = exifPanel.widthAnchor.constraint(equalToConstant: 420)
        panelWidth.priority = .defaultHigh
        panelWidth.isActive = true

        // Wide screens: EXIF line next to the buttons; narrow ones (iPhone, split view): above them.
        regularConstraints = [
            exifPill.centerYAnchor.constraint(equalTo: buttonRow.centerYAnchor),
            exifPill.trailingAnchor.constraint(lessThanOrEqualTo: buttonRow.leadingAnchor, constant: -16),
            toast.bottomAnchor.constraint(equalTo: bottomBar.topAnchor, constant: -16),
        ]
        compactConstraints = [
            exifPill.bottomAnchor.constraint(equalTo: bottomBar.topAnchor, constant: -8),
            exifPill.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -16),
            // Above the EXIF line, so it stays readable.
            toast.bottomAnchor.constraint(equalTo: exifPill.topAnchor, constant: -10),
        ]
        applySizeClass()
    }

    private func applySizeClass() {
        NSLayoutConstraint.deactivate(isCompact ? regularConstraints : compactConstraints)
        NSLayoutConstraint.activate(isCompact ? compactConstraints : regularConstraints)
        // iPad: away from the corner where iPadOS puts the handle for resizing the window.
        bottomBarBottom.constant = isCompact ? -14 : -20
        bottomBarTrailing.constant = isCompact ? -16 : -30
    }

    private func sizeClassChanged() {
        applySizeClass()
        updateChrome()
        if let id = exifShownFor, let info = ExifLoader.shared.cachedInfo(for: id) { showExif(info) }
    }

    // MARK: - Pager layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutPager()
    }

    private func layoutPager() {
        let size = view.bounds.size
        guard size.width > 0, size.height > 0, size != lastPageSize else { return }
        lastPageSize = size
        relayouting = true
        collectionView.frame = CGRect(x: -Self.gap / 2, y: 0, width: size.width + Self.gap, height: size.height)
        layout.itemSize = size
        layout.invalidateLayout()
        collectionView.layoutIfNeeded()
        collectionView.contentOffset = CGPoint(x: CGFloat(currentIndex) * pageWidth, y: 0)
        relayouting = false
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        let index = currentIndex
        rotating = true
        coordinator.animate(alongsideTransition: { _ in
            self.currentIndex = index
            self.layoutPager()
        }, completion: { _ in
            self.currentIndex = index
            self.lastPageSize = .zero
            self.layoutPager()
            self.rotating = false
        })
    }

    // MARK: - Data

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        store.count
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: PhotoCell.reuseID, for: indexPath) as! PhotoCell
        if let asset = store.asset(at: indexPath.item) {
            cell.configure(asset: asset, manager: imageManager, targetSize: screenTargetSize)
        }
        cell.onSingleTap = { [weak self] in self?.toggleChrome() }
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, prefetchItemsAt indexPaths: [IndexPath]) {
        let assets = indexPaths.compactMap { store.asset(at: $0.item) }
        imageManager.startCachingImages(for: assets, targetSize: screenTargetSize, contentMode: .aspectFit,
                                        options: PhotoCell.requestOptions)
    }

    func collectionView(_ collectionView: UICollectionView, cancelPrefetchingForItemsAt indexPaths: [IndexPath]) {
        let assets = indexPaths.compactMap { store.asset(at: $0.item) }
        imageManager.stopCachingImages(for: assets, targetSize: screenTargetSize, contentMode: .aspectFit,
                                       options: PhotoCell.requestOptions)
    }

    /// Screen pixels on the long side, square, so turning the iPad needs no new images.
    private var screenTargetSize: CGSize {
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        let side = max(view.bounds.width, view.bounds.height) * scale
        return CGSize(width: side, height: side)
    }

    // MARK: - Moving

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard scrollView === collectionView, !relayouting, !rotating, animatingTo == nil, store.count > 0,
              pageWidth > Self.gap else { return }
        let index = min(max(Int((scrollView.contentOffset.x / pageWidth).rounded()), 0), store.count - 1)
        if index != currentIndex {
            currentIndex = index
            currentDidChange()
        }
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if scrollView === collectionView { animatingTo = nil }
    }

    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        if scrollView === collectionView { animatingTo = nil }
    }

    func go(to index: Int, animated: Bool) {
        guard store.count > 0 else { return }
        let index = min(max(index, 0), store.count - 1)
        let offset = CGPoint(x: CGFloat(index) * pageWidth, y: 0)
        let changed = index != currentIndex
        currentIndex = index
        if animated && abs(collectionView.contentOffset.x - offset.x) > 1 && view.window != nil {
            animatingTo = index
            collectionView.setContentOffset(offset, animated: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                if self?.animatingTo == index { self?.animatingTo = nil }
            }
        } else {
            relayouting = true
            collectionView.setContentOffset(offset, animated: false)
            relayouting = false
        }
        if changed { currentDidChange() }
    }

    func show(assetID id: String) {
        guard let index = store.index(of: id) else { return }
        go(to: index, animated: false)
    }

    var currentAsset: PHAsset? { store.asset(at: currentIndex) }
    var currentAssetID: String? { currentAsset?.localIdentifier }

    private func currentDidChange() {
        let asset = currentAsset
        shownID = asset?.localIdentifier
        if let id = shownID { UserDefaults.standard.set(id, forKey: "lastAssetID") }
        updateChrome()
        loadExif()
        prefetchExif()
    }

    // MARK: - Chrome

    func updateChrome() {
        let total = store.count
        emptyLabel.isHidden = total > 0
        let asset = currentAsset
        dateLabel.text = asset.map { Format.date($0.creationDate) } ?? " "
        positionLabel.text = total > 0 ? "\(Format.number(currentIndex + 1)) / \(Format.number(total))" : " "
        titleGlass.isHidden = asset == nil
        let favorite = asset.map { favoriteOverride[$0.localIdentifier] ?? $0.isFavorite } ?? false
        let marked = asset.map { marks.contains($0.localIdentifier) } ?? false
        favoriteButton.setSymbol(favorite ? "heart.fill" : "heart", color: favorite ? .systemPink : .white)
        favoriteButton.accessibilityLabel = favorite ? "Remove from favorites" : "Favorite"
        trashButton.setSymbol(marked ? "trash.fill" : "trash", color: marked ? .systemRed : .white)
        trashButton.accessibilityLabel = marked ? "Keep (unmark)" : "Mark for deletion"
        favoriteBadge.isHidden = !favorite
        markedBadge.isHidden = !marked
        let count = marks.count
        deleteButton.isHidden = count == 0
        deleteButton.text = "Delete \(Format.number(count))"
        deleteButton.accessibilityLabel = "Delete \(Format.photos(count)) marked for deletion"
        let camera = CameraImport.shared
        cameraButton.isHidden = !camera.hasCamera
        cameraButton.text = camera.buttonText(compact: isCompact)
        infoButton.setSymbol(exifMode == .off ? "info.circle" : "info.circle.fill")
        favoriteButton.isEnabled = asset != nil
        trashButton.isEnabled = asset != nil
        shareButton.isEnabled = asset != nil
    }

    private func toggleChrome() {
        setChromeHidden(!chromeHidden)
    }

    func setChromeHidden(_ hidden: Bool) {
        chromeHidden = hidden
        UIView.animate(withDuration: 0.2) {
            self.topBar.alpha = hidden ? 0 : 1
            self.bottomBar.alpha = hidden ? 0 : 1
        }
        topBar.isUserInteractionEnabled = !hidden
        bottomBar.isUserInteractionEnabled = !hidden
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
    }

    override var prefersStatusBarHidden: Bool { chromeHidden }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var prefersHomeIndicatorAutoHidden: Bool { chromeHidden }

    // MARK: - EXIF

    func setExifMode(_ mode: ExifMode) {
        exifMode = mode
        UserDefaults.standard.set(mode.rawValue, forKey: "exifMode")
        applyExifMode()
    }

    private func applyExifMode() {
        exifPill.isHidden = exifMode != .short
        exifPanel.isHidden = exifMode != .full
        updateChrome()
        if exifMode != .off { loadExif() }
    }

    private func loadExif() {
        guard exifMode != .off, let asset = currentAsset else {
            exifShownFor = nil
            return
        }
        let id = asset.localIdentifier
        exifShownFor = id
        if let info = ExifLoader.shared.cachedInfo(for: id) {
            showExif(info)
            return
        }
        if let parts = ExifLoader.shared.cachedShortParts(for: id) {
            exifPill.text = PhotoInfo.line(parts, compact: isCompact)
        } else {
            exifPill.showLoading()
        }
        if exifMode == .full { exifPanel.showLoading() }
        ExifLoader.shared.info(for: asset) { [weak self] info in
            guard let self, self.exifShownFor == id else { return }
            self.showExif(info)
        }
    }

    private func showExif(_ info: PhotoInfo) {
        exifPill.text = info.shortLine(compact: isCompact)
        if exifMode == .full { exifPanel.show(info) }
    }

    private func prefetchExif() {
        guard exifMode != .off else { return }
        let near = [currentIndex + 1, currentIndex + 2, currentIndex - 1].compactMap { store.asset(at: $0) }
        ExifLoader.shared.keepQueued(only: Set(near.map(\.localIdentifier)))
        ExifLoader.shared.prefetch(near)
    }

    var exifLineText: String { exifPill.isHidden ? "" : exifPill.text }

    // MARK: - Actions

    @objc private func trashTapped() {
        // Two quick taps would mark the next photo before it is seen.
        guard Date().timeIntervalSince(lastMarkTime) > 0.3 else { return }
        toggleMark()
    }

    /// Marks the photo (and shows the next one) or takes the mark away. Never asks.
    func toggleMark() {
        guard let asset = currentAsset else { return }
        let id = asset.localIdentifier
        let mark = !marks.contains(id)
        marks.set(mark, id)
        if mark {
            lastMarkTime = Date()
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            if currentIndex + 1 < store.count {
                go(to: currentIndex + 1, animated: true)
            }
        }
    }

    func undoLastMark() {
        guard let id = marks.undoLast() else { return }
        if let index = store.index(of: id) { go(to: index, animated: false) }
        toast.show("Mark taken back", seconds: 1.5)
    }

    @objc private func favoriteTapped() { toggleFavorite() }

    func toggleFavorite(completion: ((Error?) -> Void)? = nil) {
        guard let asset = currentAsset else { return }
        let id = asset.localIdentifier
        let on = !(favoriteOverride[id] ?? asset.isFavorite)
        favoriteOverride[id] = on
        updateChrome()
        store.setFavorite(on, for: asset) { [weak self] error in
            if let error {
                self?.favoriteOverride[id] = nil
                self?.updateChrome()
                self?.toast.show("Could not change the favorite: \(error.localizedDescription)")
            }
            completion?(error)
        }
    }

    @objc private func infoTapped() {
        setExifMode(exifMode == .off ? .short : .off)
    }

    @objc private func gridTapped() { openGrid(tab: .all) }

    @discardableResult
    func openGrid(tab: GridController.Tab) -> GridController {
        let grid = GridController(tab: tab, startIndex: currentIndex)
        grid.onShow = { [weak self] id in self?.show(assetID: id) }
        grid.onDeleteMarked = { [weak self, weak grid] in
            self?.deleteMarked(presenter: grid)
        }
        let navigation = UINavigationController(rootViewController: grid)
        navigation.modalPresentationStyle = .fullScreen
        navigation.overrideUserInterfaceStyle = .dark
        present(navigation, animated: true)
        return grid
    }

    @objc private func deleteTapped() { deleteMarked(presenter: nil) }

    /// Deletes every marked photo. iOS asks once ("Allow Fotoschau to delete N photos?"), then they are in
    /// "Recently Deleted" for 30 days (on all devices with iCloud Photos).
    func deleteMarked(presenter: UIViewController?, completion: ((Result<Int, Error>) -> Void)? = nil) {
        let ids = marks.order
        guard !ids.isEmpty else { return }
        store.delete(ids: ids) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let count):
                self.marks.remove(Set(ids))
                let text = count == 1
                    ? "1 photo deleted. It stays in “Recently Deleted” for 30 days."
                    : "\(Format.number(count)) photos deleted. They stay in “Recently Deleted” for 30 days."
                self.toast.show(text, seconds: 4)
            case .failure(let error):
                if case PhotoStore.StoreError.cancelled = error { break }
                let alert = UIAlertController(title: "Could not delete", message: error.localizedDescription,
                                              preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                (presenter ?? self).present(alert, animated: true)
            }
            completion?(result)
        }
    }

    var deleteButtonText: String { deleteButton.isHidden ? "" : deleteButton.text }
    var toastText: String { toast.currentText }

    /// The controls at the bottom, in the viewer's coordinates (self-test: nothing overlaps).
    var bottomControlFrames: [(name: String, frame: CGRect)] {
        view.layoutIfNeeded()
        var names = ["EXIF button", "share button", "heart", "trash"]
        var controls: [UIView] = [infoButton, shareButton, favoriteButton, trashButton]
        if !exifPill.isHidden {
            names.append("EXIF line")
            controls.append(exifPill)
        }
        return zip(names, controls).map { (name: $0.0, frame: $0.1.convert($0.1.bounds, to: view)) }
    }

    // MARK: - Sharing

    @objc private func shareTapped() { share() }

    /// The iOS share sheet for the photo shown (WhatsApp, Signal, Telegram, Messages, AirDrop, Mail …) with the
    /// photo's own file. If it is only in iCloud, it loads first: meanwhile the button shows a spinner.
    func share() {
        guard sharingID == nil, presentedViewController == nil, let asset = currentAsset else { return }
        let id = asset.localIdentifier
        sharingID = id
        shareButton.isBusy = true
        var toldLoading = false
        PhotoSharing.prepare(asset, progress: { [weak self] _ in
            guard let self, !toldLoading else { return }
            toldLoading = true
            self.toast.show("Loading the photo from iCloud …", seconds: 3)
        }, completion: { [weak self] result in
            guard let self else { return }
            self.sharingID = nil
            self.shareButton.isBusy = false
            switch result {
            case .failure(let error):
                self.toast.show("Could not share this photo: \(error.localizedDescription)", seconds: 4)
            case .success(let url):
                // Swiped on, or something else opened meanwhile: no sheet for a photo that is no longer shown.
                guard self.currentAssetID == id, self.presentedViewController == nil, self.view.window != nil else {
                    PhotoSharing.discard(url)
                    return
                }
                self.lastShareURL = url
                self.presentShareSheet(url)
            }
        })
    }

    private func presentShareSheet(_ url: URL) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        // The photo is in the library already: "Save Image" would only make a second copy.
        sheet.excludedActivityTypes = [.saveToCameraRoll]
        sheet.completionWithItemsHandler = { [weak self] _, _, _, error in
            if let error { self?.toast.show("Could not share: \(error.localizedDescription)", seconds: 4) }
            // The keys work again (a sheet or bubble closing does not bring viewDidAppear).
            self?.becomeFirstResponder()
        }
        if let popover = sheet.popoverPresentationController {
            // iPad: a bubble at the button.
            popover.sourceView = shareButton
            popover.sourceRect = shareButton.bounds
        }
        present(sheet, animated: true)
    }

    @objc private func cameraTapped() {
        presentImport()
    }

    func presentImport() {
        guard CameraImport.shared.hasCamera, !(presentedViewController is ImportController) else { return }
        let show = { [weak self] in
            guard let self else { return }
            let controller = ImportController()
            controller.modalPresentationStyle = .formSheet
            controller.onShowPhoto = { [weak self] id in self?.show(assetID: id) }
            self.present(controller, animated: true)
        }
        if let presented = presentedViewController {
            presented.dismiss(animated: false, completion: show)
        } else {
            show()
        }
    }

    // MARK: - Changes

    @objc private func storeChanged(_ note: Notification) {
        let structural = note.userInfo?["structural"] as? Bool ?? true
        if structural {
            collectionView.reloadData()
            let index = shownID.flatMap { store.index(of: $0) } ?? min(currentIndex, max(store.count - 1, 0))
            currentIndex = index
            relayouting = true
            collectionView.layoutIfNeeded()
            collectionView.contentOffset = CGPoint(x: CGFloat(index) * pageWidth, y: 0)
            relayouting = false
            currentDidChange()
        } else {
            // Forget optimistic favorites the library now reports itself.
            for (id, value) in favoriteOverride {
                if let index = store.index(of: id), store.asset(at: index)?.isFavorite == value {
                    favoriteOverride[id] = nil
                }
            }
            updateChrome()
        }
    }

    @objc private func marksChanged() {
        updateChrome()
    }

    @objc private func cameraChanged() {
        updateChrome()
        let camera = CameraImport.shared
        guard view.window != nil, presentedViewController == nil else { return }
        if camera.wantsToAsk {
            camera.didAsk()
            presentImport()
        } else if let report = camera.takeUnseenReport() {
            toast.show(report.shortText, seconds: 6)
        }
    }

    // MARK: - Keyboard (iPad with keyboard: the same keys as on the Mac)

    override var canBecomeFirstResponder: Bool { true }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
        cameraChanged()
    }

    override var keyCommands: [UIKeyCommand]? {
        // Not while the overview, the import window or the share sheet is open: the keys belong to them.
        guard presentedViewController == nil else { return nil }
        let commands = [
            UIKeyCommand(title: "Previous Photo", action: #selector(keyPrevious), input: UIKeyCommand.inputLeftArrow),
            UIKeyCommand(title: "Next Photo", action: #selector(keyNext), input: UIKeyCommand.inputRightArrow),
            UIKeyCommand(title: "Next Photo", action: #selector(keyNext), input: " "),
            UIKeyCommand(title: "Mark for Deletion", action: #selector(keyMark), input: "\u{8}"),
            UIKeyCommand(title: "Delete Marked Photos", action: #selector(keyDeleteMarked), input: "\u{8}",
                         modifierFlags: .command),
            UIKeyCommand(title: "Undo Last Mark", action: #selector(keyUndo), input: "z", modifierFlags: .command),
            UIKeyCommand(title: "Favorite", action: #selector(keyFavorite), input: "f"),
            UIKeyCommand(title: "EXIF Data", action: #selector(keyExif), input: "e"),
            UIKeyCommand(title: "All Photos", action: #selector(keyGrid), input: "g"),
            UIKeyCommand(title: "Share", action: #selector(keyShare), input: "s"),
        ]
        for command in commands { command.wantsPriorityOverSystemBehavior = true }
        return commands
    }

    @objc private func keyPrevious() { go(to: currentIndex - 1, animated: true) }
    @objc private func keyNext() { go(to: currentIndex + 1, animated: true) }
    @objc private func keyMark() { toggleMark() }
    @objc private func keyDeleteMarked() { deleteMarked(presenter: nil) }
    @objc private func keyUndo() { undoLastMark() }
    @objc private func keyFavorite() { toggleFavorite() }
    @objc private func keyGrid() { openGrid(tab: .all) }
    @objc private func keyShare() { share() }

    /// E: short line → all data → off → short line.
    @objc private func keyExif() {
        switch exifMode {
        case .short: setExifMode(.full)
        case .full: setExifMode(.off)
        case .off: setExifMode(.short)
        }
    }
}

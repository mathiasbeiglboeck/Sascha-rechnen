import Photos
import UIKit

/// All photos as small squares (opens at the photo shown), or only the marked ones: there a tap keeps a photo
/// (takes the mark away, a second tap marks it again) and "Delete N Photos" deletes the rest.
final class GridController: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate,
    UICollectionViewDataSourcePrefetching {

    enum Tab: Int {
        case all = 0
        case marked = 1
    }

    /// Show this photo in the viewer (the grid closes itself).
    var onShow: ((String) -> Void)?
    /// Delete all marked photos (iOS asks once).
    var onDeleteMarked: (() -> Void)?

    private(set) var shownTab: Tab
    private let startIndex: Int
    private let store = PhotoStore.shared
    private let marks = DeletionMarks.shared
    private let imageManager = PHCachingImageManager()
    private let layout = UICollectionViewFlowLayout()
    private lazy var collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    private let segmented = UISegmentedControl(items: ["All", "Marked"])
    private let bottomBar = UIView()
    private let deleteButton = UIButton(type: .system)
    private let hintLabel = UILabel()
    private let emptyLabel = UILabel()
    private let buildLabel = UILabel()
    /// The photos shown under "Marked": marked when the tab opened, plus later marks (kept ones stay visible).
    private var markedIDs: [String] = []
    private var markedAssets: [PHAsset] = []
    private var didScrollToStart = false
    private var thumbnailSize = CGSize(width: 200, height: 200)
    private var lastWidth: CGFloat = 0

    init(tab: Tab, startIndex: Int) {
        self.shownTab = tab
        self.startIndex = startIndex
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        segmented.selectedSegmentIndex = shownTab.rawValue
        segmented.addTarget(self, action: #selector(tabChanged), for: .valueChanged)
        navigationItem.titleView = segmented
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })

        layout.minimumInteritemSpacing = 2
        layout.minimumLineSpacing = 2
        collectionView.backgroundColor = .black
        collectionView.dataSource = self
        collectionView.delegate = self
        collectionView.prefetchDataSource = self
        collectionView.register(GridCell.self, forCellWithReuseIdentifier: GridCell.reuseID)
        collectionView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(collectionView)

        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.backgroundColor = UIColor(white: 0.08, alpha: 1)
        view.addSubview(bottomBar)

        var configuration = UIButton.Configuration.filled()
        configuration.baseBackgroundColor = .systemRed
        configuration.baseForegroundColor = .white
        configuration.cornerStyle = .capsule
        configuration.image = UIImage(systemName: "trash")
        configuration.imagePadding = 8
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 22, bottom: 12, trailing: 22)
        deleteButton.configuration = configuration
        deleteButton.addTarget(self, action: #selector(deleteTapped), for: .touchUpInside)
        deleteButton.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.addSubview(deleteButton)

        hintLabel.text = "Tap a photo to keep it. Touch and hold to see it larger."
        hintLabel.font = .systemFont(ofSize: 14)
        hintLabel.textColor = UIColor.white.withAlphaComponent(0.65)
        hintLabel.numberOfLines = 0
        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.addSubview(hintLabel)

        buildLabel.text = BuildInfo.text
        buildLabel.font = .systemFont(ofSize: 11)
        buildLabel.textColor = UIColor.white.withAlphaComponent(0.4)
        buildLabel.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.addSubview(buildLabel)

        emptyLabel.font = .systemFont(ofSize: 17, weight: .medium)
        emptyLabel.textColor = UIColor.white.withAlphaComponent(0.6)
        emptyLabel.textAlignment = .center
        emptyLabel.numberOfLines = 0
        emptyLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(emptyLabel)

        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collectionView.bottomAnchor.constraint(equalTo: bottomBar.topAnchor),
            bottomBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bottomBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottomBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            buildLabel.leadingAnchor.constraint(equalTo: bottomBar.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            buildLabel.bottomAnchor.constraint(equalTo: bottomBar.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            deleteButton.trailingAnchor.constraint(equalTo: bottomBar.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            deleteButton.topAnchor.constraint(equalTo: bottomBar.topAnchor, constant: 12),
            hintLabel.leadingAnchor.constraint(equalTo: bottomBar.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            hintLabel.trailingAnchor.constraint(lessThanOrEqualTo: deleteButton.leadingAnchor, constant: -16),
            hintLabel.centerYAnchor.constraint(equalTo: deleteButton.centerYAnchor),
            emptyLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            emptyLabel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            emptyLabel.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -48),
        ])
        bottomBarTop = buildLabel.topAnchor.constraint(equalTo: bottomBar.topAnchor, constant: 10)
        bottomBarWithButton = buildLabel.topAnchor.constraint(equalTo: deleteButton.bottomAnchor, constant: 10)

        NotificationCenter.default.addObserver(self, selector: #selector(marksChanged),
                                               name: .marksDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(storeChanged),
                                               name: .photoStoreDidChange, object: nil)
        if shownTab == .marked { loadMarked() }
        updateBars()
    }

    private var bottomBarTop: NSLayoutConstraint!
    private var bottomBarWithButton: NSLayoutConstraint!

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let insets = collectionView.adjustedContentInset
        let width = collectionView.bounds.width - insets.left - insets.right
        guard width > 0 else { return }
        if width != lastWidth {
            lastWidth = width
            let spacing: CGFloat = 2
            let columns = max(3, Int((width / 112).rounded(.down)))
            let side = ((width - spacing * CGFloat(columns - 1)) / CGFloat(columns)).rounded(.down)
            layout.itemSize = CGSize(width: side, height: side)
            let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
            thumbnailSize = CGSize(width: side * scale, height: side * scale)
            layout.invalidateLayout()
        }
        if !didScrollToStart, shownTab == .all, store.count > 0 {
            didScrollToStart = true
            collectionView.layoutIfNeeded()
            let item = min(max(startIndex, 0), store.count - 1)
            collectionView.scrollToItem(at: IndexPath(item: item, section: 0), at: .centeredVertically, animated: false)
        }
    }

    // MARK: - Tabs

    @objc private func tabChanged() {
        shownTab = Tab(rawValue: segmented.selectedSegmentIndex) ?? .all
        if shownTab == .marked { loadMarked() }
        collectionView.reloadData()
        updateBars()
        if shownTab == .all {
            collectionView.layoutIfNeeded()
            if store.count > 0 {
                let item = min(max(startIndex, 0), store.count - 1)
                collectionView.scrollToItem(at: IndexPath(item: item, section: 0), at: .centeredVertically, animated: false)
            }
        } else {
            collectionView.setContentOffset(CGPoint(x: 0, y: -collectionView.adjustedContentInset.top), animated: false)
        }
    }

    func showTab(_ newTab: Tab) {
        segmented.selectedSegmentIndex = newTab.rawValue
        tabChanged()
    }

    private func loadMarked() {
        markedIDs = marks.order
        markedAssets = store.assetsByDate(ids: markedIDs)
    }

    private func updateBars() {
        let count = marks.count
        segmented.setTitle(count > 0 ? "Marked (\(Format.number(count)))" : "Marked", forSegmentAt: 1)
        let marked = shownTab == .marked
        deleteButton.isHidden = !marked
        hintLabel.isHidden = !marked || markedAssets.isEmpty
        deleteButton.isEnabled = count > 0
        var configuration = deleteButton.configuration
        configuration?.title = count == 0 ? "Nothing to Delete" : "Delete \(Format.photos(count))"
        deleteButton.configuration = configuration
        // Deactivate first, so the two never hold at the same time.
        if marked {
            bottomBarTop.isActive = false
            bottomBarWithButton.isActive = true
        } else {
            bottomBarWithButton.isActive = false
            bottomBarTop.isActive = true
        }

        if marked {
            navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Unmark All", primaryAction: UIAction { [weak self] _ in
                self?.confirmUnmarkAll()
            })
            navigationItem.rightBarButtonItem?.isEnabled = count > 0
        } else {
            navigationItem.rightBarButtonItems = [
                UIBarButtonItem(image: UIImage(systemName: "arrow.down.to.line"), primaryAction: UIAction { [weak self] _ in
                    self?.scrollToEnd(newest: true)
                }),
                UIBarButtonItem(image: UIImage(systemName: "arrow.up.to.line"), primaryAction: UIAction { [weak self] _ in
                    self?.scrollToEnd(newest: false)
                }),
            ]
            navigationItem.rightBarButtonItems?[0].accessibilityLabel = "Newest photos"
            navigationItem.rightBarButtonItems?[1].accessibilityLabel = "Oldest photos"
        }
        let items = numberOfItems
        emptyLabel.isHidden = items > 0
        emptyLabel.text = marked ? "No photos are marked.\nMark one with the trash button." : "No photos."
    }

    private func scrollToEnd(newest: Bool) {
        guard store.count > 0 else { return }
        collectionView.scrollToItem(at: IndexPath(item: newest ? store.count - 1 : 0, section: 0),
                                    at: newest ? .bottom : .top, animated: false)
    }

    private func confirmUnmarkAll() {
        let count = marks.count
        guard count > 0 else { return }
        let alert = UIAlertController(title: "Unmark \(Format.photos(count))?",
                                      message: "They stay in your library.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Unmark All", style: .default) { [weak self] _ in
            self?.marks.removeAll()
        })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(alert, animated: true)
    }

    @objc private func deleteTapped() {
        onDeleteMarked?()
    }

    // MARK: - Changes

    @objc private func marksChanged() {
        if shownTab == .marked {
            var added = false
            for id in marks.order where !markedIDs.contains(id) {
                markedIDs.append(id)
                added = true
            }
            if added {
                markedAssets = store.assetsByDate(ids: markedIDs)
                collectionView.reloadData()
            }
        }
        for case let cell as GridCell in collectionView.visibleCells {
            if let id = cell.assetID { cell.setMarked(marks.contains(id)) }
        }
        updateBars()
    }

    @objc private func storeChanged(_ note: Notification) {
        if shownTab == .marked {
            markedAssets = store.assetsByDate(ids: markedIDs)
            markedIDs = markedAssets.map(\.localIdentifier)
        }
        let structural = note.userInfo?["structural"] as? Bool ?? true
        if structural || shownTab == .marked {
            collectionView.reloadData()
        } else {
            for case let cell as GridCell in collectionView.visibleCells {
                if let indexPath = collectionView.indexPath(for: cell), let asset = asset(at: indexPath.item) {
                    cell.setFavorite(asset.isFavorite)
                }
            }
        }
        updateBars()
    }

    // MARK: - Data

    private var numberOfItems: Int {
        shownTab == .all ? store.count : markedAssets.count
    }

    private func asset(at index: Int) -> PHAsset? {
        switch shownTab {
        case .all: return store.asset(at: index)
        case .marked: return index >= 0 && index < markedAssets.count ? markedAssets[index] : nil
        }
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        numberOfItems
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: GridCell.reuseID, for: indexPath) as! GridCell
        if let asset = asset(at: indexPath.item) {
            cell.show(asset, manager: imageManager, size: thumbnailSize)
            cell.setMarked(marks.contains(asset.localIdentifier))
            cell.setFavorite(asset.isFavorite)
        }
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, prefetchItemsAt indexPaths: [IndexPath]) {
        let assets = indexPaths.compactMap { asset(at: $0.item) }
        imageManager.startCachingImages(for: assets, targetSize: thumbnailSize, contentMode: .aspectFill,
                                        options: GridCell.requestOptions)
    }

    func collectionView(_ collectionView: UICollectionView, cancelPrefetchingForItemsAt indexPaths: [IndexPath]) {
        let assets = indexPaths.compactMap { asset(at: $0.item) }
        imageManager.stopCachingImages(for: assets, targetSize: thumbnailSize, contentMode: .aspectFill,
                                       options: GridCell.requestOptions)
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: false)
        guard let asset = asset(at: indexPath.item) else { return }
        let id = asset.localIdentifier
        switch shownTab {
        case .all:
            show(id)
        case .marked:
            marks.set(!marks.contains(id), id)
        }
    }

    func select(itemAt index: Int) {
        collectionView(collectionView, didSelectItemAt: IndexPath(item: index, section: 0))
    }

    var itemCount: Int { numberOfItems }

    private func show(_ id: String) {
        onShow?(id)
        dismiss(animated: true)
    }

    func collectionView(_ collectionView: UICollectionView, contextMenuConfigurationForItemsAt indexPaths: [IndexPath],
                        point: CGPoint) -> UIContextMenuConfiguration? {
        guard let indexPath = indexPaths.first, let asset = asset(at: indexPath.item) else { return nil }
        let id = asset.localIdentifier
        let manager = imageManager
        return UIContextMenuConfiguration(identifier: nil, previewProvider: {
            PreviewController(asset: asset, manager: manager)
        }, actionProvider: { [weak self] _ in
            guard let self else { return nil }
            let marked = self.marks.contains(id)
            let show = UIAction(title: "Show", image: UIImage(systemName: "photo")) { [weak self] _ in
                self?.show(id)
            }
            let mark = UIAction(title: marked ? "Keep (Unmark)" : "Mark for Deletion",
                                image: UIImage(systemName: marked ? "arrow.uturn.backward" : "trash"),
                                attributes: marked ? [] : .destructive) { [weak self] _ in
                self?.marks.set(!marked, id)
            }
            return UIMenu(children: [show, mark])
        })
    }
}

final class GridCell: UICollectionViewCell {
    static let reuseID = "GridCell"

    static let requestOptions: PHImageRequestOptions = {
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        return options
    }()

    private let imageView = UIImageView()
    private let shade = UIView()
    private let trashBadge = UIImageView()
    private let heartBadge = UIImageView()
    private weak var manager: PHCachingImageManager?
    private var requestID = PHInvalidImageRequestID
    private(set) var assetID: String?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = UIColor(white: 0.12, alpha: 1)
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        shade.backgroundColor = UIColor.black.withAlphaComponent(0.45)
        trashBadge.image = UIImage(systemName: "trash.circle.fill",
                                   withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold))
        trashBadge.preferredSymbolConfiguration = UIImage.SymbolConfiguration(paletteColors: [.white, .systemRed])
        heartBadge.image = UIImage(systemName: "heart.fill",
                                   withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        heartBadge.tintColor = .white
        for view in [imageView, shade, trashBadge, heartBadge] {
            view.translatesAutoresizingMaskIntoConstraints = false
            contentView.addSubview(view)
        }
        NSLayoutConstraint.activate([
            imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            imageView.topAnchor.constraint(equalTo: contentView.topAnchor),
            imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            shade.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            shade.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            shade.topAnchor.constraint(equalTo: contentView.topAnchor),
            shade.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            trashBadge.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -5),
            trashBadge.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -5),
            heartBadge.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 6),
            heartBadge.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
        ])
        setMarked(false)
        setFavorite(false)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ asset: PHAsset, manager: PHCachingImageManager, size: CGSize) {
        if requestID != PHInvalidImageRequestID { self.manager?.cancelImageRequest(requestID) }
        self.manager = manager
        let id = asset.localIdentifier
        assetID = id
        imageView.image = nil
        requestID = manager.requestImage(for: asset, targetSize: size, contentMode: .aspectFill,
                                         options: Self.requestOptions) { [weak self] image, _ in
            let apply = {
                guard let self, self.assetID == id, let image else { return }
                self.imageView.image = image
            }
            if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
        }
    }

    func setMarked(_ marked: Bool) {
        shade.isHidden = !marked
        trashBadge.isHidden = !marked
        accessibilityValue = marked ? "Marked for deletion" : nil
    }

    func setFavorite(_ favorite: Bool) {
        heartBadge.isHidden = !favorite
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        if requestID != PHInvalidImageRequestID { manager?.cancelImageRequest(requestID) }
        requestID = PHInvalidImageRequestID
        assetID = nil
        imageView.image = nil
    }
}

/// Larger view on touch and hold in the grid.
final class PreviewController: UIViewController {
    private let asset: PHAsset
    private weak var manager: PHCachingImageManager?
    private let imageView = UIImageView()

    init(asset: PHAsset, manager: PHCachingImageManager) {
        self.asset = asset
        self.manager = manager
        super.init(nibName: nil, bundle: nil)
        let width = CGFloat(max(asset.pixelWidth, 1)), height = CGFloat(max(asset.pixelHeight, 1))
        let scale = min(640 / width, 640 / height)
        preferredContentSize = CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        imageView.contentMode = .scaleAspectFit
        imageView.frame = view.bounds
        imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(imageView)
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.isNetworkAccessAllowed = true
        manager?.requestImage(for: asset, targetSize: CGSize(width: 1400, height: 1400), contentMode: .aspectFit,
                              options: options) { [weak self] image, _ in
            let apply = { if let image { self?.imageView.image = image } }
            if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
        }
    }
}

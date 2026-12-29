import AppKit

/// One thumbnail in the sidebar, with marks for "in Auswahl" and "cropped".
final class ThumbnailCell: NSTableCellView {
    static let identifier = NSUserInterfaceItemIdentifier("thumbnail")

    let thumbView = NSImageView()
    private let auswahlMark = NSImageView()
    private let cropMark = NSImageView()
    private let heartMark = NSImageView()
    private let deleteMark = NSImageView()
    var photoURL: URL?
    var loading: Operation?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        identifier = Self.identifier
        thumbView.imageScaling = .scaleProportionallyUpOrDown
        thumbView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(thumbView)

        let markConfig = NSImage.SymbolConfiguration(pointSize: 15, weight: .bold)
            .applying(NSImage.SymbolConfiguration(paletteColors: [.white, .systemGreen]))
        auswahlMark.image = NSImage(systemSymbolName: "checkmark.circle.fill", accessibilityDescription: "In Auswahl")?
            .withSymbolConfiguration(markConfig)
        auswahlMark.translatesAutoresizingMaskIntoConstraints = false
        addSubview(auswahlMark)

        let cropConfig = NSImage.SymbolConfiguration(pointSize: 12, weight: .semibold)
            .applying(NSImage.SymbolConfiguration(paletteColors: [.white]))
        cropMark.image = NSImage(systemSymbolName: "crop", accessibilityDescription: "Cropped")?
            .withSymbolConfiguration(cropConfig)
        cropMark.wantsLayer = true
        cropMark.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.55).cgColor
        cropMark.layer?.cornerRadius = 4
        cropMark.translatesAutoresizingMaskIntoConstraints = false
        addSubview(cropMark)

        func symbol(_ view: NSImageView, _ name: String, _ text: String, _ colors: [NSColor]) {
            view.image = NSImage(systemSymbolName: name, accessibilityDescription: text)?
                .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 15, weight: .bold)
                    .applying(NSImage.SymbolConfiguration(paletteColors: colors)))
            view.isHidden = true
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        symbol(heartMark, "heart.circle.fill", "Favorite", [.white, .systemPink])
        symbol(deleteMark, "trash.circle.fill", "Marked for deletion", [.white, .systemRed])

        NSLayoutConstraint.activate([
            heartMark.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            heartMark.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            deleteMark.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            deleteMark.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            thumbView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            thumbView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            thumbView.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            thumbView.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
            auswahlMark.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            auswahlMark.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            cropMark.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -9),
            cropMark.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -15),
            cropMark.widthAnchor.constraint(equalToConstant: 20),
            cropMark.heightAnchor.constraint(equalToConstant: 18),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func setMarks(inAuswahl: Bool, cropped: Bool, favorite: Bool, marked: Bool) {
        heartMark.isHidden = !favorite
        deleteMark.isHidden = !marked
        thumbView.alphaValue = marked ? 0.35 : 1
        auswahlMark.isHidden = !inAuswahl
        cropMark.isHidden = !cropped
    }

    func setImage(_ image: CGImage?) {
        thumbView.image = image.map { NSImage(cgImage: $0, size: .zero) }
    }
}

/// Rounded accent frame instead of the default blue bar.
final class ThumbnailRowView: NSTableRowView {
    override func drawSelection(in dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 5, dy: 2)
        let path = NSBezierPath(roundedRect: rect, xRadius: 7, yRadius: 7)
        NSColor.controlAccentColor.withAlphaComponent(0.22).setFill()
        path.fill()
        path.lineWidth = 2.5
        NSColor.controlAccentColor.setStroke()
        path.stroke()
    }

    override var isEmphasized: Bool {
        get { true }
        set { }
    }
}

/// The left-hand column with all photos of the set.
final class ThumbnailSidebarController: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    var photos: [Photo] = []
    var onSelect: ((Int) -> Void)?

    let tableView = NSTableView()
    private let pipeline = ImagePipeline.shared
    private var suppressSelectionCallback = false
    private var editedThumbs: [String: (PhotoEdit, CGImage)] = [:]

    override func loadView() {
        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("photos"))
        column.resizingMask = .autoresizingMask
        tableView.addTableColumn(column)
        tableView.headerView = nil
        tableView.rowHeight = 104
        tableView.intercellSpacing = NSSize(width: 0, height: 4)
        tableView.backgroundColor = .clear
        tableView.style = .plain
        tableView.selectionHighlightStyle = .regular
        tableView.columnAutoresizingStyle = .uniformColumnAutoresizingStyle
        tableView.allowsEmptySelection = false
        tableView.allowsMultipleSelection = false
        tableView.focusRingType = .none
        tableView.dataSource = self
        tableView.delegate = self

        let scroll = NSScrollView()
        scroll.documentView = tableView
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false

        let background = NSVisualEffectView()
        background.material = .sidebar
        background.blendingMode = .behindWindow
        background.state = .followsWindowActiveState
        scroll.translatesAutoresizingMaskIntoConstraints = false
        background.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: background.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: background.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: background.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: background.bottomAnchor),
        ])
        background.frame = NSRect(x: 0, y: 0, width: 170, height: 600)
        view = background
    }

    func reload() {
        editedThumbs.removeAll()
        tableView.reloadData()
    }

    func reloadRow(_ row: Int) {
        guard row >= 0, row < photos.count else { return }
        tableView.reloadData(forRowIndexes: IndexSet(integer: row), columnIndexes: IndexSet(integer: 0))
    }

    /// Takes a row out (its photo went to the Trash). The new selection is set by the viewer.
    func removeRow(_ row: Int, photos newPhotos: [Photo]) {
        photos = newPhotos
        suppressSelectionCallback = true
        tableView.removeRows(at: IndexSet(integer: row), withAnimation: .slideUp)
        suppressSelectionCallback = false
    }

    /// Puts a row back (its photo came back from the Trash).
    func insertRow(_ row: Int, photos newPhotos: [Photo]) {
        photos = newPhotos
        suppressSelectionCallback = true
        tableView.insertRows(at: IndexSet(integer: row), withAnimation: .slideDown)
        suppressSelectionCallback = false
    }

    func select(_ row: Int) {
        guard row >= 0, row < photos.count else { return }
        suppressSelectionCallback = true
        tableView.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
        tableView.scrollRowToVisible(row)
        suppressSelectionCallback = false
    }

    // MARK: - Table

    func numberOfRows(in tableView: NSTableView) -> Int {
        photos.count
    }

    func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? {
        ThumbnailRowView()
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let cell = (tableView.makeView(withIdentifier: ThumbnailCell.identifier, owner: self) as? ThumbnailCell)
            ?? ThumbnailCell(frame: .zero)
        let photo = photos[row]
        cell.loading?.cancel()      // the photo this cell showed before has scrolled away
        cell.loading = nil
        cell.photoURL = photo.url
        cell.toolTip = photo.name
        cell.setMarks(inAuswahl: photo.auswahlURL != nil, cropped: photo.edit != nil,
                      favorite: photo.isFavorite, marked: photo.isMarked)
        if let base = pipeline.cachedThumbnail(for: photo.url) {
            cell.setImage(displayed(base, for: photo))
        } else {
            cell.setImage(nil)
            cell.loading = pipeline.thumbnail(for: photo.url) { [weak self, weak cell] image in
                guard let self, let cell, let image, cell.photoURL == photo.url else { return }
                cell.setImage(self.displayed(image, for: photo))
            }
        }
        return cell
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        guard !suppressSelectionCallback, tableView.selectedRow >= 0 else { return }
        onSelect?(tableView.selectedRow)
    }

    /// The thumbnail as it looks with its crop.
    private func displayed(_ base: CGImage, for photo: Photo) -> CGImage {
        guard let edit = photo.edit else { return base }
        if let cached = editedThumbs[photo.url.path], cached.0 == edit { return cached.1 }
        let size = photo.ensurePixelSize()
        guard size != .zero, let rendered = pipeline.render(base, edit: edit, fullSize: size) else { return base }
        editedThumbs[photo.url.path] = (edit, rendered)
        return rendered
    }
}

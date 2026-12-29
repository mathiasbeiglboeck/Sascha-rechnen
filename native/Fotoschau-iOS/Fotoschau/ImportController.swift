import UIKit

/// The sheet for a camera or card: what is new, "Import" or "Import and Delete from Card", progress, result.
final class ImportController: UIViewController, UIAdaptivePresentationControllerDelegate {
    var onShowPhoto: ((String) -> Void)?

    private let camera = CameraImport.shared
    private let scrollView = UIScrollView()
    private let stack = UIStackView()
    private let header = UIStackView()
    private let iconView = UIImageView()
    private let titleLabel = UILabel()
    private let detailLabel = UILabel()
    private let videosRow = UIStackView()
    private let videosLabel = UILabel()
    private let videosSwitch = UISwitch()
    private let progressView = UIProgressView(progressViewStyle: .default)
    private let progressLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let importButton = UIButton(configuration: .filled())
    private let importDeleteButton = UIButton(configuration: .tinted())
    private let deleteOnlyButton = UIButton(configuration: .tinted())
    private let stopButton = UIButton(configuration: .gray())
    private let showButton = UIButton(configuration: .filled())
    private let closeButton = UIButton(configuration: .plain())
    private let noteLabel = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .secondarySystemBackground
        preferredContentSize = CGSize(width: 520, height: 540)
        presentationController?.delegate = self

        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        view.addSubview(scrollView)
        stack.axis = .vertical
        stack.spacing = 14
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)
        NSLayoutConstraint.activate([
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.topAnchor.constraint(equalTo: view.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 28),
            stack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -28),
            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 28),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -24),
        ])

        iconView.image = UIImage(systemName: "sdcard",
                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 30, weight: .regular))
        iconView.tintColor = .systemYellow
        iconView.contentMode = .scaleAspectFit
        iconView.setContentHuggingPriority(.required, for: .horizontal)
        titleLabel.font = .systemFont(ofSize: 22, weight: .bold)
        titleLabel.numberOfLines = 2
        header.addArrangedSubview(iconView)
        header.addArrangedSubview(titleLabel)
        header.spacing = 12
        header.alignment = .center
        stack.addArrangedSubview(header)

        detailLabel.font = .preferredFont(forTextStyle: .body)
        detailLabel.numberOfLines = 0
        stack.addArrangedSubview(detailLabel)

        videosLabel.text = "Include videos"
        videosLabel.font = .preferredFont(forTextStyle: .body)
        videosSwitch.isOn = UserDefaults.standard.object(forKey: "importVideos") as? Bool ?? true
        videosSwitch.addTarget(self, action: #selector(videosChanged), for: .valueChanged)
        videosRow.addArrangedSubview(videosLabel)
        videosRow.addArrangedSubview(videosSwitch)
        videosRow.alignment = .center
        stack.addArrangedSubview(videosRow)

        stack.addArrangedSubview(spinner)
        stack.addArrangedSubview(progressView)
        progressLabel.font = .monospacedDigitSystemFont(ofSize: 15, weight: .regular)
        progressLabel.textColor = .secondaryLabel
        progressLabel.numberOfLines = 2
        stack.addArrangedSubview(progressLabel)

        configure(importButton, "Import", symbol: "square.and.arrow.down", color: .systemBlue, action: #selector(importTapped))
        configure(importDeleteButton, "Import and Delete from Card", symbol: "trash", color: .systemRed,
                  action: #selector(importDeleteTapped))
        configure(deleteOnlyButton, "Delete from Card", symbol: "trash", color: .systemRed, action: #selector(deleteOnlyTapped))
        configure(stopButton, "Stop", symbol: "stop.fill", color: nil, action: #selector(stopTapped))
        configure(showButton, "Show New Photos", symbol: "photo.on.rectangle", color: .systemBlue,
                  action: #selector(showTapped))
        for button in [importButton, importDeleteButton, deleteOnlyButton, stopButton, showButton] {
            stack.addArrangedSubview(button)
        }

        noteLabel.font = .preferredFont(forTextStyle: .footnote)
        noteLabel.textColor = .secondaryLabel
        noteLabel.numberOfLines = 0
        stack.addArrangedSubview(noteLabel)

        closeButton.configuration?.title = "Not Now"
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        stack.addArrangedSubview(closeButton)

        NotificationCenter.default.addObserver(self, selector: #selector(render), name: .cameraImportDidChange, object: nil)
        render()
    }

    private func configure(_ button: UIButton, _ title: String, symbol: String, color: UIColor?, action: Selector) {
        button.configuration?.title = title
        button.configuration?.image = UIImage(systemName: symbol)
        button.configuration?.imagePadding = 8
        button.configuration?.buttonSize = .large
        button.configuration?.cornerStyle = .large
        if let color {
            // Filled: white on the colour. Tinted: the colour on a pale version of it.
            button.configuration?.baseBackgroundColor = color
            if button === importDeleteButton || button === deleteOnlyButton {
                button.configuration?.baseForegroundColor = color
            }
        }
        button.addTarget(self, action: action, for: .touchUpInside)
    }

    @objc private func render() {
        let scan = camera.scan
        titleLabel.text = camera.device == nil && camera.phase != .done ? "No camera connected" : camera.deviceName
        var lines: [String] = []
        var note = ""
        var visible: Set<UIView> = [detailLabel, closeButton]
        closeButton.configuration?.title = "Not Now"
        isModalInPresentation = false

        switch camera.phase {
        case .idle:
            lines.append("Connect the camera (or a card reader) to the USB-C port. Fotoschau notices it while it is open.")
            closeButton.configuration?.title = "Close"
        case .reading:
            lines.append("Reading what is on the card …")
            if let problem = camera.sessionProblem { lines.append("The camera did not open: \(problem)") }
            visible.insert(spinner)
            spinner.startAnimating()
        case .ready:
            var new: [String] = []
            if scan.newPhotos > 0 { new.append("\(Format.photos(scan.newPhotos)) (\(Format.bytes(scan.newPhotoBytes)))") }
            if scan.newVideos > 0 { new.append("\(Format.videos(scan.newVideos)) (\(Format.bytes(scan.newVideoBytes)))") }
            lines.append(new.isEmpty ? "Nothing new on the card." : "New: " + new.joined(separator: " and ") + ".")
            if scan.inLibrary > 0 {
                lines.append("\(Format.files(scan.inLibrary)) \(scan.inLibrary == 1 ? "is" : "are") already in your library.")
            }
            if scan.removedInLibrary > 0 {
                lines.append("\(Format.files(scan.removedInLibrary)) imported before and deleted from your library since: they stay on the card.")
            }
            if scan.newVideos > 0 { visible.insert(videosRow) }
            if scan.newCount > 0 {
                importButton.configuration?.title = "Import"
                visible.insert(importButton)
                if camera.canDelete { visible.insert(importDeleteButton) }
            } else if scan.inLibrary > 0 && camera.canDelete {
                deleteOnlyButton.configuration?.title = "Delete \(Format.files(scan.inLibrary)) from Card"
                visible.insert(deleteOnlyButton)
            }
            if camera.canDelete && (scan.newCount > 0 || scan.inLibrary > 0) {
                note = "A file leaves the card only after its copy in your library has been read back and is identical, byte for byte. Anything else stays on the card."
            } else if camera.isLocked {
                note = "The card is locked (switch on its side): Fotoschau can import, but not delete."
            } else if scan.newCount > 0 {
                note = "This camera does not let Fotoschau delete files: everything stays on the card."
            }
        case .running:
            let run = camera.running
            lines.append("Importing … Keep Fotoschau open until it is done.")
            progressView.progress = Float(run.fraction)
            progressLabel.text = "\(Format.number(run.number + 1)) of \(Format.number(run.total)) · \(run.name)"
            visible.formUnion([progressView, progressLabel, stopButton])
            closeButton.configuration?.title = "Hide"
            note = "Stop finishes the current file. Nothing that is not checked is deleted."
        case .done:
            if let report = camera.report {
                lines = report.lines
                if !report.photos.isEmpty { visible.insert(showButton) }
                camera.markReportSeen()
            }
            closeButton.configuration?.title = "Done"
        }
        if camera.phase != .reading { spinner.stopAnimating() }
        detailLabel.text = lines.joined(separator: "\n")
        noteLabel.text = note
        if !note.isEmpty { visible.insert(noteLabel) }
        for view in stack.arrangedSubviews where view !== header {
            view.isHidden = !visible.contains(view)
        }
    }

    @objc private func videosChanged() {
        UserDefaults.standard.set(videosSwitch.isOn, forKey: "importVideos")
    }

    private var includeVideos: Bool { videosRow.isHidden || videosSwitch.isOn }

    @objc private func importTapped() {
        camera.startImport(deleting: false, includeVideos: includeVideos)
    }

    @objc private func importDeleteTapped() {
        camera.startImport(deleting: true, includeVideos: includeVideos)
    }

    @objc private func deleteOnlyTapped() {
        camera.startImport(deleting: true, includeVideos: true, importNew: false)
    }

    @objc private func stopTapped() {
        camera.stop()
    }

    @objc private func showTapped() {
        guard let first = camera.report?.photos.first else { return }
        camera.closeReport()
        dismiss(animated: true) { [onShowPhoto] in onShowPhoto?(first) }
    }

    @objc private func closeTapped() {
        if camera.phase == .done { camera.closeReport() }
        dismiss(animated: true)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if camera.phase == .done { camera.closeReport() }
    }
}

import Photos
import UIKit

/// Asks for the library, then shows the viewer. Starts watching for cameras (or the self-test).
final class RootViewController: UIViewController {
    private var viewer: ViewerController?
    private let messageLabel = UILabel()
    private let settingsButton = UIButton(configuration: .filled())
    private var isLoading = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        messageLabel.textColor = UIColor.white.withAlphaComponent(0.8)
        messageLabel.font = .systemFont(ofSize: 17, weight: .medium)
        messageLabel.numberOfLines = 0
        messageLabel.textAlignment = .center
        settingsButton.configuration?.title = "Open Settings"
        settingsButton.configuration?.cornerStyle = .large
        settingsButton.addTarget(self, action: #selector(openSettings), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [messageLabel, settingsButton])
        stack.axis = .vertical
        stack.spacing = 20
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
        ])
        settingsButton.isHidden = true
        NotificationCenter.default.addObserver(self, selector: #selector(becameActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        if SelfTest.isRequested { SelfTest.prepare() }
        checkAccess()
    }

    @objc private func becameActive() {
        // Back from Settings with access now.
        if viewer == nil { checkAccess() }
    }

    private func checkAccess() {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized, .limited:
            load()
        case .notDetermined:
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in
                DispatchQueue.main.async { self.checkAccess() }
            }
        default:
            messageLabel.text = "Fotoschau shows the photos of your library and needs access to them.\n\nSettings → Privacy & Security → Photos → Fotoschau → Full Access"
            settingsButton.isHidden = false
        }
    }

    private func load() {
        guard viewer == nil, !isLoading else { return }
        isLoading = true
        messageLabel.text = ""
        settingsButton.isHidden = true
        PhotoStore.shared.load { [weak self] in
            self?.showViewer()
        }
    }

    private func showViewer() {
        isLoading = false
        let viewer = ViewerController()
        addChild(viewer)
        viewer.view.frame = view.bounds
        viewer.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(viewer.view)
        viewer.didMove(toParent: self)
        self.viewer = viewer
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        if SelfTest.isRequested {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { SelfTest.run(viewer: viewer) }
        } else {
            CameraImport.shared.start()
        }
    }

    @objc private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }

    override var childForStatusBarHidden: UIViewController? { viewer }
    override var childForStatusBarStyle: UIViewController? { viewer }
    override var childForHomeIndicatorAutoHidden: UIViewController? { viewer }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

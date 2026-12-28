import PhotosUI
import UIKit
import VisionKit

/// Fotos von Papierzetteln (Walters Wunsch 15.12.): Im offenen LaTeX-Dokument kommt ihr Text an die Stelle, auf die er
/// danach tippt (CanvasController.startPhotoText, Frage mit mode "fotos"); im Ordner schreibt Claude daraus ein neues
/// LaTeX-Dokument (LibraryView, SyncEngine.requestTexFromPhotos). Aufgenommen mit dem Dokumentenscanner des Systems
/// (mehrere Zettel nacheinander, gerade gerückt und zugeschnitten); wo es ihn nicht gibt (Simulator) und lange gedrückt
/// aus den Fotos der Mediathek.
///
/// In Mathias' App derselbe Weg als Vortragsmodus (Wunsch 15.12.): Fotos von Tafel oder Folien in einem Vortrag, an
/// die Stelle, auf die er tippt, oder ans Ende in den Abschnitt „Talk notes“ (Frage mit vortrag "stelle" bzw. "ende");
/// er fotografiert weiter, während Claude arbeitet. Dort nimmt die gewöhnliche Kamera ohne Blitz auf (ganzes Bild; der
/// Blitz war im Vortrag zu auffällig), lange gedrückt gibt es auch den Scanner
enum PaperPhotos {
    /// Höchstens so viele Fotos je Auftrag (wie der Server, MAX_ASK_FOTOS)
    static let maxCount = 12
    /// Längste Seite eines hochgeladenen Fotos in Pixeln: Handschrift bleibt gut lesbar, ein Foto hat meist 300 bis
    /// 700 KB (der Server nimmt bis 6 MB je Foto)
    static let maxSide: CGFloat = 2000
    /// Über dem Bild der Stelle (für den Claude des Projekts)
    static let caption = "Insert the text from the photos of paper notes here (pink frame)."
    /// Vortragsmodus (Mathias' App): an die Stelle bzw. ans Ende
    static let talkCaption = "Add the content of the photos from the talk here (pink frame)."
    static let talkEndCaption = "Add the content of the photos from the talk at the end (section Talk notes)."

    /// Die Fotos als JPEG, höchstens `maxSide` groß (aufwendig: nicht auf dem Hauptthread)
    static func jpegs(_ images: [UIImage]) -> [Data] {
        images.prefix(maxCount).compactMap { image in autoreleasepool { jpeg(image) } }
    }

    private static func jpeg(_ image: UIImage) -> Data? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let long = max(pixels.width, pixels.height)
        guard long >= 1 else { return nil }
        let factor = min(1, maxSide / long)
        let size = CGSize(width: max((pixels.width * factor).rounded(), 1), height: max((pixels.height * factor).rounded(), 1))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        format.preferredRange = .standard
        // Gezeichnet statt nur umkodiert: So steht das Foto aufrecht (Ausrichtung der Kamera), was auch immer der Leser
        // der Datei aus ihr macht
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.7) { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    /// „the photo“ bzw. „the 3 photos“
    static func named(_ count: Int) -> String { count == 1 ? "the photo" : "the \(count) photos" }

    #if DEBUG
    /// Nur für Tests im Simulator (dort gibt es keine Kamera): `count` Zettel mit Text in Schreibschrift
    static func samples(_ count: Int) -> [UIImage] {
        (0..<max(1, min(count, maxCount))).map { i in
            let size = CGSize(width: 1200, height: 1600)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = true
            return UIGraphicsImageRenderer(size: size, format: format).image { c in
                UIColor(red: 0.98, green: 0.97, blue: 0.92, alpha: 1).setFill()
                c.fill(CGRect(origin: .zero, size: size))
                let font = UIFont(name: "Noteworthy-Bold", size: 52) ?? .systemFont(ofSize: 52)
                let lines = i == 0
                    ? ["Notes \(i + 1)", "", "Lemma. The value of the game", "is the limit of the values", "of the finite games.", "",
                       "Proof: by induction on n."]
                    : ["Notes \(i + 1)", "", "Remark. The limit exists", "because the values are", "monotone and bounded."]
                for (n, line) in lines.enumerated() {
                    (line as NSString).draw(at: CGPoint(x: 90, y: 110 + CGFloat(n) * 95),
                                            withAttributes: [.font: font, .foregroundColor: UIColor(white: 0.12, alpha: 1)])
                }
            }
        }
    }

    /// Nur für Tests im Simulator: `count` Fotos einer Tafel (Vortragsmodus), quer, Kreide auf Grün. Die zweite zeigt
    /// dieselbe Tafel mit einer Zeile mehr (so muss nur sie dazukommen), die dritte eine neue
    static func boardSamples(_ count: Int) -> [UIImage] {
        (0..<max(1, min(count, maxCount))).map { i in
            let size = CGSize(width: 1600, height: 1000)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = true
            return UIGraphicsImageRenderer(size: size, format: format).image { c in
                UIColor(red: 0.16, green: 0.29, blue: 0.24, alpha: 1).setFill()
                c.fill(CGRect(origin: .zero, size: size))
                let font = UIFont(name: "Noteworthy-Bold", size: 58) ?? .systemFont(ofSize: 58)
                let first: [String] = ["Theorem 1 (Doob).", "Let (X_n) be a martingale", "with sup E|X_n| < ∞.",
                                       "Then X_n converges a.s."]
                let lines: [String] = i % 3 == 0 ? first
                    : i % 3 == 1 ? first + ["Proof: upcrossing inequality."]
                    : ["Example.", "X_n = product of n independent", "factors, each 0 or 2 w.p. 1/2:", "X_n → 0 a.s., but E X_n = 1."]
                for (n, line) in lines.enumerated() {
                    (line as NSString).draw(at: CGPoint(x: 110, y: 120 + CGFloat(n) * 140),
                                            withAttributes: [.font: font, .foregroundColor: UIColor(white: 0.93, alpha: 1)])
                }
            }
        }
    }
    #endif
}

/// Nimmt Fotos von Papierzetteln auf und gibt sie zurück, leer, wenn abgebrochen. Zeigt sich selbst über `presenter`
/// (UIKit, als Vollbild): Der Scanner des Systems verträgt es nicht, in eine fremde Navigation gesteckt zu werden
/// (iOS 26: Absturz nach dem Foto, Apple-Forum 811188), darum nicht über SwiftUI
final class PaperScanner: NSObject, VNDocumentCameraViewControllerDelegate, PHPickerViewControllerDelegate,
                          UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let completion: ([UIImage]) -> Void
    private var finished = false
    /// Hält den offenen Scanner (die Ansichten halten ihren Delegaten nur schwach)
    private static var open: PaperScanner?

    private init(completion: @escaping ([UIImage]) -> Void) {
        self.completion = completion
    }

    /// Ob es die Kamera mit dem Scanner gibt (nicht im Simulator)
    static var canScan: Bool { VNDocumentCameraViewController.isSupported }

    /// Den Scanner zeigen; mit `library` (oder ohne Kamera) stattdessen die Fotos der Mediathek zur Auswahl, mit
    /// `camera` die gewöhnliche Kamera ohne Blitz (ein Foto, das ganze Bild; Vortragsmodus; ohne Kamera wie ohne
    /// `camera`). Geht vorne gerade etwas zu (etwa die Nachfrage nach dem Namen), erst danach
    static func present(from presenter: UIViewController?, library: Bool = false, camera: Bool = false,
                        completion: @escaping ([UIImage]) -> Void) {
        guard let front = frontmost(from: presenter) else { return completion([]) }
        if let transition = front.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { _ in
                DispatchQueue.main.async {
                    PaperScanner.show(on: PaperScanner.frontmost(from: presenter) ?? front, library: library,
                                      camera: camera, completion: completion)
                }
            }
            return
        }
        show(on: front, library: library, camera: camera, completion: completion)
    }

    private static func show(on presenter: UIViewController, library: Bool, camera: Bool,
                             completion: @escaping ([UIImage]) -> Void) {
        let scanner = PaperScanner(completion: completion)
        open = scanner
        let controller: UIViewController
        if !library, camera, UIImagePickerController.isSourceTypeAvailable(.camera) {
            let picker = UIImagePickerController()
            picker.sourceType = .camera
            picker.cameraCaptureMode = .photo
            // Ohne Blitz (Mathias 15.12. abends: im Vortrag zu auffällig); einschalten kann er ihn in der Kamera selbst.
            // Beim Scanner gibt es dafür keine Schnittstelle, sein Blitz steht auf Automatik
            let flash = UIImagePickerController.isFlashAvailable(for: picker.cameraDevice)
            if flash { picker.cameraFlashMode = .off }
            NSLog("Fotos: Kamera, %@", flash ? "Blitz aus" : "das Gerät hat keinen Blitz")
            picker.delegate = scanner
            picker.modalPresentationStyle = .fullScreen
            controller = picker
        } else if !library, canScan {
            NSLog("Fotos: Scanner%@", camera ? " (keine Kamera für ein gewöhnliches Foto)" : "")
            let scan = VNDocumentCameraViewController()
            scan.delegate = scanner
            scan.modalPresentationStyle = .fullScreen
            controller = scan
        } else {
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = PaperPhotos.maxCount
            config.selection = .ordered
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = scanner
            controller = picker
        }
        presenter.present(controller, animated: true)
    }

    /// Wer gerade ganz vorne ist (über `start`, sonst über dem Fenster). Auch für die Mediathek der Foto-Dokumente
    /// (PhotoLibraryPicker)
    static func frontmost(from start: UIViewController?) -> UIViewController? {
        var front = start?.viewIfLoaded?.window != nil ? start : nil
        if front == nil {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let windows = scenes.flatMap(\.windows)
            front = (windows.first { $0.isKeyWindow } ?? windows.first)?.rootViewController
        }
        while let next = front?.presentedViewController, !next.isBeingDismissed { front = next }
        return front
    }

    private func finish(_ images: [UIImage], _ controller: UIViewController) {
        guard !finished else { return }
        finished = true
        controller.dismiss(animated: true) { [self] in
            completion(images)
            Self.open = nil
        }
    }

    // MARK: Scanner

    func documentCameraViewController(_ controller: VNDocumentCameraViewController,
                                      didFinishWith scan: VNDocumentCameraScan) {
        let count = min(scan.pageCount, PaperPhotos.maxCount)
        finish((0..<count).map { scan.imageOfPage(at: $0) }, controller)
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        finish([], controller)
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        NSLog("Fotos: Scanner gescheitert: %@", error.localizedDescription)
        finish([], controller)
    }

    // MARK: Kamera (ein gewöhnliches Foto)

    func imagePickerController(_ picker: UIImagePickerController,
                               didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        finish([info[.originalImage] as? UIImage].compactMap { $0 }, picker)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        finish([], picker)
    }

    // MARK: Mediathek

    /// Gesammelte Bilder in der gewählten Reihenfolge (nur auf dem Hauptthread geändert)
    private final class Collected {
        var images: [UIImage?]
        init(_ n: Int) { images = Array(repeating: nil, count: n) }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard !results.isEmpty else { return finish([], picker) }
        let collected = Collected(results.count)
        let group = DispatchGroup()
        for (i, result) in results.enumerated() where result.itemProvider.canLoadObject(ofClass: UIImage.self) {
            group.enter()
            result.itemProvider.loadObject(ofClass: UIImage.self) { object, _ in
                DispatchQueue.main.async {
                    collected.images[i] = object as? UIImage
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) { [self] in finish(collected.images.compactMap { $0 }, picker) }
    }
}

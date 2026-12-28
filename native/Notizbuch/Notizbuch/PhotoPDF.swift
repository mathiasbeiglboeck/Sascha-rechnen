import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Fotos im Notizbuch (Wunsch Mathias 28.12.: „wenn ich am iPad ein Foto mache, dann möchte ich das auch im Notizbuch
/// öffnen können. Es soll dort in ein PDF umgewandelt werden, das sich halt so verhält wie ein PDF mit weißen Seiten
/// … dass ich dieses Bild anmalen kann“). Jedes Foto wird eine weiße A4-Seite: das Foto oben, so groß es mit schmalem
/// Rand passt, darunter Platz zum Schreiben. Danach ist es ein PDF-Dokument wie jedes andere: Striche, leere Seiten
/// einfügen, Ask (der Claude am Mac bekommt wie bei jedem PDF das Bild der Seite samt Foto und das PDF selbst),
/// Teilen, Export.
///
/// Woher: in der Bibliothek der Knopf mit dem Foto (Antippen: aus der Mediathek wählen, lange drücken: auch Kamera und
/// Scanner), aus anderen Apps über „Öffnen in“ oder Teilen (Info.plist bietet die App für Bilder an), über „Import“.
/// Mehrere Fotos auf einmal werden ein Dokument mit einer Seite je Foto, in der gewählten Reihenfolge
enum PhotoPDF {
    /// Ein Foto, fertig fürs PDF: JPEG (aufrecht, sRGB, höchstens `maxSide`), seine Größe in Pixeln, die Aufnahmezeit
    /// (aus den EXIF-Daten der Datei; bei der Kamera jetzt)
    struct Photo: @unchecked Sendable {
        let jpeg: Data
        let pixels: CGSize
        let taken: Date?
    }

    /// Höchstens so viele Fotos aus der Mediathek je Dokument
    static let maxCount = 30
    /// Längste Seite eines Fotos im PDF in Pixeln: am Bildschirm scharf (die Seite ist am iPad Pro quer gut 2400
    /// Pixel breit), und eine Seite hat meist 0,5 bis 1,5 MB (das PDF geht an alle Geräte und an den Mac)
    static let maxSide: CGFloat = 3000
    static let quality: CGFloat = 0.8
    /// A4 hoch in PDF-Punkten
    static let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
    /// Weißer Rand um das Foto (gut 7 mm)
    static let margin: CGFloat = 20

    // MARK: Erkennen und laden

    /// Ist die Datei ein Bild (JPEG, HEIC, PNG …)? Nach dem Inhalt, nicht nach der Endung; ein PDF ist keins
    static func isImage(_ url: URL) -> Bool {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let id = CGImageSourceGetType(source) as String?, let type = UTType(id),
              type.conforms(to: .image), !type.conforms(to: .pdf) else { return false }
        return CGImageSourceGetCount(source) > 0
    }

    /// Das Foto einer Datei: aufrecht (Ausrichtung aus den EXIF-Daten), verkleinert, ohne das ganze Bild zu entpacken
    /// (ImageIO). nil, wenn es kein lesbares Bild ist
    static func photo(contentsOf url: URL) -> Photo? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) > 0 else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: Int(maxSide),
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let pixels = CGSize(width: image.width, height: image.height)
        return encode(pixels: pixels, taken: takenDate(properties)) { size in
            UIImage(cgImage: image).draw(in: CGRect(origin: .zero, size: size))
        }
    }

    /// Ein Foto aus der Kamera oder dem Scanner (schon aufrecht zu zeichnen), höchstens `maxSide` groß
    static func photo(_ image: UIImage, taken: Date? = Date()) -> Photo? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        return encode(pixels: pixels, taken: taken) { size in image.draw(in: CGRect(origin: .zero, size: size)) }
    }

    /// Zeichnet das Bild (höchstens `maxSide` groß) auf Weiß und macht ein JPEG in sRGB daraus. Gezeichnet statt nur
    /// umkodiert: So steht es aufrecht und hat die Farben, die jeder Leser des PDFs gleich zeigt
    private static func encode(pixels: CGSize, taken: Date?, draw: (CGSize) -> Void) -> Photo? {
        let long = max(pixels.width, pixels.height)
        guard long >= 1 else { return nil }
        let factor = min(1, maxSide / long)
        let size = CGSize(width: max((pixels.width * factor).rounded(), 1), height: max((pixels.height * factor).rounded(), 1))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        format.preferredRange = .standard
        let jpeg = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: quality) { c in
            UIColor.white.setFill()
            c.fill(CGRect(origin: .zero, size: size))
            draw(size)
        }
        return Photo(jpeg: jpeg, pixels: size, taken: taken)
    }

    /// Aufnahmezeit aus den EXIF-Daten (mit Zeitzone, wenn die Datei sie nennt, sonst die des Geräts)
    private static func takenDate(_ properties: [CFString: Any]?) -> Date? {
        let exif = properties?[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let tiff = properties?[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        guard let text = (exif?[kCGImagePropertyExifDateTimeOriginal] as? String)
                ?? (tiff?[kCGImagePropertyTIFFDateTime] as? String) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        if let offset = exif?[kCGImagePropertyExifOffsetTimeOriginal] as? String {
            formatter.dateFormat = "yyyy:MM:dd HH:mm:ssxxx"
            if let date = formatter.date(from: text + offset) { return date }
        }
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        formatter.timeZone = .current
        return formatter.date(from: text)
    }

    // MARK: Das PDF

    /// Wo das Foto auf der Seite liegt (PDF-Punkte, Ursprung oben links): oben, waagrecht in der Mitte, so groß es mit
    /// dem Rand passt. Darunter bleibt die Seite weiß
    static func frame(for pixels: CGSize) -> CGRect {
        let box = page.insetBy(dx: margin, dy: margin)
        guard pixels.width > 0, pixels.height > 0 else { return box }
        let s = min(box.width / pixels.width, box.height / pixels.height)
        let w = pixels.width * s, h = pixels.height * s
        return CGRect(x: page.midX - w / 2, y: margin, width: w, height: h)
    }

    /// Das PDF: je Foto eine weiße A4-Seite mit dem Foto oben. Das JPEG kommt, wie es ist, ins PDF (Quartz übernimmt es,
    /// statt es neu zu kodieren)
    static func pdf(_ photos: [Photo]) -> Data {
        UIGraphicsPDFRenderer(bounds: page).pdfData { c in
            for photo in photos {
                c.beginPage()
                UIColor.white.setFill()
                c.fill(page)
                guard let provider = CGDataProvider(data: photo.jpeg as CFData),
                      let image = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true,
                                          intent: .defaultIntent) else { continue }
                UIImage(cgImage: image).draw(in: frame(for: photo.pixels))
            }
        }
    }

    // MARK: Name

    /// Der Name des Dokuments: der Dateiname, wenn er etwas sagt (nicht „IMG_1234“ und dergleichen), sonst „Photo“ bzw.
    /// „Photos“ mit Datum und Uhrzeit der Aufnahme (wie „Notes …“ bei einem neuen Notizbuch), kurz wie in Wien üblich:
    /// „Photos 28.12. 22:25“, das Jahr nur, wenn es nicht dieses ist. Die Karte in der Bibliothek zeigt etwa 19 Zeichen
    /// und kürzte längere Namen in der Mitte, gerade beim Tag („Photos 2…ec at 22:25“, Runden 409 und 410)
    static func title(for photos: [Photo], file: URL? = nil, now: Date = Date()) -> String {
        if let file {
            let name = file.deletingPathExtension().lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty && !isCameraName(name) { return name }
        }
        let when = photos.first?.taken ?? now
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = Calendar.current.isDate(when, equalTo: now, toGranularity: .year)
            ? "d.M. HH:mm" : "d.M.yyyy HH:mm"
        return (photos.count == 1 ? "Photo " : "Photos ") + format.string(from: when)
    }

    /// Namen, die Kameras und Apps vergeben: IMG_1234, IMG_E1234, IMG-20261228-WA0001, DSC01234, PXL_20261228_…,
    /// FullSizeRender, Screenshot 2026-12-28 at …, WhatsApp Image 2026-…, image, eine UUID …
    static func isCameraName(_ name: String) -> Bool {
        let patterns = [
            #"^(IMG|DSC|DSCF|DSCN|DSCI|_DSC|PXL|MVIMG|PANO|Photo|Foto|Bild|image|picture|FullSizeRender|Screenshot|Bildschirmfoto|WhatsApp Image)([ _-]*[A-Z]?\d.*)?$"#,
            #"^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}.*$"#,
            #"^\d[\d _-]*$"#,
        ]
        return patterns.contains { name.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }
}

/// Fotos aus der Mediathek wählen (ohne Zugriff auf die ganze Mediathek: Die Auswahl läuft im System). Gibt Kopien der
/// Dateien in der gewählten Reihenfolge zurück, in einem eigenen Ordner unter tmp (danach löschen), leer, wenn
/// abgebrochen. Aus der Datei statt als UIImage: So bleibt die Aufnahmezeit, und ImageIO verkleinert jedes Foto, ohne
/// es ganz zu entpacken (30 Fotos zu 12 Megapixeln wären sonst gut 1,4 GB auf einmal)
final class PhotoLibraryPicker: NSObject, PHPickerViewControllerDelegate {
    /// Hält die offene Auswahl (die Ansicht hält ihren Delegaten nur schwach)
    private static var open: PhotoLibraryPicker?
    private let completion: (_ files: [URL], _ folder: URL) -> Void
    private var finished = false

    private init(completion: @escaping (_ files: [URL], _ folder: URL) -> Void) {
        self.completion = completion
    }

    static func present(limit: Int, completion: @escaping (_ files: [URL], _ folder: URL) -> Void) {
        guard let front = PaperScanner.frontmost(from: nil) else { return }
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = limit
        config.selection = .ordered
        // Das Foto, wie es in der Mediathek aussieht (auch bearbeitet), in seinem eigenen Format (HEIC liest ImageIO)
        config.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: config)
        let delegate = PhotoLibraryPicker(completion: completion)
        open = delegate
        picker.delegate = delegate
        front.present(picker, animated: true)
    }

    /// Gesammelte Kopien, je Auswahlplatz eine (aus mehreren Threads)
    private final class Collected: @unchecked Sendable {
        private let lock = NSLock()
        private var files: [URL?]
        init(_ n: Int) { files = Array(repeating: nil, count: n) }
        func set(_ i: Int, _ url: URL) { lock.lock(); files[i] = url; lock.unlock() }
        var all: [URL] { lock.lock(); defer { lock.unlock() }; return files.compactMap { $0 } }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard !finished else { return }
        finished = true
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("fotos-" + UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let collected = Collected(results.count)
        let group = DispatchGroup()
        // Erst wenn die Auswahl ganz weg ist: Danach geht gleich das neue Dokument auf (ein Vollbild über der Bibliothek)
        group.enter()
        picker.dismiss(animated: true) { group.leave() }
        for (i, result) in results.enumerated() {
            let provider = result.itemProvider
            // Das eigene Format des Fotos (meist HEIC oder JPEG), sonst irgendein Bild
            let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true }
                ?? (provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) ? UTType.image.identifier : nil)
            guard let type else { continue }
            group.enter()
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                // Die Datei gibt es nur während dieses Aufrufs
                if let url {
                    let copy = folder.appendingPathComponent("\(i)-" + url.lastPathComponent)
                    do {
                        try FileManager.default.copyItem(at: url, to: copy)
                        collected.set(i, copy)
                    } catch {
                        NSLog("Fotos: Kopie von %@ gescheitert: %@", url.lastPathComponent, error.localizedDescription)
                    }
                } else {
                    NSLog("Fotos: Foto %ld nicht geladen: %@", i + 1, error?.localizedDescription ?? "-")
                }
                group.leave()
            }
        }
        group.notify(queue: .main) { [self] in
            completion(collected.all, folder)
            Self.open = nil
        }
    }
}

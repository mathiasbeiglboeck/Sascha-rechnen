import SwiftUI
import VisionKit

/// Kamera, die QR-Codes liest, etwa den Einrichtungs-QR-Code des Notizbuchs am Mac-Bildschirm (wie in Stille).
/// `found` bekommt jeden gelesenen Text und sagt, ob er passt; dann ist das Scannen fertig.
struct ScannerView: UIViewControllerRepresentable {
    let found: (String) -> Bool

    static var available: Bool { DataScannerViewController.isSupported }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
                                                isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Bool
        init(found: @escaping (String) -> Bool) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in items {
                if let text = code.payloadStringValue, found(text) {
                    scanner.stopScanning()
                    return
                }
            }
        }
    }
}

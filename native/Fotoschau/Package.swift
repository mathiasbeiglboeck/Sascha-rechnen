// swift-tools-version:5.9
//
// Fotoschau – photo viewer for the Mac.
// Build and install with ./build.sh (assembles Fotoschau.app with the
// "Return in Finder" helper inside and signs it).

import PackageDescription

let package = Package(
    name: "Fotoschau",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "Fotoschau",
            path: "Sources/Fotoschau"
        ),
        .executableTarget(
            name: "FotoschauHelper",
            path: "Sources/FotoschauHelper"
        ),
    ]
)

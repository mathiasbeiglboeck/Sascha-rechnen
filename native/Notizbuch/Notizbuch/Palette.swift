import SwiftUI
import UIKit

/// Die sechs Farben der Leiste oben (Stiftfarben) sind die einzigen Farbtöne der App (Wunsch 6.12.: „in general in the
/// app, please try to use only the colors which we have fixed in the color scheme at the top of the app“). Daneben gibt es
/// nur Weiß, Schwarz und Grautöne für Papier, Hintergründe, Text und Trennlinien, dazu Systemmenüs, die iPadOS selbst
/// zeichnet (etwa ein rotes „Delete“). Blau, Rot, Grün und Orange wie in Mathias' Notizen (aus seinem Bild gemessen,
/// Display P3)
enum Palette {
    static let black = UIColor(red: 0.10, green: 0.10, blue: 0.11, alpha: 1)
    static let gray = UIColor(red: 0.66, green: 0.66, blue: 0.68, alpha: 1)
    static let blue = UIColor(displayP3Red: 0x1D / 255.0, green: 0x45 / 255.0, blue: 0x8A / 255.0, alpha: 1)
    static let red = UIColor(displayP3Red: 0x6B / 255.0, green: 0x13 / 255.0, blue: 0x0A / 255.0, alpha: 1)
    static let green = UIColor(displayP3Red: 0x2B / 255.0, green: 0x64 / 255.0, blue: 0x53 / 255.0, alpha: 1)
    static let orange = UIColor(displayP3Red: 0xE8 / 255.0, green: 0x9F / 255.0, blue: 0x43 / 255.0, alpha: 1)

    /// In der Reihenfolge der Leiste
    static let all: [UIColor] = [black, gray, blue, red, green, orange]
    static let names = ["Black", "Gray", "Blue", "Red", "Green", "Orange"]

    /// Dieselben Farben in sRGB für HTML, CSS und Linien, die an andere Geräte gehen (wie COLORS in viewer.html). Alle
    /// sechs liegen im sRGB-Raum, die Werte sind also dieselben Farben, nur gerundet
    static let blackHex = "#1a1a1c"
    static let grayHex = "#a8a8ad"
    static let blueHex = "#05468f"
    static let redHex = "#750200"
    static let greenHex = "#036652"
    static let orangeHex = "#f59b25"
}

extension Color {
    /// Die Farben der Leiste für SwiftUI
    static let paletteBlack = Color(uiColor: Palette.black)
    static let paletteGray = Color(uiColor: Palette.gray)
    static let paletteBlue = Color(uiColor: Palette.blue)
    static let paletteRed = Color(uiColor: Palette.red)
    static let paletteGreen = Color(uiColor: Palette.green)
    static let paletteOrange = Color(uiColor: Palette.orange)
}

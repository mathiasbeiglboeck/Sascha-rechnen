# BoulderCam (native iPhone-App)

Kamera zum Selbstfilmen beim Bouldern: Handy aufstellen, klettern, abspringen und den Versuch verzögert anschauen.

- Großes Bild: die Frontkamera **verzögert** (10 s bis 2 min, Standard 30 s), ungespiegelt wie ein abgespieltes Video. Gewählt wird das Kameraformat mit dem größten Bildausschnitt (4:3 bei den meisten iPhones), Bildstabilisierung, Center Stage und Verzeichnungskorrektur sind aus.
- **Lauter / Leiser** verlängert bzw. verkürzt die Verzögerung in 2-s-Schritten (das Menü oben bietet runde Werte); der neue Wert blitzt groß auf.
- Klein unten links: das **Live-Bild**, gespiegelt wie bei einer normalen Selfie-Kamera, zum Ausrichten. **Doppelt tippen** aufs kleine Bild tauscht: dann füllt das Live-Bild den Schirm und die Wiederholung ist klein (der rote Knopf nimmt weiter die Wiederholung auf); doppelt tippen auf eines der beiden tauscht zurück.
- **Zoom**: zwei Finger auf dem großen Bild zoomen (bis 5×), ein Finger verschiebt den Ausschnitt, Doppeltipp oder die Zoom-Anzeige oben rechts setzt zurück. Der Ausschnitt gilt gleichzeitig für Live-Bild und Wiedergabe; im Puffer liegt immer das ganze Bild.
- **Aufnahmeknopf**: nimmt das verzögerte Video ab der Stelle auf, die beim Drücken gezeigt wird, bis zur Stelle beim zweiten Drücken, höchstens aber bis zu dem Moment, in dem man gedrückt hat (dann stoppt sie von selbst; eine Aufnahme ist also nie länger als die Verzögerung); das Video (mit Ton) kommt in Fotos, und zwar nur der Ausschnitt, der beim ersten Drücken zu sehen war (dafür wird nach dem Stoppen neu kodiert).
- Die letzten 2 min 10 s liegen als H.264 im Speicher (etwa 1 MB pro Sekunde), nichts landet ungefragt auf dem Gerät.
- Nur die Frontkamera. Welche Drehung sie für hochkant braucht, liest die App bei iOS ab (RotationCoordinator), sobald das Handy aufrecht steht, und merkt es sich (die Frontkamera des iPhone Air braucht 0° statt der üblichen 90°).
- Die Bilder werden immer hochkant gepuffert; steht das Handy beim Aufnehmen quer, wird das gespeicherte Video gedreht, damit Fotos es richtig zeigt.

## Zwei Geräte (Kamera + Bildschirm)
Oben rechts wählt man „Nur dieses Gerät“, „Zwei Geräte: dieses filmt“ oder „Zwei Geräte: dieses zeigt“ (iPhone oder iPad, beliebig kombiniert).
- Die beiden verbinden sich von selbst und direkt über Apples Peer-to-Peer-WLAN (MultipeerConnectivity, verschlüsselt), ohne Internet und ohne Router, sobald auf beiden BoulderCam offen ist. Beim ersten Mal fragt iOS nach dem Zugriff aufs lokale Netzwerk.
- **Kamera-Gerät**: filmt (Front- oder Rückkamera, Knopf oben), zeigt sein eigenes Live-Bild und schickt die H.264-Bilder (etwa 4 Mbit/s) hinüber. Es puffert selbst nichts.
- **Bildschirm-Gerät**: puffert, zeigt verzögert, zoomt, nimmt auf und speichert in seine Fotos, wie sonst ein Gerät allein. Das kleine Live-Bild kommt von der Kamera. Die Verzögerung stellt man mit − / + oder dem Menü ein (die Lautstärketasten liefert iOS nur an eine laufende Kamera). Aufnahmen sind hier ohne Ton.
- Die Zeit der Kamera wird beim ersten Bild auf die eigene Uhr umgerechnet; reißt die Verbindung ab, verbindet sich das Bildschirm-Gerät von selbst wieder.
- `PeerLink.swift`: Verbindung und Bildformat für die Übertragung.
- **Mac** (Apple-Chip): dieselbe App läuft dort als iPad-App. „Nur dieses Gerät“ filmt mit der eingebauten Kamera im Deckel (Querformat, Live-Bild gespiegelt, Wiederholung nicht), „Zwei Geräte: dieses zeigt“ zeigt das Bild eines iPhones, „dieses filmt“ schickt das Mac-Bild an ein anderes Gerät. Die Verzögerung ändern − / + (Lautstärketasten gibt es dort nicht), Aufnahmen landen in Fotos am Mac. Im Vollbild (Darstellung › Vollbildmodus) füllt das Bild die ganze Höhe; ist das Fenster breiter als hoch, stehen Live-Bild, Aufnahmeknopf und Einstellungen links neben dem Bild.

Braucht iOS 17.2 (Lautstärketasten über `AVCaptureEventInteraction`).

## Aufbau
- `CameraEngine.swift`: Kamera, Ringpuffer, verzögerte Wiedergabe (`AVSampleBufferDisplayLayer` mit eigener Zeitbasis, die um die Verzögerung hinter dem neuesten Bild läuft), Aufnahme der Wiederholung.
- `VideoEncoder.swift`: H.264-Kodierer (VideoToolbox, Schlüsselbild jede Sekunde).
- `ClipWriter.swift`: schreibt die schon kodierten Bilder plus Ton in eine .mov und legt sie in Fotos ab.
- `CameraView.swift` (Wiedergabe mit Lautstärketasten, Live-Bild), `BoulderCamApp.swift`: Oberfläche.

## Bauen und installieren
1. `./build-ipa.sh` baut `build/BoulderCam.ipa` ohne Signatur.
2. Mit AltServer („Sideload .ipa“) aufs iPhone spielen, oder `BoulderCam.xcodeproj` in Xcode öffnen und direkt aufs Gerät spielen.

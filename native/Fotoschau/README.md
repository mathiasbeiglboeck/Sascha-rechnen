# Fotoschau

Foto-Anschau-App für den Mac (macOS 14 oder neuer), gebaut für Mathias.

## Bedienung

| Taste | Wirkung |
|---|---|
| Return im Finder | markierte Fotos in Fotoschau öffnen (⌘A, dann Return: alle Fotos des Ordners) |
| ← → ↑ ↓, Leertaste | voriges / nächstes Foto |
| ⌘F · Esc | Vollbild (nur das Foto) · zurück zur Ansicht mit Vorschaubildern links |
| + · − | schrittweise hineinzoomen (bis 100 %) · hinauszoomen |
| O | sofort 100 %; noch einmal O: ganzes Foto |
| Doppelklick | 100 % an dieser Stelle; ziehen verschiebt |
| K | Rahmen zum Zuschneiden und Begradigen (Return = fertig, Esc = abbrechen) |
| L · R | Foto um 90° nach links · nach rechts drehen |
| A · ⇧A | Kopie in den Ordner „Auswahl“ am Schreibtisch · Kopie wieder entfernen |
| S · ⌘C | Foto teilen (siehe unten) · kopieren, ⌘V fügt es in einem anderen Programm ein |
| E | EXIF-Daten; zweites E: nur Blende, Belichtungszeit, ISO, Brennweite, Weißabgleich; drittes E: aus |
| ⌫ · ⌘Z | Foto in den Papierkorb, das nächste kommt · zurücklegen (auch mehrmals) |

Im Zuschneide-Rahmen: Ecken und Kanten ziehen, innen verschieben, außerhalb drehen;
Schieberegler oder ← → (mit ⇧ in 1°-Schritten) begradigen, ⌘ + Ziehen entlang des
Horizonts legt eine Linie, die waagrecht wird; R dreht um 90° nach rechts, L (oder ⇧R) nach
links, X tauscht Hoch/Quer.

Zuschneiden und Drehen verändern die Originale nie. Zuschnitte und Drehungen merkt sich Fotoschau
(`~/Library/Application Support/Fotoschau/edits.json`); A legt das zugeschnittene Foto
in „Auswahl“ ab, ein späterer Zuschnitt oder L/R aktualisiert die Kopie dort.
L/R drehen auch einen Zuschnitt mit: Es bleibt derselbe Ausschnitt.

⌫ (auch ⌘⌫ wie im Finder) legt das gezeigte Original ohne Rückfrage in den Papierkorb;
seine Kopie in „Auswahl“ und sein Zuschnitt bleiben. ⌘Z legt es an seinen Platz zurück,
solange Fotoschau dieselben Fotos zeigt; danach im Papierkorb mit Rechtsklick → „Put Back“.
Während der Zuschneide-Rahmen offen ist, tut ⌫ nichts.

## Teilen

S (oder der Teilen-Knopf rechts oben im Fenster) zeigt unten im Bild eine Leiste. Ein Klick oder der Buchstabe
unter dem Symbol wählt das Programm, Esc schließt sie.

| Taste | Programm | Was geschieht |
|---|---|---|
| W | WhatsApp | öffnet das Foto, dort den Chat wählen |
| S · T | Signal · Telegram, sobald sie am Mac installiert sind | Fenster des Programms, oder Chat öffnen und ⌘V |
| A · E · M | AirDrop · Mail · Messages | Fenster von macOS |
| O | „Other …“ | Teilen-Menü von macOS (Notes, Reminders …) |

- Von selbst gesendet wird nichts, das letzte Wort hat immer das andere Programm.
- Fotoschau nimmt den kürzesten Weg, den das Programm anbietet: seine Teilen-Erweiterung, sonst öffnet es das Foto
  (wie „Open With“ im Finder), sonst kommt es nur nach vorne. In den letzten beiden Fällen ist das Foto auch
  kopiert, ⌘V im Chat geht also immer.
- WhatsApp hat am Mac keine Teilen-Erweiterung und fehlt deshalb im Teilen-Menü von macOS, es öffnet aber Bilder
  (nachgesehen am 29.12.2026, Version 26.45.75).
- Weitergegeben wird eine Kopie, nie das Original. JPEG, PNG und GIF bleiben unverändert; HEIC, RAW und alles
  andere wird ein JPEG in voller Größe, Zuschnitt und Drehung sind drin. Aufnahmedaten samt Ort bleiben in der Datei.
- Die Kopien liegen im temporären Ordner (`Fotoschau-share`). Was älter als ein Tag ist, räumt das nächste Teilen weg.

## Mediathek (Apple Fotos)

⌘L zeigt alle Fotos der Mediathek (ohne Videos), älteste zuerst, ab der zuletzt gezeigten Stelle.
Beim ersten Mal fragt macOS, ob Fotoschau auf die Fotos zugreifen darf.

| Taste | Wirkung in der Mediathek |
|---|---|
| ⌫ · ⌘Z | zum Löschen vormerken, das nächste kommt (nochmals ⌫: Vormerkung weg) · letzte Vormerkung zurück |
| ⌘⌫ | alle vorgemerkten löschen; macOS fragt einmal, danach etwa 30 Tage in „Recently Deleted“ |
| ⇧⌘M | nur die vorgemerkten zeigen |
| F | Favorit an / aus |
| ⌘D | Löschkandidaten suchen: fast gleiche Serien, unscharfe, alte Screenshots, Belege |

- Mit iCloud-Fotos gelten Löschen und Favoriten auf allen Geräten.
- Vormerkungen bleiben über Neustarts (`deletion-marks.json`).
- Die Suche schlägt nur vor. Favoriten schlägt sie nie vor. Sie nimmt nur Bilder, die am Mac liegen, und
  merkt sich ihre Ergebnisse (`cleanup-cache.json`). Die Grenzen stehen in `PhotoJudge` (`CleanupScan.swift`).
- Zuschneiden und Drehen gibt es in der Mediathek nicht.
- Ist das Original nur in iCloud, kommt zuerst eine kleine Fassung, dann die gute. Alle Pixel und die
  EXIF-Daten lädt Fotoschau erst beim Zoomen bzw. mit E.

## Kamera und Speicherkarte

Steckt Mathias seine Sony A7C II per USB-Kabel an, öffnet der Helfer Fotoschau, die neuen Fotos und Videos
kommen ohne Frage in die Mediathek, und was dort nachweislich identisch liegt, wird auf der Karte gelöscht
(Entscheidung von Mathias, 29.12.2026). Am Ende steht da, was importiert und was gelöscht wurde. Ist dann nichts
mehr auf der Karte, ist sie auch schon ausgeworfen, und die Kamera kann ab. War die Karte von Anfang an leer,
geht Fotoschau gleich wieder zu.

An der Kamera muss „MSC“ gewählt sein, nicht „MTP“ (fest einstellen: MENU → Setup → USB → USB Connection Mode →
MassStorage(MSC), dann fragt sie nicht jedes Mal). Fotoschau merkt sich die USB-Seriennummer der ersten A7C II;
nur diese eine Kamera zählt. Bei allen anderen Kameras, Speicherkarten und USB-Sticks mit Kamera-Ordnern fragt
es vorher. Von Hand geht es mit ⌘I, dann fragt es immer.

Menü Fotoschau → „When a Camera Is Connected“: fragen, von der Sony ohne Frage importieren, von der Sony ohne
Frage importieren und auf der Karte löschen (Voreinstellung), oder nichts tun.

- Fotos kommen aus `DCIM`, Videos aus `DCIM` und bei Sony aus `PRIVATE/M4ROOT/CLIP` (die kleinen Proxy-Kopien
  in `SUB` nicht). Ein Häkchen in der Frage lässt die Videos weg; ihre Größe steht daneben.
- Jede Kopie wird aus der Mediathek zurückgelesen und per SHA-256 mit der Karte verglichen. Nur was gleich ist,
  gilt als importiert, und nur dann löscht „Import and Delete from Card“ das Foto oder Video auf der Karte.
  Klappt etwas nicht, bleibt es auf der Karte. Von einer Festplatte mit Kamera-Ordnern (etwa einer Sicherung)
  und von einem Netzlaufwerk löscht Fotoschau nie.
- Meldet die Kamera danach ein Problem mit ihrer Bilddatenbank: „Recover Image DB“ im Kameramenü, das löscht
  keine Fotos oder Videos.
- Mit einem Sony-Video verschwinden auch seine Begleitdateien (Beschreibung `C0001M01.XML`, Vorschaubild, Proxy).
- Was schon in der Mediathek ist, wird nicht noch einmal importiert. Fotoschau merkt sich in `imported.txt` je
  Datei die SHA-256 und dazu Name, Größe und Datum. Was auf der Karte bleibt („Import Only“), erkennt es daran,
  ohne die Datei noch einmal zu lesen; gelöscht wird nie ohne den vollen Vergleich. Anders Importiertes findet es
  über Name, Größe bzw. Länge und Aufnahmezeit, dann entscheidet der Vergleich.
- Was nach einem Import in der Mediathek gelöscht wurde, bleibt auf der Karte.
- Videos, die macOS nicht abspielen kann (manche 4:2:2-Formate), werden nicht importiert, sondern gemeldet.
  Die Aufnahmezeit eines Sony-Videos kommt aus der kleinen XML-Datei daneben.

## Return im Finder

Das erledigt ein kleiner Helfer ohne Fenster („Fotoschau Helper“, liegt in der App unter
`Contents/Library/LoginItems`, startet bei der Anmeldung). Einmalig braucht es zwei
Erlaubnisse, die nur Mathias geben kann:

1. **Bedienungshilfen** (Privacy & Security → Accessibility): „Fotoschau Helper“ einschalten
   (der Eintrag gehört dem Helfer selbst). Damit sieht er die Return-Taste, und zwar nur, solange der Finder
   vorne ist. Was in anderen Programmen getippt wird, läuft nie durch ihn.
2. **Automation**: Die Frage „“Fotoschau” wants access to control “Finder”“ mit „Allow“
   beantworten (später: Privacy & Security → Automation → Fotoschau → Finder). Damit fragt
   der Helfer den Finder, welche Dateien markiert sind. Dafür muss die Haupt-App
   `NSAppleEventsUsageDescription` in ihrer Info.plist haben, sonst lehnt macOS ohne Frage ab.

Beim ersten A fragt macOS außerdem, ob Fotoschau auf den Schreibtisch zugreifen darf.

Der Helfer übergibt die markierten Fotos direkt an Fotoschau (öffnet der Finder sie, fragt er bei
vielen Fotos „Are you sure you want to open 46 items?“) und lässt dann den Finder Fotoschau.app
öffnen, damit Fotoschau nach vorne kommt. Liegen die Fotos in Documents, Downloads oder iCloud
Drive, fragt macOS dabei einmalig, ob Fotoschau dort lesen darf.

Return bleibt, wo es hingehört, wenn ein Name gerade bearbeitet wird, im Suchfeld, in Dialogen, in Spotlight,
mit gedrückter Sondertaste und wenn keine Fotos markiert sind (Ordner usw.: Umbenennen wie
gewohnt). Fotos umbenennen: Rechtsklick → Umbenennen, oder auf den Namen klicken.
Ausschalten: Menü Fotoschau → „Open Photos with Return in Finder“. Protokoll:
`~/Library/Logs/Fotoschau/helper.log`.

## Bauen

```
zsh build.sh            # baut, signiert, installiert nach /Applications
```

build.sh beendet nichts: Ist Fotoschau offen, installiert es nicht und sagt das. Der Helfer der alten
Version läuft weiter, bis Fotoschau das nächste Mal geöffnet wird und ihn ersetzt.

Selbsttest (ohne Tastatur, macht Bildschirmfotos der Zustände):

```
/Applications/Fotoschau.app/Contents/MacOS/Fotoschau --selftest <Ordner mit Fotos> <Ausgabeordner>
```

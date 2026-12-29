# Fotoschau für iPad und iPhone

Die Mediathek Foto für Foto durchgehen, wie Fotoschau am Mac: älteste zuerst, ein Foto füllt den Bildschirm,
wischen fürs nächste. Oberfläche auf Englisch (wie am Mac). Ab iOS/iPadOS 17, eine App für iPad und iPhone
(Bundle-ID `de.beiglboeck.fotoschau.ios`).

## Bedienung

- **EXIF-Zeile** unten links, von Anfang an an: Blende · Zeit · ISO · Brennweite · Weißabgleich (wie das zweite E am Mac).
  Tipp auf die Zeile: alle Daten. Info-Knopf: Zeile aus/an. Ohne die Datei auf dem Gerät (nur in iCloud) liest
  Fotoschau nur den Anfang der Datei, das geht auch für große Fotos schnell.
- **Mistkübel**: merkt das Foto zum Löschen vor, ohne Frage, und zeigt gleich das nächste. Auf einem vorgemerkten
  Foto nimmt er die Vormerkung zurück. Oben rechts zählt der rote Knopf **Delete N** mit.
- **Delete N**: löscht alle vorgemerkten Fotos auf einmal. iOS fragt dabei genau einmal („Allow Fotoschau to delete
  N photos?“). Gelöschte Fotos liegen 30 Tage unter „Recently Deleted“ (mit iCloud-Fotos auf allen Geräten).
- **Übersicht** (Knopf oben links): „All“ zeigt alle Fotos (Tipp = dorthin), „Marked“ die vorgemerkten. Dort nimmt ein
  Tipp die Vormerkung zurück, ein zweiter setzt sie wieder; unten „Delete N Photos“.
- **Teilen** (Knopf mit dem Pfeil nach oben, neben dem Herz): das iOS-Teilen-Menü mit dem Foto selbst, also der
  Datei, wie sie in der Mediathek liegt (unbearbeitet: das Original Byte für Byte mit allen EXIF-Daten; in Fotos
  bearbeitet: die bearbeitete Fassung), unter ihrem eigenen Namen. WhatsApp, Signal, Telegram, Nachrichten, AirDrop
  und Mail erscheinen dort, sobald sie auf dem Gerät sind (fehlt eine App in der Reihe: ganz rechts „More“, dort
  einschalten). Liegt das Foto nur in iCloud, lädt es zuerst (der Knopf dreht sich so lange). „Save Image“ fehlt mit
  Absicht, das Foto ist ja schon in der Mediathek. Die Kopie liegt im temporären Ordner der App, bis zum nächsten
  Teilen oder Start.
- **Herz**: Favorit (wie in der Fotos-App, gilt überall). Abzeichen oben rechts: „♥ Favorite“, „✕ Marked for deletion“.
- Doppeltipp: 100 % an der Stelle, noch einmal: ganzes Foto. Zwei Finger zoomen. Einfacher Tipp blendet die Knöpfe aus.
- Vormerkungen und das zuletzt gezeigte Foto bleiben über das Beenden hinaus.
- Mit Tastatur am iPad: ← → (Leertaste) blättern, ⌫ vormerken, ⌘⌫ vorgemerkte löschen, ⌘Z letzte Vormerkung zurück,
  F Favorit, E EXIF (Zeile → alles → aus), G Übersicht, S teilen. Solange die Übersicht, das Import-Fenster oder das
  Teilen-Menü offen ist, gehören die Tasten diesen.

## Kamera oder Karte am USB-C-Anschluss

Fotoschau merkt eine angesteckte Kamera (oder einen Kartenleser), solange die App offen ist; von selbst starten kann
iPadOS keine App. Sind neue Fotos oder Videos drauf, erscheint einmal pro Anstecken ein Fenster (sonst über den gelben
Knopf oben rechts):

- **Import**: neue Fotos und Videos in die Mediathek, die Karte bleibt, wie sie ist.
- **Import and Delete from Card**: dasselbe, und danach geht jede Datei von der Karte, aber nur, wenn ihre Kopie in
  der Mediathek wieder ausgelesen wurde und Byte für Byte gleich ist (SHA-256). Bei Sony-Videos gehen die
  Begleitdateien mit (XML, Vorschaubild, Proxy).
- Ist nichts Neues drauf, aber schon Importiertes: **Delete N from Card** (mit derselben Prüfung).
- Schalter „Include videos“; „Stop“ beendet nach der laufenden Datei.

Wie am Mac: Jede Datei wird von der Karte gelesen und ihr SHA-256 gebildet, eine zweite, eigene Lesung wird die Kopie,
die Fotos übernimmt; die Kopie muss gleich sein. Schon Vorhandenes erkennt Fotoschau am Verlauf
(`imported.txt`) oder am Dateinamen und Aufnahmezeitpunkt in der Mediathek, gelöscht wird es aber nur nach dem
Byte-Vergleich. Was nach einem Import in der Mediathek gelöscht wurde, wird weder neu importiert noch von der Karte
gelöscht. Ein iPhone oder iPad am Kabel lässt Fotoschau in Ruhe.

Technik: ImageCaptureCore (`ICDeviceBrowser`, `ICCameraFile.requestReadData`, `ICCameraDevice.requestDeleteFiles`).
iOS fragt beim ersten Mal, ob Fotoschau auf angeschlossene Kameras zugreifen darf, und beim ersten Löschen eventuell,
ob es die Kamera steuern darf. Ungetestet mit echter Kamera: ob die Sony im Modus „Massenspeicher“ ihre Videos aus
PRIVATE/M4ROOT zeigt (die Fotos in DCIM sicher).

## Bauen und testen (am MacBook Pro)

```
git clone -b <Zweig> https://github.com/mathiasbeiglboeck/sascha-rechnen /tmp/fs-ios
zsh /tmp/fs-ios/native/Fotoschau-iOS/build.sh sim            # iPad-Simulator: Selbsttest, Bilder in /tmp/fotoschau-ios-selftest
zsh /tmp/fs-ios/native/Fotoschau-iOS/build.sh sim <UDID>     # anderer Simulator (etwa iPhone Air)
zsh /tmp/fs-ios/native/Fotoschau-iOS/build.sh device pro     # aufs iPad Pro am Kabel (nur nach Mathias' Wort)
```

Der Selbsttest (`-selftest`) läuft in der App: Er findet die sechs Testfotos aus `TestPhotos/` (gemacht mit
`make_test_photos.py`, Sollwerte in `expected.txt`), prüft ihre EXIF-Zeilen, Vormerken, Weiterblättern, Übersicht,
Löschen (nur zum Schein), Favorit, Teilen (das Teilen-Menü geht auf, die geteilte Datei ist Byte für Byte das Foto
aus der Mediathek, die Knöpfe überlappen nicht; Bild des Menüs `sim-share-sheet.png` vom Simulator), Drehen, die
Kartenregeln und den Weg in die Mediathek (Kopie hinein, zurücklesen,
vergleichen; dabei kommt jedes Mal ein Foto `fotoschau-importtest-….jpg` in die Simulator-Mediathek). Ergebnis:
`Documents/selftest/log.txt` mit `DONE pass=N fail=M` und Bildschirmfotos.

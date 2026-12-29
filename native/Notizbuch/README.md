# Notizbuch (native iPad- und iPhone-App)

Handschriftliche Notizen auf dünn grau kariertem A4 und Notizen auf PDFs, mit PencilKit.

- Seiten liegen untereinander und werden vertikal gescrollt; im Notizbuch kommt automatisch eine neue Seite dazu, sobald auf der letzten geschrieben wird.
- Am iPad schreibt nur der Pencil, der Finger scrollt und zoomt.
- Stift mit 5 Farben und 5 Dicken, Radierer (löscht ganze Striche), Rückgängig.
- Markdown (`.md`, über „Importieren“, „Öffnen in“ oder den Briefkasten) wird einmal auf A4-Seiten gesetzt, mit Formeln wie in
  den Antworten von „Claude fragen“; danach ist es ein PDF-Dokument wie jedes andere (der Text ist nicht bearbeitbar).
- Apple Pencil Pro: **Drücken** schaltet das Lasso ein und aus (seit 15.12., vorher blendete es alle Menüs aus),
  **Doppeltippen** wechselt zwischen Stift und Radierer, **zweimal hin und her drehen** (knapp über dem Blatt, wie beim
  Schweben: vier Drehungen im Wechsel binnen 2 s, je etwa 25° oder mehr; Aufsetzen oder Wegheben zählt neu) wechselt
  ebenfalls zum Lasso, noch einmal gedreht zum Stift. Ist die Leiste ausgeblendet, sagt ein kurzer Hinweis, was gilt.
- iPad (ab iPadOS 26) in der Zeile oben: Antippen der **Uhrzeit** führt zu den Notizbüchern, des **Datums** blendet Leiste
  und Tabs aus und wieder ein (erneutes Öffnen bringt sie auch zurück), von **WLAN und Akku** wechselt es ohne Pencil Pro
  zwischen Stift und Radierer.
- iPad mit Pencil Pro (Wunsch 15.12.; Modelle in PencilPro.swift, sonst ab dem ersten Drücken): Antippen von **Akku** (oder
  WLAN) blendet das **Menü ganz aus** und wieder ein, ebenso das Datum; einen eigenen Knopf dafür gibt es nicht (der Pfeil
  aus Build 350 ist wieder weg), Stift ↔ Radierer geht per Doppeltippen. Ausgeblendet stehen oben nur noch **Uhrzeit** und
  **Akku**: Akku antippen holt das Menü zurück, Uhrzeit antippen führt zu den Notizbüchern. Ein offenes Suchfeld geht mit
  weg und kommt mit dem Menü zurück. Ein Minimalmenü gibt es dort nicht.
- iPad ohne Pencil Pro: Der Knopf ganz rechts in der Leiste wechselt zum **Minimalmenü** (Wunsch 13.12.): vier kleine
  Symbole ganz am linken Rand, ihre Mitte auf 2/3 der Höhe (von unten): Stift, Radierer, Lasso und zurück zur ganzen
  Leiste. Das Gerät merkt sich, welches Menü gilt; das Datum blendet auch das Minimalmenü aus.
- **Sprechblasen** von „Claude fragen“: lang drücken (0,4 s), dann ziehen verschiebt sie (Wunsch 13.12.). Sie bleiben an
  dieser Stelle relativ zu ihrer Frage; das merkt sich nur dieses Gerät.
- **Lasso-Auswahl mit zwei Fingern** (Wunsch 13.12.): Zwei Finger auf oder um die Auswahl vergrößern, verkleinern und
  drehen sie wie ein Foto (unter 4° bleibt sie gerade, unter 4 % gleich groß); hebt ein Finger ab, legt PencilKit die
  Striche so ab (Rückgängig geht). Neben der Auswahl zoomen zwei Finger die Seite wie immer. Nutzt PencilKits interne
  Verformung einer Auswahl (SelectionTransform.swift: PKTiledView transformingSelection…, Abbildung in Koordinaten der
  Zeichnung). Danach endet die Auswahl (PencilKit zeigte sonst keine passende Markierung mehr; für eine weitere Änderung
  neu auswählen; PencilKitSelection.Glow, ein Paket kann das in der Info.plist unter BNSelectionGlow festlegen). Fehlt
  die Verformung auf einem iPadOS, zoomt einfach die Seite. Paket 335 (c33ddb1, BNSelectionGlow deselect), Testrunden
  test/lasso-zoom/rc-runde*.md.
- **Vortragsmodus** (Wunsch 15.12., Mathias' App): In LaTeX-Dokumenten steht in der Leiste eine **Kamera**. Antippen
  öffnet die Kamera ohne Blitz (ein Foto, das ganze Bild; der Blitz war im Vortrag zu auffällig), lange drücken bietet
  auch den Scanner des Systems für Tafel oder Folien (mehrere Fotos nacheinander, gerade gerückt; sein Blitz steht auf
  Automatik und lässt sich nur in ihm abschalten), Fotos aus der Mediathek und „Talk Mode“. Danach auf die Stelle
  tippen, an die der Inhalt soll, oder „At the End“: Der Claude des Projekts schreibt ihn in die .tex, am Ende in einen
  Abschnitt „Talk notes“ (vor Literaturverzeichnis und Anhang). Wer keine Stelle wählt (neue Fotos, ein anderes
  Werkzeug, Dokument zu, iPad gesperrt), bekommt die Fotos ans Ende; nur „Cancel“ verwirft sie. Mit Talk Mode (gefüllte
  Kamera) gehen sie ohne Nachfrage ans Ende. Weiter fotografieren geht jederzeit: Die Aufträge warten am Server und
  kommen der Reihe nach dran, die Zahl neben der Kamera zeigt, wie viele noch offen sind. Dieselbe Tafel noch einmal
  fotografiert: Claude übernimmt nur, was neu ist (er vergleicht mit dem Dokument und dem Foto davor). Setzte der Mac
  das Dokument neu, während Fotos hinaufgingen, gehen sie mit dem neuen Seitenstand trotzdem hinauf. Server: Frage mit
  mode "fotos" und vortrag "stelle" oder "ende" („ende“ gilt auch mit älterem Seitenstand). Walters App hat denselben
  Knopf für Papierzettel, ohne „At the End“. Testrunde test/vortrag/rc-runde.md.
- Daten: `Dokumente/Notizbuch/<id>/` mit `meta.json`, `drawing.data` (PKDrawing über alle Seiten, 768 Punkte breites Seitenkoordinatensystem) und bei PDFs `source.pdf`. Der Ordner ist in der Dateien-App unter „Auf meinem iPad > Notizbuch“ sichtbar.
- Übersicht, Ordner (Wunsch 29.12.): als **Liste** (Standard, eine schmale Zeile je Ordner: Stern, Zeichen der Ordnerart,
  Name, rechts geteilt bzw. „kept 2 weeks“ und die Zahl der Dokumente) oder als Kacheln; umschalten mit dem Knopf links
  oben neben dem Zahnrad (je Gerät gemerkt). Dokumente ohne Ordner stehen unter der Liste weiter als Kacheln. Jeder Ordner
  hat einen **Stern** (Zeile links, Kachel oben links, auch im Menü beim langen Drücken): Ordner mit Stern stehen oben, in
  der Liste in einem eigenen Block, unter sich wie die übrigen (temp zuerst, dann nach Namen). Die Sterne gelten je Konto
  auf allen Geräten (Server `src/favoriten.js`, neueste Änderung gewinnt); ein älterer Server kennt sie nicht, dann
  bleiben sie auf dem Gerät und gehen hinauf, sobald er sie kennt. Umbenennen nimmt den Stern mit, Auflösen und Löschen
  nehmen ihn weg. Testrunde test/ordner-liste/rc-runde.md.
- Übersicht, langes Drücken auf ein Dokument: Rename, Move to Folder, **Copy to Folder** (seit 7.12.: eine eigene Kopie mit
  neuer ID, Striche und PDF wie jetzt im Original, danach unabhängig; im selben Ordner heißt sie „<Name> copy“; meta.json
  trägt `copiedFrom`). Claudes Fragen und Antworten, Lücken und Teilen-Links bleiben beim Original, und die Kopie eines
  LaTeX-Dokuments ist ein fester Abzug ohne Edit, Suggestion, Typeset und Lücken.

Sync zwischen iPad und iPhone und der Briefkasten für KI-Agenten laufen über den Server in `server/` (Einrichtung dort im README, Nutzung in `BRIEFKASTEN.md`).

## Bauen und installieren (AltStore)
1. `./build-ipa.sh` baut `build/Notizbuch-<Nummer>.ipa` ohne Signatur. Die Versionsnummer ist die Zahl der Commits
   bis zu diesem Stand, steigt also mit jedem neuen Stand; „+“ heißt: mit ungespeicherten Änderungen an den Quellen.
2. Die .ipa mit AltServer („Sideload .ipa“) aufs iPad bzw. iPhone spielen.
3. Welche App drauf ist, steht unten in den Sync-Einstellungen (Zahnrad in der Übersicht): dieselbe Nummer, dazu
   Zeit und Kennung des Commits (bei „+“ die Zeit des Bauens). AltStore und die iPad-Einstellungen zeigen dieselbe
   Nummer als Version.

Alternativ `Notizbuch.xcodeproj` in Xcode öffnen und direkt aufs angeschlossene Gerät spielen.

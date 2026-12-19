# Walters Notizbuch einrichten

Walter bekommt eine eigene Ausgabe der App („Notizbuch“ auf dem Home-Bildschirm, Bundle-ID
`de.beiglboeck.notizbuch.walter`), ein eigenes Konto am selben Server und einen eigenen Ordner `Walter` in Mathias'
iCloud (`Claude icloud/Notizbuch/Walter`), den Mathias mit ihm teilt. Seine Ordner sind Projekte am Mac wie Mathias'
iCloud-Projekte. Die Anleitung für Walter selbst ist ein eigenes Dokument (Claude Doc „Notizbuch – Anleitung für
Walter“).

Jeder Schritt hier nur mit Mathias' OK. Nichts davon läuft von selbst.

## 1. Server und Helfer (zugleich Mathias' eigenes Update)

Am Pro, im Terminal:

```sh
~/Documents/ClaudeCode/Sascha/notizbuch-server-aktualisieren.sh claude/project-thread-o5pd5k
cd ~/Documents/ClaudeCode/Sascha/notizbuch-build && zsh native/Notizbuch/claude-fragen/einrichten.sh
```

Der Server lief am 6.12. früh noch mit 56b1451 (Deploy 5.12. 23:44); das ist ein Vorfahre von o5pd5k, das Update
nimmt also nichts weg.

## 1b. Mathias' App 287 aufs iPad Pro (nach Schritt 1)

Die App braucht den neuen Server. Am Air, iPad Pro per Kabel am Air, eine Zeile:

```sh
P=mathiasbeiglbock@mathiass-macbook-pro:Documents/ClaudeCode/Sascha/notizbuch-patches/luecken-teilen-287; scp $P/Notizbuch-287.zip $P/ipad-installieren.sh /tmp/ && zsh /tmp/ipad-installieren.sh
```

Das Skript prüft Bundle-ID und Nummer der App, sichert vorher die Daten der App auf den Schreibtisch des Air und
installiert über die alte App (nichts wird gelöscht). App 287 = Commit 0ee6f97: Lücken und Typeset, Ordner teilen,
Nutzung (Zahnrad › Sync), Annotate als Tinte, Suche im PDF, A4 gestapelt, neues Lasso-Menü.

## 2. Walters Konto

```sh
cd ~/Documents/ClaudeCode/Sascha/notizbuch-build/native/Notizbuch && ./walter-konto.sh
```

Legt das Konto `walter` an (Name Walter Schachermayer, Wurzel `Walter`), gibt dem Hauptkonto den Namen „Mathias“ (so
steht es bei geteilten Ordnern) und gibt Walters Einrichtungslink aus: `notizbuch-walter://setup?url=…&key=walter.…`,
darunter Server und Key einzeln zum Eintippen. Der Link ist sein persönlicher Schlüssel. `./walter-konto.sh link` zeigt
ihn wieder (ändert nichts am Konto), `sperren` macht einen neuen (der alte gilt dann nicht mehr), `aus` schaltet das
Konto ab (seine Dokumente bleiben).

Eigenes Link-Schema seit 6.12. abends: Walters App nimmt `notizbuch-walter://` an, Mathias' App `notizbuch://`, beide
lesen beim Einsetzen beide. So landet Walters Link auf einem iPad mit beiden Apps nie in Mathias' App. Der erste
TestFlight-Build 1.294 (294) kennt nur `notizbuch://setup?…` (gleicher Rest). Mit ihm auf Mathias' iPad: Link nicht
öffnen, Server und Key in Walters App von Hand eintragen.

Walters Name steht bei geteilten Ordnern und ist der Autor jeder neuen .tex, die er anlegt, auch in einem mit ihm
geteilten Ordner (legt Mathias eine an, ist er es). Ein Konto, das noch „Walter“ heißt, bekommt beim erneuten Aufruf
von `./walter-konto.sh` den vollen Namen.

## 3. iCloud-Ordner teilen

Der Helfer legt innerhalb einer Minute `iCloud Drive › Claude icloud › Notizbuch › Walter` an. Im Finder: Rechtsklick ›
Share › Collaborate, Walters Apple-ID, „Can make changes“. Darin landen alle Ordner, die Walter im Notizbuch anlegt.

## 4. TestFlight (einmal)

1. App Store Connect › Apps › + › New App: iOS, Name im Store eindeutig (etwa „Notizbuch Walter“; auf dem iPad heißt
   die App trotzdem „Notizbuch“), Sprache English, Bundle-ID `de.beiglboeck.notizbuch.walter`, SKU `notizbuch-walter`.
   Fehlt die Bundle-ID in der Liste: erst das Archiv bauen (Punkt 2 hier, es registriert sie), oder unter
   developer.apple.com › Identifiers anlegen.
2. Archiv bauen (lädt nichts hoch): `cd ~/Documents/ClaudeCode/Sascha/notizbuch-build/native/Notizbuch && ./build-walter.sh archive`
3. Hochladen: `./build-walter.sh upload`. Die Verschlüsselungsfrage ist beantwortet (keine eigene Verschlüsselung).
4. TestFlight › External Testing › neue Gruppe „Walter“ › Tester: Walters E-Mail-Adresse. Der erste Build braucht Apples
   Beta-Prüfung (meist unter einem Tag); dafür unter Test Information eine kurze Beschreibung und eine Feedback-Adresse.
   Ohne Prüfung ginge nur Internal Testing, dafür müsste Walter Mitglied im App-Store-Connect-Team werden.

TestFlight-Builds laufen nach 90 Tagen ab: rechtzeitig `archive` und `upload` wiederholen.

Weitere Builds: Die Version bleibt 1.294, nur die Build-Nummer steigt (`BN_NUMBER` = Zahl der Commits, muss größer als
die letzte sein). Apple prüft meist nur den ersten Build einer Version für externe Tester. Die interne Gruppe „Intern“
(Mathias) bekommt jeden Build von selbst; der Gruppe „Walter“ muss man ihn in App Store Connect zuordnen (TestFlight ›
Build › Groups › +), dann bekommt Walter eine Mitteilung und aktualisiert in TestFlight.

## 5. Walter

TestFlight-Einladung annehmen, „Notizbuch“ installieren, dann den Einrichtungslink auf dem iPad antippen (in der
Mail-App), „Apply“. Ist der Link nicht antippbar: kopieren, in Walters App auf der Startseite links oben das Zahnrad ›
„Setup Link“ › Paste › „Apply“ (ab dem zweiten Build). Oder Server und Key von Hand eintragen. In den Einstellungen
steht dann unter Account „Walter Schachermayer“. Ohne Verbindung legt „Neuer Ordner“ nichts an, sondern sagt, dass
erst der Link nötig ist (sonst entstünde ein gewöhnlicher Ordner ohne „New LaTeX Document“; einen solchen macht lange
Drücken › „Make iCloud Project“ zum Projekt).

## Was Walters Ausgabe anders macht

Gebaut mit `BN_EDITION=walter BN_URL_SCHEME=notizbuch-walter` (Edition.swift): Lasso-Menü Speak, Typeset, + Space,
Edit, Edit+, Undo Edit (nur wenn es etwas zurückzunehmen gibt), Ask, Ask+ und Cut, Copy, Delete (keine Suggestions,
keine Stufe −, kein Duplicate; Annotate hatte er vom 6.12. bis 19.12., seitdem nicht mehr: Mathias wollte sein nächstes
Update wie die eigene App, ohne was Walter nicht braucht oder zu kompliziert ist). Seit 19.12. abends (Mathias: „I would
not leave out voice, the countdown, and the talk mode for him. Just leave out the gray ink privacy and a note and a note
plus and the minus versions.“) auch bei ihm: Ask per Sprache samt Lasso um eine leere Stelle (Speak | Ask Ask+), der
Countdown (braucht den Server ab 99xvsb: Konten bekommen die Prognose ihrer eigenen Fragen) und der Vortragsmodus als
zweiter Abschnitt des Kamera-Menüs („Board or Slides in a Talk“; der erste bleibt „Paper Notes“, Antippen scannt
Zettel, mit Talk Mode ein Foto ohne Blitz ans Ende). Nicht bei ihm: privates Grau, Ausblenden des Menüs per Akku.
Live-Teilen per Link ja (seit 6.12. abends); kein „Send to Claude/ChatGPT“, kein Zeigestift, keine Lernwörter; die
Leiste bleibt immer eingeblendet (seit 9.12.: Drücken am Pencil Pro und Antippen des Datums blenden nichts aus, kein
Einklappen); jeder neue Ordner ist ein Projekt am Mac in seinem iCloud-Ordner. Er sieht nur seine eigenen Ordner und
die, die Mathias mit ihm teilt; der Nutzungszähler zeigt ihm nur seine eigene Woche, Mathias beide.

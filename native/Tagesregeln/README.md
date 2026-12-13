# Tagesregeln

iPad-App mit Widget für den Abend-Check-in: Für jede Tagesregel antippen, ob sie heute eingehalten wurde (✓) oder nicht
(✗), und die Sammlung des Tages 1–5 (1 zerstreut, 3 gemischt, 5 ruhig und ganz bei einer Sache). Die Liste kommt aus
„Sammeln & Erledigen“ (Notizbuch, Ordner me), Seite 4: A1, H1–H3, T1–T3, K1–K3 und S.

- **Widget** (groß: zwei Spalten; schmal: eine Spalte): Regeln mit ✓/✗ und den letzten 7 Tagen als Punkte, Sammlung
  1–5 mit Balken. Derselbe Knopf noch einmal löscht den Eintrag. „‹ Gestern“ zum Nachtragen (springt nach 15 Minuten
  von selbst auf heute zurück). Ein Tag dauert bis 4 Uhr früh.
- **App**: dasselbe zum Eintragen, Statistik (7/30/90 Tage/alle: Anteil eingehalten, Serien, Sammlung im Verlauf,
  Sammlung an Tagen mit und ohne eine Regel), Verlauf zum Nachtragen, Regeln ändern (Einstellungen).
- **Abgleich** zwischen den iPads über den Notizbuch-Server wie bei Stille: eine gemeinsame Datei
  `/api/pdf/tagesregeln`, je Tag und Regel gilt der neuere Eintrag (nie ersetzen, immer zusammenführen). Kein
  Server-Update nötig.
- **Sati** (Claude des Ordners me) bekommt nach jeder Änderung `TAGESREGELN.md` in den Mac-Ordner me
  (`POST /api/projekte/me/ops`; der Helfer am Mac legt die Datei ab und spiegelt sie für den Connector).

## Bauen und installieren

Am Mac, an dem die iPads per Kabel hängen und Xcode mit dem Apple-Konto angemeldet ist (MacBook Air):

```sh
git clone -b <Zweig> https://github.com/mathiasbeiglboeck/sascha-rechnen.git /tmp/tr-src
zsh /tmp/tr-src/native/Tagesregeln/install-device.sh \
  --zugang mathiasbeiglbock@mathiass-macbook-pro:Documents/ClaudeCode/Sascha/notizbuch-zugang.txt pro mini
```

Geräte: `pro` (iPad Pro 11"), `mini` (iPad mini 5), `alt` (iPad Pro 12,9") oder eine UDID. Ohne weitere Angabe legt
Xcode fehlende App-IDs und Profile im Entwicklerkonto an; `--ohne-konto` nimmt nur die Profile, die schon am Mac liegen
(das Team-Profil „*“ kennt iPad Pro und mini, nicht das 12,9"). Mit `--zugang` kommt die
Einrichtung (Server und Schlüssel) gleich in die App: `Shared/Setup.local.json` entsteht nur in der Bau-Kopie und
wird nie eingecheckt (`.gitignore`). Ohne `--zugang` in der App unter Einstellungen den Einrichtungslink einfügen
oder den QR-Code scannen (`tagesregeln://setup?url=…&key=…`; der Text des Notizbuch-QR-Codes geht auch).

Danach am iPad: Home-Bildschirm lange drücken, „Bearbeiten“ › „Widget hinzufügen“, Tagesregeln, groß.

## Prüfen

```sh
zsh Tools/check.sh            # Logik-Tests, Vorschau-Bilder nach /tmp/tagesregeln-vorschau, Simulator-Build (unsigniert)
```

Braucht keinen Simulator und kein iPad. Die Vorschau zeichnet dieselben SwiftUI-Ansichten wie das Widget
(`Tools/render/Render.swift`).

## Aufbau

- `Shared/`: in App und Widget. `Model.swift` (Regeln, Einträge, Zusammenführen, Tage), `Stats.swift` (Statistik,
  TAGESREGELN.md), `Store.swift` (Schlüsselbund mit gemeinsamer Zugriffsgruppe statt App Group: so reicht das
  Team-Profil), `Sync.swift`, `Look.swift`.
- `Widget/`: Widget, Knöpfe (App Intents), Ansichten.
- `App/`: App mit Statistik, Verlauf, Einstellungen.
- `Tests/main.swift`: Logik-Tests; `Tools/`: Prüfskript und Vorschau.

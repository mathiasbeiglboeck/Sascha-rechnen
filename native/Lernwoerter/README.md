# Lernwörter (native iPad-App für Sascha)

Sascha übt seine Lernwörter: Die App spricht ein Wort vor (österreichische Stimme, wenn am iPad geladen), er schreibt es
mit dem Stift (oder tippt es auf einer einfachen Tastatur), der Mac liest die Schrift, Sascha bestätigt das Gelesene,
dann kommt „Richtig!“ oder ein Tipp zur Rechtschreibregel und ein zweiter Versuch. Runden mit 5 oder 10 Wörtern,
Lernkartei mit fünf Fächern (wieder dran nach 0, 1, 3, 7, 14 Tagen), Statistik.

Bis Dezember 2026 war das der Modus „Lernwörter üben“ im Notizbuch (`native/Notizbuch`, LernModel.swift und
LernView.swift). Die App hat den Code fast unverändert übernommen und spricht mit **demselben Server**: Wortliste,
Protokoll und Lernstand bleiben dieselben, der Helfer am Mac liest weiter, nichts am Server oder Helfer ändert sich.

- Wortliste und Protokoll: `GET /api/lernen?since=N`, `POST /api/lernen/log` (die App), `POST /api/lernen/woerter`
  (Claude über den Connector `notizbuch_lernwoerter_ablegen`, oder Papa in der App unter „Wörter“).
- Lesen: Bild als Frage `PUT /api/doc/lernwoerter/asks/<id>` (Art „lernwort“), der Helfer am Mac antwortet mit
  `{gelesen, richtig, hinweis, unleserlich}`, die App fragt alle 0,7 s nach und löscht die Frage danach.
- Daten auf dem Gerät: `Library/Application Support/lernen.json` (Zwischenstand, falls offline), Einstellungen in den
  UserDefaults (`serverAdresse`, `serverSchluessel`, `lernStimme`, `lernMitSatz`, `lernTastatur`).

## Einrichten

Die App braucht Adresse und Schlüssel des Notizbuch-Servers. Drei Wege:

1. Beim Installieren: `bauen.sh <UDID> einrichten` startet die App mit dem Einrichtungslink
   `lernwoerter://setup?url=…&key=…` (Werte aus der config.json des Helfers am Mac, der Schlüssel wird nie ausgegeben).
   Solange die App noch nicht eingerichtet ist, gilt so ein Link ohne Rückfrage, danach nur nach „Übernehmen“.
2. Den Link anders öffnen (etwa als QR-Code mit der Kamera des iPads).
3. Von Hand: Zahnrad oben links auf der Startseite, Adresse und Schlüssel eintragen, „Speichern und prüfen“.

## Bauen und installieren

Am Mac mit Xcode (Mathias' Entwicklerkonto, Team R5W5PMUZKF), das iPad per Kabel:

```
native/Lernwoerter/bauen.sh                      # nur bauen: build/Release-iphoneos/Lernwoerter.app, build/Lernwoerter-<N>.zip
native/Lernwoerter/bauen.sh <UDID>               # bauen und installieren (über die alte App drüber, Daten bleiben)
native/Lernwoerter/bauen.sh <UDID> einrichten    # beim ersten Mal: dazu einrichten
```

Eine fertige App (Lernwoerter-<N>.zip, etwa in Sascha/notizbuch-patches/lernwoerter-app/) spielt `installieren.sh`
auf die iPads und richtet sie ein, auch ohne Kabel, wenn die iPads wach und im selben WLAN sind:

```
zsh installieren.sh              # beide iPads (iPad Pro, iPad mini), wartet, bis sie erreichbar und entsperrt sind
zsh installieren.sh <UDID>       # nur dieses
```

Bundle-ID `de.beiglboeck.lernwoerter`, nur iPad, ab iPadOS 17. Die Nummer der App ist die Zahl der Commits, die
`native/Lernwoerter` geändert haben; sie steht mit Commit und Zeit unter dem Zahnrad. Das Symbol zeichnet `symbol.py`
(Python mit Pillow) nach `Lernwoerter/Assets.xcassets/AppIcon.appiconset/icon-1024.png`.

## Testen im Simulator

Debug-Build, eigener Server und Test-Helfer wie bei den Lernwörter-Runden des Notizbuchs (nie der echte Server, nie
der laufende Helfer):

```
xcodebuild -project native/Lernwoerter/Lernwoerter.xcodeproj -scheme Lernwoerter -configuration Debug \
  -destination 'platform=iOS Simulator,id=<UDID>' -derivedDataPath $T/dd build
xcrun simctl install <UDID> $T/dd/Build/Products/Debug-iphonesimulator/Lernwoerter.app
(cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8787 --var SECRET:testkey --persist-to $T/state)
xcrun simctl openurl <UDID> "lernwoerter://setup?url=http://127.0.0.1:8787&key=testkey"
```

Test-Helfer mit dem falschen Claude: `BETTERNOTES_HELFER_HOME=$T/helfer FAKE_STATE=$T/fake node
native/Notizbuch/claude-fragen/helfer.mjs`, dazu `$T/helfer/config.json` = `{"url":"http://127.0.0.1:8787","key":"testkey",
"claude":"<repo>/native/Notizbuch/claude-fragen/test/fake-claude"}` und `$T/fake/mode.json` =
`{"mode":"ok","gelesen":"<Wort>","delayMs":1500}`.

Steuern (nur Debug-Builds): `lernwoerter://debug/lernen?fuenf | start | zeichne | fertig | schreib | ja | nein | weiter
| nochmal | nochmalrunde | selbst=1|0 | ende | statistik | einstellungen | zu | tastatur=1|0 | tippe=<Text> |
taste=<Buchstabe>|gross|loesche | radierer | state`. Jeder Befehl schreibt Zeilen „Lern-Debug: …“ ins Protokoll
(`log stream --predicate 'eventMessage CONTAINS "Lern-Debug"'`).

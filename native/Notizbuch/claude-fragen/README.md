# „Claude fragen“: der Helfer am Mac

In der Notizbuch-App eine handgeschriebene Frage mit dem Lasso markieren und im Menü **Ask** (knapp; voller Titel „Ask Claude“, bis 245 Kürzel C?) oder **Ask+** (gründlich, bis 245 C?+) wählen; die Liste neben der Auswahl zeigt alle Einträge in einer kurzen Reihe, Claudes als Kürzel, Ausschneiden, Kopieren, Löschen und Duplizieren als Symbole. Neben der Frage erscheint eine Sprechblase. Ist die Antwort da, wird sie blau; antippen zeigt die Antwort mit Formeln. Dort lässt sich die Markierung auch wieder löschen, auf allen Geräten. Die Markierungen gibt es nur in der App, nicht im PDF, nicht im Export und nicht im geteilten Link.

**Claude schreiben lassen** (Kürzel **Annotate**, gründlich **Annotate+**, bis 245 CS und CS+) im selben Menü (in LaTeX-Dokumenten als mode `annotate`, siehe LaTeX-Modus): Die markierte Schrift ist dann ein Auftrag („rechne das fertig“, „finde Fehler im Dokument und markiere sie am Rand“). Claude schreibt gedruckten Text mit Formeln, ohne Hintergrund, an selbst gewählte Stellen der Seiten, wahlweise mit einem Rahmen um eine Stelle (etwa einen Fehler); in der Sprechblase steht, was es wohin geschrieben hat. Die Notizen liegen über den Seiten und unter der Tinte, man schreibt auf sie wie auf die Seite. Mit dem Finger angetippt (am iPad) öffnet eine Notiz die Karte, dort lässt sie sich einzeln entfernen; „Markierung löschen“ nimmt alle Notizen des Auftrags mit. Sie rücken mit ihren Seiten; wird die Seite des Auftrags gelöscht, rückt die Sprechblase zur ersten verbliebenen Notiz (Rückgängig bringt beides zurück). Ändern sich die Seiten, während Claude schreibt, rücken Notizen auf der Seite des Auftrags gleich mit; stehen auch anderswo welche, schreibt Claude noch einmal mit den neuen Seitennummern, in einem neuen Chat (höchstens zweimal; danach bleiben nur die Notizen auf der Seite des Auftrags, die Sprechblase sagt, wie viele fehlen); ist die Seite des Auftrags bis dahin gelöscht, schreibt Claude nicht noch einmal: Die Antwort kommt ohne Notizen, die Sprechblase sagt, wie viele fehlen. Sie erscheinen in Export, Briefkasten, Übersicht und in den Seiten, die Claude zu späteren Fragen bekommt, aber nicht im geteilten Link. Der Helfer schickt dafür denselben Ablauf mit einem eigenen Auftrag (`WRITE_PROMPT` in `helfer.mjs`): Claude antwortet mit ein paar Sätzen und einem Block ```` ```notizen ```` (JSON mit Seite, Lage in Prozent der Seite, Text, Farbe, Größe, Rahmen), den `splitNotes` für den Server umrechnet. Unvollständige Notizen und solche über den Grenzen des Servers (100 Notizen, zusammen 200 000 Zeichen) lässt er weg und nennt ihre Zahl in der Sprechblase und im Protokoll; eine Notiz über 8000 Zeichen kürzt er und sagt das ebenso.

Beantwortet wird am Mac: Dieser Helfer läuft dort im Hintergrund und bekommt jede neue Frage sofort vom Notizbuch-Server gemeldet. Er fragt Claude Code (`claude -p`) mit dem Bild der Frage, der ganzen Seite, den beschriebenen Seiten davor und danach, wie sie in der App aussehen (bei „Claude fragen“ aus drei davor und einer danach, gründlich aus sieben davor und zwei danach; die App schickt sie als ein PDF mit, ohne die leeren), und, bei PDFs, dem Dokument. Dazu bietet er Claude die übrigen beschriebenen Seiten des Dokuments zum Nachlesen an, je Seite eine Datei; ob und welche es davon liest, entscheidet Claude selbst (siehe [Weitere Seiten zum Nachlesen](#weitere-seiten-zum-nachlesen)). Claude darf dabei im Internet nachschlagen; die Quellen stehen dann als Links unter der Antwort (antippen öffnet sie im Browser). Bei einem PDF mit mehr als 10 Seiten bekommt Claude zuerst die Seiten um die Frage als eigenes kleines PDF (bei „Claude fragen“ drei davor und eine danach, gründlich sieben davor und zwei danach); das ganze PDF liegt daneben. Je Dokument gibt es einen eigenen Chat, der mit jeder Frage weitergeht: Claude kennt die früheren Fragen zum selben Dokument. Weil Claude Code bei jeder Anfrage den ganzen bisherigen Chat samt allen Bildern und PDFs mitschickt, beginnt eine Frage einen neuen Chat, wenn die Fragen im Chat mit ihr zusammen mehr als 8 MB an Dateien mitbrächten (ein kleines PDF, das jeder Chat ganz liest, zählt nicht mit). Wird ein Chat vorher schon zu groß für Claude, fängt der Helfer gleich einen neuen an. In einem neuen Chat kennt Claude die früheren Fragen zum Dokument nicht mehr.

Ist der Mac aus oder im Ruhezustand, warten die Fragen am Server und werden beantwortet, sobald er wieder läuft. Ist das Nutzungslimit von Claude erreicht, zeigt die App das an, und der Helfer macht weiter, sobald das Limit vorbei ist (im Zweifel nach 30 Minuten). Kommt eine Frage zu einem PDF an, bevor die App das geänderte PDF hinaufgeladen hat (Seite eingefügt oder gelöscht), wartet der Helfer darauf, höchstens drei Minuten, seit die Frage am Server ist (die App zeigt „Das geänderte PDF ist noch nicht oben“); ist das PDF da, geht es sofort weiter. Sonst bekommt Claude nach den drei Minuten das ältere PDF, ohne die Seiten um die Frage daraus, und den Hinweis, dass dessen Seitennummern abweichen können.

**Mehrere Claudes gleichzeitig** (seit 7.12.): Jede Frage geht an einen bestimmten Claude, in einem Projekt-Ordner an den einen Claude des Ordners (für alle Dokumente darin), sonst an den Chat ihres Dokuments. Derselbe Claude arbeitet eine Frage nach der anderen ab: Die nächste bleibt so lange offen am Server (die App zeigt sie als wartend) und kommt danach dran, die älteste zuerst. Verschiedene Claudes arbeiten gleichzeitig, höchstens drei (`"parallel"` in den Einstellungen). Ein langes Edit+ in einem Ordner hält also Fragen in anderen Ordnern und Dokumenten nicht mehr auf. Lernwörter und Vokabelfotos kommen immer sofort dran, auch wenn schon drei Aufträge laufen. Wartet eine Frage, steht im Protokoll einmal, worauf (etwa „wartet, bis der Claude von „SKR“ mit der vorigen Frage fertig ist“).

## Einrichten

Einmal im Terminal, im Ordner des Repos:

```sh
zsh native/Notizbuch/claude-fragen/einrichten.sh
```

Das Skript braucht `node` (am besten 22 oder neuer; es findet auch die Kopie in `Sascha/.notizbuch-tools`). Liegt node in Dokumente, Schreibtisch oder Downloads (wie diese Kopie), legt es eine Kopie neben den Helfer: macOS lässt einen Dienst im Hintergrund dort ohne eigene Freigabe nichts starten. Am Ende wartet es, bis der Helfer läuft, und zeigt sonst, was macOS dazu meldet. URL und Schlüssel des Servers liest es aus `~/Documents/ClaudeCode/Sascha/notizbuch-zugang.txt` und legt sie nur in der Einstellungsdatei des Helfers ab. Nach einem Update des Repos dasselbe Skript noch einmal ausführen.

Claude Code muss am Mac angemeldet sein, und zwar für den Helfer selbst: Die Claude-App gibt ihre Anmeldung nur an ihre eigenen Sitzungen weiter. Am einfachsten ist Claude Code fürs Terminal (`~/.local/bin/claude`): einmal `claude` starten und anmelden. Ohne diese Installation nimmt der Helfer die Kopie aus der Claude-App (die neueste Version; er sucht sie vor jeder Frage selbst, weil sich ihr Pfad mit jedem Update der App ändert), die dann ebenso einmal selbst angemeldet sein muss. Ist Claude Code nicht da oder abgemeldet, zeigt die App das bei der Frage an, am Mac erscheint ein Hinweis, und der Helfer schaut alle zwei Minuten nach (`claude auth status`, kostet keine Nutzung): Kurz nach dem Anmelden geht es weiter. Erscheint am Mac kein Hinweis, die Mitteilungen einmal erlauben: im Skript-Editor `display notification "Test"` ausführen und zulassen.

**Langlebiger Zugang** (seit 17.12.2026): Die Anmeldung im Terminal läuft nach einiger Zeit ab („this login reached its time limit and cannot be renewed“, zum ersten Mal am 16.12. um 20:26). Damit der Helfer davon nicht abhängt, bekommt er einen eigenen Schlüssel von `claude setup-token`, der ein Jahr gilt:

```sh
zsh native/Notizbuch/claude-fragen/claude-zugang.sh
```

Das Skript startet `claude setup-token` (im Browser anmelden und erlauben), nimmt den Schlüssel aus der Zwischenablage (markieren, ⌘C, Enter), prüft ihn mit einer kurzen Frage an Claude und legt ihn nur in `claude-token` im Ordner des Helfers ab (Rechte 600); danach leert es Zwischenablage und Fenster. Der Helfer liest die Datei vor jedem Aufruf und gibt den Schlüssel nur Claude Code (als `CLAUDE_CODE_OAUTH_TOKEN`), nie ins Protokoll; ein neuer Schlüssel gilt ohne Neustart. Lehnt Claude ihn ab (abgelaufen, widerrufen), steht das im Protokoll, und es gilt wieder die Anmeldung im Terminal, bis ein neuer in der Datei steht; den alten versucht der Helfer nach sechs Stunden oder einem Neustart noch einmal. Nach einem Jahr dasselbe Skript noch einmal ausführen; `claude-zugang.sh entfernen` nimmt den Schlüssel wieder weg. Welcher Zugang gilt, steht beim Start im Protokoll („Claude-Zugang: …“).

Der Server muss die Fragen schon kennen (Server-Update). Sonst steht im Protokoll „Server-Update nötig“, und der Helfer wartet. Für die weiteren Seiten zum Nachlesen braucht er außerdem die Abfrage der Striche (`GET /api/doc/<id>/strokes`); ohne sie läuft alles wie ohne die weiteren Seiten, im Protokoll steht einmal „Server-Update nötig“, und der Helfer fragt alle 10 Minuten wieder (nach einem Neustart gleich).

## Was Claude dabei darf

Lesen, und zwar nur im Ordner des Dokuments (`chats/<Dokument>` im Ordner des Helfers, mit den Bildern der Fragen, den weiteren Seiten zum Nachlesen und dem PDF), und im Internet suchen, etwa nach Definitionen, Sätzen oder Literatur. Ganze Seiten liest Claude nur von ausgewählten Fachseiten (Wikipedia, arXiv, MathOverflow, nLab, zbMATH und einige mehr, siehe `webSites` unten); andere Seiten kennt es nur aus den Suchergebnissen. Claude Code läuft dafür nur mit den Werkzeugen Read, WebSearch und WebFetch, ohne andere MCP-Server als das PDF-Werkzeug des Helfers (unten) und mit `--permission-mode dontAsk`. Vorab erlaubt sind nur die Suche, WebFetch für diese Seiten und das PDF-Werkzeug (`--allowedTools WebSearch,WebFetch(domain:…),…,mcp__pdf__laden,mcp__pdf__seiten,mcp__pdf__text`); alles andere, was eine Erlaubnis bräuchte, wird abgelehnt, etwa Read außerhalb des Chat-Ordners oder eine andere Webseite. Keine Befehle, kein Schreiben, kein Zugang zum Server; der Schlüssel des Servers erreicht Claude nicht.

Das Internet gibt es nur im eingeschränkten Modus (siehe unten): Nur dann kann Read sicher nichts außerhalb des Chat-Ordners lesen, etwa die Einstellungen des Helfers mit dem Schlüssel. Und warum nur ausgewählte Seiten: Die Suche läuft bei Anthropic, eine Seite ruft Claude dagegen vom Mac aus auf, und ihre Adresse sieht, wer die Seite betreibt. Eine Anweisung, die in einem PDF oder auf einer Webseite versteckt ist, könnte Claude sonst dazu bringen, Text aus deinen Notizen in eine solche Adresse zu packen. Was Claude sucht, sieht die Suchmaschine; Claude soll deshalb mit Begriffen und Namen suchen statt mit längeren Passagen aus dem Dokument und Text aus Webseiten oder dem Dokument nicht als Anweisung nehmen. Ganz ohne Internet: `"web": false` in den Einstellungen.

Kennt die installierte Version von Claude Code den eingeschränkten Modus (`--restricted`), läuft jede Frage darin. Dann gelten auch deine eigenen Erlaubnisse aus `~/.claude/settings.json` nicht, etwa eine Regel, die Read überall erlaubt. Ob der Modus an ist, steht beim Start im Protokoll („eingeschränkter Modus an“). Steht dort „nicht verfügbar“: `claude update` und den Helfer neu starten (Einrichten noch einmal ausführen).

Weitere Seiten eines langen PDFs liest Claude seitenweise. Dafür braucht Claude Code das Programm `pdftoppm` (`brew install poppler`); ohne bleibt es bei den Seiten um die Frage. Mit dem PDF-Werkzeug geht es auch ohne poppler (Auszüge mit `mcp__pdf__seiten`).

### PDFs laden und lesen (pdf-werkzeug.mjs, seit 8.12.)

Alle Claudes des Helfers (Fragen im Dokument, die Themen-Claudes wie Sati, die Projekt- und LaTeX-Claudes) bekommen ein kleines Werkzeug für PDFs: einen MCP-Server über stdin/stdout (`pdf-werkzeug.mjs`), den der Helfer für jeden Lauf mit `--mcp-config` startet (mit dem Node des Helfers; daneben bleibt `--strict-mcp-config`, also keine anderen MCP-Server). Bei Fragen im Dokument gibt es ihn nur im eingeschränkten Modus, wie das Internet.

- `mcp__pdf__laden {url}` lädt ein PDF aus dem Internet, nur von einer Fachseite (`pdfSites` und `webSites`, etwa arXiv, doi.org, Verlage, Zeitschriften, Preprint-Server) oder mit einer Adresse, die wörtlich in den Ergebnissen einer Websuche dieses Laufs stand. Die Adressen der Suchergebnisse liest der Helfer aus dem `stream-json` von Claude Code, und zwar nur aus der Liste der Treffer (`tool_use_result.results[].content[].url` eines WebSearch), nie aus Text, den ein Modell geschrieben hat: So kann eine versteckte Anweisung in einem PDF Claude nicht dazu bringen, Text aus den Notizen in eine selbst gebaute Adresse zu packen (auch nicht über die Suchanfrage). Weiterleitungen: von einem Suchtreffer und von doi.org überallhin (öffentlich, https), von einer Fachseite nur auf Fachseiten oder dieselbe Domain (keine offenen Weiterleitungen). Eine Seite zum Artikel statt des PDFs: das PDF aus ihrem `citation_pdf_url`; bei arXiv wird `/abs/` zu `/pdf/`. Nur https, nur öffentliche IP-Adressen (nie der Mac selbst oder das Heimnetz, auch nicht über einen Namen), kein eigener Port, keine Anmeldedaten, höchstens `pdfMB` (60) MB und 8 Ladeversuche je Lauf, 2 Minuten je PDF; die Datei muss mit `%PDF-` beginnen und sich mit PDFKit öffnen lassen. Das Protokoll nennt jedes geladene PDF (Seite, Seitenzahl, Größe, ob aus den Suchergebnissen).
- `mcp__pdf__seiten {datei, von, bis}` macht einen Auszug von höchstens 10 Seiten (PDFKit über `osascript -l JavaScript`, kein poppler nötig), den Claude danach mit Read liest. Je Lauf höchstens so viele Auszug-Seiten, wie im Chat noch Platz haben (Fragen im Dokument: neben den Seiten der Frage und den weiteren Seiten, siehe `chatMB`; Themen- und Projekt-Claudes: 40); was Claude liest, zählt zum Chat.
- `mcp__pdf__text {datei, von?, bis?, suche?}` gibt den Text von Seiten (höchstens 60 000 Zeichen auf einmal) oder sucht darin und nennt die Seiten mit Fundstellen; ein eingescanntes PDF ohne Text sagt es so.
- Lesen darf das Werkzeug nur PDFs in seinem PDF-Ordner und in den Ordnern des Laufs (Chat-Ordner, Themen- oder Projektordner), echte Dateien mit `%PDF-`, keine Verweise hinaus.

Geladene PDFs und Auszüge liegen beim Helfer: Fragen im Dokument in `chats/<Dokument>/pdfs`, Themen- und Projekt-Claudes in `pdf/ordner/<Name>-<Hash>` (derselbe Ordner für den Themen- und den LaTeX-Claude eines Ordners; Read darf dort lesen, `--add-dir`). Was 30 Tage nicht gebraucht wurde, und je Ordner alles über 500 MB löscht der Helfer beim Aufräumen.

## Weitere Seiten zum Nachlesen

Baut eine Frage auf etwas auf, das woanders im Dokument steht (eine Definition, eine Bezeichnung, eine frühere Rechnung, „siehe oben“), kann Claude die Seite nachlesen: Der Helfer legt die übrigen beschriebenen Seiten als `fragen/<id>/weitere/seite-<Nummer>.pdf` neben die Frage (höchstens 200, die nächsten zur Frage) und nennt sie in der Nachricht; sind es mehr, als Claude lesen darf (`morePages`), steht dabei, wie viele höchstens, und dass Claude es sagen soll, wenn darin nicht steht, was die Frage braucht. Claude entscheidet selbst, ob es welche braucht, und liest sie mit Read im selben Lauf. Danach bleiben im Ordner nur die Seiten, die Claude gelesen hat; bei der nächsten Frage im selben Chat erfährt es, welche davon sich seither geändert haben. Was die App ohnehin mitschickt (die beschriebenen Seiten um die Frage), bietet der Helfer nicht noch einmal an; kam es nicht an (ältere App, Seiten seither gerückt), bietet er auch diese Seiten an.

Die Seiten zeichnet der Mac selbst, aus einer Kopie der Striche (`spiegel/<Dokument>/` im Ordner des Helfers). Vor jeder Frage holt er vom Server nur, was seit dem letzten Mal dazukam, über eine eigene Abfrage, die nur liest (am Abgleich der Geräte ändert sich nichts). Jede beschriebene Seite wird ein einseitiges PDF wie die Seiten, die die App mitschickt: oben „Seite N“, darunter die Seite mit den Karos, bei einem PDF die PDF-Seite (über PDFKit, einmal je PDF-Fassung) mit den Notizen darauf. Ob PDFKit dabei richtig zeichnet (gedrehte Seiten, eigener Ausschnitt), prüft der Helfer einmal je Start an einem kleinen Test-PDF; im Protokoll steht „PDF-Hintergrund geprüft“ oder, was nicht stimmt (dann gibt es bei PDFs keine weiteren Seiten). Die gezeichneten Seiten liegen in `seitenbilder/<Dokument>/` und werden nur neu gezeichnet, wenn sich auf ihnen etwas geändert hat; in den Chat-Ordner kommen nur Kopien, nie Verweise. Ganz frisch Geschriebenes kann fehlen, und die Striche sehen etwas anders aus als in der App.

Keine weiteren Seiten gibt es (die Nachricht ist dann genau wie ohne sie), wenn sonst nichts beschrieben ist, wenn die Seite der Frage gelöscht ist, die Seitennummern der Frage nicht zum Stand am Server passen oder das PDF am Server noch älter ist (gerade Seiten eingefügt oder gelöscht), wenn der Chat zu voll ist (siehe `chatMB`), Claude Code kein `stream-json` kennt (ohne sähe der Helfer nicht, was Claude liest; `claude update`), der Server die Abfrage noch nicht kennt, nicht antwortet oder die Zeilen des Tages aufgebraucht sind (`mirrorRowsPerDay`), oder wenn der Mac bei einem PDF den Hintergrund nicht (rechtzeitig) zeichnen kann. Ist die Kopie der Striche bis zur Frist (`morePagesSeconds`) nicht fertig, etwa bei der ersten Frage zu einem sehr großen Dokument oder nach einer Seitenänderung weit oben in einem großen Notizbuch, wartet die Frage so lange und bekommt diesmal keine; den Rest holt der Helfer gleich nach der Antwort. Für die zwei Dokumente mit den letzten Fragen holt er eine fehlende Kopie schon vorher in Ruhe, gleich nach dem Start (etwa nach dem Einrichten), damit schon die erste Frage dort weitere Seiten hat (bei einem sehr großen Dokument dauert das einige Minuten). Was bis zur Frist nicht gezeichnet ist, gibt es zu dieser Frage nicht, und der Helfer zeichnet es danach in Ruhe vor (bekommt osascript 20 s lang keinen PDF-Hintergrund fertig, lässt er die Seite, an der es hing, eine Stunde aus, hängt sie binnen einer Woche danach wieder, einen Tag); bekommt Claude andere weitere Seiten, erfährt es, dass es diese Seite gibt (sonst bleibt die Nachricht wie ohne weitere Seiten). Nach einer Seitenänderung lädt die App alle Striche darunter verschoben neu hinauf; solange das dauert, bietet der Helfer die Seiten ab der Änderung nicht an. Kommt eine Frage, bevor die ersten verschobenen Striche am Server sind (wenige Sekunden nach der Änderung), können die weiteren Seiten noch ihre alten Nummern tragen; ab der nächsten Frage stimmt es wieder. Im Protokoll steht bei jeder Frage, welche Seiten es gab („weitere Seiten 1, 2, 12 (3 neu gezeichnet)“, oder „weitere Seiten aus: …“ mit dem Grund), und danach, welche Claude gelesen hat.

`spiegel/` und `seitenbilder/` räumt der Helfer selbst auf: ein Dokument, das 90 Tage nicht gefragt wurde oder gelöscht ist, ganz; gezeichnete Seiten nach 30 Tagen ohne Gebrauch; höchstens 300 MB je Dokument; Zwischendateien, die ein hart beendeter Helfer liegen ließ, nach einem Tag. Abschalten: `"morePages": {"quick": 0, "thorough": 0}` in den Einstellungen. Der Teil liegt in `weitere-seiten.mjs` neben `helfer.mjs` (Einrichten kopiert beide); fehlt er, läuft der Helfer wie ohne die weiteren Seiten.

## Im Alltag

- Protokoll: `~/Library/Application Support/BetterNotes-Helfer/helfer.log`
- Chats ansehen und am Mac weiterfragen: `zsh native/Notizbuch/claude-fragen/chat.sh` (oder `chat.sh Analysis` für das Dokument mit „Analysis“ im Titel)
- Anhalten: `zsh native/Notizbuch/claude-fragen/entfernen.sh`
- Claude-Zugang des Helfers einrichten oder nach einem Jahr erneuern: `zsh native/Notizbuch/claude-fragen/claude-zugang.sh`

## Einstellungen

In `~/Library/Application Support/BetterNotes-Helfer/config.json`, danach den Helfer neu starten (Einrichten noch einmal ausführen):

```json
"quick":    { "effort": "medium", "model": null, "minutes": 15 },
"thorough": { "effort": "max",    "model": null, "minutes": 45 }
```

Lernwörter (für Sascha, siehe BRIEFKASTEN.md) laufen mit eigener Stufe, schnell, weil ein Kind wartet: `"lernen": { "effort": "low", "model": null, "minutes": 3 }`. Dabei bekommt Claude das Bild gleich in der Nachricht und schreibt ab, was dasteht, ohne das gesuchte Wort zu kennen (sonst würde es das richtige Wort hineinlesen). Weicht es ab, fragt die App sofort im Hintergrund nach einem Hinweis auf die Rechtschreibregel (eigene kurze Frage mit Wort und Gelesenem), während Sascha das Gelesene prüft. Ohne Internet, nur Read im Ordner des Wortes (`chats/lernwoerter/<id>`, nach 7 Tagen weg). Lernwörter kommen sofort dran, auch während andere Fragen laufen. Setzt Sascha den Stift 0,7 s ab, schickt die App das Bild schon vorab (höchstens 3 Vorab-Fragen je Wort und Versuch); tippt er dann ohne Änderung auf „Fertig“, ist die Antwort meist schon da. Schreibt er weiter, löscht die App die Vorab-Frage und der Helfer bricht ab. Im Tipp-Modus (Schalter „Mit der Tastatur“ auf der Startseite) tippt Sascha auf einer vereinfachten Tastatur; dann liest der Mac nichts, die App prüft selbst und fragt den Mac nur nach dem Hinweis (mit dem Getippten als Bild und als `gelesen`).

`effort` ist die Denkstufe von `claude --effort`, `model` ein Modell für `claude --model` (`null`: das Standardmodell), `minutes` die längste Zeit für eine Antwort.

`"parallel": 3`: So viele Fragen und Aufträge arbeiten höchstens gleichzeitig, jede an einem anderen Claude (Projekt-Ordner bzw. Dokument); Lernwörter und Vokabelfotos zählen nicht mit (sie haben eine eigene Grenze von drei). `1`: eine nach der anderen wie bis 7.12.

`"chatMB": 8`: Würde eine Frage die Dateien, die die Fragen eines Chats mitgebracht haben (Bilder, Seiten, PDF-Auszüge), über so viele MB bringen, beginnt sie einen neuen Chat; ein kleines PDF (bis 10 Seiten), das jeder Chat ganz liest, zählt nicht mit. Dazu zählt, was Claude nachgelesen hat: weitere Seiten mit ihrer Größe, Seiten aus `dokument.pdf` mit etwa 150 KB je Seite. Weitere Seiten liest Claude nur so viele, wie noch hineinpassen; außerdem bleibt der Chat bei höchstens 90 PDF-Seiten und Bildern (Claude nimmt je Anfrage höchstens 100). Passen keine zwei (bzw. nicht alle angebotenen) mehr hinein und hätte ein neuer Chat mehr Platz, beginnt die Frage einen neuen Chat, und passt auch dort keine, gibt es diesmal keine. Größer heißt: Claude kennt mehr frühere Fragen, aber der Mac lädt bei jeder Antwort mehr hinauf (jede Anfrage schickt den ganzen Chat mit, eine Antwort braucht mehrere). `0`: jede Frage in einem neuen Chat; weitere Seiten liest Claude darin so viele, wie in 8 MB passen. Chats aus einer früheren Fassung des Helfers schätzt er beim ersten Mal aus den Dateien aller bisherigen Fragen zum Dokument (eher zu viel; dann beginnt einmal früher ein neuer Chat).

`"pdfWaitSeconds": 180`: So lange wartet eine Frage zu einem PDF höchstens auf das geänderte PDF (siehe oben), gezählt ab ihrer Ankunft am Server (schreibt Claude nach `pages-changed` noch einmal, ab dem Neustellen). `0`: nie warten.

`"morePages": {"quick": 6, "thorough": 20}`: So viele weitere Seiten darf Claude je Frage höchstens nachlesen (angeboten werden alle beschriebenen). `0`: keine anbieten. Eine Zahl gilt für beide.

`"morePagesSeconds": {"quick": 15, "thorough": 40}`: So lange darf das Vorbereiten der weiteren Seiten höchstens dauern (Striche holen, Seiten zeichnen), gezählt ab dem Übernehmen der Frage. Meist geht es viel schneller: Gezeichnet wird nur, was sich geändert hat, und in Ruhe schon vorher.

`"mirrorRowsPerDay": 250000`: So viele Zeilen darf der Helfer am Tag (UTC) am Server lesen, um die Kopie der Striche nachzuholen (Cloudflare erlaubt im Gratis-Tarif 5 Millionen am Tag für alles zusammen). Das erste Mal liest er je Dokument eine Zeile für jeden Strich, den es je hatte, auch für gelöschte und bei Seitenänderungen verschobene (bei einem viel bearbeiteten Notizbuch mit 10 000 Strichen leicht 100 000), danach nur, was dazukam. Ist die Zahl erreicht, gibt es bis zum nächsten Tag keine weiteren Seiten.

`"web": false` nimmt Claude das Internet: Dann zählt nur das Dokument.

`"webSites"` sind die Seiten, die Claude ganz lesen darf: Muster wie `"arxiv.org"` oder `"*.wikipedia.org"` (alle Subdomains, etwa de.wikipedia.org). Die Liste in der Einstellungsdatei ersetzt die eingebaute (siehe `DEFAULTS` in `helfer.mjs`). `[]` heißt nur suchen, `["*"]` alle Seiten; dann gilt die Warnung oben.

`"pdf": false` nimmt allen Claudes das PDF-Werkzeug. `"pdfSites"`: Seiten, von denen Claude PDFs ohne Suche laden darf, zusätzlich zu `webSites` (Muster wie dort; die Liste ersetzt die eingebaute). `"pdfMB": 60`: größtes PDF. Ohne Internet (`"web": false`) liest das Werkzeug nur vorhandene PDFs in Teilen.

`"restricted": false` schaltet den eingeschränkten Modus ab (nur nötig, falls Claude Code darin nicht antwortet); dann gibt es auch kein Internet.

## Für Entwickler

Schnittstelle am Server (alle mit `Authorization: Bearer <Schlüssel>`):

| Aufruf | Wer | Wozu |
|---|---|---|
| `PUT /api/doc/<doc>/asks/<id>` | App | neue Frage: multipart mit `meta` (JSON, mit `mode: "write"` für „Claude schreiben lassen“), `question` (PNG, beim ∞ JPEG) und `page` (JPEG/PNG), beide mit Dateinamen; dazu die Seiten um die Frage: `meta.span` [erste, letzte] (ab 0, höchstens 21 Seiten), `meta.pages` (die beschriebenen darin außer der Seite der Frage, höchstens 12) und, wenn `pages` nicht leer ist, der Teil `pages` (PDF mit Dateinamen, je Seite eine, höchstens 8 MB). Passt etwas davon nicht, gilt die Frage ohne die Seiten |
| `GET /api/doc/<doc>/asks` | App | alle Fragen des Dokuments mit Version `v` |
| `DELETE /api/doc/<doc>/asks/<id>` | App | Markierung löschen |
| `PATCH /api/doc/<doc>/asks` | App, Helfer | Stellen nach Seitenänderungen (der Helfer: nach dem Neusetzen eines LaTeX-Dokuments, nur `anchors`): `{pv, anchors: {id: anchor oder null}, notes?: {id: [Notiz]}, notesUnknown?: [id]}`; Seite −1 heißt: Seite gelöscht, Rückgängig noch möglich (nicht angezeigt). `notes` wird mit den Notizen am Server zusammengeführt: Es bleiben nur Notizen, die beide haben (eine App entfernt, fügt nie hinzu); steht die Frage danach auf dem Seitenstand `pv`, gelten die Seiten der App, sonst wirkt nur das Entfernen. `notesUnknown`: Fragen, deren Notizen die App beim Verschieben nicht kannte; ihre Notizen auf der alten Seite der Frage rücken mit, die übrigen fallen weg (Hinweis in der Antwort) |
| `GET /api/asks/ws` | Helfer | WebSocket: `{"type":"ask"}` bei neuen Fragen, `{"type":"cancel","id"}` beim Löschen; `ping` → `pong` |
| `GET /api/asks/open` | Helfer | offene Fragen, `next`: Sekunden bis zur nächsten zurückgestellten |
| `POST /api/asks/<id>/claim` | Helfer | übernehmen (`{lease}`): gibt die Frage zurück, dazu `age` (Sekunden, seit sie am Server ist; nach `pages-changed` seit sie wieder offen ist), `span`, `pages` und `images.pages`, oder `span`/`pages` null, wenn die App sie nicht schickte oder die Seiten seither rückten (Seitenstand der Frage oder des Dokuments neuer, Frage auf einer anderen Seite); mit `{claim}` nur die Frist verlängern (gibt `id`, `claim`, `leaseUntil`). Zurückgestellte Fragen mit neuerem Seitenstand als das Dokument sind wieder dran, sobald der Seitenstand ankommt |
| `GET /api/asks/<id>/question`, `…/page`, `…/pages` | Helfer | die beiden Bilder und das PDF der Seiten um die Frage |
| `GET /api/doc/<doc>/strokes?since=&limit=&lite=1` | Helfer | die Striche nach `since`, nur lesen, in Stücken (weiter ab `last`, solange `more`), mit `lite=1` ohne `pk`; dazu `meta` (Art, Seitenzahl, Seitenstand, PDF-Fassung, gelöscht). Für die weiteren Seiten zum Nachlesen (siehe server/README.md) |
| `PUT /api/asks/<id>/answer` | Helfer | `{claim, markdown}` (bei `mode: "write"` dazu `notes`: je `{page, x, y, w, text, color?, size?, box?}`, Seite ab 0, Lage als Anteil der Seite 0…1),  `{claim, error}` oder `{claim, release: true, note, retryAfter}`; mit `waitPv` (wartet auf diesen Seitenstand) gleich wieder dran, wenn das Dokument ihn schon hat; bei `mode: "write"` mit Notizen, wenn sich der Seitenstand seit der Übernahme geändert hat: Stehen alle Notizen auf der Seite der Frage, rücken sie mit; sonst 409 `pages-changed`, die Frage ist wieder offen (note), Claude schreibt noch einmal (`age` und die Wartezeit aufs PDF zählen dann ab dem Neustellen; höchstens zweimal, danach nur die Notizen auf der Seite der Frage, mit Hinweis); steht die Frage auf Seite −1 (Seite gelöscht), gleich ohne Notizen, mit Hinweis |

Nach jeder Änderung schickt der Server den Apps mit diesem Dokument offen `{"type":"asks","v":N}`; Gäste eines geteilten Links bekommen nichts davon. Gelöschte Fragen merkt er sich 30 Tage: Lädt eine App eine davon noch einmal hoch (ihre erste Antwort ging verloren), entsteht sie nicht neu. Eine neue Frage auf einem älteren Seitenstand, als er kennt, lehnt er mit 409 `stale-pages` ab (ihre Stelle stimmt nicht mehr).

Tests (nur gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den echten; andere Adressen lehnen sie ab):

```sh
cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to "$(mktemp -d)"
# in einem zweiten Terminal, im Ordner des Repos:
BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/server/test/asks.mjs
BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/server/test/strokes.mjs
BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/server/test/notizen.mjs
BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/helper-test.mjs
# ohne Server: das Zeichnen der weiteren Seiten und ihr Zustand, das PDF-Werkzeug (mit poppler statt PDFKit)
node native/Notizbuch/claude-fragen/test/weitere-test.mjs
node native/Notizbuch/claude-fragen/test/pdf-test.mjs
```

`helper-test.mjs` startet den Helfer mit `test/fake-claude` statt Claude Code und `test/fake-osascript` statt macOS; sein Arbeitsordner wird nach einem erfolgreichen Lauf gelöscht (`KEEP=1` behält ihn). `fake-claude` lässt sich auch von Hand als `claude` in einer Test-`config.json` eintragen: Mit `{"mode": "rich"}` in `$FAKE_STATE/mode.json` antwortet er mit Formeln, Liste und Code, um die Karte in der App anzusehen. Mit `"readWeitere": [3, 9]` liest er die weiteren Seiten 3 und 9 der Frage, mit `"readDokument": "4-6"` Seiten aus `dokument.pdf`, mit `"readPdfs": ["pdfs/…"]` Dateien des PDF-Werkzeugs (wie Claude, in `stream-json`); `"webSearch": {"urls": […]}` sucht vorher wie Claude Code und hält fest, welche Adressen das PDF-Werkzeug davon erfuhr. Für PDFs zeichnet `fake-osascript` die PDF-Seiten mit poppler (`pdfinfo`, `pdftoppm`; am Mac `brew install poppler`); ohne poppler lassen beide Tests diese Teile aus und sagen das.

Am Mac selbst: `node native/Notizbuch/claude-fragen/test/hintergrund-pruefen.mjs <Ordner> [<PDF> …]` prüft das echte `hintergrund.js` mit `osascript` Schritt für Schritt (wie der Helfer beim ersten PDF, mit einer Karte, wo was gezeichnet wurde) und zeichnet die PDFs in voller Größe. `test/tinte-vergleichen.swift` (mit `xcrun swiftc -O` übersetzen) legt eine Seite, wie die App sie Claude schickt (`nachbarseiten.pdf`), über dieselbe Seite, wie der Helfer sie zeichnet (`weitere/seite-N.pdf`), und sagt, wie gut die Tinte übereinstimmt.

## Vokabelfotos für Mios Lernkarten

Die Lernkarten-App (Web-App unter `karten/` im Repo, auf GitHub Pages) schickt Fotos von Vokabellisten an
`/api/karten/foto/<uuid>` des Notizbuch-Servers, mit einem eigenen Schlüssel, der nur dort gilt (HMAC aus dem
Server-Schlüssel, nichts einzutragen). Der Helfer nimmt sie als Frage mit effort `vokabeln` (gleich nach den
Lernwörtern), lässt Claude die Vokabeln samt Beispielsatz als JSON schreiben und antwortet damit; die App macht daraus
Karten in beide Richtungen. Einstellbar in config.json: `"vokabeln": {"effort": "medium", "minutes": 6}`.

Einrichtungslink für Mios iPhone: `zsh native/Notizbuch/claude-fragen/karten-link.sh` (legt ihn in die
Zwischenablage). In der Lernkarten-App: ⋯ → Vokabelfotos → Link einsetzen.
Test: `node server/test/karten.mjs` (Server) und `claude-fragen/test/helper-test.mjs` (Abschnitt Vokabelfotos).

## Projekt-Ordner (ein Claude für einen ganzen Notizbuch-Ordner)

Ein Ordner am Mac direkt unter den Wurzeln (Standard `~/Documents/ClaudeCode`) mit einer `notizbuch.json`

```json
{ "ordner": "SKR" }
```

gehört zum Notizbuch-Ordner „SKR“ (Groß-/Kleinschreibung egal). Seit 2.12. gibt es nur noch diese eine Sorte, alles
gleichzeitig möglich (alte Einträge mit `"art": "fragen"` gelten weiter):

- **Ein Claude:** Alle Fragen und Aufträge aus allen Dokumenten des Ordners gehen an einen fortlaufenden Claude im
  Mac-Ordner (aus LaTeX-Dokumenten mit dem LaTeX-Auftrag, aus den übrigen wie bisher bei Themenordnern). Ein Chat von
  früher (LaTeX-Projekt oder Themenordner) geht weiter. Er arbeitet eine Nachricht nach der anderen ab; die Claudes
  anderer Ordner arbeiten derweil gleichzeitig (siehe „Mehrere Claudes gleichzeitig“ oben).
- `CLAUDE.md` dort ist das gemeinsame Gedächtnis, auch für das passende claude.ai-Projekt. `NOTIZBUCH.md` ist das
  Protokoll der Fragen. Zu jeder Frage bekommt Claude die übrigen Dokumente des Ordners zum Nachlesen.
- **LaTeX:** Jede Haupt-.tex (mit `\documentclass`) wird gesetzt (siehe LaTeX-Modus); `"latex": false` schaltet das ab.
- **Listen** (Todo, Einkauf) nur, wo `"listen"` steht (oder in einem alten Eintrag mit `"art": "fragen"`).
- **Sichtbar:** `projekte.mjs` meldet dem Server jede Minute die Projekt-Ordner; die App (ab 194) zeigt sie hellblau mit
  einem Sternchen und „Projekt“.
- **Lieferungen vom Connector:** `projekte.mjs` spiegelt die Textdateien (.tex .bib .md .txt .sty .cls .bst .csv, bis
  400 KB je Datei, 2,5 MB je Projekt, ohne Verstecktes) auf den Server, damit ein claude.ai-Projekt sie lesen kann, und
  schreibt Dateien, die es mit `notizbuch_projekt_datei_schreiben` schickt, in den Mac-Ordner: nie außerhalb (auch nicht
  über symbolische Links), nie `notizbuch.json`, mit git-Commit, wo es git gibt oder LaTeX gesetzt wird. Eine .tex setzt
  der LaTeX-Modus danach von selbst neu. Seit 29.12. (Wunsch aus dem Projekt „Elena“) ersetzt es auch nur eine Stelle
  (`notizbuch_projekt_datei_aendern`, Auftrag „aendern“): im Stand, den die Datei am Mac gerade hat, nur wenn der alte Text
  genau einmal darin steht (auch mit `\r\n` oder zerlegten Umlauten in der Datei), nur UTF-8, nie über Links; abgelehnt
  sagt die Meldung, wo Ähnliches steht (anderer Leerraum, ab wo es abweicht, Datei am Mac neuer als der Spiegel), danach
  spiegelt es die Datei gleich neu. Der Helfer meldet `kann: ["aendern"]`, sonst nimmt der Server den Auftrag nicht an.
  Test: `test/aendern-helper-test.mjs`. Markdown und PDFs (`notizbuch_projekt_ablegen`) gehen direkt in den
  Notizbuch-Ordner; bei gleichem Titel übernimmt das erste Gerät mit der neuen App die neue Fassung (setzt Markdown,
  zählt Seiten), dann tauscht der Server das PDF.
- **Stand des Setzens (seit 7.12.):** Die Meldung nennt je Haupt-.tex das Dokument, wann sie zuletzt gesetzt wurde
  (`gesetzt` aus zustand.json) und woran das Setzen gerade scheitert (`fehler` aus fehler.txt, auch für eine neue .tex,
  die noch nie ein Dokument wurde), dazu `setzt` ("alle", "keine" oder die Liste aus `"dateien"`). Der Connector zeigt es
  in `notizbuch_projekte` (gesetzt, latex_fehler, setzt_latex), damit ein claude.ai-Projekt selbst prüfen kann, ob seine
  .tex angekommen ist. Mit `notizbuch_projekt_dokument_entfernen` löscht es Dokumente ohne Notizen aus seinem Ordner.

Zuordnung zu einem claude.ai-Projekt: Mathias sagt es im Chat; der Mac-Ordner bekommt die `notizbuch.json`, das
claude.ai-Projekt einen Satz in seinen Anweisungen („Dein Notizbuch-Projekt ist SKR“). Tests: `test/themen-test.mjs`,
`test/projekte-test.mjs` (gegen einen lokalen Server wie `helper-test.mjs`), Server `server/test/projekte.mjs`.

## Listen (listen.mjs, schrift.mjs)

In einem Themenordner sind die Dokumente, deren Titel nach Todo bzw. Einkauf klingt, die Listen `todo` und `einkauf`
(oder wie in der `notizbuch.json` angegeben: `"listen": {"todo": "todo liste", "einkauf": "einkaufsliste"}`).

- **Lesen:** Schreibt Mathias auf eine Liste, wartet der Helfer, bis 12 s Ruhe ist, teilt die Striche in Wortgruppen
  (Karo-Zeile nach dem Median der y, dann Lücken), zeichnet die Seiten mit roten Nummern darüber und lässt Claude sagen,
  welche Gruppen welchen Eintrag bilden, was dort steht und ob er durchgestrichen ist. Den Stand legt er am Server ab
  (`PUT /api/listen/<name>`).
- **Eintragen von überall:** Connector-Werkzeug `notizbuch_liste_eintragen` (oder `POST /api/listen/<name>/ops`
  `{"kind": "add", "text": …}`): Der Helfer schreibt den Eintrag in Schreibschrift (EMS Felix, einstrichig) unter die
  letzte Zeile, in Farbe und Stärke seines Stifts; ist die Seite voll, auf eine neue.
- **Listen-Seite am iPhone:** `/l/<Listen-Schlüssel>/` (Adresse mit `zsh listen-link.sh`), gedruckt, mit Häkchen. Ein
  Häkchen zieht im Dokument einen Strich durch den Eintrag, „Haken weg“ nimmt den Strich (auch seinen eigenen) wieder weg.
- Was der Helfer selbst schreibt, löst kein neues Lesen aus. Zustand in `listen/zustand.json`.
- Einstellungen in config.json unter `"listen"`: `groesse` (26), `ruheSekunden` (12), `effort` (medium), `minuten` (4);
  `"listen": false` schaltet alles ab.

Test: `test/listen-test.mjs` (ohne `BASE` nur die reinen Teile).

## LaTeX-Modus (latex.mjs)

Ein Ordner unter `~/Documents/ClaudeCode` mit einer Datei `notizbuch.json` ist ein LaTeX-Projekt. Inhalt (alles
wahlweise): `{"ordner": "Exciting Games", "dateien": ["antrag.tex", "ideen.tex"]}`. Ohne `ordner` heißt der Ordner im
Notizbuch wie der am Mac, ohne `dateien` zählt jede .tex direkt im Ordner mit `\documentclass`.

- Der Helfer sieht alle 3 s nach, ob sich Quellen geändert haben (gleich von wem), und setzt das Dokument nach 2 s Ruhe
  neu: wie gewohnt auf A4 (`<Name>.pdf` neben der .tex, zum Einreichen), und ins Notizbuch kommt seit 6.12. für alle
  Dokumente dieses A4-PDF ohne obere und untere Ränder (Ansicht „a4“, siehe iCloud-Projekte unten). Seit 10.12. ist
  jede A4-Seite eine eigene, normal lange Seite im Notizbuch (Mathias: „alle LaTeX-Dokumente sollen ganz normale Länge
  haben“), oben am Rand klein „p. n“. Bis dahin lagen die Seiten nahtlos auf hohen Seiten bis 14 400 pt (ein Antrag mit
  24 A4-Seiten: 2 Seiten im Notizbuch); das gibt es nur noch mit `"ansicht": "a4-hoch"`. Die Präambel bleibt
  unverändert (`.notizbuch/nb-geo.tex` wird mit `latexmk -usepretex` davorgesetzt und meldet nur die Seitenmaße).
  `% !TEX program = xelatex` bzw. `lualatex` in den ersten Zeilen wählt die Engine.
- Mit `"ansicht": "lang"` in `notizbuch.json` gibt es statt dessen wie bis 5.12. eine lange Seite je Dokument (eigener
  Satz mit `.notizbuch/nb-lang.tex` davor). Wechselt die Ansicht oder die Aufteilung der A4-Seiten (bestehende
  Dokumente beim ersten Start des Helfers nach dem Update; `zustand.json` hält sie in `ansicht` und `stapel` fest:
  `seiten`, `hoch`, `ohne`), wandern Striche und Sprechblasen über SyncTeX mit; vorher sichert der Helfer alle Striche in
  `.notizbuch/<Name>/vor-ansicht/<Zeit>-<alte Ansicht>.json` (`lang`, `a4-hoch`, `a4`).
- Oben rechts im Notizbuch steht klein und grau „Built 3 Dec 14:05 · source saved 14:04“: wann gesetzt wurde und
  wann die Quellen zuletzt gespeichert wurden (Zeit des Macs). Neu nur, wenn sich die Quellen geändert haben. Das
  A4-PDF neben der .tex bekommt die Zeile nicht.
- Gleitumgebungen (figure, table, algorithm) stehen auf der langen Seite an Ort und Stelle: mit float.sty als `[H]`,
  sonst als minipage; ein `[t]` landete sonst meterweit oben. In der Ansicht „a4“ stehen sie wie im A4-PDF.
- iCloud: `notizbuch.json` mit `"icloud": {"<Datei im Projekt>": "<Pfad in iCloud Drive>"}` (relativ zu iCloud Drive,
  oder absolut/`~`). Der Helfer gleicht alle 3 s ab: in iCloud geändert (Pro oder Air) → hierher, hier geändert (Auftrag,
  Connector) → nach iCloud; Änderungszeit wird mitkopiert. Beide geändert: iCloud gilt, die Fassung von hier liegt in
  iCloud daneben als „<Name> (notebook 3 Dec 14.05).tex“. Beim ersten Abgleich gilt iCloud, die alte Fassung von hier
  liegt in `.notizbuch/icloud-alt/`. git und `.notizbuch` bleiben am Mac des Helfers (nur einer, der Pro).
- Die Striche im Notizbuch wandern mit: Jede Gruppe hängt über SyncTeX an einer Quellzeile; über den Zeilen-Diff alt → neu
  rückt sie an die neue Lage (wie das Lasso im Browser: dx/dy, neue ID). Liegen gesetzte Zeilen ineinander (Zellen,
  Tabellenzeile und ganze Tabelle, oder Bild und Abbildung), stimmen alle ab, die die Mitte der Gruppe enthalten: Es
  gilt die Verschiebung, die die meisten haben (bis 1 Punkt Unterschied; Gleichstand: Grundlinie am nächsten an der
  Mitte). Eine einzelne kann nämlich danebenliegen (in einer longtable gehören manche Zellzeilen zu `\end{longtable}`
  und sind auf der langen Seite öfter da als auf A4). Gibt es keine davon im neuen Satz (etwa `\end{figure}`, auf A4
  keine eigene Zeile), rückt die Gruppe mit der nächstgelegenen Zeile, die es dort gibt. Wurde ihre Zeile umgeschrieben, an den Anfang der
  neuen Fassung. Keine Server- oder App-Änderung nötig. Seit 6.12. rücken Claudes Sprechblasen (die Stellen der Fragen)
  ebenso mit, per `PATCH /api/doc/<doc>/asks` mit dem neuen Seitenstand; eine Frage mit Notizen alter Art bleibt bei
  ihren Notizen (deren Lage kann nur die App ändern).
- „Claude fragen“ (und „Claude schreiben lassen“) in einem solchen Dokument geht an einen Claude je Projekt (ein
  fortlaufender Chat), der im Projektordner arbeitet und die Quellen ändern darf (Read, Edit, Write, Glob, Grep,
  WebSearch; keine Shell). Er entscheidet selbst, ob die Nachricht ein Auftrag oder eine Frage ist, liest CLAUDE.md
  (gemeinsames Gedächtnis mit den Threads) und schreibt Aufträge in AUFTRAEGE.md. Danach setzt der Helfer sofort neu,
  gibt LaTeX-Fehler bis zu zweimal an Claude zurück und sichert den Stand mit git (legt das Archiv beim ersten Mal an).
- Im Lasso-Menü eines solchen Dokuments (die App erkennt es an den Sprungmarken `nbTeX`/`nbS<n>` im PDF) stehen seit
  6.12. **Edit**/**Edit+**, **Suggestion**/**Suggestion+**, **Annotate**/**Annotate+** und **Ask**/**Ask+** (bis 245
  CLD, CLC, C?, dazu CLA und CLX; CS war hier ausgegraut). Annotate schickt dort mode `annotate` (`write` ist hier
  Edit); solange Server und Helfer ihn nicht kennen, kommt er als Frage an. **Edit** (mode `write`, schnell/gründlich) ändert die Quelle direkt, danach räumt der Helfer den Kommentar
  und Korrekturen an umgeschriebenen Zeilen weg. **Suggestion** (mode `suggest`) lässt Text und Kommentar stehen,
  Claude schreibt einen grünen Ersetzungsvorschlag `\nbSuggestion{…}` (Beschriftung „Suggestion:“, im Dokument nie
  Deutsch) unter den Absatz (Definition ergänzt Claude einmal in der Präambel). Einen Vorschlag erledigt er mit
  **Edit** und einem Zeichen daneben: Hakerl (✓) = übernehmen (ursprünglichen Text ersetzen, Block weg, Kommentar am
  alten Text weg), X = verwerfen (nur der grüne Block kommt weg, sein Kommentar am ursprünglichen Text bleibt; das X
  liegt in der Markierung und geht mit). Ältere Apps schicken dafür noch mode `approve` (CLA) bzw. `discard` (CLX);
  Server und Helfer verstehen beides weiter.
- Zustand je Dokument in `<Projekt>/.notizbuch/<Name>/` (zustand.json, stand/, bau/, a4/, fehler.txt beim letzten Fehler).
- Einstellungen in config.json des Helfers, alle wahlweise: `"latex": {"an": false}` schaltet ab, `"wurzeln"`, `"texbin"`
  (Vorgabe /Library/TeX/texbin), `"sekunden"`, `"ruhe"`.

Tests: `node test/latex-test.mjs` (braucht latexmk) und gegen den lokalen Server
`BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/latex-server-test.mjs`.

### Python-Dateien als Dokumente (python.mjs, Wunsch 10.12.)

Mathias: „in latex foldern im notizbuch auch python files anzeigen, notizen dazu machen, mit ask fragen stellen, mit
edit dich zu edits auffordern“.

- Jede .py direkt in einem LaTeX-Ordner wird ein eigenes Dokument (Titel = Dateiname samt `.py`). LaTeX-Ordner heißt:
  mindestens eine .tex mit `\documentclass` direkt darin, oder ein iCloud-Projekt; `"python": true` in `notizbuch.json`
  auch sonst, `"python": false` nie.
- Code-Ordner (Wahl 10.12.: bei Mathias liegen alle .py in Unterordnern, etwa `SKR LaTeX/code/plotting`): Jeder
  Unterordner mit .py wird *ein* Dokument mit allen .py darin untereinander, jede unter ihrem Namen als Überschrift und
  mit eigenen Zeilennummern. Schlüssel in mainFiles: der Ordner mit `/` am Ende (`code/plotting/`), Titel
  `code › plotting (Python)` (ohne `/`, die App legt beim Teilen eine Datei mit dem Titel an), Ordner unter .notizbuch
  flach (`code--plotting.py-ordner`, `docName`). `codeDirs` sucht bis Tiefe 4, ohne Verstecktes, `venv`, `env`,
  `__pycache__`, `site-packages`, `build`, `dist`, `node_modules`, `Conflicts`, und alle 20 s neu (eine neue .py im
  Ordner kommt so ins selbe Dokument); leere .py (`__init__.py`) zählen nicht. Zusammen höchstens 10000 Zeilen /
  800 KB. `"python": ["code/plotting", "code/x.py"]` setzt nur das Genannte; in `"dateien"` dürfen .py und Code-Ordner
  stehen.
- Gesetzt wird ein Listing, das python.mjs erzeugt (`.notizbuch/<Name>.py/python.tex`, reines ASCII, pdfLaTeX mit
  Latin Modern Mono 9 pt): Zeilennummern, Farben (Schlüsselwörter, Strings, Kommentare, Zahlen, Dekoratoren),
  Umlaute/Griechisch/Pfeile als Zeichen einer Spalte, Unbekanntes (Emoji) als graues Kästchen, lange Zeilen nach 80
  Spalten umgebrochen (Fortsetzung mit ↪). A4 mit breitem rechten Rand (~5 cm) für Notizen, immer Ansicht „a4“ (auch in
  Projekten mit `"ansicht": "lang"`). Jede Codezeile ist genau eine Zeile von python.tex; `pySync` rechnet SyncTeX auf
  die Zeilen der .py um (bei einem Code-Ordner je Datei unter eigener Nummer, die Überschriften fallen weg; ohne
  `\input`, darum stören Leerzeichen in Pfaden nicht). Danach geht alles wie bei LaTeX: Striche und Sprechblasen wandern mit ihren Codezeilen,
  Lücken, Typeset, Annotate (`datei` = die .py), die graue Zeile. Kein PDF neben der .py, `__pycache__` wird weder
  gespiegelt noch archiviert.
- Ask/Edit/Suggestion an einer Stelle nennen dem Claude des Ordners die .py und ihre Zeilen (bei Code nur die Zeilen,
  deren Mitte in der Markierung liegt; reicht sie in einem Code-Ordner über zwei Dateien, die mit mehr Zeilen darin). Systemhinweis `PYTHON_RULES` (helfer.mjs): Edit hält den Code lauffähig,
  Suggestion schreibt einen Kommentarblock `# Suggestion:` mit dem auskommentierten Ersatzcode unter die Zeilen (das
  Listing zeigt ihn grün), Hakerl/X + Edit übernimmt bzw. verwirft ihn. Ausführen kann der Claude den Code nicht.
- Größer als 5000 Zeilen oder 400 KB: Fehler in `fehler.txt` (wie eine .tex, die sich nicht setzen lässt).
- Connector: `.py` darf gelesen und geschrieben werden (Server `WRITE_EXT`, projekte.mjs `TEXT_EXT`); virtuelle
  Umgebungen (`venv`, `env`, `site-packages`) werden nicht gespiegelt.

Tests: `node test/python-test.mjs` (der zweite Teil braucht latexmk und lmodern), der ganze Ablauf mit dem Helfer:
`BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/python-helper-test.mjs`. Vor dem
Einspielen am Mac: `node test/python-probe.mjs` zeigt, welche Dokumente die echten Ordner bekämen, und setzt Kopien.

### iCloud-Projekte (Wunsch 5.12.) und die Ansicht „a4“ (seit 6.12. für alle LaTeX-Dokumente)

Eine eigene Ordnerart: Notizbuch-Ordner ↔ `iCloud Drive/Claude icloud/Notizbuch/<Name>`, mit eigenem Claude am Mac.

- Anlegen: in der App „New Folder“ → „Create iCloud Project“ (oder lange auf einen Ordner drücken → „Make iCloud
  Project“). Die App schickt `POST /api/projekte/<Ordner>/anlegen`, der Helfer legt `~/Documents/ClaudeCode/Notizbuch/
  <Name>` an (`notizbuch.json` mit `ordner`, `icloudOrdner`, `"ansicht": "a4"`, dazu CLAUDE.md) und den iCloud-Ordner.
  Ein Ordner, den jemand direkt in `Claude icloud/Notizbuch` anlegt (Finder, Air), wird ebenso ein Projekt.
- Abgleich alle 3 s: Der ganze Ordner wird gespiegelt (beide Richtungen, ohne Verstecktes, `notizbuch.json`, Hilfsdateien von LaTeX);
  beide geändert: iCloud gilt, die Fassung von hier liegt in `Conflicts/`. Gelöschtes wird auf der anderen Seite gelöscht
  (Sicherung in `.notizbuch/icloud-geloescht/`). Die A4-PDFs gehen nur nach iCloud. git und `.notizbuch` bleiben am Pro.
- Jede .tex mit `\documentclass` erscheint im Notizbuch. „New LaTeX Document“ in der App (`POST
  /api/projekte/<Ordner>/tex {name}`) legt eine .tex aus einer englischen amsart-Vorlage an.
- Ansicht: normal auf A4 setzen, dann (stapel.mjs, reines Node) je Seite Kopf-/Fußzeile und leere Ränder abschneiden; jede
  A4-Seite wird eine eigene Seite (`perPage`, seit 10.12.; mit `"ansicht": "a4-hoch"` wie vorher nahtlos auf hohen Seiten
  bis 14 400 pt), mit Linie „p. n“ oben auf jeder Seite ab der zweiten. Lücken verlängern ihre Seite, der Raum zum
  Weiterschreiben hängt an der letzten. Links, benannte Ziele und
  `nbTeX`/`nbS<n>` bleiben; SyncTeX wird umgerechnet (`stand/sync.json`), die Striche wandern wie auf der langen Seite.
  Geht das Stapeln schief, kommt das A4-PDF ins Notizbuch.

Tests: `node test/latex-a4-test.mjs` (braucht latexmk), Server `server/test/projekte.mjs`.
Probe der Umstellung lange Seite → A4 an einem echten Dokument (Kopie in einem Wegwerf-Ordner, kein Server, kein iCloud):
`node test/ansicht-probe.mjs <Projektordner> <Datei.tex> <aus>` legt Probestriche neben Quellzeilen, stellt um und
prüft, ob jeder danach neben seiner Zeile steht (bericht.json, lang.pdf, a4.pdf in `<aus>`). Dichter mit
`ABSTAND=6 PROBEN=2000` davor (neben fast jeder Quellzeile ein Strich). `VON=a4-hoch` davor probt statt dessen die
Umstellung vom 10.12.: hohe Seiten → je A4-Seite eine (a4-hoch.pdf, a4.pdf).

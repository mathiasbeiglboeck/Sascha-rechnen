# Notizbuch-Briefkasten (für Claude, Codex und andere Agenten)

Über den Briefkasten bekommt Mathias PDFs und Markdown direkt in seine Notizbuch-App auf iPad und iPhone, und er schickt beschriebene Seiten zurück.

## Am einfachsten: der Connector „Notizbuch“

Ist in claude.ai der Connector „Notizbuch“ eingetragen, hat jeder Claude (Chats, Cloud-Threads aller Projekte, Claude Code am Mac mit claude.ai-Anmeldung) die Werkzeuge direkt, ohne URL, Schlüssel oder Netzwerk-Freigabe:

| Werkzeug | wofür |
|---|---|
| `notizbuch_markdown_senden` | Markdown in den Eingang (der Normalfall für Notizen und Antworten mit Formeln) |
| `notizbuch_pdf_senden` | PDF in den Eingang, über `pdf_url` (öffentlich) oder `pdf_base64` (nur bis etwa 30 KB: Claude schreibt jedes Zeichen selbst) |
| `notizbuch_hochlade_link` | für eine größere Datei bei Claude: Adresse (1 Stunde gültig) samt curl-Befehl, und ein Ticket mit git-Befehl für Sandboxen, die nur GitHub erreichen (claude.ai-Chats) |
| `notizbuch_github_abholen` | bestätigt, dass ein mit dem git-Befehl hochgeladenes PDF angekommen ist (der Server holt es von selbst), und holt es sonst selbst (temp oder ein Projekt-Ordner) |
| `notizbuch_ausgang_liste` / `_holen` / `_loeschen` | Ausgang `claude`: Liste, Datei holen (PNG kommt als Bild), aufräumen |
| `notizbuch_lernwoerter_ablegen` / `notizbuch_lernstand` | Lernwörter für Sascha (Regeln wie unten) |
| `notizbuch_projekte` | die Projekt-Ordner: Dokumente (aus welcher .tex, wann gesetzt), LaTeX-Fehler, welche .tex der Ordner setzt, Textdateien am Mac, Lieferungen |
| `notizbuch_projekt_ablegen` | Markdown oder PDF direkt in einen Projekt-Ordner; gleicher Titel = neue Fassung (PDF wird getauscht, Notizen bleiben) |
| `notizbuch_projekt_datei_lesen` / `_schreiben` | Textdateien im Mac-Ordner eines Projekts (.tex, .md, …); eine geänderte .tex setzt der Mac neu |
| `notizbuch_projekt_datei_aendern` | eine Stelle in einer solchen Datei ersetzen (alter → neuer Text, seit 29.12.): nur die Stelle statt der ganzen Datei, Sekunden statt Minuten; der Mac ersetzt sie in seinem aktuellen Stand und nur, wenn der alte Text genau einmal darin steht |
| `notizbuch_projekt_datei_anhaengen` | Text unten an eine solche Datei (ein Protokoll, ein neuer Eintrag), am aktuellen Stand des Macs |
| `notizbuch_notiz_schreiben` | eine Notiz als Claudes Tinte in ein handschriftliches Dokument eines Projekt-Ordners |
| `notizbuch_projekt_dokument_entfernen` | ein Dokument aus einem Projekt-Ordner löschen, nur wenn nichts darauf steht (keine Striche, keine Sprechblasen) und es nicht aus einer .tex kommt |

**Projekt-Ordner:** Gehört ein claude.ai-Projekt zu einem Notizbuch-Ordner (ein Satz in seinen Projekt-Anweisungen,
etwa „Dein Notizbuch-Projekt ist SKR“, oder gleicher Name), liefert es mit `notizbuch_projekt_*` direkt dorthin statt
nach „temp“. Für LaTeX-Dokumente ist die neue Fassung eine geänderte Quelle (eine Stelle mit `_datei_aendern`, ganz neu
mit `_datei_schreiben`): Der Mac setzt sie neu,
Mathias' Notizen wandern über SyncTeX mit. Jede .tex mit `\documentclass` direkt im Mac-Ordner ist ein eigenes Dokument
(Titel = Dateiname), das Layout bestimmt die .tex selbst; eine reine Layout-Variante (etwa breiter Rand rechts für Notizen)
liest den Text der Hauptdatei mit `\input`. Abgelegte PDFs und Markdown sind feste Abzüge. Das Wichtigste dazu steht in
den Anweisungen des Connectors (mcp.js, INSTRUCTIONS), damit jeder Claude es ohne Nachfragen weiß.

**Große Dateien aus claude.ai-Chats (seit 10.12., GitHub-Weg):** Ein Chat kann dem Connector keine Datei übergeben
(`pdf_base64` müsste Claude Zeichen für Zeichen schreiben, 684 KB wären rund 900.000 Zeichen), und seine Sandbox erreicht
nur GitHub, PyPI, npm und ein paar andere Adressen, diesen Server nicht; eigene Adressen lassen sich bei Pro/Max nicht
freigeben. Darum gibt `notizbuch_hochlade_link` zusätzlich ein Ticket und einen GitHub-Schlüssel (eine Stunde gültig, nur
für das private Repo `mathiasbeiglboeck/notizbuch-eingang`): Der Chat lädt mit `git push` als Zweig `eingang-<Ticket>`
hoch, GitHub meldet das sofort (Webhook der App), und der Server holt es ins Notizbuch (Titel und Projekt-Ordner aus
`notizbuch_hochlade_link`) und löscht den Zweig; nie abgeholte nach einem Tag. `notizbuch_github_abholen` bestätigt das
dem Chat oder holt selbst ab, falls die Meldung ausblieb; nichts kommt doppelt an. Den Schlüssel gibt eine GitHub-App,
deren privater Schlüssel nur im Server liegt (`server/src/github.js`). Einrichten (einmal,
nach dem Server-Update): `GET /api/github/link?owner=mathiasbeiglboeck` mit dem Hauptschlüssel gibt einen Link (24 h); die
Seite dahinter führt durch Repo anlegen, App anlegen und installieren („Only select repositories“ → `notizbuch-eingang`)
und zeigt am Ende, ob alles passt. Ist das Repo leer, legt der Server dabei eine README auf `main` an (sonst würde GitHub
den ersten hochgeladenen Zweig zum Hauptzweig machen, und den ließe es nicht löschen). Stand: `GET /api/github`.

Claude-Code-Projekte in der Cloud (claude.ai/code) erreichen bei GitHub nur ihre eigenen Repos, der GitHub-Weg geht
dort also nicht. Dort die Server-Adresse in der Cloud-Umgebung freigeben (Allowed domains), dann klappt Weg 1 (curl).

Gibt es den Connector, nimm ihn. Die curl-Aufrufe unten bleiben für Agenten ohne Connector (etwa Codex).

Einrichten (nur Mathias, einmal): Server mit dem Connector einspielen, dann am Mac `zsh native/Notizbuch/claude-fragen/connector-link.sh` im Checkout `notizbuch-build`. Das legt die Connector-Adresse in die Zwischenablage. In claude.ai: Einstellungen → Connectors → „Benutzerdefinierten Connector hinzufügen“, Name „Notizbuch“, URL einsetzen, keine OAuth-Angaben. Die Adresse enthält einen aus dem Schlüssel abgeleiteten Zugang: nie in Chats, Dateien oder Repos. Sie kann nur den Briefkasten und die Lernwörter, nicht Sync, Bibliothek oder Striche. Sperren: auf dem Server eine Variable `MCP_VERSION` setzen (`npx wrangler secret put MCP_VERSION`), dann gilt nur noch die neue Adresse (`MCP_VERSION=<Wert> zsh …/connector-link.sh`).

## Ohne Connector: direkt über HTTP

Du brauchst zwei Werte von Mathias. Schreib sie nie ins Repo:
- `NOTIZBUCH_URL`, zum Beispiel `https://notizbuch.<name>.workers.dev`
- `NOTIZBUCH_KEY`, den geheimen Schlüssel

Alle Aufrufe brauchen den Header `Authorization: Bearer $NOTIZBUCH_KEY`.

## PDF an die App schicken (Eingang)

```sh
curl -sS -X POST "$NOTIZBUCH_URL/api/inbox?title=Übungsblatt%203" \
  -H "Authorization: Bearer $NOTIZBUCH_KEY" \
  --data-binary @blatt.pdf
# → {"id":"…","title":"Übungsblatt 3"}
```

Das PDF erscheint innerhalb von etwa 20 Sekunden als neues Dokument in der Übersicht der App.

## Markdown an die App schicken (Eingang)

Markdown (UTF-8, höchstens 512 KB) geht in denselben Eingang, mit `?type=md`:

```sh
curl -sS -X POST "$NOTIZBUCH_URL/api/inbox?type=md" \
  -H "Authorization: Bearer $NOTIZBUCH_KEY" \
  -H "Content-Type: text/markdown; charset=utf-8" \
  --data-binary @notizen.md
# → {"id":"…","title":"Erste Überschrift","source":"md"}
```

Die App setzt es einmal auf A4-Seiten, mit Formeln wie in den Antworten von „Claude fragen“ (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`), und danach ist es ein Dokument wie ein PDF, auf das Mathias schreibt. Ohne `?title=` heißt es wie die erste Überschrift (`#` bis `###`). HTML und Bilder zeigt die App nicht, Text, Formeln, Listen, Tabellen, Code und Links schon. Es erscheint etwas später als ein PDF, weil erst ein Gerät mit der App es setzen muss.

Für Notizen und Antworten mit Formeln reicht Markdown, ein PDF muss dafür nicht erst gebaut werden. Ein PDF nur, wenn es schon eines gibt oder Bilder und eigenes Layout wichtig sind. Antwortet der Eingang mit „Das ist kein PDF …“, läuft dort noch ein älterer Server: dann wie bisher ein PDF schicken.

## Zurückgeschickte Seiten abholen (Ausgang)

Der Ausgang ist nach Empfänger getrennt. In der App wählt Mathias im Teilen-Menü „Seite an Claude senden“ oder „Seite an ChatGPT senden“. Eine einzelne Seite kommt als `<Titel> – Seite N.pdf` und als `.png`, ein ganzes Dokument („Ganzes Dokument“, höchstens 80 Seiten) als `<Titel>.pdf` bzw. `<Titel> – Seiten 1-80.pdf` in den Ordner dieses Empfängers.

**Hole nur aus deinem eigenen Ordner:** Claude nimmt `claude`, ChatGPT/Codex nimmt `chatgpt`.

```sh
TO=claude   # oder chatgpt
# Liste, neueste zuerst
curl -sS "$NOTIZBUCH_URL/api/outbox/$TO" -H "Authorization: Bearer $NOTIZBUCH_KEY"
# → {"files":[{"to":"claude","name":"Übungsblatt 3 – Seite 1.png","size":…,"type":"image/png","created":…}, …]}

# Eine Datei laden (Name URL-kodieren)
curl -sS "$NOTIZBUCH_URL/api/outbox/$TO/<name>" -H "Authorization: Bearer $NOTIZBUCH_KEY" -o seite.png

# Danach aufräumen
curl -sS -X DELETE "$NOTIZBUCH_URL/api/outbox/$TO/<name>" -H "Authorization: Bearer $NOTIZBUCH_KEY"
```

Das PNG eignet sich zum Ansehen der Handschrift, das PDF zum Weitergeben. Wenn Mathias sagt „schau in den Ausgang“ oder „ich hab dir eine Seite geschickt“, ist die neueste Datei in deinem Ordner gemeint.

Hinweis für Cloud-Agenten: Die Netzwerk-Freigabe der Umgebung muss den Host von `NOTIZBUCH_URL` erlauben (`*.workers.dev`).

## Lernwörter für Sascha ablegen

Mathias' Sohn Sascha (8, Volksschule in Wien) übt in der App unter „Lernwörter üben“: Die App spricht ein Wort vor, er schreibt es, der Mac liest es und gibt Hinweise. Die Wörter kommen von Mathias, auf beliebigem Weg (Chat, Foto des Lernwörter-Blatts). Leg sie so ab:

```sh
curl -sS -X POST "$NOTIZBUCH_URL/api/lernen/woerter" \
  -H "Authorization: Bearer $NOTIZBUCH_KEY" -H "Content-Type: application/json; charset=utf-8" \
  --data '{"add":[{"wort":"Fahrrad","satz":"Ich fahre mit dem Fahrrad zur Schule."},{"wort":"Meer","satz":"Im Sommer fahren wir ans Meer."}]}'
# → {"ok":true,"added":["Fahrrad","Meer"],"removed":[],"v":…}
```

- Schreib jedes Wort genau so, wie es richtig geschrieben wird (Groß- und Kleinschreibung zählt: Hauptwörter groß).
- Gib zu jedem Wort einen kurzen, kindgerechten Satz mit, in dem das Wort genau so vorkommt. Die App spricht nur das Wort und, wenn am Start „Mit Beispielsatz vorsprechen“ an ist, danach Satz und Wort. Bei gleich klingenden Wörtern (das/dass, Meer/mehr, Lid/Lied) muss der Satz zeigen, welches gemeint ist.
- Ein schon bekanntes Wort behält seinen Lernstand; neu mitgeschickter Satz ersetzt den alten. Entfernen: `{"remove":["Meer"]}`.
- Alte Wörter bleiben in der Wiederholung (Lernkartei), bis sie jemand entfernt. Höchstens 500 Wörter.

Lernstand ansehen (etwa wenn Mathias fragt, welche Wörter noch hängen):

```sh
curl -sS "$NOTIZBUCH_URL/api/lernen" -H "Authorization: Bearer $NOTIZBUCH_KEY"
# → {"v":…,"words":[{"wort","satz","added","removed"?}],"log":[{"wort","t","ergebnis":"richtig"|"zweiter"|"falsch","gelesen":[…],"wdh"?,"selbst"?}]}
```

`richtig` heißt gleich beim ersten Versuch, `zweiter` nach dem Hinweis (halb richtig), `falsch` auch beim zweiten Mal nicht; `gelesen` ist, was der Mac aus seiner Schrift gelesen hat (zeigt die typischen Fehler), `wdh` eine Wiederholung in derselben Runde, `t` Sekunden seit 1970. Fach in der Lernkartei: richtig → eins höher (neu → 2), zweiter → bleibt (neu → 1), falsch → 1; wieder dran nach 0, 1, 3, 7, 14 Tagen (Fach 1 bis 5).

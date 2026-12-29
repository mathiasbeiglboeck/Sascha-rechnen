# Notizbuch-Server (Cloudflare Workers, Gratis-Tarif)

Ein Worker mit einem Durable Object (SQLite). Er hält die Dokumente, Striche und PDFs für den Sync zwischen den Geräten und den Briefkasten (siehe `../BRIEFKASTEN.md`).

## Einmal einrichten

```sh
cd native/Notizbuch/server
npm install
npx wrangler login                 # öffnet den Browser, bei Cloudflare zustimmen
npx wrangler deploy                # zeigt die Adresse https://notizbuch.<name>.workers.dev
openssl rand -hex 24 | tee /dev/stderr | npx wrangler secret put SECRET   # Schlüssel erzeugen und setzen
```

Adresse und Schlüssel trägst du dann in der App ein (Zahnrad in der Übersicht), auf iPad und iPhone gleich.

## API

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/library` | alle Dokumente (mit `strokeSeq`, `hasPDF`, Grabsteinen `deleted`); für die Apps jeder Eintrag vollständig und mit den richtigen Typen, ohne UUID weggelassen (`src/eintrag.js`, seit 18.12.: ein unlesbarer Eintrag hielt bis App 372 den ganzen Abgleich an), `?alle=1` (Helfer) so, wie gespeichert |
| PUT | `/api/library/:id` | Metadaten, letzte Änderung (`modified`, Sekunden seit 1970) gewinnt |
| GET/PUT | `/api/favoriten` | Ordner mit Stern je Konto (`src/favoriten.js`, Wunsch 29.12.): `{favoriten:[{ordner, an, t}]}`, `t` = ms seit 1970, die neueste Änderung gewinnt (auch abwählen); PUT nimmt bis 200 Änderungen und antwortet mit dem ganzen Stand. Die Bibliothek der Apps (`GET /api/library` ohne `?alle=1`) enthält ihn als `favoriten` |
| POST | `/api/doc/:id/sync` | `{since, add:[{id,data}], remove:[id]}` → `{seq, changes:[{id,data\|null}]}` |
| GET | `/api/doc/:id/strokes?since=&limit=&lite=1` | nur lesen (Helfer am Mac, weitere Seiten zum Nachlesen): Striche nach `since` → `{top, low, last, more, meta, changes:[{id,seq,data\|null}]}`; höchstens `limit` (1–1000, ohne Angabe 500) und 1.000.000 Zeichen, mindestens einer; weiter ab `last`, solange `more`; `lite=1` ohne `pk`; `since > 0` und `low > since` (oder `top < since`): Striche seit `since` gelöscht (Dokument gelöscht und wieder angelegt), ab 0 neu holen; `meta`: `{kind, pageCount, pagesVersion, pdfVersion, layoutVersion, deleted}` oder `null` |
| PUT/GET | `/api/pdf/:id` | PDF eines Dokuments; `PUT …?ifMissing=1` legt es nur ab, wenn noch keines da ist (`{ok}`, sonst `{exists}` bzw. `{gone}`) |
| POST | `/api/inbox?title=` | PDF in den Eingang → neues Dokument |
| POST | `/api/inbox?type=md&title=` | Markdown (UTF-8, bis 512 KB) in den Eingang → PDF-Dokument mit `source: "md"` ohne PDF; das erste Gerät mit neuer App setzt es und legt das PDF mit `ifMissing=1` ab |
| GET | `/api/md/:id` | Markdown eines solchen Dokuments |
| GET | `/api/outbox` bzw. `/api/outbox/:to` | Liste des Ausgangs (alle bzw. `claude` oder `chatgpt`) |
| PUT/GET/DELETE | `/api/outbox/:to/:name` | Datei im Ausgang eines Empfängers |
| POST/DELETE | `/api/share/:id` | Link für Gäste erzeugen (`{token}`) bzw. Teilen beenden |
| GET (WebSocket) | `/api/doc/:id/ws` | Live-Verbindung der App (Änderungen, Gäste, Ansicht) |
| POST | `/mcp/:schlüssel` | Connector für Claude (MCP, Streamable HTTP ohne Sitzungen, nur JSON-Antworten), ohne Header: Schlüssel = HMAC(SECRET, `mcp-connector[:MCP_VERSION]`), siehe `src/mcp.js` und `../claude-fragen/connector-link.sh` |
| POST | `/up/:ablauf/:signatur` | Hochlade-Adresse aus dem Connector-Werkzeug `notizbuch_hochlade_link` (1 Stunde gültig), Parameter wie `/api/inbox` |
| GET | `/api/github` | GitHub-Weg für große Dateien aus claude.ai-Chats (`src/github.js`): Stand `{eingerichtet, bereit, repo, problem}` |
| GET | `/api/github/link?owner=` | Einrichtungs-Link (24 h, nur für eine App dieses GitHub-Kontos) |
| POST | `/api/github/schluessel`, `/api/github/ticket` | GitHub-Schlüssel für das Übergabe-Repo (1 h, nur contents), mit Ticket; nutzt der Connector |
| POST | `/api/github/holen`, `/api/github/ergebnis`, GET `/api/github/ticket/:t` | wer ein Ticket abholt (neu → holt → fertig), damit nichts doppelt ankommt |
| GET | `/gh/einrichten/:ablauf/:konto/:signatur`, `/gh/fertig`, `/gh/installiert/:konto/:signatur` | Seiten zum Einrichten (GitHub-App-Manifest), ohne Schlüssel, signiert |
| POST | `/gh/hook/:signatur` | Webhook der App (push, signiert mit ihrem Webhook-Geheimnis): ein Upload auf `eingang-<Ticket>` wird im Hintergrund abgeholt |
| GET | `/s/:token` | Web-Ansicht für Gäste (ohne Schlüssel; dazu `/s/:token/data`, `/pdf`, `/ws`) |

Lokal testen: `echo SECRET=test > .dev.vars && npx wrangler dev`. Connector: `test/mcp.mjs`, GitHub-Weg mit nachgebautem
GitHub: `test/github.mjs` (Aufruf jeweils im Kopf der Datei).

Sprache: Web-Ansicht (`src/viewer.html`) und Listen-Seite (`src/liste.html`) sind wie die App auf Englisch (Wunsch 5.12.). Die Meldungen der API bleiben deutsch (Helfer, Connector); die Listen-Seite übersetzt die, die sie zeigen kann, nach `code`. Namen der Listen (Todo, Einkauf) sind seine Namen und bleiben.

Die Web-Ansicht kann alle Seiten mit den Notizen als PDF sichern (Knopf mit Download-Symbol, solange sie verbunden ist). Das geschieht ganz im Browser mit dem, was die Ansicht schon geladen hat, und pdf-lib, das erst beim ersten Sichern lädt; der Server bekommt davon nichts mit. Test dafür: `test/export.mjs` (Playwright mit Chromium, poppler und python3 mit pypdf; Aufruf im Kopf der Datei).

Suchen (Lupe oder Cmd/Strg+F, nur bei PDFs): findet den gedruckten Text des PDFs, keine Handschrift. pdf.js liest ihn erst beim Öffnen der Suche, Seite für Seite ab der sichtbaren, und behält ihn bis zum nächsten neuen PDF; die Treffer kommen gelb unter die Tinte auf die Leinwand der Striche (keine zusätzlichen Bilder, lange Seiten nur im Ausschnitt), der aktuelle orange mit Rahmen. Enter/Shift+Enter (Cmd/Strg+G, F3) springen, Esc schließt. Groß/klein, Akzente, ß/ss, Ligaturen und am Zeilenende getrennte Wörter spielen keine Rolle. Beschriftungen Englisch. Test: `test/suche.mjs`.

Text per Tastatur (Knopf T oder Taste T, nicht am Telefon): auf eine Stelle klicken, tippen, Enter. Der Text wird in der einstrichigen Schreibschrift des Helfers (EMS Felix, `src/schrift.js`, gebaut mit `node tools/schrift-bauen.mjs`, ausgeliefert unter `/schrift.json`) zu gewöhnlichen Browser-Strichen, die App braucht dafür nichts Neues. Größe gedruckt etwa 12 pt auf Notizbuchseiten, 10 pt auf PDFs (die Dicken verkleinern/vergrößern). Shift+Enter neue Zeile, Esc verwirft, Rückgängig nimmt den ganzen Text zurück. Test: `test/text.mjs`.

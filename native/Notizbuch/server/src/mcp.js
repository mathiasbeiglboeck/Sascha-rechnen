// Notizbuch als Connector für Claude (MCP, „Streamable HTTP“ ohne Sitzungen): Mathias trägt die Adresse
// https://notizbuch…workers.dev/mcp/<Connector-Schlüssel> einmal in claude.ai unter Connectors ein, dann kann jeder Claude
// (Chats, Cloud-Threads aller Projekte, Claude Code am Mac) ans Notizbuch schicken, ohne Umgebungsvariablen.
//
// Der Connector-Schlüssel steht im Pfad (claude.ai kann für eigene Connectors keinen festen Header mitschicken) und ist
// aus SECRET abgeleitet (siehe mcpKey), so muss niemand ein zweites Geheimnis eintragen. Er darf nur, was diese Werkzeuge
// können: in den Eingang schicken, den Ausgang „claude“ lesen und aufräumen, Lernwörter ablegen und lesen, Listen
// beschreiben, in Projekt-Ordner liefern (Dokumente, Quelltexte) und dort ein Dokument löschen, auf dem nichts steht
// (seit 7.12.; Striche und Sprechblasen nie), seit 24.12. Text unten an eine Datei eines Projekts hängen und eine Notiz
// als Claudes Tinte in ein handschriftliches Dokument eines Projekts schreiben (für Sati in der Claude-App; die Striche
// zeichnet der Helfer am Mac, gekennzeichnet wie bei Annotate), seit 29.12. eine Stelle in einer Datei eines Projekts
// ersetzen (alter → neuer Text, am Stand des Macs). Sonst kommt er an Sync, Striche und Fragen nicht. Zum
// Sperren eine Variable MCP_VERSION setzen (andere Zeichenkette = neuer Schlüssel, der alte gilt dann nicht mehr).
//
// Jede Werkzeug-Ausführung ist eine Anfrage an das Durable Object, wie ein curl-Aufruf aus BRIEFKASTEN.md.

import { GH_BRANCH, TICKET_RE, cleanupBranches, ghFetch, ghWeb } from "./github.js";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "notizbuch", title: "Notizbuch", version: "1.0.0" };
// Was ein Werkzeug höchstens zurückgibt bzw. annimmt (ein Bild oder PDF aus dem Ausgang; ein PDF in den Eingang)
const MAX_OUT_BYTES = 6 * 1024 * 1024;
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_MD_BYTES = 512 * 1024;
// So viele Dateien holt notizbuch_github_abholen höchstens auf einmal
const MAX_GH_FILES = 10;
// Hochlade-Links gelten so lange (Sekunden)
const UPLOAD_TTL = 3600;
const MAX_LOG = 150;
const MAX_LERN = 500;
// So lange wartet ein Werkzeug, das der Mac ausführt (anhängen, Notiz), auf seine Meldung (ms; Variable MCP_WARTEN_MS).
// Wach braucht er meist ein bis drei Sekunden; schläft er, kommt es später von selbst
const WAIT_MS = 15000;
// So viele Lieferungen je Projekt zeigt notizbuch_projekte (die neuesten; ältere nur gezählt)
const MAX_LIEFERUNGEN = 20;

const INSTRUCTIONS = `Notizbuch ist Mathias' Notiz-App auf iPad und iPhone (er schreibt dort mit dem Stift).
- Notizen, Erklärungen, Antworten mit Formeln: notizbuch_markdown_senden (Markdown mit $…$ und $$…$$). Das ist der
  Normalfall, ein PDF muss dafür nicht erst gebaut werden.
- Ein fertiges PDF: notizbuch_pdf_senden mit pdf_url (öffentlich erreichbar) oder pdf_base64 (nur bis etwa 30 KB: du
  schreibst jedes Zeichen selbst). Liegt ein größeres PDF als Datei bei dir (Shell oder Sandbox, auch in einem
  claude.ai-Chat): notizbuch_hochlade_link (mit title), dann mit curl zum Server oder, wenn deine Sandbox nur GitHub
  erreicht (so in claude.ai-Chats), mit dem git-Befehl daraus; der Server holt es dann selbst ab, notizbuch_github_abholen
  bestätigt es. Geht keins davon, bitte Mathias, das PDF in der Claude-App über Teilen → Notizbuch zu öffnen.
- Sagt Mathias „schau in den Ausgang“ oder „ich hab dir eine Seite geschickt“: notizbuch_ausgang_liste, dann die neueste
  Datei mit notizbuch_ausgang_holen (das PNG zeigt seine Handschrift), danach notizbuch_ausgang_loeschen.
- Lernwörter für seinen Sohn Sascha (8, Volksschule Wien): notizbuch_lernwoerter_ablegen, Stand mit notizbuch_lernstand.
- Sagt Mathias „schreib auf meine Todo-Liste / Einkaufsliste …“: notizbuch_liste_eintragen (je Sache ein Eintrag, kurz
  und so, wie er es auf die Liste schreiben würde). Was draufsteht: notizbuch_liste_lesen.
Was im Notizbuch landet, sieht Mathias innerhalb von etwa 20 Sekunden in der Übersicht (Ordner „temp“).
Projekt-Ordner: Manche Notizbuch-Ordner gehören zu einem Projekt (etwa einem claude.ai-Projekt gleichen Namens) und zu
einem Ordner an seinem Mac mit einem eigenen Claude. Arbeitest du in so einem Projekt (steht in deinen Projekt-Anweisungen,
oder der Name passt, siehe notizbuch_projekte), liefere direkt dorthin statt nach „temp“. Lies zuerst CLAUDE.md im
Mac-Ordner (notizbuch_projekt_datei_lesen): das gemeinsame Gedächtnis des Projekts; halte dort kurz fest, was entschieden
ist. Wie der Mac mit dem Ordner arbeitet, steht hier; das musst du nicht erst herausfinden:
- notizbuch_projekt_ablegen: Markdown oder PDF in den Ordner; gleicher Titel = neue Fassung, seine Notizen bleiben. Das
  sind feste Abzüge. Was editierbar bleiben soll, liefere als LaTeX:
- LaTeX: Jede .tex direkt im Mac-Ordner, die \\documentclass enthält, ist ein eigenes Dokument im Notizbuch (Titel =
  Dateiname ohne .tex), sofern der Ordner LaTeX setzt (notizbuch_projekte: setzt_latex). Nach jeder Änderung setzt der
  Mac sie neu (meist binnen einer Minute, auch wenn sich eine Datei ändert, die sie mit \\input liest) und tauscht das PDF
  aus; seine handschriftlichen Notizen wandern mit ihren Zeilen mit. Neues Dokument, neue Fassung oder Variante = neue
  .tex (notizbuch_projekt_datei_schreiben, ganzer Inhalt); eine bestehende .tex ändern: notizbuch_projekt_datei_aendern
  (siehe unten). Dateien ohne \\documentclass oder in Unterordnern sind Bausteine, kein eigenes Dokument. Gezeigt wird
  das A4-PDF, jede Seite als eigene Seite mit abgeschnittenem oberem und unterem Rand; alles übrige Layout
  (Seitenränder, oneside/twoside, Schriftgröße) bestimmt die .tex selbst. Eine
  Variante, die sich nur im Layout unterscheidet (etwa auf jeder Seite rechts ein breiter Rand für seine Notizen:
  oneside und geometry right=6.5cm), liest den Text der Hauptdatei mit \\input, statt ihn zu kopieren (Vorlage:
  antrag_full_v4_breiter_rand.tex im Projekt „Exciting Games LaTeX“). Nur Textdateien (.tex .bib .md .txt .sty .cls
  .bst .csv .py), Abbildungen also etwa als TikZ.
- Python: In einem Mac-Ordner mit LaTeX-Dokumenten steht auch der Python-Code im Notizbuch, mit Zeilennummern und Farben
  auf A4, rechts Platz für seine Notizen, die beim Neusetzen mit ihren Codezeilen mitwandern: jede .py direkt im Ordner
  als eigenes Dokument (Titel = Dateiname samt .py), und je Unterordner mit .py ein Dokument mit allen .py darin
  untereinander (aus_latex etwa „code/plotting/“, Titel „code › plotting (Python)“); eine neue .py dort kommt von selbst
  dazu. Schreiben und ändern wie eine .tex; ausgeführt wird der Code am Mac nicht.
- Danach prüfen: notizbuch_projekte zeigt je Dokument aus_latex und gesetzt, und latex_fehler für jede .tex (oder jeden
  Code), die sich gerade nicht setzen lässt (im Notizbuch bleibt dann der letzte gute Stand).
- notizbuch_projekt_dokument_entfernen löscht ein Dokument aus dem Ordner, nur wenn nichts darauf steht (sonst entscheidet
  Mathias in der App). Ein Dokument aus LaTeX bleibt, solange seine .tex direkt im Mac-Ordner liegt (bei Code: seine .py).
- Eine bestehende Datei ändern (ein Wort, einen Satz, einen Absatz, eine Formel, einen Abschnitt): mit
  notizbuch_projekt_datei_aendern nur die Stelle schicken (alter_text → neuer_text), nie dafür die ganze Datei neu
  schreiben. Das dauert Sekunden (eine lange Datei ganz auszuschreiben dauert Minuten), und was Mathias oder der Claude
  am Mac inzwischen geändert haben, bleibt: Der Mac ersetzt die Stelle in seinem aktuellen Stand. Mehrere Stellen: ein
  Aufruf je Stelle.
- Nur etwas unten an eine Datei (ein Protokoll, ein neuer Eintrag): notizbuch_projekt_datei_anhaengen schickt nur das
  Neue, statt die Datei ganz neu zu schreiben; der Mac hängt es an seinen aktuellen Stand an.
- notizbuch_notiz_schreiben schreibt eine Notiz als Tinte in kleiner Handschrift in ein handschriftliches Dokument des
  Ordners (wie Annotate in der App): ans Ende des Dokuments, unter das Geschriebene einer Seite oder auf eine neue Seite.`;

const TOOLS = [
  {
    name: "notizbuch_markdown_senden",
    title: "Markdown ans Notizbuch schicken",
    description:
      "Schickt Markdown (UTF-8, höchstens 512 KB) in Mathias' Notizbuch-App. Die App setzt es einmal auf A4-Seiten, " +
      "Formeln mit $…$, $$…$$, \\(…\\), \\[…\\]; Text, Listen, Tabellen, Code und Links ja, HTML und Bilder nein. " +
      "Danach schreibt er mit dem Stift darauf. Ohne title heißt das Dokument wie die erste Überschrift.",
    inputSchema: {
      type: "object",
      properties: {
        markdown: { type: "string", description: "Der Markdown-Text" },
        title: { type: "string", description: "Name des Dokuments (optional)" },
      },
      required: ["markdown"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_pdf_senden",
    title: "PDF ans Notizbuch schicken",
    description:
      "Schickt ein PDF als neues Dokument in Mathias' Notizbuch-App. Entweder pdf_url (eine öffentlich erreichbare " +
      "Adresse, der Server lädt sie, höchstens 30 MB) oder pdf_base64 (der Inhalt base64-kodiert, nur bis etwa 30 KB: du " +
      "schreibst jedes Zeichen selbst, ein größeres PDF passt in keinen Aufruf). Für eine größere Datei bei dir: " +
      "notizbuch_hochlade_link.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Name des Dokuments, etwa „Übungsblatt 3“" },
        pdf_url: { type: "string", description: "https-Adresse des PDFs" },
        pdf_base64: { type: "string", description: "Das PDF base64-kodiert" },
      },
      required: ["title"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "notizbuch_hochlade_link",
    title: "Hochlade-Adresse für eine Datei",
    description:
      "Für eine PDF- oder Markdown-Datei bei dir (Shell oder Sandbox), die zu groß für pdf_base64 ist. Gibt zwei Wege " +
      "samt fertigen Befehlen: eine Adresse (1 Stunde gültig) für curl, wenn du *.workers.dev erreichst, und ein Ticket " +
      "mit git-Befehl, wenn deine Sandbox nur GitHub erreicht (so in claude.ai-Chats). Nach dem git push holt der Server " +
      "die Datei von selbst ab; title und projekt deshalb schon hier angeben. Bestätigung: notizbuch_github_abholen.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Name des Dokuments für den git-Weg (nur bei einer Datei; sonst der Dateiname)" },
        projekt: { type: "string", description: "Notizbuch-Ordner eines Projekts für den git-Weg (optional; sonst „temp“)" },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "notizbuch_github_abholen",
    title: "Über GitHub hochgeladene Datei abholen",
    description:
      "Nach dem git push aus notizbuch_hochlade_link: sagt, ob die Datei im Notizbuch angekommen ist (meist hat der " +
      "Server sie schon von selbst geholt), und holt sie sonst selbst: PDFs als Dokumente, Markdown (.md) wird gesetzt, " +
      "in den Ordner „temp“ oder den Notizbuch-Ordner eines Projekts (gleicher Titel = neue Fassung wie bei " +
      "notizbuch_projekt_ablegen). title und projekt gelten nur, wenn sie noch nicht abgeholt war. Danach ist sie auf " +
      "GitHub gelöscht.",
    inputSchema: {
      type: "object",
      properties: {
        ticket: { type: "string", description: "das Ticket aus notizbuch_hochlade_link" },
        title: { type: "string", description: "Name des Dokuments (nur bei einer Datei; sonst der Dateiname)" },
        projekt: { type: "string", description: "Notizbuch-Ordner eines Projekts (optional, siehe notizbuch_projekte)" },
      },
      required: ["ticket"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "notizbuch_ausgang_liste",
    title: "Ausgang ansehen",
    description:
      "Listet, was Mathias aus der App an Claude geschickt hat (Teilen → „Seite an Claude senden“), neueste zuerst. " +
      "Eine Seite kommt als „<Titel> – Seite N.pdf“ und „.png“, ein ganzes Dokument als PDF.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_ausgang_holen",
    title: "Datei aus dem Ausgang holen",
    description:
      "Holt eine Datei aus dem Ausgang (Name genau wie in notizbuch_ausgang_liste). Ein PNG kommt als Bild (zum Lesen " +
      "der Handschrift), ein PDF als eingebettete Datei. Höchstens 6 MB.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Dateiname aus der Liste" } },
      required: ["name"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_ausgang_loeschen",
    title: "Datei aus dem Ausgang löschen",
    description: "Löscht eine abgeholte Datei aus dem Ausgang (aufräumen, wenn du sie gelesen hast).",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Dateiname aus der Liste" } },
      required: ["name"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_lernwoerter_ablegen",
    title: "Lernwörter für Sascha ablegen",
    description:
      "Legt Lernwörter für Sascha (8) ab, die er in der App übt (die App spricht das Wort vor, er schreibt es). Jedes " +
      "Wort genau richtig geschrieben (Hauptwörter groß), mit kurzem kindgerechtem Satz, in dem es genau so vorkommt " +
      "(bei das/dass, Meer/mehr muss der Satz zeigen, welches gemeint ist). Ein bekanntes Wort behält seinen Lernstand. " +
      "remove nimmt Wörter heraus. Höchstens 500 Wörter.",
    inputSchema: {
      type: "object",
      properties: {
        add: {
          type: "array",
          items: {
            type: "object",
            properties: { wort: { type: "string" }, satz: { type: "string" } },
            required: ["wort"],
          },
        },
        remove: { type: "array", items: { type: "string" } },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_liste_eintragen",
    title: "Auf Mathias' Liste schreiben",
    description:
      "Schreibt Einträge auf eine von Mathias' Listen im Notizbuch: liste \"todo\" (Todo-Liste) oder \"einkauf\" " +
      "(Einkaufsliste). Der Mac schreibt jeden Eintrag in Schreibschrift unten auf die Liste (meist binnen Sekunden). " +
      "Je Sache ein Eintrag, kurz, wie er es selbst hinschreiben würde (etwa \"Milch\", \"Steuerberater anrufen\").",
    inputSchema: {
      type: "object",
      properties: {
        liste: { type: "string", description: "todo oder einkauf" },
        eintraege: { type: "array", items: { type: "string" }, description: "Die Einträge, je einer pro Sache" },
      },
      required: ["liste", "eintraege"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_liste_lesen",
    title: "Mathias' Liste lesen",
    description:
      "Was auf einer von Mathias' Listen steht (liste \"todo\" oder \"einkauf\"): offene und erledigte Einträge, " +
      "wie der Mac sie zuletzt aus seiner Handschrift gelesen hat, dazu Einträge, die gerade geschrieben werden.",
    inputSchema: {
      type: "object",
      properties: { liste: { type: "string", description: "todo oder einkauf" } },
      required: ["liste"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_lernstand",
    title: "Lernstand der Lernwörter",
    description:
      "Saschas Lernwörter und seine letzten Versuche. ergebnis: richtig (gleich beim ersten Mal), zweiter (nach dem " +
      "Hinweis), falsch; gelesen = was der Mac aus seiner Schrift gelesen hat; t = Sekunden seit 1970.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_projekte",
    title: "Projekt-Ordner im Notizbuch",
    description:
      "Die Projekt-Ordner in Mathias' Notizbuch: je Ordner der Name des Mac-Ordners, die Dokumente im Notizbuch-Ordner " +
      "(pdf: ein PDF, sonst handschriftlich; aus_latex: aus welcher .tex oder .py der Mac es setzt, ein Ordner mit / am Ende " +
      "für ein Dokument mit allen .py darin, gesetzt: wann zuletzt), latex_fehler (was sich gerade nicht setzen lässt, mit " +
      "dem Fehler aus dem Log), setzt_latex (welche .tex der Ordner setzt: alle mit \\documentclass direkt im Mac-Ordner und " +
      "dazu seinen Python-Code, nur die genannten, oder keine), die Textdateien im Mac-Ordner und die letzten 20 " +
      "Lieferungen über den Connector.",
    inputSchema: { type: "object", properties: { projekt: { type: "string", description: "nur dieses Projekt (optional)" } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_ablegen",
    title: "In einen Projekt-Ordner liefern",
    description:
      "Legt Markdown (markdown) oder ein PDF (pdf_url oder pdf_base64) in den Notizbuch-Ordner eines Projekts. Gibt es " +
      "dort schon ein Dokument mit diesem title, wird es eine neue Fassung davon: Das PDF wird ausgetauscht, seine " +
      "Notizen bleiben an ihrer Stelle auf den Seiten. Das ist ein fester Abzug: Was später noch geändert werden soll, " +
      "als .tex mit notizbuch_projekt_datei_schreiben in den Mac-Ordner (der Mac setzt sie selbst ins Notizbuch). Für " +
      "Dokumente, die der Mac aus LaTeX setzt, statt dessen die Quelle ändern (eine Stelle mit " +
      "notizbuch_projekt_datei_aendern, ganz neu mit notizbuch_projekt_datei_schreiben). Ein " +
      "großes PDF: notizbuch_hochlade_link, dann notizbuch_github_abholen mit projekt.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string", description: "Notizbuch-Ordner des Projekts (siehe notizbuch_projekte)" },
        title: { type: "string", description: "Name des Dokuments; bei Markdown sonst die erste Überschrift" },
        markdown: { type: "string" },
        pdf_url: { type: "string" },
        pdf_base64: { type: "string" },
      },
      required: ["projekt"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_datei_lesen",
    title: "Datei aus einem Projekt-Ordner lesen",
    description:
      "Liest eine Textdatei aus dem Mac-Ordner eines Projekts (.tex, .py, .md, .bib, CLAUDE.md, …), so wie der Mac sie zuletzt " +
      "gemeldet hat. Ohne pfad: die Liste der Textdateien.",
    inputSchema: {
      type: "object",
      properties: { projekt: { type: "string" }, pfad: { type: "string", description: "relativ im Mac-Ordner, etwa antrag.tex" } },
      required: ["projekt"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_datei_aendern",
    title: "Eine Stelle in einer Datei eines Projekts ändern",
    description:
      "Ändert eine Textdatei im Mac-Ordner eines Projekts an einer Stelle: alter_text wird durch neuer_text ersetzt, der " +
      "Rest bleibt, wie er am Mac gerade ist (auch was Mathias oder der Claude am Mac inzwischen geändert haben). Für jede " +
      "Änderung an einer bestehenden Datei (ein Wort, ein Satz, ein Absatz, eine Formel, ein Abschnitt) statt " +
      "notizbuch_projekt_datei_schreiben: Du schickst nur die Stelle, das geht in Sekunden; eine lange Datei ganz " +
      "auszuschreiben dauert Minuten. alter_text Zeichen für Zeichen so, wie er in der Datei steht (Leerzeichen, " +
      "Zeilenumbrüche, Backslashes; siehe notizbuch_projekt_datei_lesen), und so lang, dass er nur an einer Stelle " +
      "vorkommt. Steht er nicht oder mehrmals darin, ändert der Mac nichts und sagt, in welchen Zeilen er ihn (oder " +
      "Ähnliches) gefunden hat. Mehrere Stellen: ein Aufruf je Stelle, sie kommen in ihrer Reihenfolge an. Mit git-Commit, " +
      "wo der Ordner git hat; eine .tex oder .py setzt der Mac danach neu ins Notizbuch, Mathias' Notizen wandern mit. " +
      "Wartet ein paar Sekunden auf den Mac und sagt, ob es geklappt hat und welche Zeilen es jetzt sind.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string", description: "Notizbuch-Ordner des Projekts (siehe notizbuch_projekte)" },
        pfad: { type: "string", description: "relativ im Mac-Ordner, etwa kapitel/2.tex" },
        alter_text: { type: "string", description: "die Stelle, genau wie sie jetzt in der Datei steht (muss genau einmal vorkommen)" },
        neuer_text: { type: "string", description: "was an ihre Stelle kommt (leer: die Stelle löschen)" },
        nachricht: { type: "string", description: "kurz, was sich ändert (für den git-Commit)" },
      },
      required: ["projekt", "pfad", "alter_text", "neuer_text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_datei_schreiben",
    title: "Datei in einen Projekt-Ordner schreiben",
    description:
      "Schreibt eine Textdatei mit ganzem neuem Inhalt in den Mac-Ordner eines Projekts, für eine neue Datei oder eine " +
      "ganz neue Fassung. Eine bestehende Datei ändern: notizbuch_projekt_datei_aendern (nur die Stelle; Sekunden statt " +
      "Minuten, und was sich am Mac inzwischen geändert hat, bleibt). Erlaubt: .tex .bib .md .txt .sty .cls " +
      ".bst .csv .py, nie notizbuch.json. Der Mac legt sie ab, sobald er wach ist (meist binnen Sekunden), mit einem " +
      "git-Commit (rückgängig machbar); eine .tex oder .py setzt er neu ins Notizbuch, Mathias' Notizen wandern mit. Eine " +
      "neue .tex mit \\documentclass direkt im Mac-Ordner wird ein neues Dokument (Titel = Dateiname ohne .tex), ebenso " +
      "eine neue .py direkt in einem Ordner mit LaTeX-Dokumenten (Titel samt .py); eine neue .py in einem Unterordner " +
      "kommt ins Dokument dieses Unterordners (etwa „code › plotting (Python)“); das Layout (Ränder, oneside/twoside) " +
      "legt die .tex selbst fest. Eine bestehende Datei vorher mit notizbuch_projekt_datei_lesen holen. " +
      "Ob es geklappt hat (gesetzt, latex_fehler): notizbuch_projekte. Kommt nur unten etwas dazu (ein neuer Eintrag in " +
      "einem Protokoll): notizbuch_projekt_datei_anhaengen.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string" },
        pfad: { type: "string", description: "relativ im Mac-Ordner, etwa kapitel/2.tex" },
        inhalt: { type: "string", description: "der ganze neue Inhalt der Datei (UTF-8)" },
        nachricht: { type: "string", description: "kurz, was sich ändert (für den git-Commit)" },
      },
      required: ["projekt", "pfad", "inhalt"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_datei_anhaengen",
    title: "Text unten an eine Datei eines Projekts anhängen",
    description:
      "Hängt Text unten an eine Textdatei im Mac-Ordner eines Projekts an, etwa einen neuen Eintrag in ein Protokoll wie " +
      "GESPRAECHE.md, ohne den Rest anzufassen: Du schickst nur das Neue. Der Mac fügt es an den Stand an, den die Datei " +
      "dort gerade hat (auch wenn notizbuch_projekt_datei_lesen noch einen älteren zeigt), auf einer neuen Zeile; " +
      "Leerzeilen davor (etwa vor einer Überschrift) schreibst du selbst an den Anfang von text. Mehrere Aufrufe kommen in " +
      "ihrer Reihenfolge an. Die Datei muss es geben (Liste: notizbuch_projekt_datei_lesen ohne pfad), neu: true legt sie " +
      "an. Wartet ein paar Sekunden auf den Mac und sagt, ob es angekommen ist.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string", description: "Notizbuch-Ordner des Projekts (siehe notizbuch_projekte)" },
        pfad: { type: "string", description: "relativ im Mac-Ordner, etwa GESPRAECHE.md" },
        text: { type: "string", description: "was unten dazukommt (UTF-8, höchstens 100 000 Zeichen)" },
        nachricht: { type: "string", description: "kurz, was dazukommt (für den git-Commit, wo der Ordner git hat)" },
        neu: { type: "boolean", description: "true: die Datei anlegen, wenn es sie noch nicht gibt" },
      },
      required: ["projekt", "pfad", "text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_notiz_schreiben",
    title: "Notiz ins Notizbuch schreiben (als Claudes Tinte)",
    description:
      "Schreibt eine Notiz in ein handschriftliches Dokument (Notizbuch, kein PDF) im Ordner eines Projekts, als Tinte in " +
      "kleiner Handschrift wie Annotate in der App, Formeln gesetzt, ebenfalls als Striche. Mathias kann sie radieren, mit " +
      "dem Lasso verschieben und mit „Remove Claude's Notes“ (lang auf den Radierer drücken) wieder entfernen. Wohin: " +
      "ohne seite unter das zuletzt Geschriebene des Dokuments (reicht der Platz auf der Seite nicht, geht es auf der " +
      "nächsten weiter); mit seite unter das zuletzt Geschriebene dieser Seite (folgen danach noch beschriebene Seiten, " +
      "muss es auf diese Seite passen); neue_seite: true oben auf eine neue Seite nach der letzten beschriebenen. Nie über " +
      "vorhandene Schrift. Schreib schlichtes Markdown: Absätze, Aufzählungen, **fett**, Formeln ($…$, $$…$$); keine " +
      "Tabellen, Überschriften mit #, Links oder Bilder. Listen (Todo, Einkauf) nicht hiermit, sondern mit " +
      "notizbuch_liste_eintragen. Wartet ein paar Sekunden auf den Mac und sagt, wo die Notiz steht.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string", description: "Notizbuch-Ordner des Projekts, etwa me (siehe notizbuch_projekte)" },
        dokument: { type: "string", description: "Titel des Dokuments, wie notizbuch_projekte ihn zeigt" },
        text: { type: "string", description: "die Notiz (Markdown, höchstens 8000 Zeichen)" },
        seite: { type: "integer", description: "Seite ab 1 (wahlweise; ohne: ans Ende des Dokuments)" },
        neue_seite: { type: "boolean", description: "true: oben auf eine neue Seite nach der letzten beschriebenen" },
        farbe: { type: "string", description: "blau (Vorgabe), rot, grün, schwarz, grau oder orange" },
        groesse: { type: "string", description: "klein, normal (Vorgabe) oder groß" },
      },
      required: ["projekt", "dokument", "text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "notizbuch_projekt_dokument_entfernen",
    title: "Dokument aus einem Projekt-Ordner entfernen",
    description:
      "Löscht ein Dokument aus dem Notizbuch-Ordner eines Projekts (wie Löschen in der App, auf allen Geräten), etwa einen " +
      "überholten PDF- oder Markdown-Abzug. Nur wenn nichts darauf steht: Hat Mathias darauf geschrieben (Striche) oder " +
      "hängen Sprechblasen daran, lehnt es ab, dann entscheidet er in der App. Ein Dokument, das der Mac aus LaTeX setzt " +
      "(aus_latex), kommt wieder, solange seine .tex oder .py im Mac-Ordner liegt: auch das lehnt es ab. Titel genau wie in " +
      "notizbuch_projekte.",
    inputSchema: {
      type: "object",
      properties: {
        projekt: { type: "string", description: "Notizbuch-Ordner des Projekts (siehe notizbuch_projekte)" },
        titel: { type: "string", description: "Titel des Dokuments, wie notizbuch_projekte ihn zeigt" },
      },
      required: ["projekt", "titel"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
];

/// Der Listen-Schlüssel (Listen-Seite /l/<Schlüssel>/): HMAC-SHA256(SECRET, "listen[:LISTEN_VERSION]"), 32 Zeichen.
/// claude-fragen/listen-link.sh rechnet am Mac dasselbe aus
export async function listKeyFor(env) {
  return hmac(env.SECRET, "listen" + (env.LISTEN_VERSION ? `:${env.LISTEN_VERSION}` : ""), 32);
}

/// Der Connector-Schlüssel: HMAC-SHA256(SECRET, "mcp-connector[:MCP_VERSION]"), base64url, 32 Zeichen.
/// claude-fragen/connector-link.sh rechnet am Mac dasselbe aus
export async function mcpKey(env) {
  return hmac(env.SECRET, "mcp-connector" + (env.MCP_VERSION ? `:${env.MCP_VERSION}` : ""), 32);
}

async function hmac(secret, text, len) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text)));
  return b64url(mac).slice(0, len);
}

function b64url(bytes) {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/// base64 einer Seite (bis einige MB) muss in die 10 ms CPU des Gratis-Tarifs passen: eingebaut, wo es das gibt,
/// sonst über apply in Stücken (ein Spread kostete etwa 35 ms je MB)
function b64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
}

function fromB64(s) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const notFound = () => new Response("Nicht gefunden\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

/// /mcp/<Schlüssel>: der Connector. Ein falscher Schlüssel bekommt 404 (keine 401: die ließe claude.ai eine
/// OAuth-Anmeldung suchen, die es hier nicht gibt)
export async function handleMCP(request, env, store, key, origin) {
  if (!env.SECRET || !sameText(key, await mcpKey(env))) return notFound();
  if (request.method !== "POST") {
    return new Response("Nur POST (MCP Streamable HTTP ohne Ereignisstrom)\n", { status: 405, headers: { allow: "POST" } });
  }
  let msg;
  try {
    msg = await request.json();
  } catch {
    return rpcJSON({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Kein gültiges JSON" } }, 400);
  }
  const ctx = { env, store, origin };
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map((m) => handleMessage(m, ctx)))).filter(Boolean);
    return out.length ? rpcJSON(out) : new Response(null, { status: 202 });
  }
  const out = await handleMessage(msg, ctx);
  return out ? rpcJSON(out) : new Response(null, { status: 202 });
}

const rpcJSON = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function handleMessage(msg, ctx) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    // Antworten des Clients (auf Anfragen, die dieser Server nie stellt) oder Unsinn
    return msg && "id" in msg && msg.method === undefined ? null
      : { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Ungültige Anfrage" } };
  }
  const isNotification = !("id" in msg);
  const reply = (result) => (isNotification ? null : { jsonrpc: "2.0", id: msg.id, result });
  const error = (code, message) => (isNotification ? null : { jsonrpc: "2.0", id: msg.id, error: { code, message } });
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = msg.params?.name;
      const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {};
      if (!TOOLS.some((t) => t.name === name)) return error(-32602, `Unbekanntes Werkzeug: ${name}`);
      try {
        return reply(await callTool(name, args, ctx));
      } catch (e) {
        // Fehler beim Ausführen sieht das Modell (isError), damit es sich korrigieren kann
        return reply({ content: [{ type: "text", text: String(e?.message || e) }], isError: true });
      }
    }
    default:
      if (msg.method.startsWith("notifications/")) return null;
      return error(-32601, `Unbekannte Methode: ${msg.method}`);
  }
}

const text = (t) => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 1) }] });

/// Eine Anfrage an das Durable Object, wie sie ein curl-Aufruf aus BRIEFKASTEN.md stellen würde
async function api(store, method, path, body, contentType) {
  const headers = contentType ? { "content-type": contentType } : {};
  const res = await store.fetch(new Request(`https://notizbuch.intern${path}`, { method, headers, body }));
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    return { data, type: ct };
  }
  if (!res.ok) throw new Error(`Fehler ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), type: ct };
}

const str = (v, what) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${what} fehlt`);
  return v;
};
// "." und ".." machte new Request() zu /api/outbox/ (die Liste aller Ausgänge samt chatgpt)
const outName = (name) => {
  if (str(name, "name") === "." || name === "..") throw new Error("Diese Datei gibt es nicht");
  return `/api/outbox/claude/${encodeURIComponent(name)}`;
};

async function pdfBytes(a) {
  let bytes;
  if (typeof a.pdf_base64 === "string" && a.pdf_base64.trim()) {
    const clean = a.pdf_base64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    try {
      bytes = fromB64(clean.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      throw new Error("pdf_base64 ist kein gültiges base64");
    }
  } else if (typeof a.pdf_url === "string" && a.pdf_url.trim()) {
    let u;
    try {
      u = new URL(a.pdf_url.trim());
    } catch {
      throw new Error("pdf_url ist keine gültige Adresse");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("pdf_url muss mit https:// beginnen");
    const res = await fetch(u, { redirect: "follow" });
    if (!res.ok) throw new Error(`pdf_url antwortet mit ${res.status}`);
    if (Number(res.headers.get("content-length")) > MAX_PDF_BYTES) throw new Error("PDF zu groß (höchstens 30 MB)");
    bytes = new Uint8Array(await res.arrayBuffer());
  } else {
    throw new Error("pdf_url oder pdf_base64 angeben");
  }
  if (bytes.byteLength > MAX_PDF_BYTES) throw new Error("PDF zu groß (höchstens 30 MB)");
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new Error("Das ist kein PDF");
  return bytes;
}

async function callTool(name, a, { env, store, origin }) {
  switch (name) {
    case "notizbuch_markdown_senden": {
      const q = new URLSearchParams({ type: "md" });
      if (typeof a.title === "string" && a.title.trim()) q.set("title", a.title.trim());
      const { data } = await api(store, "POST", `/api/inbox?${q}`, str(a.markdown, "markdown"), "text/markdown; charset=utf-8");
      return text(`Im Notizbuch angekommen: „${data.title}“. Mathias sieht es in etwa 20 Sekunden (Ordner „temp“).`);
    }
    case "notizbuch_pdf_senden": {
      const bytes = await pdfBytes(a);
      const q = new URLSearchParams({ title: str(a.title, "title").trim() });
      const { data } = await api(store, "POST", `/api/inbox?${q}`, bytes, "application/pdf");
      return text(`Im Notizbuch angekommen: „${data.title}“ (${Math.round(bytes.byteLength / 1024)} KB). Mathias sieht es in etwa 20 Sekunden.`);
    }
    case "notizbuch_hochlade_link": {
      const exp = Math.floor(Date.now() / 1000) + UPLOAD_TTL;
      const link = `${origin}/up/${exp}/${await uploadSig(env, exp)}`;
      return text(
        "Zwei Wege, je nachdem, was deine Shell erreicht (PDF oder Markdown; blatt.pdf durch deine Datei ersetzen):\n\n" +
        `1) Netz zu ${new URL(origin).host} (etwa Claude Code am Mac): Adresse gültig bis ${new Date(exp * 1000).toISOString()}, ` +
        "für mehrere Dateien:\n" +
        `PDF:      curl -sS -X POST "${link}?title=Übungsblatt%203" --data-binary @blatt.pdf\n` +
        `Markdown: curl -sS -X POST "${link}?type=md" -H "Content-Type: text/markdown; charset=utf-8" --data-binary @notizen.md\n\n` +
        `2) ${await gitWay(env, store, a)}\n\n` +
        "Adressen und Schlüssel sind Zugänge: nicht ins Repo, in Dateien oder in deine Antwort schreiben.",
      );
    }
    case "notizbuch_github_abholen": {
      const ticket = str(a.ticket, "ticket").trim().toLowerCase();
      if (!TICKET_RE.test(ticket)) throw new Error("ticket genau so, wie notizbuch_hochlade_link es nennt");
      return text(await githubPickup(env, store, ticket, a, "abholen"));
    }
    case "notizbuch_ausgang_liste": {
      const { data } = await api(store, "GET", "/api/outbox/claude");
      if (!data.files.length) return text("Der Ausgang ist leer.");
      return text(data.files.map((f) => ({
        name: f.name, size: f.size, type: f.type, created: new Date(f.created * 1000).toISOString(),
      })));
    }
    case "notizbuch_ausgang_holen": {
      const { bytes, data, type } = await api(store, "GET", outName(a.name));
      if (!bytes) return text(data);
      if (bytes.byteLength > MAX_OUT_BYTES) throw new Error("Datei zu groß für den Connector (höchstens 6 MB); das PNG der Seite nehmen");
      const mime = type.split(";")[0].trim() || "application/octet-stream";
      if (mime.startsWith("image/")) return { content: [{ type: "image", data: b64(bytes), mimeType: mime }] };
      if (mime.startsWith("text/") || mime === "application/json") {
        return text(new TextDecoder().decode(bytes));
      }
      return {
        content: [
          { type: "text", text: `${a.name} (${mime}, ${Math.round(bytes.byteLength / 1024)} KB)` },
          { type: "resource", resource: { uri: `notizbuch://ausgang/claude/${encodeURIComponent(a.name)}`, mimeType: mime, blob: b64(bytes) } },
        ],
      };
    }
    case "notizbuch_ausgang_loeschen": {
      await api(store, "DELETE", outName(a.name));
      return text(`Gelöscht: ${a.name}`);
    }
    case "notizbuch_lernwoerter_ablegen": {
      const body = { add: Array.isArray(a.add) ? a.add : [], remove: Array.isArray(a.remove) ? a.remove : [] };
      if (!body.add.length && !body.remove.length) throw new Error("add oder remove angeben");
      if (body.add.length > MAX_LERN || body.remove.length > MAX_LERN) throw new Error(`Höchstens ${MAX_LERN} Wörter auf einmal`);
      const { data } = await api(store, "POST", "/api/lernen/woerter", JSON.stringify(body), "application/json; charset=utf-8");
      return text({ abgelegt: data.added, entfernt: data.removed });
    }
    case "notizbuch_liste_eintragen": {
      const texts = (Array.isArray(a.eintraege) ? a.eintraege : typeof a.eintraege === "string" ? [a.eintraege] : [])
        .filter((t) => typeof t === "string" && t.trim());
      if (!texts.length) throw new Error("eintraege fehlt");
      if (texts.length > 50) throw new Error("Höchstens 50 Einträge auf einmal");
      const { data } = await api(store, "POST", `/api/listen/${encodeURIComponent(str(a.liste, "liste"))}/ops`,
        JSON.stringify({ kind: "add", texts }), "application/json; charset=utf-8");
      return text(`${texts.length === 1 ? "Eintrag kommt" : `${texts.length} Einträge kommen`} auf die Liste „${data.liste}“. ` +
        "Der Mac schreibt sie in Schreibschrift ins Notizbuch (meist binnen Sekunden; schläft der Mac, sobald er wach ist).");
    }
    case "notizbuch_liste_lesen": {
      const { data } = await api(store, "GET", `/api/listen/${encodeURIComponent(str(a.liste, "liste"))}`);
      const open = data.entries.filter((e) => !e.done).map((e) => e.text);
      const done = data.entries.filter((e) => e.done).map((e) => e.text);
      const coming = data.ops.filter((o) => o.kind === "add").map((o) => o.text);
      return text({
        liste: data.title, offen: open, erledigt: done, ...(coming.length ? { wird_eingetragen: coming } : {}),
        gelesen: data.read ? new Date(data.read * 1000).toISOString() : null,
      });
    }
    case "notizbuch_projekte": {
      const { data } = await api(store, "GET", "/api/projekte");
      const { data: lib } = await api(store, "GET", "/api/library");
      const want = typeof a.projekt === "string" && a.projekt.trim() ? a.projekt.trim().toLocaleLowerCase("de") : null;
      const list = data.projekte.filter((p) => !want || p.k === want || String(p.name).toLocaleLowerCase("de") === want);
      if (!list.length) return text(want ? "Dieses Projekt gibt es nicht. Ohne projekt aufrufen für die Liste." : "Noch keine Projekt-Ordner (meldet der Mac).");
      return text(list.map((p) => {
        const latex = new Map(p.latex.filter((x) => x.doc).map((x) => [x.doc, x]));
        const docs = lib.docs.filter((d) => !d.deleted && String(d.folder || "").trim().toLocaleLowerCase("de") === p.k)
          .map((d) => {
            const tex = latex.get(String(d.id).toUpperCase());
            // pdf: ein PDF (auch aus LaTeX); in die anderen, handschriftlichen schreibt notizbuch_notiz_schreiben
            return { titel: d.title, seiten: d.pageCount, ...((d.kind || "notebook") !== "notebook" ? { pdf: true } : {}),
              ...(tex ? { aus_latex: tex.datei, ...(tex.gesetzt ? { gesetzt: tex.gesetzt } : {}) } : {}),
              ...(d.neu ? { neue_fassung_wartet: true } : {}) };
          });
        const fehler = p.latex.filter((x) => x.fehler).map((x) => ({ datei: x.datei, fehler: x.fehler }));
        const setzt = p.setzt === "alle" ? "alle .tex mit \\documentclass direkt im Mac-Ordner, dazu sein Python-Code (jede .py direkt " +
          "darin einzeln, je Unterordner mit .py ein Dokument)"
          : p.setzt === "keine" ? "keine (LaTeX ist hier abgeschaltet)" : Array.isArray(p.setzt) ? (p.setzt.length ? p.setzt : "keine") : undefined;
        // Je Lieferung, was es war: eine Datei (pfad; angehängt: nur Text unten dazu; geändert: eine Stelle ersetzt) oder
        // eine Notiz in ein Dokument
        const what = (o) => (o.kind === "notiz" ? { notiz: o.titel, ...(o.seite ? { seite: o.seite } : {}) }
          : { pfad: o.pfad, ...(o.kind === "anhaengen" ? { angehaengt: true } : o.kind === "aendern" ? { geaendert: true } : {}) });
        const all = data.ops.filter((o) => o.k === p.k && o.kind !== "loeschen");
        // Nur die neuesten (in „me“ schreibt die Tagesregeln-App jeden Abend ein Dutzend Mal; Sati liest das mit)
        // Die Meldung gekürzt (eine abgelehnte Änderung kann lang sein; ganz stand sie in der Antwort des Werkzeugs)
        const short = (m) => (m.length > 300 ? m.slice(0, 300) + "…" : m);
        const ops = all.slice(-MAX_LIEFERUNGEN).map((o) => ({ ...what(o), status: o.status, ...(o.meldung ? { meldung: short(o.meldung) } : {}),
          zeit: new Date(o.created * 1000).toISOString() }));
        // In der App gelöscht, der Mac legt den Ordner gleich beiseite (Wunsch 10.12.): nichts mehr hineinliefern
        const weg = data.ops.some((o) => o.k === p.k && o.kind === "loeschen" && o.status === "offen");
        return { projekt: p.ordner, mac_ordner: p.name, ...(weg ? { wird_geloescht: true } : {}),
          ...(setzt !== undefined ? { setzt_latex: setzt } : {}), dokumente: docs,
          ...(fehler.length ? { latex_fehler: fehler } : {}), dateien: p.dateien.map((f) => f.pfad), ...(ops.length ? { lieferungen: ops } : {}),
          ...(all.length > ops.length ? { lieferungen_davor: all.length - ops.length } : {}),
          gemeldet: new Date(p.updated * 1000).toISOString() };
      }));
    }
    case "notizbuch_projekt_ablegen": {
      const projekt = encodeURIComponent(str(a.projekt, "projekt").trim());
      const title = typeof a.title === "string" ? a.title.trim() : "";
      let data;
      if (typeof a.markdown === "string" && a.markdown.trim()) {
        const q = new URLSearchParams({ type: "md", ...(title ? { title } : {}) });
        ({ data } = await api(store, "POST", `/api/projekte/${projekt}/ablegen?${q}`, a.markdown, "text/markdown; charset=utf-8"));
      } else {
        const bytes = await pdfBytes(a);
        const q = new URLSearchParams({ title: str(title, "title") });
        ({ data } = await api(store, "POST", `/api/projekte/${projekt}/ablegen?${q}`, bytes, "application/pdf"));
      }
      return text(data.fassung === "neu"
        ? `Neue Fassung von „${data.title}“ im Ordner „${data.ordner}“. Sobald ein Gerät mit dem Notizbuch online ist, ersetzt sie die alte; Mathias' Notizen bleiben an ihrer Stelle.`
        : `Im Ordner „${data.ordner}“ angekommen: „${data.title}“. Mathias sieht es in etwa 20 Sekunden.`);
    }
    case "notizbuch_projekt_datei_lesen": {
      const q = typeof a.pfad === "string" && a.pfad.trim() ? `?${new URLSearchParams({ pfad: a.pfad.trim() })}` : "";
      const { data } = await api(store, "GET", `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/dateien${q}`);
      if (!q) return text(data);
      return text(`${data.pfad} (Stand ${new Date(data.modified * 1000).toISOString()}):\n\n${data.text}`);
    }
    case "notizbuch_projekt_datei_schreiben": {
      const { data } = await api(store, "POST", `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/ops`,
        JSON.stringify({ pfad: a.pfad, inhalt: a.inhalt, nachricht: a.nachricht }), "application/json; charset=utf-8");
      return text(`${data.pfad} geht an den Mac-Ordner von „${data.ordner}“ (meist binnen Sekunden; schläft der Mac, sobald er wach ist). ` +
        "Ob es geklappt hat, zeigt notizbuch_projekte.");
    }
    case "notizbuch_projekt_dokument_entfernen": {
      const { data } = await api(store, "POST", `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/entfernen`,
        JSON.stringify({ titel: str(a.titel, "titel") }), "application/json; charset=utf-8");
      return text(`„${data.title}“ ist aus dem Ordner „${data.ordner}“ gelöscht (auf seinen Geräten beim nächsten Abgleich).`);
    }
    case "notizbuch_projekt_datei_anhaengen": {
      if (typeof a.text !== "string" || !a.text.trim()) throw new Error("text fehlt");
      const { data } = await postJSON(store, `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/anhaengen`,
        { pfad: a.pfad, text: a.text, nachricht: a.nachricht, neu: a.neu === true });
      const done = await waitForOp(env, store, data.id);
      if (done?.status === "erledigt") return text(`An ${data.pfad} im Mac-Ordner von „${data.ordner}“ angehängt (${done.meldung || "erledigt"}).`);
      if (done?.status === "fehler") throw new Error(`Nicht angehängt: ${done.meldung || "Fehler am Mac"}`);
      if (!done) throw new Error("Der Auftrag ist verschwunden (meldet der Mac das Projekt nicht mehr?). Siehe notizbuch_projekte.");
      return text(`Der Text für ${data.pfad} (Ordner „${data.ordner}“) wartet auf den Mac (schläft er?): Er hängt ihn an, sobald ` +
        "er wach ist, auch wenn du nichts mehr tust. Ob es geklappt hat, zeigt notizbuch_projekte unter lieferungen. Nicht noch " +
        "einmal schicken, sonst steht er zweimal da.");
    }
    case "notizbuch_projekt_datei_aendern": {
      // Auch die Namen, die Claude von anderen Werkzeugen kennt (old_string/new_string), und kurze (alt/neu)
      const pick = (...keys) => keys.map((k) => a[k]).find((v) => typeof v === "string");
      const { data } = await postJSON(store, `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/aendern`, {
        pfad: a.pfad, alter_text: pick("alter_text", "alt", "old_string"), neuer_text: pick("neuer_text", "neu", "new_string"),
        nachricht: a.nachricht,
      });
      const done = await waitForOp(env, store, data.id);
      if (done?.status === "erledigt") {
        const setzt = /\.(tex|py)$/i.test(data.pfad)
          ? " Eine .tex oder .py setzt der Mac in etwa einer Minute neu ins Notizbuch (prüfen: notizbuch_projekte, gesetzt " +
            "und latex_fehler)."
          : "";
        return text(`Geändert in ${data.pfad} im Mac-Ordner von „${data.ordner}“: ${done.meldung || "erledigt"}.${setzt}`);
      }
      if (done?.status === "fehler") throw new Error(`Nicht geändert: ${done.meldung || "Fehler am Mac"}`);
      if (!done) throw new Error("Der Auftrag ist verschwunden (meldet der Mac das Projekt nicht mehr?). Siehe notizbuch_projekte.");
      return text(`Die Änderung an ${data.pfad} (Ordner „${data.ordner}“) wartet auf den Mac (schläft er?): Er macht sie, ` +
        "sobald er wach ist, auch wenn du nichts mehr tust, und nur, wenn alter_text dann noch genau einmal in der Datei " +
        "steht. Ob es geklappt hat, zeigt notizbuch_projekte unter lieferungen. Nicht noch einmal schicken.");
    }
    case "notizbuch_notiz_schreiben": {
      const { data } = await postJSON(store, `/api/projekte/${encodeURIComponent(str(a.projekt, "projekt").trim())}/notiz`, {
        dokument: str(a.dokument ?? a.titel, "dokument"), text: str(a.text, "text"), seite: a.seite, neue_seite: a.neue_seite === true,
        farbe: a.farbe, groesse: a.groesse ?? a["größe"],
      });
      const done = await waitForOp(env, store, data.id);
      if (done?.status === "erledigt") return text(done.meldung || `Steht in „${data.titel}“.`);
      if (done?.status === "fehler") throw new Error(`Nicht geschrieben: ${done.meldung || "Fehler am Mac"}`);
      if (!done) throw new Error("Der Auftrag ist verschwunden (meldet der Mac das Projekt nicht mehr?). Siehe notizbuch_projekte.");
      return text(`Die Notiz für „${data.titel}“ wartet auf den Mac (schläft er?): Er schreibt sie, sobald er wach ist, auch wenn ` +
        "du nichts mehr tust. Ob es geklappt hat, zeigt notizbuch_projekte unter lieferungen. Nicht noch einmal schicken, " +
        "sonst steht sie zweimal da.");
    }
    case "notizbuch_lernstand": {
      const { data } = await api(store, "GET", "/api/lernen");
      const words = data.words.filter((w) => !w.removed).map((w) => (w.satz ? { wort: w.wort, satz: w.satz } : { wort: w.wort }));
      const log = data.log.slice(-MAX_LOG).map(({ seq, id, ...e }) => e);
      return text({ woerter: words, versuche: log, versuche_gesamt: data.log.length });
    }
  }
  throw new Error(`Unbekanntes Werkzeug: ${name}`);
}

/// Weg 2 von notizbuch_hochlade_link: ein Ticket und ein GitHub-Schlüssel (eine Stunde, nur das Übergabe-Repo) samt
/// git-Befehl. Ist der GitHub-Weg nicht eingerichtet oder GitHub nicht erreichbar, steht da, was statt dessen geht
async function gitWay(env, store, a) {
  const head = "Nur GitHub erreichbar (etwa die Sandbox eines claude.ai-Chats): ";
  let gh;
  try {
    ({ data: gh } = await api(store, "POST", "/api/github/ticket",
      JSON.stringify({ title: a?.title, projekt: a?.projekt }), "application/json; charset=utf-8"));
  } catch (e) {
    return `${head}geht gerade nicht (${e.message}). Dann ein selbst gebautes Dokument als Markdown schicken ` +
      "(notizbuch_markdown_senden), oder Mathias bitten, das PDF in der Claude-App über Teilen → Notizbuch zu öffnen.";
  }
  const remote = `${ghWeb(env).replace("://", `://x-access-token:${gh.token}@`)}/${gh.repo}.git`;
  return `${head}mit diesem git-Befehl hochladen (mehrere Dateien: alle in den Ordner kopieren). Der Server holt sie ` +
    `dann von selbst ins Notizbuch; danach notizbuch_github_abholen mit ticket "${gh.ticket}" zur Bestätigung.\n` +
    `D=$(mktemp -d) && cp blatt.pdf "$D"/ && cd "$D" && git init -q && git add -A && ` +
    "git -c user.name=Claude -c user.email=claude@notizbuch.invalid commit -qm Notizbuch && " +
    `git push -q "${remote}" HEAD:refs/heads/${GH_BRANCH}${gh.ticket} && echo hochgeladen\n` +
    `(Der GitHub-Schlüssel gilt bis ${gh.expires_at} und nur für das Übergabe-Repo.)`;
}

const postJSON = (store, path, data) => api(store, "POST", path, JSON.stringify(data), "application/json; charset=utf-8");

/// Auf den Helfer warten, der einen Projekt-Auftrag ausführt (anhängen, Notiz): bis er ihn als erledigt oder gescheitert
/// meldet, höchstens MCP_WARTEN_MS (Vorgabe WAIT_MS). Gibt {status, meldung} zurück, status "offen", wenn die Zeit um ist
/// (der Auftrag bleibt und kommt später), null, wenn es ihn nicht mehr gibt (etwa das Projekt inzwischen weg). Eine
/// Anfrage, die scheitert, zählt wie „noch offen“: Der Auftrag bleibt ja
async function waitForOp(env, store, id) {
  const limit = Math.max(0, Math.min(60000, Number(env.MCP_WARTEN_MS ?? WAIT_MS) || 0));
  const t0 = Date.now();
  let last = { status: "offen", meldung: null };
  for (let i = 0; ; i++) {
    // Erst kurz (wach ist der Mac meist nach ein, zwei Sekunden fertig), dann jede Sekunde
    await new Promise((r) => setTimeout(r, i < 6 ? 350 : 1000));
    try {
      const res = await store.fetch(new Request(`https://notizbuch.intern/api/projekte/ops/${encodeURIComponent(id)}`));
      if (res.status === 404) return null;
      if (res.ok) last = await res.json();
    } catch {}
    if (last.status !== "offen" || Date.now() - t0 >= limit) return last;
  }
}

/// Ein Ticket abholen, von der Meldung von GitHub (via "hook", im Hintergrund) oder von notizbuch_github_abholen. Das
/// Durable Object sorgt dafür, dass nur einer holt (gh_tickets); wer zu spät kommt, bekommt das Ergebnis des anderen.
/// Gibt den Text fürs Modell zurück oder wirft (isError)
export async function githubPickup(env, store, ticket, opts, via) {
  let claim;
  for (let i = 0; ; i++) {
    ({ data: claim } = await postJSON(store, "/api/github/holen", { ticket, title: opts?.title, projekt: opts?.projekt }));
    if (claim.state === "fertig") {
      if (!claim.ok) throw new Error(claim.ergebnis);
      return claim.ergebnis;
    }
    if (claim.state === "los") break;
    // Ein anderer holt gerade (meist die Meldung von GitHub): auf sein Ergebnis warten. Bleibt er hängen (etwa weil die
    // Laufzeit nach der Antwort an GitHub endete), darf nach CLAIM_TIMEOUT (github.js) dieser hier übernehmen
    if (via === "hook") return null;
    if (i >= 30) return "Wird gerade abgeholt (GitHub hat den Upload gemeldet); in einer Minute ist es im Notizbuch.";
    await new Promise((r) => setTimeout(r, 1500));
  }
  const out = await deliverBranch(env, store, ticket, claim).catch((e) => ({ ok: false, retry: true, text: String(e?.message || e) }));
  await postJSON(store, "/api/github/ergebnis", { ticket, status: out.retry ? "neu" : "fertig", ok: out.ok, ergebnis: out.text });
  if (!out.ok) throw new Error(out.text);
  return out.text;
}

/// Alle Dateien im Zweig eingang-<Ticket> ins Notizbuch (PDF und Markdown), dann den Zweig löschen. Ergebnis
/// {ok, retry, text}: retry heißt, es kam nichts an und ein zweiter Versuch kann klappen (der Zweig bleibt dann)
async function deliverBranch(env, store, ticket, { title: wantTitle, projekt: wantProjekt }) {
  const { data: gh } = await api(store, "POST", "/api/github/schluessel");
  const branch = `${GH_BRANCH}${ticket}`;
  const tree = await ghFetch(env, "GET", `/repos/${gh.repo}/git/trees/${branch}?recursive=1`, gh.token);
  if (tree.status === 404 || tree.status === 409) {
    return { ok: false, retry: true, text: "Unter diesem Ticket ist noch nichts angekommen. Lief der git-Befehl bis „hochgeladen“ durch?" };
  }
  if (!tree.ok || !Array.isArray(tree.data?.tree)) return { ok: false, retry: true, text: `GitHub antwortet ${tree.status}; bitte gleich noch einmal` };
  const files = tree.data.tree.filter((e) => e.type === "blob");
  const done = [], skipped = [];
  let retry = false;
  if (files.length > MAX_GH_FILES) skipped.push(`höchstens ${MAX_GH_FILES} Dateien auf einmal`);
  const projekt = wantProjekt ? encodeURIComponent(wantProjekt) : null;
  const title = wantTitle && files.length === 1 ? wantTitle : null;
  for (const f of files.length > MAX_GH_FILES ? [] : files) {
    const name = f.path.split("/").pop();
    const md = /\.(md|markdown|txt)$/i.test(name);
    if (!md && !/\.pdf$/i.test(name)) { skipped.push(`${f.path} (nur PDF oder Markdown)`); continue; }
    if (f.size > (md ? MAX_MD_BYTES : MAX_PDF_BYTES)) { skipped.push(`${f.path} (zu groß, höchstens ${md ? "512 KB" : "30 MB"})`); continue; }
    const blob = await ghFetch(env, "GET", `/repos/${gh.repo}/git/blobs/${f.sha}`, gh.token, { raw: true });
    if (!blob.ok) { retry = true; skipped.push(`${f.path} (GitHub antwortet ${blob.status})`); continue; }
    const bytes = blob.bytes;
    const isPDF = bytes.byteLength >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
    if (!isPDF && !md) { skipped.push(`${f.path} (kein PDF)`); continue; }
    // Markdown ohne eigenen Titel heißt wie seine erste Überschrift (wie im Eingang), sonst wie die Datei
    const heading = !isPDF && /^#{1,3}[ \t]+\S/m.test(new TextDecoder().decode(bytes.subarray(0, 64 * 1024)));
    const t = title || (heading ? null : name.replace(/\.[^.]+$/, ""));
    const q = new URLSearchParams({ ...(t ? { title: t } : {}), ...(isPDF ? {} : { type: "md" }) });
    const path = projekt ? `/api/projekte/${projekt}/ablegen?${q}` : `/api/inbox?${q}`;
    try {
      const { data } = await api(store, "POST", path, bytes, isPDF ? "application/pdf" : "text/markdown; charset=utf-8");
      done.push(`„${data.title}“ (${Math.round(bytes.byteLength / 1024)} KB${data.fassung === "neu" ? ", neue Fassung" : ""})`);
    } catch (e) {
      skipped.push(`${f.path} (${e.message})`);
    }
  }
  if (!done.length && retry) {
    return { ok: false, retry: true, text: `GitHub hakt gerade: ${skipped.join("; ")}. Bitte notizbuch_github_abholen gleich noch einmal.` };
  }
  // Abgeholt: Zweig weg, und was andere Chats nie abgeholt haben, nach einem Tag gleich mit
  const del = await ghFetch(env, "DELETE", `/repos/${gh.repo}/git/refs/heads/${branch}`, gh.token);
  await cleanupBranches(env, gh).catch(() => 0);
  if (!done.length) return { ok: false, retry: false, text: `Nichts angekommen: ${skipped.join("; ") || "keine Datei im Zweig"}` };
  const where = projekt ? `im Ordner „${wantProjekt}“` : "im Ordner „temp“";
  return { ok: true, retry: false, text: `Im Notizbuch angekommen ${where}: ${done.join(", ")}. Mathias sieht es in etwa 20 Sekunden.` +
    (skipped.length ? ` Nicht angekommen: ${skipped.join("; ")}.` : "") +
    (del.ok ? "" : " (Den Zweig auf GitHub konnte ich nicht löschen; das nächste Abholen räumt ihn weg.)") };
}

const uploadSig = (env, exp) => hmac(env.SECRET, `upload:${exp}` + (env.MCP_VERSION ? `:${env.MCP_VERSION}` : ""), 32);

/// /up/<Ablauf>/<Signatur>: Hochlade-Adresse aus notizbuch_hochlade_link, geht wie POST /api/inbox (gleiche Parameter)
export async function handleUpload(request, env, store, exp, sig) {
  const t = Number(exp);
  if (!env.SECRET || !Number.isInteger(t) || !sameText(sig, await uploadSig(env, exp))) return notFound();
  if (t < Date.now() / 1000) {
    return new Response(JSON.stringify({ error: "Hochlade-Adresse abgelaufen; mit notizbuch_hochlade_link eine neue holen" }),
      { status: 410, headers: { "content-type": "application/json" } });
  }
  if (request.method !== "POST") return new Response("Nur POST\n", { status: 405, headers: { allow: "POST" } });
  const url = new URL(request.url);
  const inner = new Request(`https://notizbuch.intern/api/inbox${url.search}`, {
    method: "POST", headers: { "content-type": request.headers.get("content-type") || "" }, body: await request.arrayBuffer(),
  });
  return store.fetch(inner);
}

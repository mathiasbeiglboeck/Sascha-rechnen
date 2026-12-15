// Für die Simulator-Runde zu Walters Wünschen vom 15.12. (Fotos von Papierzetteln, Lücken während eines Auftrags): ein
// Test-Helfer mit einem iCloud-Projekt „Thesis“ (A4) in einem Wegwerf-Ordner, gegen einen LOKALEN Server (wrangler dev),
// nie den echten. Claude ist der Ersatz aus den Tests (fake-claude), jeder Lauf dauert DELAY Sekunden (Vorgabe 20), damit
// sich währenddessen eine Lücke aufziehen lässt:
// - Text von Fotos (mode "fotos"): fügt immer denselben Absatz („FROMPHOTO: …“) an der Marke in main.tex ein.
// - Neues Dokument aus Fotos „Notes from Photos“ mit 2 Fotos: bekommt einen festen Text statt des Hinweises.
// - Fragen bekommen eine feste Antwort.
//
//   BASE=http://127.0.0.1:8795 KEY=testkey DELAY=20 node native/Notizbuch/test/walter/fotos-sim-helfer.mjs [texbin]
//
// Schreibt, sobald main gesetzt ist, eine Zeile JSON {doc, ordner, tmp, log, fake} auf stdout und läuft weiter, bis
// SIGTERM oder SIGINT kommt (dann hält er den Helfer an). Alles liegt unter tmp (auch das Protokoll des Helfers).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CF = path.join(HERE, "..", "..", "claude-fragen");
const BASE = process.env.BASE || "http://127.0.0.1:8795";
const KEY = process.env.KEY || "testkey";
const DELAY = Math.max(0, Number(process.env.DELAY ?? 20)) * 1000;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.error(`latexmk fehlt in ${texbin}`);
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-fotos-sim-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const LOCAL = path.join(TMP, "icloud-lokal"), DRIVE = path.join(TMP, "icloud-drive");
const ORDNER = "Thesis";
const ICLOUD = `Claude icloud/Notizbuch/${ORDNER}`;
// Die Mac-Kopie eines iCloud-Projekts (wie „Walter/Thesis“ bei Walter): neue .tex und Fotos-Dokumente gehen nur dort
const PROJ = path.join(LOCAL, ORDNER);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sentence = (k) => `Sentence ${k} says that the value of the game equals the limit of the finite horizon values ` +
  `and that the optimal strategy is stationary for every discount factor.`;
const MARK = "% photo text goes here";
const SRC = ["\\documentclass{article}", "\\begin{document}", "\\section{Values}",
  ...Array.from({ length: 8 }, (_, i) => sentence(i + 1)), "", MARK, "",
  ...Array.from({ length: 12 }, (_, i) => sentence(i + 9)), "",
  "\\section{Strategies}", ...Array.from({ length: 30 }, (_, i) => sentence(i + 21)), "\\end{document}", ""].join("\n");

// Der Hinweis, solange Claude ein neues Dokument aus 2 Fotos schreibt (helfer.mjs, neuBody)
const PLACEHOLDER = ["% notebook: placeholder until Claude has written this document from the photos",
  "\\noindent\\textit{Claude is writing this document from your 2 photos. This takes a few minutes; " +
    "the text then appears here by itself.}",
  "% notebook: end of placeholder"].join("\n");

for (const d of [FAKE, HOME, ROOT, PROJ, path.join(DRIVE, ICLOUD)]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: ORDNER, icloudOrdner: ICLOUD, ansicht: "a4" }));
fs.writeFileSync(path.join(PROJ, "main.tex"), SRC);
fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({
  mode: "text", text: "Done (test): the text from the photos is in the document now.", delayMs: DELAY,
  edit: [
    { datei: "main.tex", alt: MARK, unless: "Neues Dokument ",
      neu: "FROMPHOTO: Lemma. The value of the game is the limit of the values of the finite games.\n\n" + MARK },
    { datei: "Notes from Photos.tex", alt: PLACEHOLDER,
      neu: "\\section{Notes 1}\nLemma. The value of the game is the limit of the values of the finite games.\n\n" +
        "Proof: by induction on $n$.\n\n\\section{Notes 2}\nRemark. The limit exists because the values are monotone and bounded." },
  ],
}));
fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
  url: BASE, key: KEY, claude: path.join(CF, "test", "fake-claude"), retrySeconds: 3, minPauseSeconds: 4,
  readyCheckSeconds: 2, pollSeconds: 300, tinte: true,
  // Alle Ordner im Wegwerf-Ordner: nie die echten Projekte, iCloud Drive oder ~/Documents/ClaudeCode
  latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1, icloudProjekte: LOCAL, icloud: DRIVE },
}), { mode: 0o600 });
const LOG = path.join(TMP, "helfer.out");
const out = fs.openSync(LOG, "a");
const helper = spawn(process.execPath, [path.join(CF, "helfer.mjs")], {
  env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
    BETTERNOTES_HELFER_OSASCRIPT: path.join(CF, "test", "fake-osascript"), FAKE_STATE: FAKE },
  stdio: ["ignore", out, out],
});
const stop = () => { try { helper.kill("SIGTERM"); } catch {} process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
helper.on("exit", (code) => { console.error(`Helfer beendet (${code}), Protokoll: ${LOG}`); process.exit(1); });

const zfile = path.join(PROJ, ".notizbuch", "main", "zustand.json");
let ready = false;
for (let i = 0; i < 480 && !ready; i++) {
  let z = null;
  try { z = JSON.parse(fs.readFileSync(zfile, "utf8")); } catch {}
  if (z?.doc) {
    // Nur die Ordner des Tests
    const log = fs.readFileSync(LOG, "utf8");
    const roots = /LaTeX-Modus an \(([^)]*)\)/.exec(log)?.[1] || "";
    if (roots && !roots.split(", ").every((r) => r.startsWith(TMP))) {
      console.error("Der Helfer sieht fremde Ordner: " + roots);
      stop();
    }
    console.log(JSON.stringify({ doc: z.doc, ordner: ORDNER, seiten: z.pages?.length, ansicht: z.ansicht, tmp: TMP, log: LOG,
      fake: path.join(FAKE, "calls.jsonl"), proj: PROJ }));
    ready = true;
    break;
  }
  await sleep(500);
}
if (!ready) console.error(`Nach 4 Minuten noch nicht gesetzt, Protokoll: ${LOG} (läuft weiter)`);
// Weiter laufen, bis SIGTERM
setInterval(() => {}, 1 << 30);

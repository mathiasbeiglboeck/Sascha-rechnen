// Für die Simulator-Runde „Undo Edit“ (Mathias' Wunsch 18.12.: Durchgestrichenes klar treffen, Edit rückgängig): ein
// Test-Helfer mit einem iCloud-Projekt „Seminar“ (A4) in einem Wegwerf-Ordner, gegen einen LOKALEN Server (wrangler dev),
// nie den echten. stelle.js (was durchgestrichen ist) läuft mit dem echten osascript und PDFKit (osascript-stelle-echt),
// alles andere wie in den Tests. Claude ist der Ersatz aus den Tests (fake-claude), jeder Lauf dauert DELAY Sekunden
// (Vorgabe 8). Jeder Absatz der main.tex ist eine eigene Quellzeile („Paragraph K recalls …“, Zeile 3 + 2K). Der Ersatz
// ändert nur, wenn der Helfer ihm die richtige Zeile genannt hat („durchgestrichen (main.tex, Zeile N)“):
// - jeder Absatz K: „Paragraph K recalls“ → „Revised K recalls“
// - Absatz 9 auch ein zweites Mal (Strich durch „Revised 9 recalls“) → „Twice revised 9 recalls“. Dann lässt sich das
//   erste nicht mehr zurücknehmen (Konflikt)
// Seine Antwort sagt, welche Zeile er genannt bekam. Was Claude jeweils bekam (Nachricht samt Bildern), steht in
// fake/calls.jsonl, jeder Lauf von stelle.js in fake/stelle-echt.jsonl.
//
//   BASE=http://127.0.0.1:8795 KEY=testkey DELAY=8 node native/Notizbuch/test/undo/undo-sim-helfer.mjs [texbin]
//
// Schreibt, sobald main gesetzt ist, eine Zeile JSON {doc, ordner, seiten, tmp, log, fake, proj, zeilen} auf stdout und
// läuft weiter, bis SIGTERM oder SIGINT kommt (dann hält er den Helfer an). Alles liegt unter tmp (auch das Protokoll
// des Helfers).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CF = path.join(HERE, "..", "..", "claude-fragen");
const BASE = process.env.BASE || "http://127.0.0.1:8795";
const KEY = process.env.KEY || "testkey";
const DELAY = Math.max(0, Number(process.env.DELAY ?? 8)) * 1000;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.error(`latexmk fehlt in ${texbin}`);
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-undo-sim-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const LOCAL = path.join(TMP, "icloud-lokal"), DRIVE = path.join(TMP, "icloud-drive");
const ORDNER = "Seminar";
const ICLOUD = `Claude icloud/Notizbuch/${ORDNER}`;
const PROJ = path.join(LOCAL, ORDNER);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const N = 30;
const para = (k) => `Paragraph ${k} recalls that a martingale is a process whose conditional expectation of the next ` +
  `value, given the past, equals the present value.`;
const line = (k) => 3 + 2 * k;
const SRC = ["\\documentclass{article}", "\\usepackage{amsmath,amssymb}", "\\begin{document}", "\\section{Martingales}",
  ...Array.from({ length: N }, (_, i) => [para(i + 1), ""]).flat(), "\\end{document}", ""].join("\n");
const struck = (k) => `durchgestrichen (main.tex, Zeile ${line(k)})`;

for (const d of [FAKE, HOME, ROOT, PROJ, path.join(DRIVE, ICLOUD)]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: ORDNER, icloudOrdner: ICLOUD, ansicht: "a4" }));
fs.writeFileSync(path.join(PROJ, "main.tex"), SRC);
// Wie in seinen Projekten: Rückgängig vermerkt sich dort
fs.writeFileSync(path.join(PROJ, "AUFTRAEGE.md"), "# Aufträge\n\n");
fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
// Reihenfolge zählt: „Twice revised 9“ vor „Revised 9“, sonst täte ein Lauf beides
const revise = (k) => ({ datei: "main.tex", alt: `Paragraph ${k} recalls`, neu: `Revised ${k} recalls`, if: `${struck(k)}:` });
fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({
  mode: "text", delayMs: DELAY,
  text: "Done (test): no struck line was named to me, so I changed nothing.",
  textIf: Array.from({ length: N }, (_, i) => i + 1).map((k) => ({ if: `${struck(k)}:`,
    text: `Done (test): the struck words are in paragraph ${k} (main.tex, line ${line(k)}); I revised them.` })),
  edit: [
    { datei: "main.tex", alt: "Revised 9 recalls", neu: "Twice revised 9 recalls", if: `${struck(9)}:` },
    ...Array.from({ length: N }, (_, i) => revise(i + 1)),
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
  env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH || "/usr/bin:/bin"}`,
    BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
    BETTERNOTES_HELFER_OSASCRIPT: path.join(HERE, "osascript-stelle-echt"), FAKE_STATE: FAKE },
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
      fake: path.join(FAKE, "calls.jsonl"), stelle: path.join(FAKE, "stelle-echt.jsonl"), proj: PROJ,
      zeilen: Object.fromEntries([3, 7, 9, 16, 22, 27].map((k) => [k, line(k)])) }));
    ready = true;
    break;
  }
  await sleep(500);
}
if (!ready) console.error(`Nach 4 Minuten noch nicht gesetzt, Protokoll: ${LOG} (läuft weiter)`);
// Weiter laufen, bis SIGTERM
setInterval(() => {}, 1 << 30);

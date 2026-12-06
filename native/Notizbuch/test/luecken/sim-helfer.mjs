// Für einen Simulator-Test der Lücken (Wunsch 6.12.): ein Test-Helfer mit einem LaTeX-Projekt „Gap Probe“ in einem
// Wegwerf-Ordner, gegen einen LOKALEN Server (wrangler dev), nie den echten. Er setzt das Projekt (echtes LaTeX, A4
// gestapelt), nimmt Aufträge für Lücken an und baut sie ein. Claude ist der Ersatz aus den Tests (fake-claude): Fragen
// bekommen eine Probe-Antwort, Typeset ändert nichts an der Quelle (die Lücke bleibt dann stehen).
//
//   BASE=http://127.0.0.1:8795 KEY=testkey node native/Notizbuch/test/luecken/sim-helfer.mjs [texbin]
//
// Schreibt, sobald das Dokument gesetzt ist, eine Zeile JSON {doc, ordner, tmp, log} auf stdout und läuft weiter, bis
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
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.error(`latexmk fehlt in ${texbin}`);
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-luecken-sim-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Gap Probe");
const ORDNER = "Gaps";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sentence = (k) => `Sentence ${k} says that the value of the game equals the limit of the finite horizon values ` +
  `and that the optimal strategy is stationary for every discount factor.`;
const SRC = ["\\documentclass{article}", "\\begin{document}", "\\section{Values}",
  ...Array.from({ length: 10 }, (_, i) => sentence(i + 1)), "",
  ...Array.from({ length: 10 }, (_, i) => sentence(i + 11)), "", "\\begin{equation}",
  "  \\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}", "\\end{equation}", "",
  "\\section{Strategies}", ...Array.from({ length: 30 }, (_, i) => sentence(i + 21)), "\\end{document}", ""].join("\n");

for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: ORDNER }));
fs.writeFileSync(path.join(PROJ, "main.tex"), SRC);
fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
  url: BASE, key: KEY, claude: path.join(CF, "test", "fake-claude"), retrySeconds: 3, minPauseSeconds: 4,
  readyCheckSeconds: 2, pollSeconds: 300, tinte: true,
  // Alle Ordner im Wegwerf-Ordner: nie die echten Projekte, iCloud Drive oder ~/Documents/ClaudeCode
  latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1,
    icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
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
    // Nur das Projekt des Tests
    const log = fs.readFileSync(LOG, "utf8");
    const roots = /LaTeX-Modus an \(([^)]*)\)/.exec(log)?.[1] || "";
    if (roots && !roots.split(", ").every((r) => r.startsWith(TMP))) {
      console.error("Der Helfer sieht fremde Ordner: " + roots);
      stop();
    }
    console.log(JSON.stringify({ doc: z.doc, ordner: ORDNER, seiten: z.pages?.length, ansicht: z.ansicht, tmp: TMP, log: LOG }));
    ready = true;
    break;
  }
  await sleep(500);
}
if (!ready) console.error(`Nach 4 Minuten noch nicht gesetzt, Protokoll: ${LOG} (läuft weiter)`);
// Weiter laufen, bis SIGTERM
setInterval(() => {}, 1 << 30);

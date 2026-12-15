// Für die Simulator-Runde zum Vortragsmodus (Mathias' Wunsch 15.12.: Fotos von Tafel oder Folien in ein offenes
// LaTeX-Dokument): ein Test-Helfer mit einem iCloud-Projekt „Seminar“ (A4) in einem Wegwerf-Ordner, gegen einen LOKALEN
// Server (wrangler dev), nie den echten. Claude ist der Ersatz aus den Tests (fake-claude), jeder Lauf dauert DELAY
// Sekunden (Vorgabe 20), damit sich mehrere Fotoaufträge stauen:
// - Fotos ans Ende (vortrag "ende"): Der erste Auftrag legt vor dem Literaturverzeichnis \section{Talk notes} an
//   („TALKNOTE: Theorem 1 …“), jeder weitere hängt dort „TALKNOTE: Example …“ an.
// - Fotos an eine Stelle (vortrag "stelle"): fügt „TALKSPOT: …“ an der Marke in der Mitte von main.tex ein (nicht an der
//   getippten Stelle: Das entscheidet sonst Claude).
// - Walters Fotos von Zetteln (ohne vortrag, zum Vergleich mit seiner Ausgabe): „FROMPHOTO: …“ an derselben Marke.
// Was Claude jeweils bekam (Nachricht samt Bildern), steht in fake/calls.jsonl.
//
//   BASE=http://127.0.0.1:8795 KEY=testkey DELAY=20 node native/Notizbuch/test/vortrag/vortrag-sim-helfer.mjs [texbin]
//
// Schreibt, sobald main gesetzt ist, eine Zeile JSON {doc, ordner, tmp, log, fake, proj} auf stdout und läuft weiter, bis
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
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-vortrag-sim-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const LOCAL = path.join(TMP, "icloud-lokal"), DRIVE = path.join(TMP, "icloud-drive");
const ORDNER = "Seminar";
const ICLOUD = `Claude icloud/Notizbuch/${ORDNER}`;
const PROJ = path.join(LOCAL, ORDNER);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sentence = (k) => `Sentence ${k} recalls that a martingale is a process whose conditional expectation of the ` +
  `next value, given the past, equals the present value.`;
const SPOT = "% (spot)";
const NO_NOTES = "% (no talk notes yet)";
const NOTES_END = "% talk notes end";
const SRC = ["\\documentclass{article}", "\\usepackage{amsmath,amssymb}", "\\begin{document}", "\\section{Martingales}",
  ...Array.from({ length: 8 }, (_, i) => sentence(i + 1)), "", SPOT, "",
  ...Array.from({ length: 16 }, (_, i) => sentence(i + 9)), "", NO_NOTES, "",
  "\\begin{thebibliography}{9}", "\\bibitem{D53} J.~L. Doob, \\emph{Stochastic Processes}, Wiley, 1953.",
  "\\end{thebibliography}", "\\end{document}", ""].join("\n");

for (const d of [FAKE, HOME, ROOT, PROJ, path.join(DRIVE, ICLOUD)]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: ORDNER, icloudOrdner: ICLOUD, ansicht: "a4" }));
fs.writeFileSync(path.join(PROJ, "main.tex"), SRC);
fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
// Reihenfolge zählt: Erst anhängen (geht erst, wenn es den Abschnitt gibt), dann anlegen (nur beim ersten Mal)
fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({
  mode: "text", text: "Done (test): added the content of the photo from the talk.", delayMs: DELAY,
  edit: [
    { datei: "main.tex", alt: NOTES_END, if: "Wohin: ans Ende",
      neu: "TALKNOTE: Example. A product of independent factors 0 or 2 with probability 1/2 is a martingale with " +
        "mean 1 that converges to 0 almost surely.\n\n" + NOTES_END },
    { datei: "main.tex", alt: NO_NOTES, if: "Wohin: ans Ende",
      neu: "\\section{Talk notes}\nTALKNOTE: Theorem 1 (Doob). Every martingale with $\\sup_n E|X_n| < \\infty$ " +
        "converges almost surely.\n\n" + NOTES_END },
    { datei: "main.tex", alt: SPOT, if: "Wohin: an die Stelle",
      neu: "TALKSPOT: Remark from the talk. The proof of Theorem 1 uses the upcrossing inequality.\n\n" + SPOT },
    { datei: "main.tex", alt: SPOT, if: "von Papierzetteln",
      neu: "FROMPHOTO: Lemma. The value of the game is the limit of the values of the finite games.\n\n" + SPOT },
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

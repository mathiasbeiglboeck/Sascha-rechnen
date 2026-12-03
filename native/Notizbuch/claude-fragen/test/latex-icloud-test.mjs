// Test für latex.mjs: Gleitumgebungen auf der langen Seite und iCloud-Abgleich (braucht latexmk, pdflatex, pdftotext)
// node test/latex-icloud-test.mjs [texbin]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";

let pass = 0, failed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) pass++;
  else { failed++; console.log("FEHLER:", name, extra); }
};
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
const pdftotext = ["/usr/bin/pdftotext", "/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"].find((b) => fs.existsSync(b));

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-icloud-")));
const icloud = path.join(root, "iCloud");
const proj = path.join(root, "projekte", "SKR");
fs.mkdirSync(path.join(icloud, "SKR"), { recursive: true });
fs.mkdirSync(proj, { recursive: true });

const lib = new Map(), strokes = new Map();
const api = async (method, p, { json } = {}) => {
  let m;
  if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
  if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
  if (method === "GET" && /\/strokes/.test(p)) return { data: { top: 0, last: 0, more: false, changes: [] } };
  if (method === "POST" && /\/sync$/.test(p)) return { data: {} };
  throw new Error("unbekannt " + method + " " + p);
};
const logs = [];
let clock = Date.now();
const H = L.create({ api, upload: async () => {}, log: (...a) => logs.push(a.join(" ")), now: () => clock,
  getConfig: () => ({ latex: { wurzeln: [path.dirname(proj)], texbin, icloud } }) });

// ---------- Gleitumgebungen ----------
const body = (pre = "") => ["\\documentclass[11pt]{article}", "\\usepackage[a4paper,margin=2cm]{geometry}", pre,
  "\\begin{document}", "\\section{One}", "Text before MARKERA.", "",
  "\\begin{figure}[t]\\centering\\rule{3cm}{1cm}\\caption{Alpha}\\end{figure}", "",
  "Text between MARKERB.", "", "\\begin{table}[b]\\centering\\begin{tabular}{c}x\\\\\\end{tabular}\\caption{Beta}\\end{table}", "",
  "Text after MARKERC.", "\\end{document}", ""].join("\n");
const order = (file, needles) => {
  const t = execFileSync(pdftotext, [path.join(proj, ".notizbuch", file, "bau", file + ".pdf"), "-"], { encoding: "utf8" });
  const pos = needles.map((n) => t.indexOf(n));
  return pos.every((p) => p >= 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]) ? "" : t;
};
const block = String.raw`\makeatletter
\def\nb@forceH#1{\expandafter\let\csname nb@orig#1\expandafter\endcsname\csname #1\endcsname
  \expandafter\def\csname #1\endcsname{\@ifnextchar[{\nb@skipopt{#1}}{\csname nb@orig#1\endcsname[H]}}}
\def\nb@skipopt#1[#2]{\csname nb@orig#1\endcsname[H]}
\nb@forceH{figure}\nb@forceH{table}
\makeatother`;
if (!fs.existsSync(path.join(texbin, "latexmk")) || !pdftotext) {
  console.log("latexmk oder pdftotext fehlt: übersprungen");
} else {
  const cases = { ohne: "", float: "\\usepackage{float}", block: "\\usepackage{float}\n" + block };
  fs.writeFileSync(path.join(proj, "notizbuch.json"), JSON.stringify({ ordner: "SKR", dateien: Object.keys(cases).map((k) => k + ".tex") }));
  const project = L.findProjects([path.dirname(proj)])[0];
  for (const [name, pre] of Object.entries(cases)) {
    fs.writeFileSync(path.join(proj, name + ".tex"), body(pre));
    const r = await H.build(project, name + ".tex", "Test");
    ok(r.ok, `setzbar (${name})`, JSON.stringify(r).slice(0, 600));
    const bad = r.ok && order(name, ["MARKERA", "Alpha", "MARKERB", "Beta", "MARKERC"]);
    ok(r.ok && !bad, `Abbildung und Tabelle an Ort und Stelle (${name})`, bad || "");
    // Das A4-PDF bleibt wie gewohnt ([t]: Abbildung oben auf der Seite, vor dem Text)
    const a4 = execFileSync(pdftotext, [path.join(proj, name + ".pdf"), "-"], { encoding: "utf8" });
    // (Der alte Notizbuch-Block in der Präambel wirkt auch auf A4, deshalb gehört er weg)
    if (name !== "block") ok(a4.indexOf("Alpha") < a4.indexOf("MARKERA"), `A4 unverändert (${name})`);
  }
}

// ---------- iCloud-Abgleich ----------
{
  const remote = path.join(icloud, "SKR", "paper.tex"), local = path.join(proj, "paper.tex");
  fs.writeFileSync(path.join(proj, "notizbuch.json"), JSON.stringify({ ordner: "SKR", dateien: ["paper.tex"],
    icloud: { "paper.tex": "SKR/paper.tex", "refs.bib": "SKR/sub/refs.bib", "../boese.tex": "SKR/x.tex" } }));
  const project = () => L.findProjects([path.dirname(proj)])[0];
  fs.writeFileSync(remote, "A");
  const old = new Date(2026, 11, 3, 9, 30);
  fs.utimesSync(remote, old, old);
  fs.writeFileSync(local, "LOKAL");
  H.icloudSync(project());
  ok(fs.readFileSync(local, "utf8") === "A", "erster Abgleich: iCloud gilt");
  ok(Math.abs(fs.statSync(local).mtimeMs - old.getTime()) < 1000, "Änderungszeit mitkopiert");
  ok(fs.readdirSync(path.join(proj, ".notizbuch", "icloud-alt")).length === 1, "alte Fassung aufgehoben");
  ok(logs.some((l) => /refs\.bib nicht in iCloud/.test(l)), "fehlende Datei gemeldet");
  ok(!fs.existsSync(path.join(root, "projekte", "boese.tex")), "nichts außerhalb des Projekts");
  const n = logs.length;
  ok(H.icloudSync(project()) === 0 && logs.length === n, "nichts geändert, nichts kopiert, keine neue Meldung");

  fs.writeFileSync(remote, "B");
  ok(H.icloudSync(project()) === 1 && fs.readFileSync(local, "utf8") === "B", "iCloud geändert → hier");
  fs.writeFileSync(local, "C");
  ok(H.icloudSync(project()) === 1 && fs.readFileSync(remote, "utf8") === "C", "hier geändert (Auftrag) → iCloud");
  fs.writeFileSync(local, "D");
  fs.writeFileSync(remote, "E");
  clock = new Date(2026, 11, 3, 14, 5).getTime();
  H.icloudSync(project());
  const aside = path.join(icloud, "SKR", "paper (notebook 3 Dec 14.05).tex");
  ok(fs.readFileSync(local, "utf8") === "E" && fs.existsSync(aside) && fs.readFileSync(aside, "utf8") === "D",
    "beide geändert: iCloud gilt, Fassung von hier daneben", fs.readdirSync(path.join(icloud, "SKR")).join(", "));
  fs.mkdirSync(path.join(icloud, "SKR", "sub"));
  fs.writeFileSync(path.join(icloud, "SKR", "sub", "refs.bib"), "@x{}");
  H.icloudSync(project());
  ok(fs.readFileSync(path.join(proj, "refs.bib"), "utf8") === "@x{}", "Datei aus Unterordner");
  ok(!fs.readdirSync(path.join(icloud, "SKR")).some((f) => f.endsWith(".nb-tmp")) && !fs.readdirSync(proj).some((f) => f.endsWith(".nb-tmp")), "keine Reste");
}
fs.rmSync(root, { recursive: true, force: true });
console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

// Probe am Mac (nur macOS): Läuft stelle.js (markierung.mjs STELLE_SCRIPT) mit dem echten osascript und PDFKit? In der
// Cloud gibt es nur fake-osascript (poppler statt PDFKit), darum hier einmal echt: ein LaTeX-Dokument setzen, mit
// stelle.js die Zeichen der Seite lesen und prüfen, dass Kästchen und Text zusammenpassen, bis unten auf der Seite (die
// erste RC-Runde 18.12. fand: characterBoundsAtIndex verrutscht je Zeilenende um ein Zeichen); dann Striche durch „the
// limit exists“ (oben) und „Paragraph 14 recalls“ (weit unten) legen, wie der Helfer Text und Quellzeile bestimmen und
// das Bild der Stelle zeichnen. Schreibt nichts außerhalb eines Wegwerf-Ordners, außer den Bildern nach
// <Ausgabeordner>, wenn angegeben.
//   node native/Notizbuch/claude-fragen/test/stelle-probe-mac.mjs [Ausgabeordner] [texbin]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import * as M from "../markierung.mjs";
import { parseSynctex } from "../latex.mjs";

if (process.platform !== "darwin") {
  console.log("Nur am Mac (braucht osascript und PDFKit): übersprungen");
  process.exit(0);
}
const OUT = process.argv[2] || null;
const texbin = process.argv[3] || "/Library/TeX/texbin";
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-stelle-probe-"));
const body = [
  "\\documentclass[11pt]{article}",
  "\\usepackage[a4paper,margin=2.5cm]{geometry}",
  "\\begin{document}",
  "\\section{Introduction}",
  "We study optimal transport problems with martingale constraints.",
  "Hence the limit exists and equals the value of the dual problem,",
  "which we compute explicitly in the next section.",
  "",
  "A second paragraph follows here with some more words to fill the line",
  "and to wrap around onto a further line of text for the test.",
  "",
  // Absätze 3 bis 16, jeder eine Quellzeile (Zeile 12 + 2 (K − 3)), bis weit hinunter auf der Seite
  ...Array.from({ length: 14 }, (_, i) => [`Paragraph ${i + 3} recalls that a martingale is a process whose conditional ` +
    "expectation of the next value, given the past, equals the present value.", ""]).flat(),
  "\\end{document}",
].join("\n");
const lineOf = (k) => 12 + 2 * (k - 3);
fs.writeFileSync(path.join(dir, "main.tex"), body);
execFileSync(path.join(texbin, "latexmk"), ["-pdf", "-synctex=1", "-interaction=nonstopmode", "-silent", "main.tex"],
  { cwd: dir, stdio: "ignore", env: { ...process.env, PATH: `${texbin}:/usr/bin:/bin` } });
const pdf = path.join(dir, "main.pdf");
ok(fs.existsSync(pdf), "LaTeX gesetzt");
const sync = parseSynctex(zlib.gunzipSync(fs.readFileSync(path.join(dir, "main.synctex.gz"))).toString("utf8"));
const rows = M.leafRows(sync.rows.filter((r) => r.page === 1).map((r) => ({ ...r, file: "main.tex" })), 595);
ok(rows.length >= 4, "Zeilen aus SyncTeX", rows.length);

const script = path.join(dir, "stelle.js");
fs.writeFileSync(script, M.STELLE_SCRIPT);
const runScript = (job, png) => {
  const jobFile = path.join(dir, "auftrag.json");
  fs.writeFileSync(jobFile, JSON.stringify(job));
  const t0 = Date.now();
  const out = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", script, pdf, jobFile, png], { encoding: "utf8", timeout: 30000 });
  return { r: JSON.parse(out), ms: Date.now() - t0 };
};

// 1. Alle Zeichen der Zeilen (ein Band je Zeile), ohne Bild
const all = runScript({ page: 0, bands: rows.map((r) => ({ x: r.x - 2, y: r.top, w: r.w + 4, h: r.bottom - r.top })) },
  path.join(dir, "leer.png"));
ok(Array.isArray(all.r.zeichen) && all.r.zeichen.length > 200 && !all.r.zeichenFehler, `Zeichen von PDFKit (${all.ms} ms)`,
  { n: all.r.zeichen?.length, fehler: all.r.zeichenFehler, error: all.r.error });
// Kästchen und Text passen zusammen, auf der ganzen Seite: Jede erste Zeile eines Absatzes K beginnt mit „Paragraph K
// recalls“ (Leerzeichen zählen nicht: PDFKit und pdftotext liefern sie nicht immer als eigene Zeichen)
const flat = (row) => M.lineChars(all.r.zeichen, row).filter((c) => c.c.trim());
const firstRow = (line) => rows.filter((r) => r.line === line).sort((a, b) => a.top - b.top)[0];
const wrong = [];
for (let k = 3; k <= 16; k++) {
  const row = firstRow(lineOf(k));
  const t = row ? flat(row).map((c) => c.c).join("") : "(keine Zeile)";
  if (!t.startsWith(`Paragraph${k}recalls`)) wrong.push(`${k}: ${t.slice(0, 40)}`);
}
ok(!wrong.length, "jede Absatzzeile beginnt mit ihrem „Paragraph K recalls“, auch unten auf der Seite", wrong);

/// Ein Strich mitten durch die Zeichen a…b, wie der Helfer ausgewertet: Markierung, Text, Bild
function strike(lc, a, b, png) {
  const y = (a.y + a.h / 2 + b.y + b.h / 2) / 2 + 0.5, x0 = a.x + 1, x1 = b.x + b.w - 1;
  const pts = Array.from({ length: 12 }, (_, i) => [x0 + (x1 - x0) * i / 11, y + 0.3 * Math.sin(i)]);
  const marks = M.classify([{ pts }], rows, { pageWidth: 595 });
  const anchor = { x: x0 - 1, y: y - 1.5, w: x1 - x0 + 2, h: 3 };
  const rect = M.cropRect(anchor, marks, rows, { width: 595, height: 842 });
  const k = M.scaleFor(rect);
  const job = { page: 0, bands: M.bandsFor(marks), bild: M.imageJob(rect, k, [{ pts, w: 0.9, c: [0.02, 0.27, 0.56, 1], inLasso: true }], anchor) };
  const one = runScript(job, png);
  const lines = M.describe(marks, one.r.zeichen, (f) => (f === "main.tex" ? body : null));
  return { marks, one, job, lines };
}
function picture(png, job, name, what) {
  ok(fs.existsSync(png), `${what}: stelle.png gezeichnet`);
  if (!fs.existsSync(png)) return;
  const head = fs.readFileSync(png);
  const w = head.readUInt32BE(16), h = head.readUInt32BE(20);
  ok(w === job.bild.w && h === job.bild.h && head.length > 3000, `${what}: Bild ${w}×${h}, ${head.length} Bytes`, { w, h, soll: [job.bild.w, job.bild.h] });
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    fs.copyFileSync(png, path.join(OUT, name));
    console.log("     Bild:", path.join(OUT, name));
  }
}

// Oben: „the limit exists“ in der Zeile mit „Hence“
const hence = rows.find((r) => flat(r).map((c) => c.c).join("").includes("Hence"));
ok(hence, "die Zeile mit „Hence“");
if (hence) {
  const lc = flat(hence), text = lc.map((c) => c.c).join(""), want = "thelimitexists", at = text.indexOf(want);
  ok(at >= 0, "„the limit exists“ in ihren Zeichen", text);
  if (at >= 0) {
    const png = path.join(dir, "stelle.png");
    const r = strike(lc, lc[at], lc[at + want.length - 1], png);
    ok(r.marks.length === 1 && r.marks[0].kind === "durch", "Strich erkannt: durchgestrichen", r.marks.map((m) => m.kind));
    ok(r.one.r.bild === true, `stelle.js (${r.one.ms} ms)`, r.one.r);
    picture(png, r.job, "stelle-probe.png", "oben");
    console.log("     " + r.lines.join("\n     "));
    ok(r.lines[0] === "- durchgestrichen (main.tex, Zeile 6): „the limit exists“; die gedruckte Zeile: „We study optimal " +
      "transport problems with martingale constraints. Hence the limit exists and“", "Text, ganze gedruckte Zeile und Quellzeile", r.lines);
  }
}
// Weit unten: „Paragraph 14 recalls“ (vor ihr viele Zeilenenden)
const row14 = firstRow(lineOf(14));
ok(row14, "die erste Zeile von Absatz 14");
if (row14) {
  const lc = flat(row14), text = lc.map((c) => c.c).join(""), want = "Paragraph14recalls", at = text.indexOf(want);
  ok(at === 0, "„Paragraph 14 recalls“ am Anfang ihrer Zeichen", text);
  if (at >= 0) {
    const png = path.join(dir, "stelle-14.png");
    const r = strike(lc, lc[at], lc[at + want.length - 1], png);
    ok(r.marks.length === 1 && r.marks[0].kind === "durch", "unten: Strich erkannt: durchgestrichen", r.marks.map((m) => m.kind));
    picture(png, r.job, "stelle-probe-unten.png", "unten");
    console.log("     " + r.lines.join("\n     "));
    ok(r.lines[0]?.startsWith(`- durchgestrichen (main.tex, Zeile ${lineOf(14)}): „Paragraph 14 recalls“; die gedruckte Zeile: ` +
      "„Paragraph 14 recalls that a martingale is a process whose"), "unten: Text und Quellzeile genau", r.lines);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

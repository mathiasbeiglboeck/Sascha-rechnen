// Probe am Mac (nur macOS): Läuft stelle.js (markierung.mjs STELLE_SCRIPT) mit dem echten osascript und PDFKit? In der
// Cloud gibt es nur fake-osascript (poppler statt PDFKit), darum hier einmal echt: ein kleines LaTeX-Dokument setzen,
// mit stelle.js die Zeichen der Seite lesen, einen Strich durch „the limit exists“ legen und wie der Helfer Text und
// Quellzeile bestimmen und das Bild der Stelle zeichnen. Schreibt nichts außerhalb eines Wegwerf-Ordners, außer dem Bild
// nach <Ausgabeordner>, wenn angegeben.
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
  "\\end{document}",
].join("\n");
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
const hence = rows.find((r) => M.lineChars(all.r.zeichen, r).map((c) => c.c).join("").includes("Hence"));
ok(hence, "die Zeile mit „Hence“");
if (hence) {
  // Leerzeichen zählen nicht: PDFKit (und pdftotext in der Cloud) liefert sie nicht immer als eigene Zeichen
  const lc = M.lineChars(all.r.zeichen, hence).filter((c) => c.c.trim());
  const text = lc.map((c) => c.c).join("");
  const want = "thelimitexists";
  const at = text.indexOf(want);
  ok(at >= 0, "„the limit exists“ in ihren Zeichen", text);
  if (at >= 0) {
    const a = lc[at], b = lc[at + want.length - 1];
    const y = a.y + a.h / 2 + 0.5, x0 = a.x + 1, x1 = b.x + b.w - 1;
    const pts = Array.from({ length: 12 }, (_, i) => [x0 + (x1 - x0) * i / 11, y + 0.3 * Math.sin(i)]);
    const marks = M.classify([{ pts }], rows, { pageWidth: 595 });
    ok(marks.length === 1 && marks[0].kind === "durch", "Strich erkannt: durchgestrichen", marks.map((m) => m.kind));
    // 2. Wie der Helfer: Bänder der Markierung, Bild der Stelle
    const anchor = { x: x0 - 6, y: y - 8, w: x1 - x0 + 12, h: 16 };
    const rect = M.cropRect(anchor, marks, rows, { width: 595, height: 842 });
    const k = M.scaleFor(rect);
    const stroke = { pts, w: 0.9, c: [0.02, 0.27, 0.56, 1], inLasso: true };
    const png = path.join(dir, "stelle.png");
    const job = { page: 0, bands: M.bandsFor(marks), bild: M.imageJob(rect, k, [stroke], anchor) };
    const one = runScript(job, png);
    ok(one.r.bild === true && fs.existsSync(png), `stelle.png gezeichnet (${one.ms} ms)`, one.r);
    if (fs.existsSync(png)) {
      const head = fs.readFileSync(png);
      const w = head.readUInt32BE(16), h = head.readUInt32BE(20);
      ok(w === job.bild.w && h === job.bild.h && head.length > 3000, `Bild ${w}×${h}, ${head.length} Bytes`, { w, h, soll: [job.bild.w, job.bild.h] });
      if (OUT) {
        fs.mkdirSync(OUT, { recursive: true });
        fs.copyFileSync(png, path.join(OUT, "stelle-probe.png"));
        console.log("     Bild:", path.join(OUT, "stelle-probe.png"));
      }
    }
    const lines = M.describe(marks, one.r.zeichen, (f) => (f === "main.tex" ? body : null));
    console.log("     " + lines.join("\n     "));
    ok(lines[0]?.startsWith("- durchgestrichen (main.tex, Zeile 6): „the limit exists“"), "Text und genaue Quellzeile wie in der Cloud", lines);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

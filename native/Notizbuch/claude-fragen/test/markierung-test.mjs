// Test von markierung.mjs (was seine Striche in einer Markierung treffen) ohne Server und ohne macOS: erkannte Arten an
// gebauten Zeilen und Strichen, der Text unter einem Strich aus Zeichen wie von PDFKit, die Zeilen für Claude, der
// Ausschnitt für stelle.png. Mit TeX (latexmk) dazu ein echtes Dokument: SyncTeX-Zeilen und Zeichen aus pdftotext.
//   node native/Notizbuch/claude-fragen/test/markierung-test.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as M from "../markierung.mjs";

let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ""); } };
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

// ---------- Eine gebaute Seite ----------
// 12 Zeilen Fließtext (10-pt-Schrift: 7,5 über, 2,5 unter der Grundlinie, Abstand 13,6), dazu eine Tabelle mit
// ineinanderliegenden Zeilen (ganze tabular, eine Tabellenzeile, zwei Zellzeilen)
const PAGE = { width: 595, height: 700 };
const rows = [];
for (let k = 0; k < 12; k++) {
  const v = 100 + 13.6 * k;
  rows.push({ page: 1, v, top: v - 7.5, bottom: v + 2.5, x: 72, w: 450, tag: 1, line: 10 + k, n: 50, file: "main.tex" });
}
const row = (k) => rows[k];
// Tabelle unter dem Text: ganze tabular (Zeile 40), Tabellenzeile (41), Zellen (42, 43)
const tv = 300;
rows.push({ page: 1, v: tv + 20, top: tv - 8, bottom: tv + 22, x: 100, w: 300, tag: 1, line: 40, n: 80, file: "main.tex" });
rows.push({ page: 1, v: tv, top: tv - 8, bottom: tv + 2.5, x: 100, w: 300, tag: 1, line: 41, n: 40, file: "main.tex" });
rows.push({ page: 1, v: tv, top: tv - 7.5, bottom: tv + 2.5, x: 100, w: 140, tag: 1, line: 42, n: 20, file: "main.tex" });
rows.push({ page: 1, v: tv, top: tv - 7.5, bottom: tv + 2.5, x: 260, w: 140, tag: 1, line: 43, n: 20, file: "main.tex" });
// Eine leere Kopfzeile (n 0) zählt nicht
rows.push({ page: 1, v: 60, top: 52, bottom: 62, x: 72, w: 450, tag: 1, line: 3, n: 0, file: "main.tex" });

/// Ein Strich als Punkte (bp), gerade von a nach b, mit leichtem Zittern
function line([ax, ay], [bx, by], n = 30, wobble = 0.4) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [ax + (bx - ax) * t, ay + (by - ay) * t + wobble * Math.sin(i * 1.7)];
  });
}
function ellipse(cx, cy, rx, ry, n = 60, turn = 1.05) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * Math.PI * 2 * turn;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
}
/// Handschrift: eine Schlangenlinie (lang gegenüber ihrer Sehne)
function scribble(x, y, w = 40) {
  return Array.from({ length: 80 }, (_, i) => [x + (w * i) / 79, y + 4 * Math.sin(i * 0.9)]);
}

console.log("Zeilen");
{
  const leaf = M.leafRows(rows, PAGE.width);
  ok(leaf.length === 14, "Blätter: 12 Textzeilen und 2 Zellen (tabular, Tabellenzeile und leere Kopfzeile nicht)", leaf.map((r) => r.line));
  ok(!leaf.some((r) => r.line === 40 || r.line === 41 || r.line === 3), "ohne die äußeren Tabellenzeilen und ohne die leere");
  const old = M.leafRows([{ page: 1, v: 100, top: 92, bottom: 102, tag: 1, line: 5, n: 10 }], 595);
  ok(old.length === 1 && old[0].x === 0 && old[0].w === 595, "Stand ohne x/w: ganze Seitenbreite", old);
  const r3 = row(3);
  ok(M.rowAt(rows.slice(0, 12), 200, r3.v - 3)?.row === r3 && M.rowAt(rows.slice(0, 12), 200, r3.v - 3).zone === "durch", "Punkt im Text: durch");
  ok(M.rowAt(rows.slice(0, 12), 200, r3.v + 2.2)?.zone === "unter", "Punkt knapp unter der Grundlinie: unter");
  ok(M.rowAt(rows.slice(0, 12), 600, r3.v - 3) === null, "Punkt rechts außerhalb: keine Zeile");
}

console.log("Erkennen");
{
  const strokes = [
    { pts: line([150, row(3).v - 3], [300, row(3).v - 3.4]) }, // 0 durchgestrichen
    { pts: line([180, row(5).v + 2], [260, row(5).v + 2.3]) }, // 1 unterstrichen
    { pts: ellipse(210, row(7).v - 3, 30, 7) }, // 2 umkreist
    { pts: line([110, row(0).v - 3], [400, row(3).v - 2], 40, 0.2) }, // 3 quer über 4 Zeilen
    { pts: line([60, row(2).top], [61, row(6).bottom], 30, 0.2) }, // 4 Randstrich links
    { pts: line([545, row(8).v - 25], [250, row(8).v - 3], 30, 0.3) }, // 5 Pfeil vom Rand in Zeile 8
    { pts: scribble(530, row(1).v) }, // 6 Handschrift am Rand: nichts
    { pts: line([152, row(3).v - 1.5], [298, row(3).v - 1.2]) }, // 7 noch einmal durch dieselben Wörter
    { pts: line([120, row(10).v - 5], [260, row(10).v - 0.5]) }, // 8 leicht schräg durch Zeile 10 (Neigung ~2°)
    { pts: line([110, tv - 3], [200, tv - 3]) }, // 9 durch die erste Tabellenzelle
    { pts: line([300, row(9).v - 3], [303, row(9).v - 3]) }, // 10 zu kurz: nichts
    { pts: line([150, row(4).v - 3], [300, row(4).v - 3]), claude: true }, // 11 Claudes Tinte: nichts
  ];
  const marks = M.classify(strokes, rows, { pageWidth: PAGE.width });
  const kinds = marks.map((m) => `${m.kind}:${m.rows.map((r) => r.row.line).join(",")}`);
  console.log("    ", kinds.join("  "));
  const find = (kind, line) => marks.find((m) => m.kind === kind && m.rows.some((r) => r.row.line === line));
  const d3 = find("durch", 13);
  ok(d3 && d3.rows.length === 1 && near(d3.rows[0].x0, 150, 0.5) && near(d3.rows[0].x1, 300, 0.5), "durchgestrichen: Zeile 13, x 150 bis 300", d3);
  ok(d3 && d3.strokes.length === 2 && d3.strokes.includes(0) && d3.strokes.includes(7), "zweimal durch dieselben Wörter: eine Markierung", d3?.strokes);
  ok(find("unter", 15), "unterstrichen: Zeile 15");
  const k7 = find("kreis", 17);
  ok(k7 && k7.rows.length === 1 && near(k7.rows[0].x0, 180, 1) && near(k7.rows[0].x1, 240, 1), "umkreist: Zeile 17, x 180 bis 240", k7);
  const q = marks.find((m) => m.kind === "quer");
  ok(q && q.rows.map((r) => r.row.line).join(",") === "10,11,12,13", "Querstrich über die Zeilen 10 bis 13", q?.rows.map((r) => r.row.line));
  const rand = marks.find((m) => m.kind === "rand");
  ok(rand && rand.side === "links" && rand.rows.map((r) => r.row.line).join(",") === "12,13,14,15,16", "Randstrich links neben den Zeilen 12 bis 16", rand);
  const pf = marks.find((m) => m.kind === "pfeil");
  ok(pf && pf.at.row.line === 18 && near(pf.at.x, 250, 1), "Pfeil vom Rand: endet in Zeile 18 bei x 250", pf);
  ok(find("durch", 20), "leicht schräg durch eine Zeile: durchgestrichen", marks.map((m) => m.kind));
  ok(find("durch", 42) && !find("durch", 41) && !find("durch", 40), "in einer Tabelle: die Zelle (Zeile 42), nicht die Tabellenzeile");
  ok(!marks.some((m) => m.strokes.includes(6) || m.strokes.includes(10) || m.strokes.includes(11)), "Handschrift, ein zu kurzer Strich und Claudes Tinte: nichts");
  ok(marks.every((m, i) => i === 0 || m.rows[0].row.v >= marks[i - 1].rows[0].row.v), "nach Lage sortiert");
  // Ein waagrechter Strich zwischen zwei Absätzen (weit weg von jeder Zeile): nichts
  ok(M.classify([{ pts: line([100, 270], [300, 270]) }], rows, { pageWidth: PAGE.width }).length === 0, "Strich im Leeren: nichts");
  // Ein Strich, dessen Punkte zur Hälfte in zwei Zeilen liegen (zu schräg für eine): quer über beide
  const two = M.classify([{ pts: line([100, row(2).v - 3], [500, row(3).v - 3], 40, 0) }], rows, { pageWidth: PAGE.width });
  ok(two.length === 1 && two[0].kind === "quer" && two[0].rows.length === 2, "flach über zwei Zeilen: quer über beide", two.map((m) => m.kind));
}

console.log("Text unter den Strichen");
{
  // Zeichen wie von PDFKit: je Zeichen 5 bp breit, Kästchen 10 hoch (7,5 über, 2,5 unter der Grundlinie)
  const r3 = row(3);
  const s = "Hence the limit exists and equals f(x) for all x in the interval.";
  const chars = [...s].map((c, i) => ({ i: 1000 + i, c, x: 72 + 5 * i, y: r3.v - 7.5, w: 5, h: 10 }));
  // Dazu die Zeile darüber und darunter (dürfen nicht hineinrutschen)
  const up = [..."previous line text"].map((c, i) => ({ i: 900 + i, c, x: 72 + 5 * i, y: row(2).v - 7.5, w: 5, h: 10 }));
  const down = [..."next line text"].map((c, i) => ({ i: 1100 + i, c, x: 72 + 5 * i, y: row(4).v - 7.5, w: 5, h: 10 }));
  const all = [...up, ...chars, ...down];
  const t = M.textBetween(all, r3, 150, 300);
  ok(t && t.text === "exists and equals f(x) for all", "ganze Wörter unter dem Strich", t);
  ok(t && t.line === s, "die ganze gedruckte Zeile", t?.line);
  ok(t && t.cut === false, "kein Wort nur zum Teil getroffen", t);
  const cut = M.textBetween(all, r3, 137, 300);
  ok(cut && cut.text === "exists and equals f(x) for all" && cut.cut === true, "„limit“ zu weniger als der Hälfte getroffen: nicht dabei, aber vermerkt", cut);
  const at = M.textAt(all, r3, 205);
  ok(at && at.text.includes("exists and ⟨hier⟩ equals"), "Pfeil: Stelle in der Zeile", at);
  // Ohne Leerzeichen-Zeichen (PDFKit lässt sie manchmal aus): Lücken in den Nummern trennen die Wörter
  const gaps = chars.filter((ch) => ch.c !== " ");
  const t2 = M.textBetween(gaps, r3, 150, 300);
  ok(t2 && t2.text === "exists and equals f(x) for all", "ohne Leerzeichen: Wörter aus den Lücken der Nummern", t2);

  const marks = M.classify([{ pts: line([150, r3.v - 3], [300, r3.v - 3.4]) }], rows, { pageWidth: PAGE.width });
  const lines = M.describe(marks, all);
  ok(lines.length === 1 && lines[0].startsWith("- durchgestrichen (main.tex, Zeile 13): „exists and equals f(x) for all“"), "Zeile für Claude", lines);
  ok(lines[0].includes("die gedruckte Zeile: „Hence the limit exists"), "mit der ganzen gedruckten Zeile", lines);
  const noText = M.describe(marks, null);
  ok(noText.length === 1 && noText[0].startsWith("- durchgestrichen (main.tex, Zeile 13)") && noText[0].includes("stelle.png"), "ohne PDFKit: Quelle und Verweis aufs Bild", noText);
  const bands = M.bandsFor(marks);
  ok(bands.length === 1 && near(bands[0].y, r3.top) && near(bands[0].h, 10), "Band für PDFKit: die getroffene Zeile", bands);
}

console.log("Bild der Stelle");
{
  const anchor = { x: 140, y: row(3).v - 10, w: 170, h: 14 };
  const marks = M.classify([{ pts: line([150, row(3).v - 3], [300, row(3).v - 3.4]) }], rows, { pageWidth: PAGE.width });
  const rect = M.cropRect(anchor, marks, rows, PAGE);
  ok(rect && near(rect.x, 62) && near(rect.x + rect.w, 532), "Ausschnitt: ganze Breite des Satzspiegels und 10 bp Rand", rect);
  ok(rect && rect.y <= row(2).v && rect.y + rect.h >= row(4).v, "Ausschnitt: eine Zeile darüber und darunter", rect);
  const k = M.scaleFor(rect);
  ok(k > 2 && k <= 4 && rect.w * k <= 1561, "Maßstab: lange Kante bis 1560 Pixel", { k, w: rect.w * k });
  ok(M.scaleFor({ w: 595, h: 700 }) >= 1 && 595 * 700 * M.scaleFor({ w: 595, h: 700 }) ** 2 <= 1.151e6, "ganze Seite: höchstens 1,15 Megapixel");
  const strokes = [
    { pts: line([150, row(3).v - 3], [300, row(3).v - 3.4]), w: 1.5, c: [0.02, 0.27, 0.56, 1], inLasso: true },
    { pts: line([150, row(9).v], [300, row(9).v]), w: 1.5, c: [0, 0, 0, 1], inLasso: false }, // außerhalb
    { pts: line([100, row(4).v], [140, row(4).v]), w: 1, c: [0, 0, 0, 1], inLasso: false }, // andere Notiz im Bild
  ];
  const job = M.imageJob(rect, k, strokes, anchor);
  ok(job.strokes.length === 2, "nur Striche im Ausschnitt", job.strokes.length);
  ok(job.strokes[0].c[3] === 1 && job.strokes[1].c[3] < 0.5, "Striche der Markierung kräftig, andere blass", job.strokes.map((s) => s.c));
  const [x0, y0] = job.strokes[0].pts;
  ok(near(x0, k * (150 - rect.x), 0.2) && near(y0, k * (rect.y + rect.h - (row(3).v - 3)), 0.2), "Bildpixel, y nach oben", { x0, y0 });
  // Der Rahmen 4 bp außerhalb der Markierung (sonst säße er bei einem einzelnen Strich auf dem Strich)
  ok(job.frame && near(job.frame.x, k * (anchor.x - 4 - rect.x), 0.2) && near(job.frame.y, k * (rect.y + rect.h - anchor.y - anchor.h - 4), 0.2) &&
    near(job.frame.w, k * (anchor.w + 8), 0.2) && near(job.frame.h, k * (anchor.h + 8), 0.2), "pinker Rahmen um die Markierung", job.frame);
  ok(job.w === Math.round(rect.w * k) && job.h === Math.round(rect.h * k), "Bildgröße", job);
}

console.log("In der Quelle");
{
  const src = ["\\section{Intro}", "We study the limit.", "Hence the \\emph{limit} exists", "and equals $f(x)$ for all", "% the limit exists and", "x in the interval."].join("\n");
  ok(JSON.stringify(M.locate(src, 3, 3, "the limit exists")) === JSON.stringify({ from: 3, to: 3, unique: true }), "über \\emph hinweg, nicht im Kommentar", M.locate(src, 3, 3, "the limit exists"));
  ok(JSON.stringify(M.locate(src, 3, 4, "exists and equals f(x)")) === JSON.stringify({ from: 3, to: 4, unique: true }), "über zwei Quellzeilen", M.locate(src, 3, 4, "exists and equals f(x)"));
  const two = M.locate(src, 3, 3, "the limit");
  ok(two && two.from === 3 && two.unique === false, "zweimal da: der nächste Fund", two);
  ok(M.locate(src, 3, 3, "nicht vorhanden") === null && M.locate(null, 3, 3, "x") === null, "nicht gefunden: null");
  ok(M.locate("ﬁnite sum", 1, 1, "finite") !== null, "Ligatur ﬁ im PDF-Text");
}

console.log("Striche vom Server");
{
  // Seite 2 eines Dokuments (A4: 595 × 842 bp, in der App 768 breit): Oberkante 6 + 1086,8 + 6
  const scale = 768 / 595, top = 6 + 842 * scale + 6;
  const frame = { top, scale, height: 842 * scale };
  const p = [[100 * scale, top + 50 * scale, 0, 2, 2, 1, 0.5, 0.8, 1.2, 0.5], [200 * scale, top + 52 * scale, 0.1, 2, 2, 1, 0.5, 0.8, 1.2, 0.5]];
  const s = M.strokeOnPage(JSON.stringify({ ink: "com.apple.ink.pen", c: [0.02, 0.27, 0.56, 1], p }), frame);
  ok(s && near(s.pts[0][0], 100) && near(s.pts[0][1], 50) && near(s.pts[1][1], 52), "Punkte in bp der Seite", s?.pts);
  ok(s && near(s.w, 2 / scale), "Breite in bp (Breite × Zweitskala × 2)", s?.w);
  const m = M.strokeOnPage(JSON.stringify({ ink: "com.apple.ink.marker", c: [1, 1, 0, 1], p, by: "claude" }), frame);
  ok(m && m.marker && m.claude, "Textmarker und Claudes Tinte erkannt", m);
  ok(M.strokeOnPage("kaputt", frame) === null && M.strokeOnPage(JSON.stringify({ p: [] }), frame) === null, "kaputte Striche: null");
}

// ---------- Mit TeX: echte SyncTeX-Zeilen und echter Text ----------
const tex = (() => { try { execFileSync("latexmk", ["-v"], { stdio: "ignore" }); execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();
if (!tex) {
  console.log("Echtes Dokument: übersprungen (latexmk oder pdftotext fehlt)");
} else {
  console.log("Echtes Dokument (pdflatex, SyncTeX, pdftotext)");
  const { parseSynctex } = await import("../latex.mjs");
  const zlib = await import("node:zlib");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bn-markierung-"));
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
  execFileSync("latexmk", ["-pdf", "-synctex=1", "-interaction=nonstopmode", "-silent", "main.tex"], { cwd: dir, stdio: "ignore" });
  const sync = parseSynctex(zlib.gunzipSync(fs.readFileSync(path.join(dir, "main.synctex.gz"))).toString("utf8"));
  const real = sync.rows.filter((r) => r.page === 1).map((r) => ({ ...r, file: "main.tex" }));
  const leaf = M.leafRows(real, 595);
  ok(leaf.length >= 4, "Zeilen aus SyncTeX", leaf.map((r) => r.line));
  // Zeichen aus pdftotext -bbox (Wörter): je Wort gleichmäßig auf seine Zeichen verteilt, wie PDFKit sie liefert
  const html = execFileSync("pdftotext", ["-bbox", "-f", "1", "-l", "1", path.join(dir, "main.pdf"), "-"], { encoding: "utf8" });
  const chars = [];
  let i = 0;
  for (const m of html.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)) {
    const [x0, y0, x1, y1] = m.slice(1, 5).map(Number), word = m[5].replace(/&amp;/g, "&");
    const cw = (x1 - x0) / word.length;
    [...word].forEach((c, k) => chars.push({ i: i++, c, x: x0 + k * cw, y: y0, w: cw, h: y1 - y0 }));
    i++; // Leerzeichen
  }
  // Die Zeile mit „Hence“: ein Strich durch „the limit exists“
  const words = [...html.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)];
  const w = (t) => words.find((m) => m[5] === t);
  const the = w("the"), exists = w("exists");
  if (the && exists) {
    const y = (Number(the[2]) + Number(the[4])) / 2 + 0.8;
    const x0 = Number(the[1]) + 1, x1 = Number(exists[3]) - 1;
    const marks = M.classify([{ pts: line([x0, y], [x1, y + 0.4]) }], real, { pageWidth: 595 });
    ok(marks.length === 1 && marks[0].kind === "durch", "echter Strich: durchgestrichen", marks.map((m) => m.kind));
    const lines = M.describe(marks, chars);
    console.log("    ", lines.join("\n     "));
    ok(lines[0]?.includes("„the limit exists“"), "Text unter dem Strich: „the limit exists“", lines);
    ok(/main\.tex, Zeile [56]\b/.test(lines[0] || ""), "ohne Quelle: Zeile 5 oder 6 (SyncTeX nennt die häufigste)", lines);
    const exact = M.describe(marks, chars, (f) => (f === "main.tex" ? body : null));
    ok(exact[0]?.startsWith("- durchgestrichen (main.tex, Zeile 6): „the limit exists“"), "mit der Quelle: genau Zeile 6", exact);
    // Wie der Helfer am Mac: stelle.js mit osascript (hier fake-osascript: pdftotext und pdftoppm statt PDFKit)
    const script = path.join(dir, "stelle.js");
    fs.writeFileSync(script, M.STELLE_SCRIPT);
    const anchor = { x: x0 - 6, y: y - 8, w: x1 - x0 + 12, h: 16 };
    const rect = M.cropRect(anchor, marks, real, { width: 595, height: 842 });
    const k = M.scaleFor(rect);
    const stroke = { pts: line([x0, y], [x1, y + 0.4]), w: 0.9, c: [0.02, 0.27, 0.56, 1], inLasso: true };
    const jobFile = path.join(dir, "auftrag.json"), png = path.join(dir, "stelle.png");
    fs.writeFileSync(jobFile, JSON.stringify({ page: 0, bands: M.bandsFor(marks), bild: M.imageJob(rect, k, [stroke], anchor) }));
    const fake = path.join(path.dirname(new URL(import.meta.url).pathname), "fake-osascript");
    const r = JSON.parse(execFileSync(fake, ["-l", "JavaScript", script, path.join(dir, "main.pdf"), jobFile, png],
      { encoding: "utf8", env: { ...process.env, FAKE_STATE: path.join(dir, "fake") } }));
    ok(r.bild === true && fs.existsSync(png), "stelle.png gezeichnet", r);
    const viaScript = M.describe(marks, r.zeichen, (f) => (f === "main.tex" ? body : null));
    ok(viaScript[0]?.startsWith("- durchgestrichen (main.tex, Zeile 6): „the limit exists“"), "Zeichen aus dem Skript: derselbe Text", viaScript);
    if (process.env.KEEP) { fs.copyFileSync(png, path.join(os.tmpdir(), "stelle-probe.png")); console.log("     Bild:", path.join(os.tmpdir(), "stelle-probe.png")); }
  } else ok(false, "Wörter im PDF gefunden", html.slice(0, 300));
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

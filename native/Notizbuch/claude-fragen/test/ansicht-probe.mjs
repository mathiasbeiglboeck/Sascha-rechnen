// Probe der Umstellung „lange Seite → A4“ (seit 6.12. Standard) an einem echten Dokument, ohne Server und ohne etwas am
// Original zu ändern: kopiert den Ordner (ohne .git, .notizbuch, notizbuch.json) in einen Wegwerf-Ordner, setzt die .tex
// als lange Seite, legt an den rechten Rand neben Quellzeilen Probestriche (höchstens 80, je mindestens 30 Punkte
// auseinander), stellt auf A4 um wie der Helfer beim ersten Start nach dem Update und prüft, ob jeder Strich danach
// neben derselben Zeile steht. Legt beide PDFs (lang.pdf, a4.pdf) und bericht.json in <aus>.
//   node test/ansicht-probe.mjs <Ordner mit der .tex> <Datei.tex> <aus> [texbin]
// Mit ABSTAND=<Punkte> und PROBEN=<Zahl> dichter (etwa ABSTAND=6 PROBEN=2000: neben fast jeder Zeile ein Strich, dann
// in vier Spalten, damit benachbarte Striche keine Gruppe bilden). ZEILEN=1633,117 schreibt zusätzlich diagnose.txt:
// welche alte Zeile die Striche an diesen Quellzeilen als Anker nehmen und welche Zeilen dort ineinander liegen.
// VON=a4-hoch probt statt dessen die Umstellung vom 10.12. (Mathias: „ganz normale Länge“): vorher die A4-Seiten nahtlos
// auf hohen Seiten, danach jede A4-Seite eine eigene Seite (Bericht unter „vorher“, PDF a4-hoch.pdf).
// Schreibt nur in den Wegwerf-Ordner (auch das Schreib-Budget des Helfers) und nach <aus>; kein Server, kein iCloud.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";
import * as S from "../stapel.mjs";

const [srcArg, file, outArg, texArg] = process.argv.slice(2);
if (!srcArg || !file || !outArg) {
  console.error("node test/ansicht-probe.mjs <Ordner mit der .tex> <Datei.tex> <aus> [texbin]");
  process.exit(2);
}
const src = path.resolve(srcArg), outDir = path.resolve(outArg);
const texbin = texArg || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(src, file))) {
  console.error(`${file} fehlt in ${src}`);
  process.exit(2);
}
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-ansicht-")));
process.env.BETTERNOTES_HELFER_HOME = path.join(root, "helfer");
fs.mkdirSync(process.env.BETTERNOTES_HELFER_HOME, { recursive: true });
const base = path.join(root, "ClaudeCode"), dir = path.join(base, "Probe");
fs.mkdirSync(path.join(root, "iCloud Drive"), { recursive: true });
fs.mkdirSync(base, { recursive: true });
// Verknüpfungen werden aufgelöst (dereference): Nichts in der Kopie zeigt noch auf das Original oder nach iCloud
fs.cpSync(src, dir, {
  recursive: true,
  dereference: true,
  filter: (p) => p === src || ![".git", ".notizbuch", "notizbuch.json", ".DS_Store"].includes(path.basename(p)),
});
fs.mkdirSync(outDir, { recursive: true });
const setView = (extra) => fs.writeFileSync(path.join(dir, "notizbuch.json"),
  JSON.stringify({ ordner: "Probe", dateien: [file], ...extra }));

// Server im Speicher
const lib = new Map(), strokes = new Map();
let seq = 0, lastPDF = null;
const api = async (method, p, { json } = {}) => {
  let m;
  if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
  if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
  if (method === "GET" && (m = /^\/api\/doc\/([^/]+)\/strokes/.exec(p))) {
    const changes = [...strokes.entries()].filter(([, v]) => v.doc === m[1]).map(([id, v]) => ({ id, seq: v.seq, data: v.data }));
    return { data: { top: seq, last: seq, more: false, changes } };
  }
  if (method === "POST" && (m = /^\/api\/doc\/([^/]+)\/sync$/.exec(p))) {
    for (const a of json.add) strokes.set(a.id, { doc: m[1], data: a.data, seq: ++seq });
    for (const id of json.remove) strokes.delete(id);
    return { data: {} };
  }
  throw new Error(`unbekannt ${method} ${p}`);
};
const upload = async (p, bytes) => { if (/^\/api\/pdf\//.test(p)) lastPDF = Buffer.from(bytes); };
const logs = [];
let clock = Date.now();
const H = L.create({ api, upload, log: (...a) => logs.push(a.join(" ")), now: () => clock,
  getConfig: () => ({ latex: { wurzeln: [base], texbin, icloud: path.join(root, "iCloud Drive"),
    icloudProjekte: path.join(base, "Notizbuch") } }) });
const project = () => L.findProjects([base]).find((p) => p.dir === dir);
const zdir = path.join(dir, ".notizbuch", file.replace(/\.tex$/, ""));
const zustand = () => JSON.parse(fs.readFileSync(path.join(zdir, "zustand.json"), "utf8"));

/// Die gesetzten Zeilen des Stands, je Quellzeile („Datei:Zeile“) in Lesereihenfolge, in Koordinaten der App
function rowsNow() {
  const json = path.join(zdir, "stand", "sync.json");
  const sync = fs.existsSync(json) ? S.syncFromJSON(fs.readFileSync(json, "utf8"))
    : L.readSynctex(path.join(zdir, "stand", "synctex.gz"));
  const files = new Map();
  for (const [tag, p] of sync.inputs) {
    const rel = path.relative(dir, path.resolve(dir, p));
    if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
  }
  const frames = L.pageFrames(zustand().pages);
  const by = new Map();
  for (const r of sync.rows) {
    if (!(r.n > 0) || !files.has(r.tag) || !frames[r.page - 1]) continue;
    const f = frames[r.page - 1];
    const key = `${files.get(r.tag)}:${r.line}`;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push({ y: f.top + r.v * f.scale, y0: f.top + r.top * f.scale, y1: f.top + r.bottom * f.scale, page: r.page });
  }
  return by;
}
/// Alle gesetzten Zeilen des Stands, wie planMoves sie sieht (auch leere), in Lesereihenfolge: für ZEILEN (Fehlersuche)
function rowsFlat() {
  const json = path.join(zdir, "stand", "sync.json");
  const sync = fs.existsSync(json) ? S.syncFromJSON(fs.readFileSync(json, "utf8"))
    : L.readSynctex(path.join(zdir, "stand", "synctex.gz"));
  const files = new Map();
  for (const [tag, p] of sync.inputs) {
    const rel = path.relative(dir, path.resolve(dir, p));
    if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
  }
  const frames = L.pageFrames(zustand().pages);
  return sync.rows.filter((r) => files.has(r.tag) && frames[r.page - 1]).map((r) => {
    const f = frames[r.page - 1];
    return { key: `${files.get(r.tag)}:${r.line}`, n: r.n, page: r.page, y: f.top + r.v * f.scale,
      y0: f.top + r.top * f.scale, y1: f.top + r.bottom * f.scale };
  });
}
const sourceLine = (key) => {
  const i = key.lastIndexOf(":");
  try { return fs.readFileSync(path.join(dir, key.slice(0, i)), "utf8").split("\n")[Number(key.slice(i + 1)) - 1].slice(0, 100); }
  catch { return ""; }
};
const total = (pages) => Math.round(pages.reduce((s, p) => s + p.height, 0));
const report = { quelle: src, datei: file };
const finish = (code) => {
  report.protokoll = logs.slice(-12);
  fs.writeFileSync(path.join(outDir, "bericht.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, protokoll: undefined, abweichungen: report.abweichungen?.slice(0, 5) }, null, 2));
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(code);
};

// 1. Wie bisher: lange Seite (oder mit VON=a4-hoch: A4 auf hohen Seiten)
const from = /^a4[-_ ]?hoch$/i.test(process.env.VON || "") ? "a4-hoch" : "lang";
setView({ ansicht: from });
let t = Date.now();
const ra = await H.build(project(), file, "Test");
report[from === "lang" ? "lang" : "vorher"] = { ansicht: from, ok: !!ra.ok, sekunden: (Date.now() - t) / 1000,
  seiten: ra.ok ? zustand().pages.length : 0, hoehe: ra.ok ? total(zustand().pages) : 0,
  fehler: ra.error ? String(ra.error).slice(0, 400) : undefined };
if (!ra.ok) finish(1);
if (lastPDF) fs.writeFileSync(path.join(outDir, `${from}.pdf`), lastPDF);

// 2. Probestriche am rechten Rand neben Quellzeilen, mindestens 30 Punkte auseinander, über das Dokument verteilt
const before = rowsNow(), flatBefore = process.env.ZEILEN ? rowsFlat() : null;
const firsts = [...before.entries()].map(([key, rows]) => ({ key, row: rows[0] })).sort((p, q) => p.row.y - q.row.y);
const spaced = [];
const gap = Number(process.env.ABSTAND ?? 30), most = Number(process.env.PROBEN) || 80;
for (const c of firsts) if (!spaced.length || c.row.y - spaced[spaced.length - 1].row.y >= gap) spaced.push(c);
const step = Math.max(1, Math.ceil(spaced.length / most));
const samples = spaced.filter((_, i) => i % step === 0);
samples.forEach((s, i) => {
  const x = gap < 30 ? 700 + (i % 4) * 40 : i % 2 ? 740 : 700, y = s.row.y - 3;
  // Die Nummer der Probe steckt in der Farbe: Beim Verschieben bekommt ein Strich eine neue ID, die Farbe bleibt
  const w = { ink: "pen", c: [i / 10000, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 8, y + 2, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" };
  strokes.set(L.strokeID(w), { doc: ra.doc, data: JSON.stringify(w), seq: ++seq });
});
report.proben = samples.length;

// 3. Umstellen wie beim ersten Start nach dem Update: notizbuch.json ohne „ansicht“
clock += 60000;
setView({});
t = Date.now();
const rb = await H.build(project(), file, "Start");
report.a4 = { ok: !!rb.ok, sekunden: (Date.now() - t) / 1000, gerueckt: rb.moved ?? null,
  seiten: rb.ok ? zustand().pages.length : 0, hoehe: rb.ok ? total(zustand().pages) : 0,
  ansicht: rb.ok ? zustand().ansicht : null, stapel: rb.ok ? zustand().stapel || null : null,
  fehler: rb.error ? String(rb.error).slice(0, 400) : undefined,
  gestapelt: rb.ok ? fs.existsSync(path.join(zdir, "stand", "sync.json")) : false,
  gesichert: fs.existsSync(path.join(zdir, "vor-ansicht")) ? fs.readdirSync(path.join(zdir, "vor-ansicht")) : [] };
if (!rb.ok) finish(1);
if (lastPDF) fs.writeFileSync(path.join(outDir, "a4.pdf"), lastPDF);

// 4. Steht jeder Strich neben seiner Zeile?
const after = rowsNow();
const bad = [];
let fine = 0, missing = 0;
for (const v of strokes.values()) {
  const w = JSON.parse(v.data);
  const i = Math.round(w.c[0] * 10000), s = samples[i];
  if (!s) continue;
  const rows = after.get(s.key);
  if (!rows) { missing++; bad.push({ zeile: s.key, text: sourceLine(s.key), fehlt: true }); continue; }
  const want = rows[0].y - 3, got = w.p[0][1];
  if (Math.abs(got - want) < 0.6) fine++;
  else bad.push({ zeile: s.key, text: sourceLine(s.key), soll: Math.round(want * 10) / 10, ist: Math.round(got * 10) / 10,
    seiteSoll: rows[0].page });
}
report.neben_ihrer_zeile = fine;
report.ohne_zeile_im_a4 = missing;
report.striche_danach = [...strokes.values()].length;
report.abweichungen = bad;
// 5. Fehlersuche (ZEILEN=1633,117): welche alte Zeile die alte Regel (letzte darüber) und die neue (innerste, die die
// Mitte enthält) als Anker nähmen, wohin der Strich damit käme, und welche Zeilen dort ineinander liegen. diagnose.txt
if (process.env.ZEILEN) {
  const flatAfter = rowsFlat(), out = [];
  const f1 = (v) => Math.round(v * 10) / 10;
  const desc = (r) => `${r.key} v ${f1(r.y)} [${f1(r.y0)}, ${f1(r.y1)}] h ${f1(r.y1 - r.y0)} n ${r.n}`;
  const land = (r, y) => {
    if (!r) return "kein Anker";
    const sib = flatBefore.filter((q) => q.key === r.key), k = sib.indexOf(r);
    const cand = flatAfter.filter((q) => q.key === r.key);
    if (!cand.length) return `${r.key} (k ${k}/${sib.length}) fehlt im A4`;
    const c = cand[Math.min(Math.max(k, 0), cand.length - 1)];
    return `${r.key} „${sourceLine(r.key).trim().slice(0, 40)}“ k ${k}/${sib.length} → ${Math.min(Math.max(k, 0), cand.length - 1)}/${cand.length}, ` +
      `Strich bei ${f1(y + c.y - r.y)}`;
  };
  for (const want of process.env.ZEILEN.split(",").map((z) => z.trim()).filter(Boolean)) {
    const s = samples.find((x) => x.key === want || x.key.endsWith(`:${want}`));
    if (!s) { out.push(`${want}: keine Probe an dieser Zeile (dichter proben: ABSTAND=6 PROBEN=2000)`); continue; }
    const y = s.row.y - 3, yc = y + 1; // Probestrich: Punkte y und y+2, Breite 2 → Mitte y+1
    let alt = null, inner = null;
    for (const r of flatBefore) { if (r.y0 <= yc) alt = r; else break; }
    for (const r of flatBefore) {
      if (r.y0 > yc || r.y1 < yc) continue;
      if (!inner || r.y1 - r.y0 < inner.y1 - inner.y0 ||
          (r.y1 - r.y0 === inner.y1 - inner.y0 && Math.abs(r.y - yc) < Math.abs(inner.y - yc))) inner = r;
    }
    const soll = after.get(s.key)?.[0];
    out.push(`${s.key} „${sourceLine(s.key).trim().slice(0, 50)}“: Mitte ${f1(yc)}, soll ${soll ? f1(soll.y - 3) : "fehlt"}`);
    out.push(`  alte Regel: ${land(alt, y)}`);
    out.push(`  neue Regel: ${land(inner || alt, y)}`);
    out.push("  alt, Zeilen um die Mitte (±25):");
    for (const r of flatBefore) if (r.y1 >= yc - 25 && r.y0 <= yc + 25) out.push(`    ${desc(r)}${r.y0 <= yc && yc <= r.y1 ? "  ← enthält" : ""}`);
    out.push("  als Anker käme jede enthaltende Zeile hierhin:");
    for (const r of flatBefore) if (r.y0 <= yc && yc <= r.y1) out.push(`    ${land(r, y)}`);
    if (soll) {
      out.push("  A4, Zeilen um soll (±25):");
      for (const r of flatAfter) if (r.y1 >= soll.y - 25 && r.y0 <= soll.y + 25) out.push(`    ${desc(r)}`);
    }
  }
  fs.writeFileSync(path.join(outDir, "diagnose.txt"), out.join("\n") + "\n");
  console.log(out.join("\n"));
}

const rc = await H.build(project(), file, "Start");
report.zweiter_start_unveraendert = !!rc.unchanged;
finish(bad.length || !rc.unchanged || report.striche_danach !== samples.length ? 1 : 0);

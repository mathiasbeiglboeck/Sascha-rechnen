// Python-Dateien als Dokumente, ganzer Ablauf mit dem Helfer (Wunsch 10.12.): Der Helfer setzt eine .py in einem
// LaTeX-Ordner von selbst ins Notizbuch; Edit an einer Codezeile geht an den Claude des Ordners (fake-claude ändert die
// .py), danach wird neu gesetzt, sein Auftrag weggeräumt, eine Notiz weiter unten rückt mit ihrer Zeile mit, git sichert;
// Suggestion schreibt einen „# Suggestion:“-Block (grün im Listing); Annotate schreibt Tinte rechts neben die Zeile.
// Ein Unterordner mit .py (code/plotting) wird ein Dokument; Edit an einer Zeile der zweiten Datei ändert genau diese.
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/python-helper-test.mjs [texbin]
// Braucht latexmk und pdflatex und einen lokalen Server (wie helper-test.mjs), nie den echten.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pageFrames, strokeID } from "../latex.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: Test übersprungen`);
  process.exit(0);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-python-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Code Probe");
const F = "py" + Math.random().toString(36).slice(2, 7);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 800) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
async function api(method, p, { json, body } = {}) {
  const h = { Authorization: `Bearer ${KEY}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
async function allStrokes(doc) {
  const out = new Map();
  let since = 0;
  for (let k = 0; k < 100; k++) {
    const r = (await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`)).data;
    for (const ch of r.changes || []) { if (ch.data) out.set(ch.id, JSON.parse(ch.data)); else out.delete(ch.id); }
    since = r.last;
    if (!r.more) break;
  }
  return out;
}
const boxOf = (w) => {
  const xs = w.p.map((q) => q[0]), ys = w.p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const helferLog = () => { try { return fs.readFileSync(path.join(TMP, "helfer.out"), "utf8"); } catch { return ""; } };

const CODE = [
  '"""Expected value of the maximum of a random walk (small check for the notes)."""',
  "import random",
  "",
  "",
  "def walk(n, p=0.5):",
  "    x, path = 0, []",
  "    for _ in range(n):",
  "        x += 1 if random.random() < p else -1",
  "        path.append(x)",
  "    return path",
  "",
  "",
  "def expected_max(n, trials=1000):",
  "    total = 0",
  "    for _ in range(trials):",
  "        total += max(walk(n))",
  "    return total / trials",
  "",
  "",
  ...Array.from({ length: 30 }, (_, i) => `CHECK_${i} = expected_max(${i + 1})  # n = ${i + 1}`),
  "",
  'if __name__ == "__main__":',
  "    print(expected_max(100))",
  "",
].join("\n");
const lineOf = (text, needle) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;
const FIG_A = ['"""Figure A."""', "import numpy as np", "", ...Array.from({ length: 12 }, (_, i) => `a${i} = np.sqrt(${i})`), ""].join("\n");
const FIG_B = ['"""Figure B."""', "import numpy as np", "", "def value(x, r=0.05):", "    return np.exp(-r * x)", "",
  ...Array.from({ length: 20 }, (_, i) => `v${i} = value(${i})`), ""].join("\n");

let helper = null;
async function ask(doc, anchor, mode, answer, edit = null) {
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "text", text: answer, ...(edit ? { edit } : {}) }));
  const meta = (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc);
  const id = crypto.randomUUID().toUpperCase();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor, pv: Number(meta?.pagesVersion) || 0, effort: "quick", created: Date.now() / 1000,
    from: "iPad", mode }));
  const png = new Uint8Array(1000); png.set([0x89, 0x50, 0x4e, 0x47]);
  const jpg = new Uint8Array(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
  f.append("question", new Blob([png], { type: "image/png" }), "question.png");
  f.append("page", new Blob([jpg], { type: "image/jpeg" }), "page.jpg");
  const put = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  ok(put.status === 200, `${mode}: gestellt`, put);
  const a = await waitFor(async () => {
    const x = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((q) => q.id === id);
    return x && x.status === "answered" && x;
  }, 120000);
  ok(a, `${mode}: beantwortet`, a);
  const call = calls().filter((c) => c.args?.includes("-p")).at(-1);
  const opt = (k) => { const i = call?.args.indexOf(k) ?? -1; return i >= 0 ? call.args[i + 1] : ""; };
  return { a, prompt: opt("-p"), system: opt("--append-system-prompt"), tools: opt("--tools") };
}

async function main() {
  for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: F }));
  fs.writeFileSync(path.join(PROJ, "notes.tex"), "\\documentclass{article}\\begin{document}Notes on the walk.\\end{document}\n");
  fs.writeFileSync(path.join(PROJ, "calc.py"), CODE);
  fs.mkdirSync(path.join(PROJ, "code", "plotting"), { recursive: true });
  fs.writeFileSync(path.join(PROJ, "code", "plotting", "fig_a.py"), FIG_A);
  fs.writeFileSync(path.join(PROJ, "code", "plotting", "fig_b.py"), FIG_B);
  fs.writeFileSync(path.join(PROJ, "code", "plotting", "__init__.py"), "");
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    pollSeconds: 300, tinte: true, latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1,
      icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });

  console.log("== Die .py kommt von selbst ins Notizbuch");
  const roots = await waitFor(() => /LaTeX-Modus an \(([^)]*)\)/.exec(helferLog())?.[1], 20000);
  ok(roots && roots.split(", ").every((r) => r.startsWith(TMP)), "nur Ordner des Tests", roots);
  const dd = path.join(PROJ, ".notizbuch", "calc.py");
  const zustand = () => { try { return JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")); } catch { return null; } };
  const z = await waitFor(zustand, 120000);
  ok(z && z.doc && z.ansicht === "a4" && z.pages?.length >= 1, "calc.py gesetzt", z);
  if (!z) return;
  const doc = z.doc;
  const meta = (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc);
  ok(meta && meta.title === "calc.py" && meta.folder === F, "Dokument „calc.py“ im Ordner", meta);

  const syncNow = () => JSON.parse(fs.readFileSync(path.join(dd, "stand", "sync.json"), "utf8"));
  const rowOf = (s, line) => s.rows.find((r) => r.line === line && r.n > 0);
  const yAll = (zz, r) => { const f = pageFrames(zz.pages)[r.page - 1]; return f.top + r.v * f.scale; };
  const sc = 768 / z.pages[0].width;
  const R = Math.max(...syncNow().rows.map((r) => r.x + r.w));
  const anchorOf = (r) => ({ page: r.page - 1, x: 60, y: r.top * sc - 2, w: 700, h: (r.bottom - r.top) * sc + 4 });
  const pen = (x, y) => ({ c: [0.1, 0.1, 0.11, 1], ink: "com.apple.ink.pen",
    p: [[x, y, 0, 2, 2, 1, 1, 0, 1.5], [x + 30, y + 4, 0.1, 2, 2, 1, 1, 0, 1.5], [x + 60, y + 2, 0.2, 2, 2, 1, 1, 0, 1.5]] });

  console.log("== Edit an einer Codezeile: die .py ändert sich, neu gesetzt, Auftrag weg, Notiz darunter rückt mit");
  const K = lineOf(CODE, "    total = 0"), M = lineOf(CODE, "CHECK_3 =");
  const s0 = syncNow(), rowK = rowOf(s0, K), rowM = rowOf(s0, M);
  const msg = pen((R + 10) * sc, yAll(z, rowK) - 4);
  const note = pen((R + 10) * sc, yAll(z, rowM) - 4);
  const ids = [strokeID(msg), strokeID(note)];
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [msg, note].map((w, i) => ({ id: ids[i], data: JSON.stringify(w) })), remove: [] } });
  const edited = CODE.replace("    total = 0\n", "    total = 0.0\n    # accumulate the maxima\n    count = 0\n");
  const e = await ask(doc, anchorOf(rowK), "write", "Changed total to a float.",
    [{ datei: "calc.py", alt: "    total = 0\n", neu: "    total = 0.0\n    # accumulate the maxima\n    count = 0\n" }]);
  ok(/Quelle calc\.py/.test(e.prompt) && new RegExp(`liegt calc\\.py, Zeile ${K}\\.`).test(e.prompt) && /Python-Datei calc\.py/.test(e.prompt) &&
    /Edit/.test(e.prompt), "Nachricht: die .py und genau ihre Zeile", e.prompt.slice(0, 700));
  ok(e.system.includes("Python-Dateien:") && e.system.includes("„# Suggestion:“") && /Edit|Write/.test(e.tools), "Systemhinweis mit den Regeln für .py, darf schreiben",
    { tools: e.tools });
  ok(fs.readFileSync(path.join(PROJ, "calc.py"), "utf8") === edited, "die .py geändert");
  const z2 = await waitFor(() => { const x = zustand(); return x && x.hash !== z.hash && x; }, 60000);
  ok(z2 && fs.readFileSync(path.join(dd, "stand", "quellen", "calc.py"), "utf8") === edited, "neu gesetzt, Stand = neue .py");
  const left = await waitFor(async () => { const s = await allStrokes(doc); return !s.has(ids[0]) && s; }, 30000);
  ok(left, "sein Auftrag (Schrift in der Markierung) weggeräumt");
  if (left && z2) {
    const s2 = syncNow(), rowM2 = rowOf(s2, M + 2);
    const dy = yAll(z2, rowM2) - yAll(z, rowM);
    const moved = [...left.values()].some((w) => w.p.length === note.p.length && Math.abs(w.p[0][0] - note.p[0][0]) < 0.01 &&
      Math.abs(w.p[0][1] - note.p[0][1] - dy) < 1.5);
    ok(dy > 20 && dy < 40 && moved, "Notiz neben CHECK_3 rückt um zwei Zeilen mit", { dy });
  }
  let log = "";
  try { log = execFileSync("git", ["log", "--format=%s"], { cwd: PROJ, encoding: "utf8" }); } catch {}
  ok(/Auftrag vom iPad \(calc\.py\)/.test(log), "git: Auftrag gesichert", log);

  console.log("== Suggestion: „# Suggestion:“-Block unter der Zeile, grün im Listing");
  const z3 = zustand(), K2 = lineOf(edited, "        total += max(walk(n))");
  const sug = edited.replace("        total += max(walk(n))\n",
    "        total += max(walk(n))\n        # Suggestion: avoid building the list\n        # total += running_max(n)\n");
  const g = await ask(doc, anchorOf(rowOf(syncNow(), K2)), "suggest", "Suggestion below line " + K2 + ".",
    [{ datei: "calc.py", alt: "        total += max(walk(n))\n", neu: "        total += max(walk(n))\n        # Suggestion: avoid building the list\n        # total += running_max(n)\n" }]);
  ok(/„# Suggestion:“/.test(g.prompt) && new RegExp(`liegt calc\\.py, Zeile ${K2}\\.`).test(g.prompt), "Nachricht: Vorschlag als Kommentarblock", g.prompt.slice(0, 700));
  const z4 = await waitFor(() => { const x = zustand(); return x && x.hash !== z3.hash && x; }, 60000);
  const tex = fs.readFileSync(path.join(dd, "python.tex"), "utf8").split("\n");
  const off = tex.findIndex((l) => l.startsWith("\\nbR{1}{")) - 0;
  ok(z4 && fs.readFileSync(path.join(PROJ, "calc.py"), "utf8") === sug && /\\nbGL\{/.test(tex[off + K2]) && /\\nbG\{/.test(tex[off + K2 + 1]),
    "neu gesetzt, der Block grün", [tex[off + K2], tex[off + K2 + 1]]);

  console.log("== Annotate: Tinte rechts neben der genannten Zeile, die .py bleibt");
  const K3 = lineOf(sug, "    return total / trials");
  const before = await allStrokes(doc);
  const an = await ask(doc, anchorOf(rowOf(syncNow(), K3)), "annotate", "One remark.\n\n```notizen\n" +
    JSON.stringify([{ datei: "calc.py", zeile: K3, text: "integer division?" }]) + "\n```\n");
  ok(!/Edit|Write/.test(an.tools) && new RegExp(`liegt calc\\.py, Zeile ${K3}\\.`).test(an.prompt), "Annotate: nur lesen, die Zeile genannt", an.tools);
  const after = await waitFor(async () => { const s = await allStrokes(doc); return s.size > before.size && s; }, 30000);
  ok(after, "Striche dazugekommen");
  if (after) {
    const zz = zustand(), row = rowOf(syncNow(), K3), y = yAll(zz, row);
    const added = [...after].filter(([k]) => !before.has(k)).map(([, w]) => w);
    ok(added.length > 3 && added.every((w) => w.by === "claude" && boxOf(w).x0 >= (R + 5) * sc && Math.abs(boxOf(w).y0 - y) < 40),
      "Claudes Tinte rechts im Rand auf der Höhe der Zeile", added.map(boxOf).slice(0, 3));
  }
  ok(fs.readFileSync(path.join(PROJ, "calc.py"), "utf8") === sug, "die .py unverändert");

  console.log("== Code-Ordner code/plotting: ein Dokument; Edit an fig_b.py ändert genau diese Datei");
  const dc = path.join(PROJ, ".notizbuch", "code--plotting.py-ordner");
  const zcOf = () => { try { return JSON.parse(fs.readFileSync(path.join(dc, "zustand.json"), "utf8")); } catch { return null; } };
  const zc = await waitFor(zcOf, 60000, 500);
  const mc = zc && (await api("GET", "/api/library")).data.docs.find((d) => d.id === zc.doc);
  ok(mc && mc.title === "code › plotting (Python)" && mc.folder === F, "Dokument „code › plotting (Python)“ im Ordner", mc || zc);
  const RB = "code/plotting/fig_b.py";
  if (zc) {
    const syncC = () => JSON.parse(fs.readFileSync(path.join(dc, "stand", "sync.json"), "utf8"));
    const rowIn = (sy, rel, line) => {
      const tags = new Set(sy.inputs.filter(([, p]) => path.relative(PROJ, path.resolve(PROJ, p)) === rel).map(([t]) => t));
      return sy.rows.find((r) => tags.has(r.tag) && r.line === line && r.n > 0);
    };
    const KB = lineOf(FIG_B, "    return np.exp");
    const rowB = rowIn(syncC(), RB, KB);
    ok(rowB, "Zeile von fig_b.py im Stand", syncC().inputs);
    const newB = FIG_B.replace("    return np.exp(-r * x)\n", "    # discounted value\n    return np.exp(-r * x)\n");
    const ec = await ask(zc.doc, anchorOf(rowB), "write", "Added a comment.",
      [{ datei: RB, alt: "    return np.exp(-r * x)\n", neu: "    # discounted value\n    return np.exp(-r * x)\n" }]);
    ok(/Quelle die \.py im Ordner code\/plotting\//.test(ec.prompt) && new RegExp(`liegt code/plotting/fig_b\\.py, Zeile ${KB}\\.`).test(ec.prompt) &&
      /alle Python-Dateien im Ordner code\/plotting\//.test(ec.prompt), "Nachricht: Ordner, Datei und Zeile", ec.prompt.slice(0, 900));
    ok(fs.readFileSync(path.join(PROJ, RB), "utf8") === newB && fs.readFileSync(path.join(PROJ, "code", "plotting", "fig_a.py"), "utf8") === FIG_A,
      "nur fig_b.py geändert");
    const zc2 = await waitFor(() => { const x = zcOf(); return x && x.hash !== zc.hash && x; }, 60000);
    ok(zc2 && zc2.doc === zc.doc && fs.readFileSync(path.join(dc, "stand", "quellen", RB), "utf8") === newB, "neu gesetzt, dasselbe Dokument");
    let logC = "";
    try { logC = execFileSync("git", ["log", "--format=%s"], { cwd: PROJ, encoding: "utf8" }); } catch {}
    ok(/Auftrag vom iPad \(code › plotting \(Python\)\)/.test(logC), "git: Auftrag gesichert", logC);
  }

  console.log("== Dem Server gemeldet (jede Minute): calc.py aus LaTeX und als Textdatei für den Connector");
  const proj = await waitFor(async () => {
    const r = await api("GET", "/api/projekte");
    return (r.data.projekte || []).find((p) => p.ordner === F && p.latex?.some((x) => x.datei === "calc.py" && x.doc === doc));
  }, 80000, 1000);
  ok(proj && proj.dateien.some((f) => f.pfad === "calc.py") && proj.setzt === "alle", "gemeldet", proj);
  ok(proj && zc && proj.latex.some((x) => x.datei === "code/plotting/" && x.doc === zc.doc) && proj.dateien.some((f) => f.pfad === RB),
    "Code-Ordner gemeldet (datei mit / am Ende), seine .py im Spiegel", proj && proj.latex);
  const mirror = await waitFor(async () => {
    const r = await api("GET", `/api/projekte/${encodeURIComponent(F)}/dateien?pfad=calc.py`);
    return r.status === 200 && r.data.text === sug && r.data;
  }, 20000, 1000);
  ok(mirror, "Spiegel: die .py für den Connector lesbar");

  console.log("== Connector: eine neue .py in den Ordner schreiben → ein neues Dokument");
  const mcpKey = crypto.createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
  const res = await (await fetch(`${BASE}/mcp/${mcpKey}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notizbuch_projekt_datei_schreiben",
      arguments: { projekt: F, pfad: "plot.py", inhalt: "import math\n\nprint(math.pi)\n", nachricht: "plot" } } }) })).json();
  ok(res.result && !res.result.isError, "Connector nimmt die .py an", res);
  const zp = await waitFor(() => { try { return JSON.parse(fs.readFileSync(path.join(PROJ, ".notizbuch", "plot.py", "zustand.json"), "utf8")); } catch { return null; } }, 90000, 500);
  const dp = zp && (await api("GET", "/api/library")).data.docs.find((d) => d.id === zp.doc);
  ok(fs.existsSync(path.join(PROJ, "plot.py")) && dp && dp.title === "plot.py" && dp.folder === F, "plot.py liegt im Ordner und ist ein Dokument", dp);

  console.log("== Connector: eine neue .py in code/plotting → kommt ins Dokument des Ordners");
  const res2 = await (await fetch(`${BASE}/mcp/${mcpKey}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "notizbuch_projekt_datei_schreiben",
      arguments: { projekt: F, pfad: "code/plotting/fig_c.py", inhalt: "import numpy as np\n\nprint(np.e)\n", nachricht: "fig c" } } }) })).json();
  ok(res2.result && !res2.result.isError, "Connector nimmt die .py im Unterordner an", res2);
  const zc3 = await waitFor(() => fs.existsSync(path.join(dc, "stand", "quellen", "code", "plotting", "fig_c.py")) && zcOf(), 90000, 500);
  const docs3 = (await api("GET", "/api/library")).data.docs.filter((d) => d.title === "code › plotting (Python)" && !d.deleted);
  ok(zc3 && zc && zc3.doc === zc.doc && docs3.length === 1, "fig_c.py im selben Dokument, kein zweites", { zc3, n: docs3.length });
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  if (helper) helper.kill("SIGTERM");
  if (failures) console.log("Helfer-Protokoll:\n" + helferLog().split("\n").slice(-40).join("\n"));
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

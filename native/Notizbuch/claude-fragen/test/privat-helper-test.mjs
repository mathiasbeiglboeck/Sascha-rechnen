// Graue Schrift sieht nur Mathias (Wunsch 18.12.), der Helfer: dieselbe Regel wie am Server (privat.mjs gegen
// server/src/privat.js), und der ganze Ablauf in einem LaTeX-Ordner, den Mathias mit Walter teilt: Walter streicht
// etwas durch und fragt (Edit), dort liegt auch Mathias' privater grauer Strich. Der Helfer nennt Claude nur Walters
// Strich als durchgestrichen und räumt danach nur Walters Striche weg; Mathias' Grau bleibt (und Walter bekommt es nie).
// Fragt Mathias selbst, gehört sein Grau zum Auftrag und geht mit weg (wie bisher).
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/privat-helper-test.mjs [texbin]
// Der erste Teil braucht nichts; der zweite latexmk, pdflatex, pdftotext und einen frischen lokalen Server (eigener
// Port, ohne offene Fragen anderer Tests), nie den echten.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as H from "../privat.mjs";
import * as SRV from "../../server/src/privat.js";
import { pageFrames, strokeID } from "../latex.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };

function ruleTests() {
  console.log("== Regel wie am Server");
  let differ = 0, privat = 0, n = 0;
  for (let r = 0; r <= 50; r++) for (let g = 0; g <= 50; g++) for (let b = 0; b <= 50; b++) {
    const c = [r / 50, g / 50, b / 50, 1];
    for (const extra of [{}, { by: "claude" }, { offen: true }, { offen: false }, { by: "mathias" }]) {
      const w = { c, ink: "com.apple.ink.pen", ...extra, p: [[1, 2, 0, 2, 2, 1, 0.5, 0.8, 1.2, 0.5]] };
      const a = H.isPrivateWire(w), s1 = SRV.isPrivateWire(w), s2 = SRV.isPrivateData(JSON.stringify(w));
      if (a !== s1 || a !== s2) differ++;
      if (a) privat++;
      n++;
    }
  }
  ok(differ === 0, `Helfer und Server gleich (${n} Farben × Kennzeichen, ${privat} privat)`, differ);
  // Die Deckkraft, mit der die App offenes Grau merkt (254/255, im JSON 0,996), und Werte drumherum
  differ = 0; n = 0; let offen = 0;
  for (let r = 0; r <= 25; r++) for (let g = 0; g <= 25; g++) for (let b = 0; b <= 25; b++) {
    for (const a of [1, 0.996, 0.99, 0.9985, 0.989, 0.5, "0.996", undefined]) {
      const c = a === undefined ? [r / 25, g / 25, b / 25] : [r / 25, g / 25, b / 25, a];
      const w = { c, ink: "com.apple.ink.pen", p: [[1, 2, 0, 2, 2, 1, 0.5, 0.8, 1.2, 0.5]] };
      const x = H.isPrivateWire(w), s1 = SRV.isPrivateWire(w), s2 = SRV.isPrivateData(JSON.stringify(w));
      if (x !== s1 || x !== s2) differ++;
      if (!x && H.isGray(c[0], c[1], c[2])) offen++;
      n++;
    }
  }
  ok(differ === 0, `… auch mit Deckkraft (${n} Fälle, ${offen} graue offen)`, differ);
  ok(!H.isPrivateWire({ c: [0.66, 0.66, 0.68, 0.996] }) && !H.isPrivateWire({ c: [0.66, 0.66, 0.68, 0.99] }),
    "Grau mit Deckkraft 254/255 (so merkt es sich die App als offen, auch eine ältere schickt das mit): nicht privat");
  ok(H.isPrivateWire({ c: [0.66, 0.66, 0.68, 0.9985] }) && H.isPrivateWire({ c: [0.66, 0.66, 0.68, 0.989] }) &&
    H.isPrivateWire({ c: [0.66, 0.66, 0.68] }) && H.isPrivateWire({ c: [0.66, 0.66, 0.68, "0.996"] }),
    "Deckkraft daneben, ohne Deckkraft oder als Text: privat");
  ok(H.isPrivateWire({ c: [0.66, 0.66, 0.68, 1] }) && H.isPrivateWire({ c: [0.52, 0.52, 0.54, 1] }), "Grau der Leiste privat (jetzt und vor dem 19.11.)");
  ok(!H.isPrivateWire({ c: [0.1, 0.1, 0.1, 1] }) && !H.isPrivateWire({ c: [0.02, 0.27, 0.56, 1] }) && !H.isPrivateWire({}) && !H.isPrivateWire(null), "Schwarz, Blau, ohne Farbe: nicht privat");
  ok(!H.isPrivateWire({ c: [0.66, 0.66, 0.68, 1], by: "claude" }) && !H.isPrivateWire({ c: [0.66, 0.66, 0.68, 1], offen: true }), "Claudes und offenes Grau: nicht privat");
  ok(H.forOtherAccount("walter") && !H.forOtherAccount("haupt") && !H.forOtherAccount(undefined) && !H.forOtherAccount(null) && !H.forOtherAccount(""), "anderes Konto: nur eine Kennung außer haupt");
}

// ---------- ganzer Ablauf ----------

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-privat-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Grau Probe");
const R = Math.random().toString(36).slice(2, 7);
const F = "gp" + R, W = "w" + R;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
async function api(method, p, { json, body, key = KEY } = {}) {
  const h = { Authorization: `Bearer ${key}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const helferLog = () => { try { return fs.readFileSync(path.join(TMP, "helfer.out"), "utf8"); } catch { return ""; } };

const TEX = [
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
  "",
].join("\n");

let helper = null;
/// Eine Frage (mit dem Schlüssel key: Walter oder Mathias), fake-claude antwortet und ändert die Quelle
async function ask(doc, anchor, mode, answer, edit, key) {
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "text", text: answer, ...(edit ? { edit } : {}) }));
  const meta = (await api("GET", "/api/library", { key })).data.docs.find((d) => d.id === doc);
  const id = crypto.randomUUID().toUpperCase();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor, pv: Number(meta?.pagesVersion) || 0, effort: "quick", created: Date.now() / 1000,
    from: "iPad", mode }));
  const png = new Uint8Array(1000); png.set([0x89, 0x50, 0x4e, 0x47]);
  const jpg = new Uint8Array(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
  f.append("question", new Blob([png], { type: "image/png" }), "question.png");
  f.append("page", new Blob([jpg], { type: "image/jpeg" }), "page.jpg");
  const put = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f, key });
  ok(put.status === 200, `${mode}: gestellt`, put);
  const a = await waitFor(async () => {
    const x = (await api("GET", `/api/doc/${doc}/asks`, { key })).data.asks?.find((q) => q.id === id);
    return x && (x.status === "answered" || x.status === "failed") && x;
  }, 150000);
  ok(a && a.status === "answered", `${mode}: beantwortet`, a);
  const call = calls().filter((c) => c.args?.includes("-p")).at(-1);
  const opt = (k) => { const i = call?.args.indexOf(k) ?? -1; return i >= 0 ? call.args[i + 1] : ""; };
  return { id, a, prompt: opt("-p") };
}

/// Wörter der Seite (pdftotext -bbox) im PDF, das der Server hat
async function words(doc, page) {
  const pdf = Buffer.from((await api("GET", `/api/pdf/${doc}`)).data);
  const file = path.join(TMP, "server.pdf");
  fs.writeFileSync(file, pdf);
  const html = execFileSync("pdftotext", ["-bbox", "-f", String(page + 1), "-l", String(page + 1), file, "-"], { encoding: "utf8" });
  return [...html.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
    .map((m) => ({ x0: Number(m[1]), y0: Number(m[2]), x1: Number(m[3]), y1: Number(m[4]), t: m[5] }));
}

/// Ein Strich wie aus der App, Punkte im Dokument; c: Farbe
function pen(points, c) {
  return { c, ink: "com.apple.ink.pen", p: points.map(([x, y], i) => [+x.toFixed(2), +y.toFixed(2), i * 0.01, 2, 2, 1, 0.5, 0.8, 1.2, 0.5]) };
}
/// Strich quer durch die Wörter a … b (pdftotext-Kästen), in Seitenpunkten des Notizbuchs
function strikeThrough(a, b, frame, c, wobble = 0) {
  const y = (a.y0 + a.y1) / 2 + 1, sc = frame.scale;
  return pen(Array.from({ length: 12 }, (_, i) => [(a.x0 + 1 + (b.x1 - a.x0 - 2) * i / 11) * sc,
    frame.top + (y + wobble * Math.sin(i)) * sc]), c);
}
const box = (strokes, frame, pad = 3) => {
  const xs = strokes.flatMap((s) => s.p.map((q) => q[0])), ys = strokes.flatMap((s) => s.p.map((q) => q[1] - frame.top));
  return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
};
/// Alle lebenden Striche eines Dokuments (mit dem Schlüssel key): id → wire
async function alive(doc, key = KEY) {
  const out = new Map();
  let since = 0;
  for (;;) {
    const r = await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`, { key });
    if (r.status !== 200) return { status: r.status };
    for (const ch of r.data.changes) {
      if (ch.data) out.set(ch.id, JSON.parse(ch.data));
      else out.delete(ch.id);
    }
    if (!r.data.more) break;
    since = r.data.last;
  }
  return out;
}
const GRAU = [0.66, 0.66, 0.68, 1], BLAU = [0.02, 0.27, 0.56, 1];
const isGrayWire = (w) => Array.isArray(w?.c) && w.c[0] === GRAU[0] && w.c[2] === GRAU[2];

async function flowTests() {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
    console.log("Ablauf: nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), übersprungen");
    return;
  }
  if (!fs.existsSync(path.join(texbin, "latexmk"))) return console.log(`Ablauf: latexmk fehlt in ${texbin}, übersprungen`);
  try { execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); } catch { return console.log("Ablauf: pdftotext fehlt, übersprungen"); }
  for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: F }));
  fs.writeFileSync(path.join(PROJ, "main.tex"), TEX);
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    pollSeconds: 300, latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1,
      icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });

  console.log("== Das Dokument wird gesetzt, Walter bekommt den Ordner");
  const dd = path.join(PROJ, ".notizbuch", "main");
  const zustand = () => { try { return JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")); } catch { return null; } };
  const z = await waitFor(zustand, 120000);
  ok(z && z.doc && z.pages?.length >= 1, "main.tex gesetzt", z);
  if (!z) return;
  const doc = z.doc;
  let r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: "Walter" + R } });
  ok(r.status === 200, "Konto Walter", r.data);
  r = await api("POST", `/api/konten/${W}/schluessel`);
  const WK = r.data?.schluessel;
  r = await api("POST", "/api/freigaben", { json: { ordner: F, mit: W } });
  ok(r.status === 200 && WK, "Mathias teilt den Ordner mit Walter", r.data);
  ok((await api("GET", "/api/library", { key: WK })).data.docs?.some((d) => d.id === doc), "Walter sieht main");

  const frame = pageFrames(z.pages)[0];
  const Wd = await words(doc, 0);
  const w = (t, after = null) => Wd.find((x) => x.t === t && (!after || x.x0 > after.x0 && Math.abs(x.y0 - after.y0) < 2));
  // „Hence the limit exists and“ steht in einer Zeile (equals bricht um)
  const hence = w("Hence"), the = w("the", hence), limit = w("limit", hence), exists = w("exists", hence), and = w("and", hence);
  ok(the && limit && exists && and, "„the limit exists and“ im PDF gefunden", Wd.slice(0, 20));
  if (!the || !limit || !exists || !and) return;

  console.log("== Walter streicht „exists and“ durch, daneben Mathias' privates Grau durch „the limit“");
  const grau = strikeThrough(the, limit, frame, GRAU, 0.3);
  const walter = strikeThrough(exists, and, frame, BLAU, -0.3);
  const gid = strokeID(grau), wid = strokeID(walter);
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [{ id: gid, data: JSON.stringify(grau) }], remove: [] } });
  await api("POST", `/api/doc/${doc}/sync`, { key: WK, json: { since: 0, add: [{ id: wid, data: JSON.stringify(walter) }], remove: [] } });
  let seen = await alive(doc, WK);
  ok(seen.has(wid) && !seen.has(gid), "Walter bekommt Mathias' Grau nicht (Server)", [...(seen.keys?.() || [])]);
  const before = (helferLog().match(/Stelle: /g) || []).length;
  const e = await ask(doc, { page: 0, ...box([grau, walter], frame) }, "write",
    "Deleted „exists and“: „Hence the limit equals the value of the dual problem“.",
    [{ datei: "main.tex", alt: "Hence the limit exists and equals the value", neu: "Hence the limit equals the value" }], WK);
  const marked = e.prompt.split("\n").filter((l) => /durchgestrichen/.test(l));
  ok(marked.some((l) => /durchgestrichen \(main\.tex, Zeile 6\): „exists and“/.test(l)), "Claude liest Walters Strich als durchgestrichen", marked);
  ok(!marked.some((l) => /„the limit/.test(l)), "Mathias' Grau („the limit“) nicht genannt", marked);
  const stelle = helferLog().split("\n").filter((l) => l.includes("Stelle: ")).slice(before);
  ok(stelle.some((l) => /Stelle: 1 Striche, durch/.test(l)), "Protokoll: 1 Strich in der Markierung (nicht 2)", stelle);
  const st = calls().filter((c) => c.stelle).at(-1);
  ok(st && st.stelle.strokes === 1, "stelle.png nur mit Walters Strich gezeichnet", st?.stelle);
  const tex = await waitFor(() => { const t = fs.readFileSync(path.join(PROJ, "main.tex"), "utf8"); return t.includes("limit equals the value") && t; }, 60000);
  ok(tex, "Quelle geändert");
  let all = await waitFor(async () => { const a = await alive(doc); return a instanceof Map && !a.has(wid) && a; }, 60000);
  ok(all, "Walters Strich nach dem Edit weggeräumt", all && [...all.keys()]);
  const grays = all ? [...all.values()].filter(isGrayWire) : [];
  ok(grays.length === 1, "Mathias' Grau bleibt (verschoben oder an seiner Stelle)", all && [...all.entries()].map(([id, x]) => [id, x.c]));
  ok(/LaTeX-Auftrag umgesetzt in .*, 1 Striche weggeräumt/.test(helferLog()), "Protokoll: 1 Strich weggeräumt", helferLog().split("\n").filter((l) => /weggeräumt/.test(l)));
  seen = await alive(doc, WK);
  ok(seen instanceof Map && ![...seen.values()].some(isGrayWire), "Walter bekommt es weiterhin nicht");

  console.log("== Mathias fragt selbst: sein Grau gehört zum Auftrag");
  const z2 = await waitFor(() => { const x = zustand(); return x && x.version !== z.version && x; }, 120000);
  ok(z2, "neu gesetzt");
  const frame2 = pageFrames(z2.pages)[0];
  const W2 = await words(doc, 0);
  const second = W2.find((x) => x.t === "second"), follows = W2.find((x) => x.t === "follows");
  if (!second || !follows) return ok(false, "zweiter Absatz im PDF", W2.slice(0, 30));
  const grau2 = strikeThrough(second, follows, frame2, GRAU);
  const gid2 = strokeID(grau2);
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [{ id: gid2, data: JSON.stringify(grau2) }], remove: [] } });
  const before2 = (helferLog().match(/Stelle: /g) || []).length;
  const e2 = await ask(doc, { page: 0, ...box([grau2], frame2, 4) }, "write", "Deleted „second paragraph follows“.",
    [{ datei: "main.tex", alt: "A second paragraph follows here with", neu: "A paragraph here with" }], KEY);
  ok(/durchgestrichen \(main\.tex, Zeile 9\)/.test(e2.prompt), "sein graues Durchstreichen erkannt", e2.prompt.split("\n").filter((l) => /durchgestrichen/.test(l)));
  ok(helferLog().split("\n").filter((l) => l.includes("Stelle: ")).slice(before2).some((l) => /Stelle: 1 Striche, durch/.test(l)), "Protokoll: 1 Strich");
  all = await waitFor(async () => { const a = await alive(doc); return a instanceof Map && !a.has(gid2) && a; }, 60000);
  ok(all, "sein Grau nach seinem Edit weggeräumt (wie bisher)", all && [...all.keys()]);
  ok(all && [...all.values()].filter(isGrayWire).length === 1, "das Grau aus Walters Auftrag ist noch da");
}

try {
  ruleTests();
  await flowTests();
} catch (e) {
  failures++;
  console.log("  FAIL Ausnahme:", e.stack || e.message);
} finally {
  if (helper) helper.kill();
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures || process.env.KEEP) console.log("Arbeitsordner:", TMP);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(failures ? 1 : 0);
}

// Durchgestrichenes klar treffen (Wunsch 17.12.), ganzer Ablauf mit dem Helfer: Ein LaTeX-Dokument wird gesetzt, ein
// Strich liegt quer durch „the limit exists“, daneben eine handschriftliche Notiz; Edit geht an den Claude des Ordners
// (fake-claude). Seine Nachricht muss nennen, was durchgestrichen ist (Text und genaue Quellzeile) und stelle.png
// mitbringen (fake-osascript zeichnet es mit pdftoppm). Ohne PDFKit (osascript scheitert) bleibt die Quellzeile.
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/markierung-helper-test.mjs [texbin]
// Braucht latexmk, pdflatex, pdftotext und einen lokalen Server (wie helper-test.mjs), nie den echten.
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
// pdftotext (poppler) findet die Wörter auf der Seite und spielt in fake-osascript PDFKit; fehlt es (etwa am Mac ohne
// poppler): übersprungen (den echten Lauf von stelle.js prüft stelle-probe-mac.mjs)
try {
  execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
} catch {
  console.log("pdftotext fehlt: Test übersprungen");
  process.exit(0);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-markierung-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Strich Probe");
const F = "mk" + Math.random().toString(36).slice(2, 7);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };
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
  return { id, a, prompt: opt("-p"), system: opt("--append-system-prompt") };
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

/// Ein Strich wie aus der App (10 Werte je Punkt, Zweitskala 0,5: gezeichnete Breite = w), Punkte im Dokument
function pen(points, w = 2) {
  return { c: [0.02, 0.27, 0.56, 1], ink: "com.apple.ink.pen",
    p: points.map(([x, y], i) => [+x.toFixed(2), +y.toFixed(2), i * 0.01, w, w, 1, 0.5, 0.8, 1.2, 0.5]) };
}

async function main() {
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

  console.log("== Das Dokument wird gesetzt");
  const dd = path.join(PROJ, ".notizbuch", "main");
  const zustand = () => { try { return JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")); } catch { return null; } };
  const z = await waitFor(zustand, 120000);
  ok(z && z.doc && z.pages?.length >= 1, "main.tex gesetzt", z);
  if (!z) return;
  const doc = z.doc;
  const frame = pageFrames(z.pages)[0], sc = frame.scale;
  const W = await words(doc, 0);
  const w = (t, after = null) => W.find((x) => x.t === t && (!after || x.x0 > after.x0 && Math.abs(x.y0 - after.y0) < 2));
  const hence = w("Hence"), the = w("the", hence), exists = w("exists", hence);
  ok(the && exists, "„the limit exists“ im PDF gefunden", W.slice(0, 20));
  if (!the || !exists) return;

  console.log("== Edit: Strich durch „the limit exists“, Notiz am Rand");
  const y = (the.y0 + the.y1) / 2 + 1;
  const strike = pen(Array.from({ length: 12 }, (_, i) => [(the.x0 + 1 + (exists.x1 - the.x0 - 2) * i / 11) * sc,
    frame.top + (y + 0.3 * Math.sin(i)) * sc]));
  const noteX = 530 * sc, noteY = frame.top + (y - 6) * sc;
  const note = pen(Array.from({ length: 40 }, (_, i) => [noteX + i * 1.2, noteY + 5 * Math.sin(i * 0.8)]));
  const ids = [strokeID(strike), strokeID(note)];
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [strike, note].map((s, i) => ({ id: ids[i], data: JSON.stringify(s) })), remove: [] } });
  const xs = [...strike.p, ...note.p].map((q) => q[0]), ys = [...strike.p, ...note.p].map((q) => q[1] - frame.top);
  const anchor = { page: 0, x: Math.min(...xs) - 3, y: Math.min(...ys) - 3, w: Math.max(...xs) - Math.min(...xs) + 6,
    h: Math.max(...ys) - Math.min(...ys) + 6 };
  const e = await ask(doc, anchor, "write", "Deleted „the limit exists and equals“, now: „Hence the value of the dual problem“.",
    [{ datei: "main.tex", alt: "Hence the limit exists and equals the value", neu: "Hence the value" }]);
  console.log("    " + e.prompt.split("\n").filter((l) => /Stelle|stelle|durchgestrichen|Striche/.test(l)).join("\n    "));
  ok(/durchgestrichen \(main\.tex, Zeile 6\): „the limit exists“/.test(e.prompt), "Nachricht nennt Text und genaue Quellzeile (6, nicht 5)", e.prompt);
  ok(/die gedruckte Zeile: „We study optimal transport/.test(e.prompt), "dazu die ganze gedruckte Zeile");
  const png = /- (\S*stelle\.png):/.exec(e.prompt)?.[1];
  ok(png && fs.existsSync(png) && fs.statSync(png).size > 1000, "stelle.png liegt neben der Frage", png);
  ok(/Striche auf dem gedruckten Text: Streicht er etwas durch/.test(e.system), "Systemhinweis: was Durchstreichen heißt");
  ok(/nennst du dabei wörtlich/.test(e.system), "Systemhinweis: Gelöschtes wörtlich nennen");
  ok(/Stelle: 2 Striche, durch, \d+ Zeichen, Bild/.test(helferLog()), "Protokoll: 2 Striche, durchgestrichen, Text, Bild");
  const st = calls().filter((c) => c.stelle);
  ok(st.length === 1 && st[0].stelle.strokes >= 2 && st[0].stelle.bands === 1, "stelle.js einmal aufgerufen (ein Band, beide Striche)", st);
  const tex = await waitFor(() => { const t = fs.readFileSync(path.join(PROJ, "main.tex"), "utf8"); return t.includes("Hence the value of") && t; }, 60000);
  ok(tex, "Quelle geändert");

  console.log("== Ohne PDFKit: Quellzeile aus SyncTeX, kein Bild");
  const z2 = await waitFor(() => { const x = zustand(); return x && x.version !== z.version && x; }, 120000);
  ok(z2, "neu gesetzt");
  fs.writeFileSync(path.join(FAKE, "stelle.json"), JSON.stringify({ fail: true }));
  const W2 = await words(doc, 0);
  const second = W2.find((x) => x.t === "second"), follows = W2.find((x) => x.t === "follows");
  const frame2 = pageFrames(z2.pages)[0];
  if (second && follows) {
    const y2 = (second.y0 + second.y1) / 2 + 1;
    const s2 = pen(Array.from({ length: 10 }, (_, i) => [(second.x0 + (follows.x1 - second.x0) * i / 9) * frame2.scale, frame2.top + y2 * frame2.scale]));
    await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [{ id: strokeID(s2), data: JSON.stringify(s2) }], remove: [] } });
    const xs2 = s2.p.map((q) => q[0]), ys2 = s2.p.map((q) => q[1] - frame2.top);
    const e2 = await ask(doc, { page: 0, x: Math.min(...xs2) - 3, y: Math.min(...ys2) - 4, w: Math.max(...xs2) - Math.min(...xs2) + 6, h: 8 },
      null, "Just a question.");
    ok(/durchgestrichen \(main\.tex, Zeile 9\)/.test(e2.prompt) && /siehe stelle\.png/.test(e2.prompt), "ohne Text: Quellzeile und Hinweis", e2.prompt);
    ok(!/- \S*stelle\.png:/.test(e2.prompt), "ohne Bild: keine Zeile dafür");
    ok(/Stelle: PDFKit ging nicht/.test(helferLog()), "Protokoll: PDFKit ging nicht");
  } else ok(false, "zweiter Absatz im PDF", W2.slice(0, 30));
}

try {
  await main();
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

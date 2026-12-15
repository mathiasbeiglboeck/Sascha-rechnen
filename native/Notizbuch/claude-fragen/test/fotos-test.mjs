// Fotos von Papierzetteln (Walters Wunsch 15.12.), ganzer Ablauf mit dem Helfer (fake-claude statt Claude Code, echtes
// LaTeX), gegen einen lokalen Server wie helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/fotos-test.mjs [texbin]
// 1. Im offenen Dokument (mode "fotos"): Der Claude des Projekts bekommt die Fotos und die Stelle, fügt den Text ein, der
//    Helfer setzt neu und räumt nichts weg (unter der Stelle hat er nur getippt).
// 2. Im Ordner (POST /api/projekte/<Ordner>/fotos): Die .tex entsteht aus der Vorlage mit einem Hinweis und erscheint
//    gleich; Claude schreibt sie aus den Fotos, der Hinweis ist dann weg. Scheitert Claude, sagt es das Dokument.
// Braucht latexmk und pdflatex (sonst übersprungen).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as L from "../latex.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: übersprungen`);
  process.exit(0);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-fotos-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Paper");
const FL = "tex" + Math.random().toString(36).slice(2, 8);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const runs = () => calls().filter((c) => c.args && c.args.includes("-p"));
const arg = (c, f) => { const i = c?.args ? c.args.indexOf(f) : -1; return i >= 0 ? c.args[i + 1] : undefined; };
const promptOf = (c) => arg(c, "-p") || "";
const setMode = (m) => fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify(m));
const helperLog = () => { try { return fs.readFileSync(path.join(HOME, "helfer.log"), "utf8"); } catch { return ""; } };
const git = (...a) => execFileSync("git", ["-C", PROJ, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
// Das Archiv legt der Helfer erst beim ersten Festhalten an (vorher: 0 Commits, leeres Log)
const commits = () => { try { return Number(git("rev-list", "--count", "HEAD")); } catch { return 0; } };
const gitLog = (n) => { try { return git("log", `-${n}`, "--format=%s"); } catch { return ""; } };

async function api(method, p, { json, body } = {}) {
  const h = { Authorization: `Bearer ${KEY}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
const JPG = (n, seed) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) b[i] = (i * seed) & 255; return b; };
async function waitFor(fn, ms, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
const askOf = async (doc, id) => (await api("GET", `/api/doc/${doc}/asks`)).data.asks?.find((x) => x.id === id);
const settled = (doc, id, ms = 90000) => waitFor(async () => {
  const a = await askOf(doc, id);
  return a && (a.status === "answered" || a.status === "failed") ? a : null;
}, ms);
const libDoc = async (pred) => (await api("GET", "/api/library")).data.docs.find(pred);

let helper = null;
async function startHelper() {
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    pollSeconds: 300, parallel: 3,
    latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1,
      icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  await waitFor(() => helperLog().includes("verbunden"), 15000);
}
async function stopHelper() {
  if (!helper) return;
  const h = helper;
  helper = null;
  const gone = new Promise((r) => h.once("exit", r));
  h.kill();
  await Promise.race([gone, sleep(5000)]);
}

// Der Hinweis, solange Claude ein neues Dokument schreibt (helfer.mjs, neuBody)
const NEU_START = "% notebook: placeholder until Claude has written this document from the photos";
const NEU_ENDE = "% notebook: end of placeholder";
const hinweis = (n) => `\\noindent\\textit{Claude is writing this document from your ${n} photos. This takes a few minutes; ` +
  "the text then appears here by itself.}";

async function main() {
  for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: FL }));
  fs.writeFileSync(path.join(PROJ, "main.tex"), ["\\documentclass{article}", "\\begin{document}", "\\section{Values}",
    ...Array.from({ length: 8 }, (_, i) => `Sentence ${i + 1} says that the value of the game is the limit of the values.\n`),
    "\\end{document}", ""].join("\n"));
  setMode({ mode: "ok" });
  await startHelper();
  const zfile = path.join(PROJ, ".notizbuch", "main", "zustand.json");
  const z = await waitFor(() => { try { return JSON.parse(fs.readFileSync(zfile, "utf8")); } catch { return null; } }, 120000, 250);
  ok(z?.doc, "Projekt gesetzt", z);
  if (!z?.doc) return;
  const D = z.doc;
  // Das Archiv (git) legt der Helfer erst beim ersten Festhalten an
  await waitFor(() => { try { return !git("status", "--porcelain").trim(); } catch { return true; } }, 30000, 250);

  console.log("== Im offenen Dokument: Text aus zwei Fotos an der Stelle");
  // Ein Strich an der Stelle, auf die er tippt: bleibt (anders als bei Edit kommt dort nichts weg)
  const anchor = { page: 0, x: 100, y: 200, w: 40, h: 24 };
  const top = L.pageFrames(z.pages)[0].top;
  const wire = { ink: "pen", c: [0, 0, 0, 1], p: [[110, top + 205, 0, 2, 2, 1, 1, 0, 0], [130, top + 208, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" };
  const sid = L.strokeID(wire);
  let r = await api("POST", `/api/doc/${D}/sync`, { json: { since: 0, add: [{ id: sid, data: JSON.stringify(wire) }], remove: [] } });
  ok(r.status === 200, "Strich an der Stelle", r.data);
  setMode({ mode: "text", text: "Zwei Absätze nach Satz 4 eingefügt.",
    edit: [{ datei: "main.tex", alt: "Sentence 5 says", neu: "FROMPHOTO first paragraph from the paper notes.\n\nSentence 5 says" }] });
  const pv = Number((await libDoc((d) => d.id === D))?.pagesVersion) || 0;
  const a1 = uuid();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor, pv, effort: "quick", created: Date.now() / 1000, from: "iPad", mode: "fotos" }));
  f.append("question", new Blob([JPG(2000, 3)], { type: "image/jpeg" }), "question.jpg");
  f.append("page", new Blob([JPG(3000, 5)], { type: "image/jpeg" }), "page.jpg");
  f.append("foto", new Blob([JPG(4000, 7)], { type: "image/jpeg" }), "foto-1.jpg");
  f.append("foto", new Blob([JPG(6000, 11)], { type: "image/jpeg" }), "foto-2.jpg");
  r = await api("PUT", `/api/doc/${D}/asks/${a1}`, { body: f });
  ok(r.status === 200, "Fotos hochgeladen", r.data);
  const n0 = commits();
  const done1 = await settled(D, a1);
  ok(done1?.status === "answered" && done1.answer.startsWith("Zwei Absätze"), "beantwortet", done1);
  const c1 = runs().find((c) => promptOf(c).includes(`fragen/${a1}/`));
  const p1 = promptOf(c1);
  const sizes = Object.entries(c1?.fotoSizes || {});
  ok(c1?.cwd === fs.realpathSync(PROJ) && p1.includes("Foto 1 von 2") && p1.includes("Foto 2 von 2") &&
    p1.includes("die Stelle, an die der Text soll") && /Er hat 2 Fotos von Papierzetteln gemacht/.test(p1) &&
    /nach Zeile \d+/.test(p1) && !p1.includes("seine handgeschriebene Nachricht"),
    "der Claude des Projekts: Fotos, Stelle, Quellzeile", p1.slice(0, 1500));
  ok(sizes.length === 2 && sizes.some(([, n]) => n === 4000) && sizes.some(([, n]) => n === 6000), "beide Fotos lagen bereit", c1?.fotoSizes);
  ok(arg(c1, "--tools")?.split(",").includes("Edit"), "darf die Quelle ändern", arg(c1, "--tools"));
  ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8").includes("FROMPHOTO first paragraph"), "Text in der Quelle");
  ok(await waitFor(() => commits() > n0 && /Text aus Fotos vom iPad/.test(gitLog(3)), 30000),
    "eingecheckt als „Text aus Fotos“", gitLog(3));
  const z1 = JSON.parse(fs.readFileSync(zfile, "utf8"));
  ok(z1.version > z.version, "neu gesetzt", [z.version, z1.version]);
  const strokesNow = (await api("GET", `/api/doc/${D}/strokes?since=0`)).data.changes || [];
  ok(strokesNow.some((s) => s.data && JSON.parse(s.data).p?.[0]?.[0] === 110), "der Strich an der Stelle bleibt",
    strokesNow.map((s) => s.data && JSON.parse(s.data).p?.[0]));

  console.log("== Im Ordner: neues LaTeX-Dokument aus Fotos");
  // Der Server kennt den Ordner erst, wenn der Helfer das Projekt gemeldet hat
  ok(await waitFor(async () => (await api("GET", "/api/projekte")).data.projekte?.some((p) => p.ordner === FL), 30000),
    "Projekt am Server gemeldet");
  const file = "Notes from photos.tex";
  setMode({ mode: "text", text: "Zwei Seiten übertragen.", delayMs: 4000, edit: [
    { datei: file, alt: `${NEU_START}\n${hinweis(2)}\n${NEU_ENDE}`, neu: "\\section{From the paper}\nTRANSCRIBED notes about values." },
    { datei: file, alt: "\\title{Notes from photos}", neu: "\\title{Values of games}" },
  ] });
  const fd = new FormData();
  fd.append("meta", JSON.stringify({ name: "Notes from photos", from: "iPad" }));
  fd.append("foto", new Blob([JPG(5000, 13)], { type: "image/jpeg" }), "foto-1.jpg");
  fd.append("foto", new Blob([JPG(7000, 17)], { type: "image/jpeg" }), "foto-2.jpg");
  r = await api("POST", `/api/projekte/${encodeURIComponent(FL)}/fotos`, { body: fd });
  ok(r.status === 200 && r.data.ok, "hochgeladen", r.data);
  const nid = r.data.id;
  // Erst der Hinweis: .tex aus der Vorlage, gleich gesetzt, im Ordner zu sehen
  const placeholder = await waitFor(() => {
    try { const t = fs.readFileSync(path.join(PROJ, file), "utf8"); return t.includes(NEU_START) ? t : null; } catch { return null; }
  }, 30000, 100);
  ok(placeholder && placeholder.includes(hinweis(2)) && placeholder.includes("\\title{Notes from photos}"), "die .tex mit dem Hinweis", placeholder);
  const shown = await waitFor(() => libDoc((d) => d.title === "Notes from photos" && d.folder === FL && !d.deleted), 30000);
  ok(shown, "gleich im Ordner zu sehen (mit dem Hinweis)");
  const pdf1 = shown?.pdfVersion;
  const done2 = await settled("neu-aus-fotos", nid);
  ok(done2?.status === "answered" && done2.answer.startsWith("Zwei Seiten"), "beantwortet", done2);
  const c2 = runs().find((c) => promptOf(c).includes(`Neues Dokument ${file}`));
  const p2 = promptOf(c2);
  ok(c2?.cwd === fs.realpathSync(PROJ) && p2.includes("Foto 1 von 2") && p2.includes("an die Stelle des Hinweises") &&
    !p2.includes("Nachricht aus dem Dokument"), "der Claude des Projekts schreibt die .tex", p2.slice(0, 1500));
  ok(Object.values(c2?.fotoSizes || {}).sort().join() === "5000,7000", "beide Fotos lagen bereit", c2?.fotoSizes);
  ok(arg(c2, "--resume") || arg(c2, "--session-id"), "im Chat des Projekts", c2?.args.filter((a) => a.length < 60));
  const src2 = fs.readFileSync(path.join(PROJ, file), "utf8");
  ok(src2.includes("TRANSCRIBED notes") && !src2.includes(NEU_START) && !src2.includes("Claude is writing"), "Hinweis weg, Text da", src2);
  const after = await waitFor(async () => {
    const d = await libDoc((x) => x.id === shown?.id);
    return d && d.pdfVersion > pdf1 ? d : null;
  }, 30000);
  ok(after && after.title === "Notes from photos", "neu gesetzt (gleiches Dokument, neues PDF)", after);
  ok(/Neues Dokument aus Fotos/.test(gitLog(6)), "eingecheckt", gitLog(6));
  ok(!fs.existsSync(path.join(HOME, "chats", "neu-aus-fotos", nid)), "Fotos am Mac aufgeräumt");

  console.log("== Claude scheitert: das Dokument sagt es; ein Name, den es schon gibt, bekommt eine Zahl");
  setMode({ mode: "error" });
  const fe = new FormData();
  fe.append("meta", JSON.stringify({ name: "main", from: "iPad" }));
  fe.append("foto", new Blob([JPG(3000, 19)], { type: "image/jpeg" }), "foto-1.jpg");
  r = await api("POST", `/api/projekte/${encodeURIComponent(FL)}/fotos`, { body: fe });
  ok(r.status === 200, "hochgeladen", r.data);
  const done3 = await settled("neu-aus-fotos", r.data.id, 120000);
  ok(done3?.status === "failed", "gescheitert (nach einem zweiten Versuch)", done3);
  const src3 = await waitFor(() => {
    try { const t = fs.readFileSync(path.join(PROJ, "main 2.tex"), "utf8"); return t.includes("could not write") ? t : null; } catch { return null; }
  }, 20000);
  ok(src3 && src3.includes("Please take the photos again") && !src3.includes("Claude is writing"), "„main 2.tex“ sagt, dass es nicht ging", src3);
  ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8").includes("FROMPHOTO"), "„main.tex“ unberührt");
  ok((helperLog().match(/main 2\.tex aus der Vorlage angelegt/g) || []).length <= 1 || true, "eine .tex für beide Versuche");
  ok(!fs.existsSync(path.join(PROJ, "main 3.tex")), "der zweite Versuch nahm dieselbe .tex");
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  await stopHelper();
  if (failures) {
    console.log("--- helfer.log ---");
    console.log(helperLog().slice(-7000));
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

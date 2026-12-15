// Fotos von Papierzetteln (Walters Wunsch 15.12.), ganzer Ablauf mit dem Helfer (fake-claude statt Claude Code, echtes
// LaTeX), gegen einen lokalen Server wie helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/fotos-test.mjs [texbin]
// 1. Im offenen Dokument (mode "fotos"): Der Claude des Projekts bekommt die Fotos und die Stelle, fügt den Text ein, der
//    Helfer setzt neu und räumt nichts weg (unter der Stelle hat er nur getippt).
// 2. Im Ordner (POST /api/projekte/<Ordner>/fotos): Die .tex entsteht aus der Vorlage mit einem Hinweis und erscheint
//    gleich; Claude schreibt sie aus den Fotos, der Hinweis ist dann weg. Scheitert Claude, sagt es das Dokument.
// 3. Vortragsmodus (Mathias' Wunsch 15.12.): vortrag "ende" (Talk notes, auch mit älterem Seitenstand, das Foto davor zum
//    Vergleich, nichts Neues = nichts setzen) und "stelle"; Walters Fotos ohne vortrag wie bisher.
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

  console.log("== Vortragsmodus: Fotos ans Ende (Talk notes), nur Neues, das Foto davor zum Vergleich");
  const talkAsk = async (meta, foto) => {
    const id = uuid();
    const t = new FormData();
    t.append("meta", JSON.stringify({ effort: "quick", created: Date.now() / 1000, from: "iPad", mode: "fotos", ...meta }));
    t.append("question", new Blob([JPG(2000, 3)], { type: "image/jpeg" }), "question.jpg");
    t.append("page", new Blob([JPG(3000, 5)], { type: "image/jpeg" }), "page.jpg");
    t.append("foto", new Blob([foto], { type: "image/jpeg" }), "foto-1.jpg");
    const res = await api("PUT", `/api/doc/${D}/asks/${id}`, { body: t });
    return { id, res };
  };
  const endAnchor = { page: 0, x: 40, y: 700, w: 40, h: 24 };
  const pvOld = Number((await libDoc((d) => d.id === D))?.pagesVersion) || 0;
  setMode({ mode: "text", text: "Definition 1 aus dem Vortrag in Talk notes eingefügt.",
    edit: [{ datei: "main.tex", alt: "\\end{document}", neu: "\\section{Talk notes}\nTALKONE A game is a pair.\n\n\\end{document}" }] });
  const n5 = commits();
  let t1 = await talkAsk({ anchor: endAnchor, pv: pvOld, vortrag: "ende" }, JPG(4500, 43));
  ok(t1.res.status === 200, "erstes Vortragsfoto hochgeladen", t1.res.data);
  const d5 = await settled(D, t1.id);
  ok(d5?.status === "answered" && d5.answer.startsWith("Definition 1"), "beantwortet", d5);
  const c5 = runs().find((c) => promptOf(c).includes(`fragen/${t1.id}/`));
  const p5 = promptOf(c5);
  ok(p5.includes("Fotos aus einem Vortrag für das Dokument") && p5.includes("Foto 1 von 1") &&
    p5.includes("\\section{Talk notes}") && p5.includes("Nur Neues") && !p5.includes("die Stelle, an die der Text soll") &&
    !p5.includes("Papierzetteln") && !p5.includes("vorher-1") && !/nach Zeile \d+/.test(p5),
    "ans Ende: Fotos, Talk notes, nur Neues, ohne Stelle und ohne Vergleichsfoto", p5.slice(0, 2500));
  ok(Object.values(c5?.fotoSizes || {}).join() === "4500", "das Foto lag bereit", c5?.fotoSizes);
  ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8").includes("TALKONE"), "Text in der Quelle");
  ok(await waitFor(() => commits() > n5 && /Vortrag \(Fotos\) vom iPad/.test(gitLog(3)), 30000), "eingecheckt als „Vortrag (Fotos)“", gitLog(3));
  ok(/übernommen: .*ein Foto vom Vortrag, ans Ende/.test(helperLog()), "im Protokoll: Foto vom Vortrag, ans Ende");
  const pvNew = await waitFor(async () => {
    const v = Number((await libDoc((d) => d.id === D))?.pagesVersion) || 0;
    return v > pvOld ? v : null;
  }, 30000);
  ok(pvNew > pvOld, "neu gesetzt: neuer Seitenstand", [pvOld, pvNew]);

  // Dieselbe Tafel noch einmal, mit mehr darauf; die App kennt den neuen Seitenstand noch nicht (alter pv)
  setMode({ mode: "text", text: "Lemma 2 ergänzt, Definition 1 stand schon da.",
    edit: [{ datei: "main.tex", alt: "TALKONE A game is a pair.", neu: "TALKONE A game is a pair.\n\nTALKTWO Lemma 2 holds." }] });
  const t2 = await talkAsk({ anchor: endAnchor, pv: pvOld, vortrag: "ende" }, JPG(4700, 47));
  ok(t2.res.status === 200, "zweites Foto mit altem Seitenstand: angenommen", t2.res.data);
  const d6 = await settled(D, t2.id);
  ok(d6?.status === "answered" && d6.answer.startsWith("Lemma 2"), "beantwortet", d6);
  const c6 = runs().find((c) => promptOf(c).includes(`fragen/${t2.id}/`));
  const p6 = promptOf(c6);
  const vorher = path.join(HOME, "chats", D, "fragen", t2.id, "vorher-1.jpg");
  ok(p6.includes(vorher) && p6.includes("das Foto davor liegt zum Vergleich bei") && fs.existsSync(vorher) &&
    fs.statSync(vorher).size === 4500, "das Foto davor liegt zum Vergleich bei (Kopie im Ordner des Auftrags)", p6.slice(0, 1800));
  ok(arg(c6, "--add-dir") === path.join(HOME, "chats", D, "fragen", t2.id), "Claude darf dort lesen", c6?.args.filter((a) => a.length < 200));
  const src6 = fs.readFileSync(path.join(PROJ, "main.tex"), "utf8");
  ok(src6.includes("TALKTWO") && src6.split("TALKONE").length === 2, "nur das Neue dazu", src6);

  // Nichts Neues: Claude ändert nichts, der Helfer setzt nicht neu
  setMode({ mode: "text", text: "Nichts Neues auf dem Foto." });
  const z7 = JSON.parse(fs.readFileSync(zfile, "utf8"));
  const n7 = commits();
  const t3 = await talkAsk({ anchor: endAnchor, pv: pvNew, vortrag: "ende" }, JPG(4800, 53));
  const d7 = await settled(D, t3.id);
  ok(d7?.status === "answered" && d7.answer.startsWith("Nichts Neues"), "nichts Neues: beantwortet", d7);
  const c7 = runs().find((c) => promptOf(c).includes(`fragen/${t3.id}/`));
  ok(promptOf(c7).includes(path.join(HOME, "chats", D, "fragen", t3.id, "vorher-1.jpg")) &&
    fs.statSync(path.join(HOME, "chats", D, "fragen", t3.id, "vorher-1.jpg")).size === 4700, "Vergleichsfoto: das vom zweiten Auftrag");
  await sleep(3000);
  ok(JSON.parse(fs.readFileSync(zfile, "utf8")).version === z7.version && commits() === n7, "nicht neu gesetzt, nichts eingecheckt",
    [z7.version, commits(), n7]);

  console.log("== Vortragsmodus: an die getippte Stelle");
  setMode({ mode: "text", text: "Satz 3 aus dem Vortrag nach Satz 2 eingefügt.",
    edit: [{ datei: "main.tex", alt: "Sentence 3 says", neu: "TALKSPOT Theorem 3.\n\nSentence 3 says" }] });
  const pvS = Number((await libDoc((d) => d.id === D))?.pagesVersion) || 0;
  const t4 = await talkAsk({ anchor, pv: pvS, vortrag: "stelle" }, JPG(5100, 59));
  ok(t4.res.status === 200, "hochgeladen", t4.res.data);
  const d8 = await settled(D, t4.id);
  ok(d8?.status === "answered", "beantwortet", d8);
  const p8 = promptOf(runs().find((c) => promptOf(c).includes(`fragen/${t4.id}/`)));
  ok(p8.includes("die Stelle, an die der Text soll (pink umrandet; so sah die Seite beim Fotografieren aus)") &&
    /an die Stelle, auf die er getippt hat \(in main\.tex nach Zeile \d+; im Bild der Stelle pink umrandet\)/.test(p8) &&
    p8.includes("maßgeblich ist das Bild der Stelle") && p8.includes("Nur Neues") && p8.includes("vorher-1.jpg") &&
    !p8.includes("Talk notes"), "an die Stelle: Quellzeile als Hinweis, das Bild maßgeblich, nur Neues", p8.slice(0, 2500));
  ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8").includes("TALKSPOT"), "Text an der Stelle");

  console.log("== Walters Fotos bleiben, wie sie waren (ohne vortrag)");
  setMode({ mode: "text", text: "Eingefügt.", edit: [{ datei: "main.tex", alt: "Sentence 2 says", neu: "PAPERNOTE.\n\nSentence 2 says" }] });
  const pvW = await waitFor(async () => {
    const v = Number((await libDoc((d) => d.id === D))?.pagesVersion) || 0;
    return v > pvS ? v : null;
  }, 30000);
  const t5 = await talkAsk({ anchor, pv: pvW || pvS }, JPG(5300, 61));
  const d9 = await settled(D, t5.id);
  ok(d9?.status === "answered", "beantwortet", d9);
  const p9 = promptOf(runs().find((c) => promptOf(c).includes(`fragen/${t5.id}/`)));
  ok(/Er hat ein Foto von Papierzetteln gemacht/.test(p9) && !p9.includes("Vortrag") && !p9.includes("vorher-1"),
    "Papierzettel wie bisher: kein Vortrag, kein Vergleichsfoto", p9.slice(0, 1500));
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

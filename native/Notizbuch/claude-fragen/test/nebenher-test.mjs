// Fragen nebenher (Mathias' Wunsch 10.12.: „wenn der Erste eine Frage beantwortet, soll der Zweite natürlich auch eine
// Frage beantworten können. Ist klar, dass nur das Edit nur von einem gehen wird“): Arbeitet der Claude eines
// Projekt-Ordners oder Dokuments gerade, beantwortet ein zweiter Claude eine Frage (Ask) nebenher, mit dem Verlauf des
// Chats bis dahin (claude --resume <Chat> --fork-session --no-session-persistence) und ohne etwas zu ändern; Aufträge
// (Edit …) warten auf den Claude des Ordners. Die nächste Nachricht an ihn bringt mit, was nebenher beantwortet wurde.
// Gegen einen lokalen Server wie helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/nebenher-test.mjs [texbin]
// Der Teil mit einem LaTeX-Projekt braucht latexmk und pdflatex (sonst übersprungen).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
const haveTex = fs.existsSync(path.join(texbin, "latexmk"));
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-nebenher-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const ME = path.join(ROOT, "ME"), PROJ = path.join(ROOT, "Paper");
// Je Lauf eigene Ordnernamen: Der lokale Server behält Dokumente früherer Läufe
const tag = () => Math.random().toString(36).slice(2, 8);
const F = "nb" + tag(), FM = "Mathe" + tag(), FL = "tex" + tag();
// Woran der Test (fake-claude) den zweiten Claude erkennt: der Anfang seiner Lage in der Nachricht
const SIDE = "Diesmal antwortest du als zweiter Claude";
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const asks = () => calls().filter((c) => c.args && c.args.includes("-p"));
const arg = (c, f) => { const i = c?.args ? c.args.indexOf(f) : -1; return i >= 0 ? c.args[i + 1] : undefined; };
const promptOf = (c) => arg(c, "-p") || "";
// Die Läufe zu einer Frage (ihre Nachricht nennt die Bilder in fragen/<Kennung>/)
const callsOf = (id) => asks().filter((c) => promptOf(c).includes(`fragen/${id}/`) || promptOf(c).includes(`/fragen/${id}/`));
const callOf = (id) => callsOf(id).at(-1);
const endOf = (c) => calls().find((x) => x.ended === c?.pid)?.t;
const isSide = (c) => promptOf(c).includes(SIDE);
const setMode = (m) => fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify(m));
const readState = () => JSON.parse(fs.readFileSync(path.join(HOME, "state.json"), "utf8"));
const helperLog = () => { try { return fs.readFileSync(path.join(HOME, "helfer.log"), "utf8"); } catch { return ""; } };
const sessionLines = (id) => {
  try {
    return fs.readFileSync(path.join(FAKE, "sessions", id), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

async function api(method, p, { json, body, headers } = {}) {
  const h = { Authorization: `Bearer ${KEY}`, ...(headers || {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
const PNG = () => { const b = new Uint8Array(1000); b.set([0x89, 0x50, 0x4e, 0x47]); return b; };
const JPG = () => { const b = new Uint8Array(3000); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
/// Eine Frage (ohne mode) oder ein Auftrag (mode "write" = Edit …)
/// pv: der Seitenstand des Dokuments (LaTeX-Dokumente setzt der Helfer, ihr Stand ist dann höher als 0)
async function createAsk(doc, { page = 0, effort = "quick", mode = null, gesprochen = null } = {}) {
  const id = uuid();
  const f = new FormData();
  const pv = Number((await api("GET", "/api/library")).data.docs.find((d) => d.id === doc)?.pagesVersion) || 0;
  f.append("meta", JSON.stringify({ anchor: { page, x: 10, y: 20, w: 100, h: 30 }, pv, effort, created: Date.now() / 1000,
    from: "iPad", ...(mode ? { mode } : {}), ...(gesprochen ? { gesprochen } : {}) }));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  const r = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  if (r.status !== 200) throw new Error("create " + r.status + JSON.stringify(r.data));
  return id;
}
async function waitFor(fn, ms, step = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
const askOf = async (doc, id) => (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((x) => x.id === id);
const statusOf = async (doc, id) => (await askOf(doc, id))?.status;
const answered = (doc, id, ms = 30000) => waitFor(async () => {
  const a = await askOf(doc, id);
  return a && a.status === "answered" ? a : null;
}, ms);
const claimed = (doc, id) => waitFor(async () => (await statusOf(doc, id)) === "claimed", 8000, 50);

let helper = null;
const baseConfig = () => ({
  url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
  // Mehr Aufträge gleichzeitig als zwei zweite Claudes und der Claude des Ordners: Die Grenze nebenher ist zu sehen
  pollSeconds: 300, parallel: 5,
  // iCloud-Pfade im Test-Ordner: am Mac sonst die echten iCloud-Projekte und iCloud Drive
  latex: { wurzeln: [ROOT], ...(haveTex ? { texbin, sekunden: 1, ruhe: 1, abstand: 1 } : {}),
    icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
});
async function startHelper(extra = {}) {
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({ ...baseConfig(), ...extra }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  const before = helperLog().split("verbunden").length;
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  await waitFor(() => helperLog().split("verbunden").length > before, 15000);
}
async function stopHelper() {
  if (!helper) return;
  const h = helper;
  helper = null;
  const gone = new Promise((r) => h.once("exit", r));
  h.kill();
  await Promise.race([gone, sleep(5000)]);
}

async function main() {
  for (const d of [FAKE, HOME, ME]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(ME, "notizbuch.json"), JSON.stringify({ ordner: F, art: "fragen" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  setMode({ mode: "ok" });
  if (haveTex) {
    fs.mkdirSync(PROJ, { recursive: true });
    fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: FL }));
    fs.writeFileSync(path.join(PROJ, "main.tex"), ["\\documentclass{article}", "\\begin{document}", "\\section{Values}",
      ...Array.from({ length: 8 }, (_, i) => `Sentence ${i + 1} says that the value of the game is the limit of the values.`),
      "\\end{document}", ""].join("\n"));
  }
  const now = Date.now() / 1000;
  const put = (id, meta) => api("PUT", `/api/library/${id}`, { json: { id, created: now, modified: now, ...meta } });
  const notiz = uuid(), todo = uuid(), heft = uuid();
  await put(notiz, { title: "Notizen", kind: "notebook", pageCount: 2, folder: F });
  await put(todo, { title: "Todo", kind: "notebook", pageCount: 1, folder: F });
  await put(heft, { title: "Heft", kind: "notebook", pageCount: 1, folder: FM });
  await startHelper();
  const lane = `projekt:${fs.realpathSync(ME)}`;

  console.log("== Erste Frage im Ordner: Der Claude des Ordners beginnt seinen Chat");
  const a0 = await createAsk(notiz);
  ok(await answered(notiz, a0), "beantwortet");
  const S1 = arg(callOf(a0), "--session-id");
  ok(S1 && callOf(a0).cwd === fs.realpathSync(ME), "neuer Chat im Ordner", callOf(a0)?.args);

  console.log("== Ein Edit läuft, eine Frage aus einem anderen Dokument des Ordners: ein zweiter Claude, mit dem Verlauf");
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 4000, textIf: [{ if: SIDE, text: "Nebenher: $y = 2$.\n\n```frage\nWas ist y?\n```" }] });
  const sessionFiles = fs.readdirSync(path.join(FAKE, "sessions")).length;
  const e1 = await createAsk(notiz, { mode: "write" });
  ok(await claimed(notiz, e1), "Edit übernommen (der Claude des Ordners)");
  const q1 = await createAsk(todo);
  const qa = await answered(todo, q1, 15000);
  ok(qa && await statusOf(notiz, e1) === "claimed", "Frage beantwortet, während das Edit noch läuft", qa);
  ok(qa?.answer === "Nebenher: $y = 2$.", "Sprechblase ohne den Block ```frage", qa?.answer);
  const side = callOf(q1), main1 = callOf(e1);
  ok(side && isSide(side) && arg(side, "--resume") === S1 && side.args.includes("--fork-session") &&
    side.args.includes("--no-session-persistence") && !side.args.includes("--session-id"),
    "zweigt den Chat des Ordners ab, ohne die Abzweigung zu speichern", side?.args.filter((a) => a.length < 100));
  ok(side?.cwd === fs.realpathSync(ME) && arg(side, "--permission-mode") === "dontAsk", "arbeitet im Ordner, darf nur, was vorab erlaubt ist",
    [side?.cwd, arg(side, "--permission-mode")]);
  const allowed = (arg(side, "--allowedTools") || "").split(",");
  ok(["Read", "Glob", "Grep", "WebSearch", "mcp__pdf__seiten"].every((t) => allowed.includes(t)) && !allowed.includes("Edit") &&
    !allowed.includes("Write"), "erlaubt: lesen, suchen, PDF-Werkzeug; nicht schreiben", allowed);
  ok(arg(side, "--tools") && arg(side, "--tools") === arg(main1, "--tools") && /Edit/.test(arg(side, "--tools")),
    "dieselben Werkzeuge wie der Claude des Ordners (der Anfang des Chats bleibt im Cache)", [arg(side, "--tools"), arg(main1, "--tools")]);
  const sp = promptOf(side);
  ok(sp.includes("mit dem Verlauf bis hierher") && sp.includes("```auftrag") && sp.includes("```frage") &&
    sp.includes("auch nicht CLAUDE.md, AUFTRAEGE.md oder NOTIZBUCH.md") && sp.includes(`liegen in ${path.join(HOME, "chats", todo)}`),
    "Nachricht: zweiter Claude mit Verlauf, nichts ändern, die Blöcke, dann die Frage wie sonst", sp.slice(0, 900));
  ok(main1 && side && side.t < (endOf(main1) || Infinity), "begann, während das Edit lief", [side?.t, endOf(main1)]);
  const log1 = helperLog();
  ok(log1.includes(`${q1} übernommen: „Todo“, Seite 1, schnell, nebenher (zweiter Claude, der Claude von „ME“ arbeitet noch)`),
    "Protokoll: nebenher übernommen");
  ok(new RegExp(`${q1} beantwortet nach \\d+ s \\(\\d+ Zeichen\\), nebenher\\n`).test(log1), "Protokoll: nebenher beantwortet");
  const st1 = readState();
  ok(st1.nebenher?.[lane]?.length === 1 && st1.nebenher[lane][0].id === q1 && st1.nebenher[lane][0].frage === "Was ist y?" &&
    st1.nebenher[lane][0].antwort === "Nebenher: $y = 2$." && st1.nebenher[lane][0].titel === "Todo" && st1.nebenher[lane][0].seite === 1,
    "gemerkt für den Chat des Ordners: Frage, Antwort, Dokument, Seite", st1.nebenher);
  ok(await answered(notiz, e1), "Edit beantwortet");
  ok(arg(main1, "--resume") === S1 && !main1.args.includes("--fork-session") && arg(main1, "--permission-mode") === "acceptEdits" &&
    !isSide(main1), "das Edit im Chat des Ordners, wie bisher", main1?.args.filter((a) => a.length < 100));
  const chat = sessionLines(S1);
  ok(chat.length === 2 && chat.every((l) => !l.prompt.includes(SIDE)), "der Chat des Ordners: nur seine eigenen Nachrichten",
    chat.map((l) => l.prompt.slice(0, 80)));
  ok(fs.readdirSync(path.join(FAKE, "sessions")).length === sessionFiles, "keine neue Chat-Datei (die Abzweigung ist nicht gespeichert)");

  console.log("== Die nächste Nachricht an den Claude des Ordners bringt mit, was nebenher beantwortet wurde");
  setMode({ mode: "ok" });
  const a3 = await createAsk(notiz);
  ok(await answered(notiz, a3), "beantwortet");
  const c3 = callOf(a3), p3 = promptOf(c3);
  ok(arg(c3, "--resume") === S1 && !c3.args.includes("--fork-session") && !isSide(c3), "im Chat des Ordners");
  ok(p3.startsWith("Inzwischen hat ein zweiter Claude") && p3.includes("„Todo“, Seite 1. Frage: „Was ist y?“") &&
    p3.includes("Antwort: Nebenher: $y = 2$.") && p3.includes("Trag sie wie sonst in NOTIZBUCH.md ein.") &&
    p3.includes(`fragen/${a3}/frage.png`), "am Anfang: Frage und Antwort von nebenher, fürs Protokoll; danach die Nachricht", p3.slice(0, 700));
  ok(!readState().nebenher?.[lane], "danach nicht mehr gemerkt (es steht jetzt im Chat)", readState().nebenher);

  console.log("== Ein Auftrag wartet auf den Claude des Ordners");
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 3000 });
  const a4 = await createAsk(notiz);
  ok(await claimed(notiz, a4), "Frage übernommen (der Claude des Ordners)");
  const w5 = await createAsk(todo, { mode: "write" });
  await sleep(800);
  ok(await statusOf(todo, w5) === "open", "das Edit wartet offen am Server");
  ok(await answered(notiz, a4) && await answered(todo, w5), "beide beantwortet");
  const c5 = callOf(w5);
  ok(c5 && c5.t >= endOf(callOf(a4)) && arg(c5, "--resume") === S1 && !c5.args.includes("--fork-session") && !isSide(c5) &&
    callsOf(w5).length === 1, "erst danach, vom Claude des Ordners", [c5?.t, endOf(callOf(a4)), c5?.args.filter((a) => a.length < 100)]);
  ok(helperLog().includes(`${w5} wartet, bis der Claude von „ME“ mit der vorigen Frage fertig ist`), "Protokoll: worauf es wartet");

  console.log("== Hält der zweite Claude die Nachricht für einen Auftrag, wartet sie auf den Claude des Ordners");
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 3000, textIf: [{ if: SIDE, text: "```auftrag\n```" }] });
  const a6 = await createAsk(notiz);
  ok(await claimed(notiz, a6), "Frage übernommen (der Claude des Ordners)");
  const q7 = await createAsk(todo);
  ok(await waitFor(() => helperLog().includes(`${q7} nebenher als Auftrag erkannt, wartet auf der Claude von „ME“`), 8000),
    "Protokoll: als Auftrag erkannt");
  const waitingQ7 = await askOf(todo, q7);
  ok(await statusOf(notiz, a6) === "claimed" && waitingQ7?.status === "open" && /Ein Auftrag: wartet auf/.test(waitingQ7?.note || ""),
    "wartet offen am Server (mit Hinweis), solange der Claude des Ordners arbeitet", waitingQ7);
  const q7a = await answered(todo, q7);
  ok(await answered(notiz, a6) && q7a && !/```/.test(q7a.answer), "beide beantwortet", q7a?.answer);
  const c7 = callsOf(q7);
  ok(c7.length === 2 && isSide(c7[0]) && !isSide(c7[1]) && arg(c7[1], "--resume") === S1 && !c7[1].args.includes("--fork-session") &&
    c7[1].t >= endOf(callOf(a6)), "erst nebenher (als Auftrag erkannt), dann vom Claude des Ordners",
    c7.map((c) => [c.t, isSide(c), arg(c, "--resume")]));
  ok(helperLog().includes(`${q7} wartet, ein Auftrag, bis der Claude von „ME“ frei ist`), "Protokoll: wartet als Auftrag");

  console.log("== Höchstens zwei zweite Claudes je Ordner (nebenher 2): die dritte Frage wartet");
  setMode({ mode: "ok", delayMs: 3000 });
  const a8 = await createAsk(notiz);
  ok(await claimed(notiz, a8), "Frage übernommen (der Claude des Ordners)");
  const q9 = await createAsk(todo), q10 = await createAsk(todo);
  ok(await waitFor(async () => (await statusOf(todo, q9)) === "claimed" && (await statusOf(todo, q10)) === "claimed", 8000, 50),
    "zwei Fragen nebenher, beide zum selben Dokument");
  const q11 = await createAsk(todo);
  await sleep(800);
  ok(await statusOf(todo, q11) === "open", "die dritte wartet offen am Server");
  for (const [d, id] of [[notiz, a8], [todo, q9], [todo, q10], [todo, q11]]) ok(await answered(d, id), "beantwortet");
  ok(helperLog().includes(`${q11} wartet, bis der Claude von „ME“ oder einer seiner zweiten Claudes frei ist`), "Protokoll: worauf sie wartet");
  ok([q9, q10].every((id) => isSide(callOf(id)) && arg(callOf(id), "--resume") === S1), "beide zweigen den Chat des Ordners ab");
  // Ohne ```frage: die Frage steht als handschriftlich im Chat
  const pend = readState().nebenher?.[lane] || [];
  ok(pend.length >= 2 && pend.some((e) => e.id === q9 && e.frage === null), "gemerkt, auch ohne gelesene Frage", pend);
  setMode({ mode: "ok" });
  const a12 = await createAsk(notiz);
  ok(await answered(notiz, a12), "die nächste Nachricht an den Claude des Ordners beantwortet");
  ok(promptOf(callOf(a12)).includes("Fragen beantwortet") && promptOf(callOf(a12)).includes("Frage: (handschriftlich)"),
    "sie bringt die Antworten nebenher mit", promptOf(callOf(a12)).slice(0, 500));

  console.log("== Einzelnes Dokument: Edit läuft, eine Frage zum selben Dokument nebenher");
  const h0 = await createAsk(heft);
  ok(await answered(heft, h0), "erste Frage beantwortet");
  const D = arg(callOf(h0), "--session-id");
  ok(D && callOf(h0).cwd === path.join(HOME, "chats", heft), "eigener Chat des Dokuments");
  const before = readState().docs[heft];
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 4000, textIf: [{ if: SIDE, text: "Im Heft nebenher.\n\n```frage\nWarum?\n```" }] });
  const h1 = await createAsk(heft, { mode: "write" });
  ok(await claimed(heft, h1), "Edit übernommen");
  const h2 = await createAsk(heft);
  const h2a = await answered(heft, h2, 15000);
  ok(h2a?.answer === "Im Heft nebenher." && await statusOf(heft, h1) === "claimed", "beantwortet, während das Edit noch läuft", h2a);
  const mid = readState();
  ok(mid.docs[heft].session === D && mid.docs[heft].chatBytes === before.chatBytes && mid.docs[heft].chatPages === before.chatPages,
    "was der Helfer über den Chat des Dokuments weiß, bleibt", [before, mid.docs[heft]]);
  const s2 = callOf(h2), m1 = callOf(h1);
  ok(s2?.cwd === path.join(HOME, "chats", heft) && arg(s2, "--resume") === D && s2.args.includes("--fork-session") &&
    s2.args.includes("--no-session-persistence"), "zweigt den Chat des Dokuments ab", s2?.args.filter((a) => a.length < 100));
  ok(arg(s2, "--tools") === arg(m1, "--tools") && arg(s2, "--allowedTools") === arg(m1, "--allowedTools") &&
    arg(s2, "--permission-mode") === "dontAsk", "dieselben Werkzeuge wie der Chat des Dokuments (nur lesen)",
    [arg(s2, "--tools"), arg(m1, "--tools")]);
  const p2 = promptOf(s2);
  ok(p2.includes("Der Chat zu diesem Dokument (bis hierher) arbeitet gerade noch an einer anderen Frage") &&
    p2.includes("Neue Frage zum selben Dokument"), "Nachricht: zweiter Claude, Fortsetzung des Chats", p2.slice(0, 600));
  ok(await answered(heft, h1), "Edit beantwortet");
  const after = readState();
  ok(after.docs[heft].session === D && after.nebenher?.[`dokument:${heft}`]?.[0]?.frage === "Warum?",
    "Chat des Dokuments bleibt, die Antwort nebenher ist gemerkt", [after.docs[heft].session, after.nebenher]);
  setMode({ mode: "ok" });
  const h3 = await createAsk(heft);
  ok(await answered(heft, h3), "nächste Frage beantwortet");
  const p3d = promptOf(callOf(h3));
  ok(arg(callOf(h3), "--resume") === D && p3d.startsWith("Inzwischen hat ein zweiter Claude") && p3d.includes("Frage: „Warum?“") &&
    !p3d.includes("NOTIZBUCH.md") && p3d.includes("Neue Frage zum selben Dokument"),
    "im Chat des Dokuments, mit der Antwort nebenher am Anfang", p3d.slice(0, 500));
  ok(!readState().nebenher?.[`dokument:${heft}`], "danach nicht mehr gemerkt");

  console.log("== Lässt sich der Chat nicht abzweigen: ein neuer Chat nur für diese Frage");
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 3000, noFork: true });
  const h4 = await createAsk(heft);
  ok(await claimed(heft, h4), "Frage übernommen (der Chat des Dokuments)");
  const h5 = await createAsk(heft);
  ok(await answered(heft, h5, 15000) && await statusOf(heft, h4) === "claimed", "trotzdem nebenher beantwortet");
  const c5s = callsOf(h5);
  ok(c5s.length === 2 && c5s[0].args.includes("--fork-session") && arg(c5s[1], "--session-id") && !c5s[1].args.includes("--resume") &&
    promptOf(c5s[1]).includes("den bisherigen Chat kennst du nicht") && promptOf(c5s[1]).includes("Dokument: „Heft“"),
    "erst abzweigen (scheitert), dann ein neuer Chat mit allem, was eine erste Frage bekommt", c5s.map((c) => c.args.filter((a) => a.length < 60)));
  const log5 = helperLog();
  ok(log5.includes(`${h5} Chat ließ sich nicht abzweigen, neuer Chat ohne Verlauf`) &&
    new RegExp(`${h5} beantwortet nach \\d+ s \\(\\d+ Zeichen\\), nebenher \\(ohne den Chat, neu begonnen\\)`).test(log5),
    "Protokoll: neuer Chat ohne Verlauf");
  ok(await answered(heft, h4) && readState().docs[heft].session === D, "der Chat des Dokuments bleibt");

  console.log("== nebenher 0: Fragen warten wie früher");
  await stopHelper();
  await startHelper({ nebenher: 0 });
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 3000 });
  const h6 = await createAsk(heft);
  ok(await claimed(heft, h6), "Frage übernommen");
  const h7 = await createAsk(heft);
  await sleep(800);
  ok(await statusOf(heft, h7) === "open", "die zweite Frage wartet");
  ok(await answered(heft, h6) && await answered(heft, h7), "beide beantwortet");
  ok(callsOf(h7).length === 1 && callOf(h7).t >= endOf(callOf(h6)) && arg(callOf(h7), "--resume") === D && !isSide(callOf(h7)),
    "danach, im Chat des Dokuments");
  ok(helperLog().includes(`${h7} wartet, bis der Claude dieses Dokuments mit der vorigen Frage fertig ist`), "Protokoll: wartet wie früher");

  console.log("== Claude Code ohne --fork-session: nebenher ein neuer Chat");
  await stopHelper();
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new", fork: false }));
  await startHelper();
  const h8 = await createAsk(heft);
  ok(await claimed(heft, h8), "Frage übernommen");
  const h9 = await createAsk(heft);
  ok(await answered(heft, h9, 15000) && await statusOf(heft, h8) === "claimed", "nebenher beantwortet");
  const c9 = callsOf(h9);
  ok(c9.length === 1 && arg(c9[0], "--session-id") && !c9[0].args.includes("--resume") && !c9[0].args.includes("--fork-session") &&
    !c9[0].args.includes("--no-session-persistence") && isSide(c9[0]), "neuer Chat, ohne die Schalter, die es nicht kennt",
    c9.map((c) => c.args.filter((a) => a.length < 60)));
  ok(await answered(heft, h8) && readState().docs[heft].session === D, "der Chat des Dokuments bleibt");
  await stopHelper();
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));

  if (!haveTex) {
    console.log(`== LaTeX-Projekt übersprungen (latexmk fehlt in ${texbin})`);
    return;
  }
  console.log("== LaTeX-Projekt: Edit läuft, eine Frage nebenher (kein git, kein Neusetzen, Quelle unberührt)");
  await startHelper();
  const zfile = path.join(PROJ, ".notizbuch", "main", "zustand.json");
  const z = await waitFor(() => { try { return JSON.parse(fs.readFileSync(zfile, "utf8")); } catch { return null; } }, 120000, 250);
  ok(z?.doc, "Projekt gesetzt", z);
  if (!z?.doc) return;
  const L = z.doc;
  // Die Bibliothek nennt das Dokument im Ordner des Projekts
  ok(await waitFor(async () => (await api("GET", "/api/library")).data.docs.some((d) => d.id === L && d.folder === FL), 20000),
    "Dokument im Ordner des Projekts");
  setMode({ mode: "ok" });
  const l0 = await createAsk(L);
  ok(await answered(L, l0, 60000), "erste Frage beantwortet");
  const P = arg(callOf(l0), "--session-id");
  ok(P && callOf(l0).cwd === fs.realpathSync(PROJ), "Chat des Projekts im Projektordner");
  const git = (...a) => execFileSync("git", ["-C", PROJ, ...a], { encoding: "utf8" }).trim();
  const commits = () => Number(git("rev-list", "--count", "HEAD"));
  // Fertig gesetzt und alles eingecheckt, bevor das Edit beginnt
  await waitFor(() => !git("status", "--porcelain").trim(), 30000, 250);
  const n0 = commits();
  const src0 = fs.readFileSync(path.join(PROJ, "main.tex"), "utf8");
  setMode({ mode: "ok", slowUnless: SIDE, slowMs: 5000, edit: [{ datei: "main.tex", alt: "Sentence 3 says", neu: "Sentence three says", unless: SIDE }],
    textIf: [{ if: SIDE, text: "LaTeX nebenher.\n\n```frage\nStimmt Satz 2?\n```" }] });
  // Edit und Frage gesprochen (Wunsch 19.12.): der Text steht in der Nachricht, das Bild zeigt die umkreiste Stelle
  const l1 = await createAsk(L, { mode: "write", gesprochen: "Mach aus Sentence 3 eine Zahl in Worten." });
  ok(await claimed(L, l1), "Edit übernommen (der Claude des Projekts)");
  const l2 = await createAsk(L, { gesprochen: "Stimmt der zweite Satz so?" });
  const l2a = await answered(L, l2, 20000);
  ok(l2a?.answer === "LaTeX nebenher." && await statusOf(L, l1) === "claimed", "Frage beantwortet, während das Edit läuft", l2a);
  ok(commits() === n0 && fs.readFileSync(path.join(PROJ, "main.tex"), "utf8") === src0, "nebenher: kein Commit, Quelle unberührt");
  const sl = callOf(l2), ml = callOf(l1);
  ok(sl?.cwd === fs.realpathSync(PROJ) && arg(sl, "--resume") === P && sl.args.includes("--fork-session") &&
    sl.args.includes("--no-session-persistence") && arg(sl, "--permission-mode") === "dontAsk",
    "zweigt den Chat des Projekts ab, im Projektordner, nur was vorab erlaubt ist", sl?.args.filter((a) => a.length < 100));
  const la = (arg(sl, "--allowedTools") || "").split(",");
  ok(la.includes("Read") && la.includes("Grep") && !la.includes("Edit") && !la.includes("Write") &&
    arg(sl, "--tools") === arg(ml, "--tools"), "nur lesen, dieselben Werkzeuge wie der Claude des Projekts", [la, arg(sl, "--tools"), arg(ml, "--tools")]);
  const lp = promptOf(sl);
  ok(lp.includes("Der Claude dieses Projekt-Ordners (dieser Chat bis hierher) arbeitet gerade noch") &&
    lp.includes("Nachricht aus dem Dokument") && /Unter der markierten Stelle liegt main\.tex|ließ sich keiner Quellzeile zuordnen/.test(lp),
    "Nachricht: zweiter Claude, dann die Nachricht wie sonst (Quellzeilen)", lp.slice(0, 800));
  ok(lp.includes("Seine Frage hat er gesprochen (das iPad hat es in Text umgewandelt; einzelne Wörter können falsch " +
    "gehört sein, deute sie aus dem Zusammenhang der Stelle): „Stimmt der zweite Satz so?“\n- ") &&
    /: die Stelle, die er dazu umkreist hat, pink umrandet \(oben steht noch einmal, was er gesagt hat; seine Handschrift/.test(lp) &&
    !/seine handgeschriebene Nachricht/.test(lp), "gesprochene Frage nebenher: ihr Text, dann die umkreiste Stelle", lp.slice(0, 900));
  const mp = promptOf(ml);
  ok(mp.includes("Seinen Auftrag hat er gesprochen (") && mp.includes("„Mach aus Sentence 3 eine Zahl in Worten.“") &&
    /: die Stelle, die er dazu umkreist hat, pink umrandet/.test(mp), "gesprochenes Edit: sein Auftrag als Text", mp.slice(0, 900));
  ok(await answered(L, l1, 90000), "Edit beantwortet");
  ok(await waitFor(() => commits() > n0, 30000, 250) && fs.readFileSync(path.join(PROJ, "main.tex"), "utf8").includes("Sentence three says"),
    "das Edit hat die Quelle geändert und eingecheckt");
  ok(!/Diesmal antwortest/.test(git("log", "-5", "--format=%s")), "kein Commit nebenher", git("log", "-5", "--format=%s"));
  ok(readState().nebenher?.[`projekt:${fs.realpathSync(PROJ)}`]?.[0]?.frage === "Stimmt Satz 2?", "gemerkt für den Chat des Projekts");
  setMode({ mode: "ok" });
  const l3 = await createAsk(L);
  ok(await answered(L, l3, 60000), "nächste Nachricht beantwortet");
  const l3p = promptOf(callOf(l3));
  ok(arg(callOf(l3), "--resume") === P && l3p.startsWith("Inzwischen hat ein zweiter Claude") && l3p.includes("Frage: „Stimmt Satz 2?“") &&
    !l3p.includes("NOTIZBUCH.md") && l3p.includes("Nachricht aus dem Dokument"), "bringt die Antwort nebenher mit", l3p.slice(0, 500));
  ok(/: seine handgeschriebene Nachricht\n/.test(l3p) && !/gesprochen/.test(l3p), "ohne gesprochenen Text wie bisher", l3p.slice(0, 900));
  ok(!readState().nebenher?.[`projekt:${fs.realpathSync(PROJ)}`], "danach nicht mehr gemerkt");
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
    console.log(helperLog().slice(-6000));
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

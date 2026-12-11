// Themenordner (Ordner am Mac mit notizbuch.json {"ordner": "me", "art": "fragen"}): alle Fragen aus Dokumenten im
// Notizbuch-Ordner „me“ gehen an einen fortlaufenden Claude im Themenordner, der die übrigen Dokumente des Ordners
// (etwa die Todo-Liste) zum Nachlesen bekommt. Gegen einen lokalen Server wie helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/themen-test.mjs
import { spawn } from "node:child_process";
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
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-themen-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const ME = path.join(ROOT, "ME");
// Je Lauf ein eigener Ordnername: Der lokale Server behält Dokumente früherer Läufe
const F = "me" + Math.random().toString(36).slice(2, 8);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 800) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const asks = () => calls().filter((c) => c.args && c.args.includes("-p"));
const arg = (c, f) => { const i = c.args.indexOf(f); return i >= 0 ? c.args[i + 1] : undefined; };
// Das PDF-Werkzeug eines Aufrufs (Argumente des Servers aus --mcp-config)
const pdfArgs = (c) => { try { return JSON.parse(arg(c, "--mcp-config")).mcpServers.pdf.args; } catch { return []; } };
const pdfOpt = (c, f) => { const a = pdfArgs(c); return a.includes(f) ? a[a.indexOf(f) + 1] : undefined; };
const pdfOpts = (c, f) => { const a = pdfArgs(c); return a.flatMap((x, i) => (x === f ? [a[i + 1]] : [])); };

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
// mode: ein Auftrag ("write" …) statt einer Frage. Fragen beantwortet ein zweiter Claude nebenher, wenn der Claude des
// Ordners beschäftigt ist (nebenher-test.mjs); Aufträge warten auf ihn
async function createAsk(doc, page = 0, effort = "quick", mode = null) {
  const id = uuid();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor: { page, x: 10, y: 20, w: 100, h: 30 }, pv: 0, effort, created: Date.now() / 1000, from: "iPad", ...(mode ? { mode } : {}) }));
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
const answered = (doc, id) => waitFor(async () => {
  const a = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((x) => x.id === id);
  return a && a.status === "answered" ? a : null;
}, 20000);
const stroke = (y) => {
  const p = [];
  for (let i = 0; i < 12; i++) p.push([100 + i * 10, y + (i % 3), 0.01 * i, 2, 2, 1, 1, 0, 0, 1]);
  return { ink: "com.apple.ink.pen", c: [0, 0, 0, 1], p };
};

let helper = null;
async function main() {
  fs.mkdirSync(FAKE, { recursive: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.mkdirSync(ME, { recursive: true });
  fs.writeFileSync(path.join(ME, "notizbuch.json"), JSON.stringify({ ordner: F, art: "fragen" }));
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    // iCloud-Pfade im Test-Ordner: am Mac sonst die echten iCloud-Projekte und iCloud Drive (RC-Runde 6.12.)
    pollSeconds: 300, latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });

  const now = Date.now() / 1000;
  const put = (id, meta) => api("PUT", `/api/library/${id}`, { json: { id, created: now, modified: now, ...meta } });
  const sammeln = uuid(), todo = uuid(), lese = uuid(), fremd = uuid(), weg = uuid();
  await put(sammeln, { title: "Sammeln & Erledigen", kind: "notebook", pageCount: 2, folder: F });
  await put(todo, { title: "Todo", kind: "notebook", pageCount: 3, folder: "M" + F.slice(1) + " ", modified: now + 5 });
  await put(lese, { title: "Lesestoff", kind: "pdf", pageCount: 1, pdfVersion: 3, folder: F });
  await api("PUT", `/api/pdf/${lese}`, { body: new TextEncoder().encode("%PDF-1.4\n" + "x".repeat(3000)), headers: { "content-type": "application/pdf" } });
  await put(fremd, { title: "Analysis", kind: "notebook", pageCount: 1, folder: "Mathe" });
  await put(weg, { title: "Alt", kind: "notebook", pageCount: 1, folder: F, deleted: true });
  // Todo: Striche auf Seite 1 und 3 (Seiten untereinander, je A4-Höhe + 6)
  const A4H = 768 * 297 / 210;
  for (const [i, y] of [[0, 120], [1, 2 * (A4H + 6) + 200]]) {
    const w = stroke(y);
    await api("POST", `/api/doc/${todo}/sync`, { json: { since: 0, add: [{ id: `T${i}-${uuid()}`, data: JSON.stringify(w) }], remove: [] } });
  }

  // Ein Projekt-Ordner ohne "art" (wie ein LaTeX-Projekt, etwa SKR), sein Chat stammt noch aus dem LaTeX-Modus
  const SKR = path.join(ROOT, "SKR"), FS = "skr" + F.slice(2);
  fs.mkdirSync(SKR, { recursive: true });
  fs.writeFileSync(path.join(SKR, "notizbuch.json"), JSON.stringify({ ordner: FS }));
  const altChat = crypto.randomUUID();
  fs.mkdirSync(path.join(FAKE, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(FAKE, "sessions", altChat), "");
  fs.writeFileSync(path.join(HOME, "state.json"), JSON.stringify({ docs: {}, latex: { [fs.realpathSync(SKR)]: { session: altChat } } }));
  const skizze = uuid();
  await put(skizze, { title: "Skizze", kind: "notebook", pageCount: 1, folder: FS });

  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  await waitFor(() => fs.existsSync(path.join(HOME, "helfer.log")) && fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").includes("verbunden"), 10000);

  console.log("== Frage in „Sammeln & Erledigen“ (Ordner me): Themen-Claude im Ordner ME, mit den übrigen Dokumenten");
  const a1 = await createAsk(sammeln);
  ok(await answered(sammeln, a1), "beantwortet");
  const c1 = asks().at(-1);
  ok(c1 && c1.cwd === fs.realpathSync(ME), "läuft im Themenordner", c1?.cwd);
  const qdir = path.join(HOME, "chats", sammeln);
  ok(c1 && arg(c1, "--add-dir") === qdir, "Chat-Ordner der Frage dazu (--add-dir)", c1?.args);
  ok(c1 && arg(c1, "--session-id") && !c1.args.includes("--resume"), "neuer Chat");
  ok(c1 && /Edit/.test(arg(c1, "--tools")) && arg(c1, "--permission-mode") === "acceptEdits", "darf im Ordner schreiben");
  ok(c1 && /CLAUDE\.md/.test(arg(c1, "--append-system-prompt")) && /NOTIZBUCH\.md/.test(arg(c1, "--append-system-prompt")) &&
    /Todo-Liste/.test(arg(c1, "--append-system-prompt")), "Systemprompt: Gedächtnis, Protokoll, Todo-Liste");
  const p1 = arg(c1, "-p") || "";
  ok(p1.includes(`liegen in ${qdir}`), "nennt den Ordner der Dateien", p1.slice(0, 300));
  ok(/„Todo“ \(Notizbuch\): fragen\/[^/]+\/ordner\/1\/weitere\/seite-<Nummer>\.pdf für die Seiten 1 und 3/.test(p1), "Todo mit Seiten 1 und 3, als Erstes (zuletzt geändert)", p1);
  ok(/„Lesestoff“ \(PDF\): fragen\/[^/]+\/ordner\/2\/dokument\.pdf/.test(p1), "Lesestoff mit PDF", p1);
  const rest1 = p1.slice(p1.indexOf("übrigen Dokumente"));
  ok(p1.includes("übrigen Dokumente") && !rest1.includes("Analysis") && !rest1.includes("„Alt“") && !rest1.includes("Sammeln"),
    "nur der Ordner, ohne gelöschte, ohne das eigene", rest1);
  const od = path.join(qdir, "fragen", a1, "ordner");
  ok(fs.existsSync(path.join(od, "1", "weitere", "seite-1.pdf")) && fs.existsSync(path.join(od, "1", "weitere", "seite-3.pdf")) &&
    !fs.existsSync(path.join(od, "1", "weitere", "seite-2.pdf")), "Todo-Seiten gezeichnet (nur beschriebene)");
  ok(fs.existsSync(path.join(od, "2", "dokument.pdf")), "PDF des Lesestoffs liegt da");
  const session = arg(c1, "--session-id");
  const pdir1 = pdfOpt(c1, "--ordner") || "";
  ok(c1 && /,mcp__pdf__laden,mcp__pdf__seiten,mcp__pdf__text$/.test(arg(c1, "--allowedTools")) && /WebSearch/.test(arg(c1, "--tools")) &&
    path.dirname(pdir1) === path.join(HOME, "pdf", "ordner") && /^ME-[0-9a-f]{8}$/.test(path.basename(pdir1)) && fs.existsSync(pdir1) &&
    pdfOpts(c1, "--lesen").length === 2 && fs.realpathSync(pdfOpts(c1, "--lesen")[0]) === fs.realpathSync(ME) && pdfOpts(c1, "--lesen")[1] === qdir &&
    pdfArgs(c1).includes("--laden") && c1.args.filter((x) => x === "--add-dir").length === 2 && c1.args[c1.args.lastIndexOf("--add-dir") + 1] === pdir1 &&
    arg(c1, "--output-format") === "stream-json" && c1.args.includes("--strict-mcp-config") && /mcp__pdf__laden/.test(arg(c1, "--append-system-prompt")),
    "PDF-Werkzeug: PDFs im Ordner des Themas beim Helfer (Read darf dort lesen), liest im Themenordner und im Chat-Ordner, lädt aus dem Netz", c1?.args.filter((a) => a.length < 2000));

  console.log("== Frage in der Todo-Liste: derselbe Chat");
  const a2 = await createAsk(todo, 2);
  ok(await answered(todo, a2), "beantwortet");
  const c2 = asks().at(-1);
  ok(c2 && arg(c2, "--resume") === session && c2.cwd === fs.realpathSync(ME), "derselbe Chat im Themenordner", c2?.args);
  ok(/„Sammeln & Erledigen“ \(Notizbuch\): nichts geschrieben/.test(arg(c2, "-p")), "jetzt ist Sammeln & Erledigen ein übriges Dokument", arg(c2, "-p"));

  console.log("== Frage in einem anderen Ordner: wie bisher");
  const a3 = await createAsk(fremd);
  ok(await answered(fremd, a3), "beantwortet");
  const c3 = asks().at(-1);
  ok(c3 && c3.cwd === path.join(HOME, "chats", fremd) && !c3.args.includes("--add-dir"), "eigener Chat im Chat-Ordner", c3?.cwd);
  ok(!/übrigen Dokumente/.test(arg(c3, "-p")), "ohne die übrigen Dokumente");

  console.log("== Frage aus einem Projekt-Ordner ohne art: derselbe Projekt-Claude, alter LaTeX-Chat geht weiter");
  const a4 = await createAsk(skizze);
  ok(await answered(skizze, a4), "beantwortet");
  const c4 = asks().at(-1);
  ok(c4 && c4.cwd === fs.realpathSync(SKR), "läuft im Projekt-Ordner", c4?.cwd);
  ok(c4 && asks().some((c) => c.cwd === fs.realpathSync(SKR) && arg(c, "--resume") === altChat), "setzt den Chat aus dem LaTeX-Modus fort", c4?.args.filter((a) => a.length < 80));
  const pdir4 = pdfOpt(c4, "--ordner") || "";
  ok(c4 && /,mcp__pdf__laden,mcp__pdf__seiten,mcp__pdf__text$/.test(arg(c4, "--allowedTools")) && path.dirname(pdir4) === path.join(HOME, "pdf", "ordner") &&
    /^SKR-[0-9a-f]{8}$/.test(path.basename(pdir4)) && fs.realpathSync(pdfOpts(c4, "--lesen")[0]) === fs.realpathSync(SKR) &&
    c4.args[c4.args.lastIndexOf("--add-dir") + 1] === pdir4 && /mcp__pdf__seiten/.test(arg(c4, "--append-system-prompt")),
    "PDF-Werkzeug auch für den Projekt-Claude, mit eigenem PDF-Ordner", c4?.args.filter((a) => a.length < 2000));

  console.log("== LaTeX-Modus lässt den Themenordner in Ruhe");
  ok(!fs.existsSync(path.join(ME, ".notizbuch")) && !fs.existsSync(path.join(ME, ".git")), "kein .notizbuch, kein git");

  // Mathias' Wunsch 7.12.: Claudes verschiedener Ordner arbeiten gleichzeitig; im selben Projekt-Ordner (ein Claude, ein
  // Chat) bleibt es für Aufträge der Reihe nach, auch über Dokumente hinweg (Fragen beantwortet seit 10.12. ein zweiter
  // Claude nebenher, siehe nebenher-test.mjs)
  console.log("== Mehrere Claudes gleichzeitig: verschiedene Ordner nebeneinander, derselbe Ordner der Reihe nach (Auftrag)");
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok", delayMs: 3000 }));
  const from = calls().length;
  const status = async (doc, id) => (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((x) => x.id === id)?.status;
  const b1 = await createAsk(sammeln);
  ok(await waitFor(async () => (await status(sammeln, b1)) === "claimed", 5000, 50), "Frage in me übernommen");
  const b2 = await createAsk(todo, 1, "quick", "write"), b3 = await createAsk(skizze), b4 = await createAsk(fremd);
  await sleep(1000);
  ok(await status(todo, b2) === "open" && await status(skizze, b3) === "claimed" && await status(fremd, b4) === "claimed",
    "inzwischen: SKR und das Dokument in Mathe arbeiten, der Auftrag in me wartet offen am Server");
  for (const [d, id] of [[sammeln, b1], [todo, b2], [skizze, b3], [fremd, b4]]) ok(await answered(d, id), "beantwortet");
  const runs = calls().slice(from).filter((c) => c.args && c.args.includes("-p"));
  const endOf = (c) => calls().find((x) => x.ended === c?.pid)?.t;
  const me = runs.filter((c) => c.cwd === fs.realpathSync(ME)), skr = runs.find((c) => c.cwd === fs.realpathSync(SKR));
  const mathe = runs.find((c) => c.cwd === path.join(HOME, "chats", fremd));
  ok(me.length === 2 && skr && mathe && skr.t < endOf(me[0]) && mathe.t < endOf(me[0]),
    "SKR und Mathe begannen, während der Claude von me noch arbeitete", { me: me.map((c) => [c.t, endOf(c)]), skr: skr?.t, mathe: mathe?.t });
  ok(me.length === 2 && me[1].t >= endOf(me[0]) && arg(me[1], "--resume") && arg(me[1], "--resume") === arg(me[0], "--resume"),
    "der Auftrag aus der Todo-Liste erst danach, im selben Chat", me.map((c) => [c.t, endOf(c), arg(c, "--resume")]));
  const log = fs.readFileSync(path.join(HOME, "helfer.log"), "utf8");
  ok(log.includes(`${b2} wartet, bis der Claude von „ME“ mit der vorigen Frage fertig ist`), "im Protokoll: worauf sie wartet");

  // Ein Auftrag und eine Frage zum selben Dokument nie gleichzeitig, auch wenn sie verschiedene Wege nehmen: Das Dokument
  // wandert aus dem Ordner me nach Mathe, während der Claude von me noch an seiner ersten Frage arbeitet
  console.log("== Dasselbe Dokument nie gleichzeitig (Auftrag), auch wenn es inzwischen in einem anderen Ordner liegt");
  const wandert = uuid(), neu = uuid();
  await put(wandert, { title: "Wandert", kind: "notebook", pageCount: 1, folder: F });
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok", slowIf: wandert, slowMs: 5000 }));
  const from2 = calls().length;
  const w1 = await createAsk(wandert);
  ok(await waitFor(async () => (await status(wandert, w1)) === "claimed", 5000, 50), "erste Frage übernommen (Claude von me)");
  await put(wandert, { title: "Wandert", kind: "notebook", pageCount: 1, folder: "Mathe", modified: now + 60 });
  // Ein neues Dokument holt die Bibliothek frisch (sonst gälte noch 30 s der alte Ordner)
  await put(neu, { title: "Neu", kind: "notebook", pageCount: 1, folder: "Mathe" });
  const n1 = await createAsk(neu);
  ok(await answered(neu, n1), "Frage im neuen Dokument beantwortet, ohne zu warten");
  const w2 = await createAsk(wandert, 0, "quick", "write");
  await sleep(800);
  ok(await status(wandert, w2) === "open", "der Auftrag zum gewanderten Dokument wartet");
  ok(await answered(wandert, w1) && await answered(wandert, w2), "beide beantwortet");
  const runs2 = calls().slice(from2).filter((c) => c.args && c.args.includes("-p"));
  const first = runs2.find((c) => c.cwd === fs.realpathSync(ME)), second = runs2.find((c) => c.cwd === path.join(HOME, "chats", wandert));
  ok(first && second && second.t >= endOf(first), "die zweite erst nach der ersten, jetzt im eigenen Chat des Dokuments",
    { first: [first?.t, endOf(first)], second: second?.t, cwds: runs2.map((c) => c.cwd) });
  ok(fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").includes(`${w2} wartet, bis die vorige Frage zu diesem Dokument fertig ist`),
    "im Protokoll: wartet aufs Dokument");
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  helper?.kill();
  await sleep(300);
  if (failures) {
    console.log("--- helfer.log ---");
    try { console.log(fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").slice(-4000)); } catch {}
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

// „Undo Edit“ (Wunsch 18.12.), ganzer Ablauf mit dem Helfer: Ein LaTeX-Dokument wird gesetzt, Edit-Aufträge ändern die
// Quelle (fake-claude) und räumen seine Striche weg; Rückgängig nimmt die Änderung zurück, setzt neu und holt die Striche
// wieder. Geprüft: genau zurück (Quelle wie vorher, Striche an ihrer alten Stelle), der Claude des Projekts erfährt es,
// Konflikt (dieselbe Stelle später geändert: nichts zurück, alte Antwort bleibt), spätere Änderung anderswo (bleibt, die
// Striche rücken mit ihren Zeilen), ein Auftrag von vor dem Update (ohne Vermerk im Commit, Striche aus geloescht/), und
// ein Dokument, das nicht aus LaTeX kommt.
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/undo-helper-test.mjs [texbin]
// Braucht latexmk, pdflatex, pdftotext und einen lokalen Server (wie helper-test.mjs), nie den echten. Kein anderer Helfer
// darf am selben Server laufen.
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
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-undo-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Undo Probe");
const F = "ud" + Math.random().toString(36).slice(2, 7);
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
const git = (...args) => execFileSync("git", ["-C", PROJ, "-c", "user.name=Test", "-c", "user.email=t@localhost", ...args], { encoding: "utf8" });
const tex = () => fs.readFileSync(path.join(PROJ, "main.tex"), "utf8");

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
  "",
  "A third paragraph closes the page with a last sentence about duality.",
  "\\end{document}",
  "",
].join("\n");

let helper = null;
const dd = path.join(PROJ, ".notizbuch", "main");
const zustand = () => { try { return JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")); } catch { return null; } };
/// Neu gesetzt seit `z` (anderer Seitenstand)
const rebuilt = (z, ms = 120000) => waitFor(() => { const x = zustand(); return x && x.version !== z.version && x; }, ms);

async function postAsk(doc, anchor, mode, answer, edit = null) {
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "text", text: answer, ...(edit ? { edit } : {}) }));
  const meta = (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc);
  const id = crypto.randomUUID().toUpperCase();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor, pv: Number(meta?.pagesVersion) || 0, effort: "quick", created: Date.now() / 1000,
    from: "iPad", ...(mode ? { mode } : {}) }));
  const png = new Uint8Array(1000); png.set([0x89, 0x50, 0x4e, 0x47]);
  const jpg = new Uint8Array(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
  f.append("question", new Blob([png], { type: "image/png" }), "question.png");
  f.append("page", new Blob([jpg], { type: "image/jpeg" }), "page.jpg");
  const put = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  ok(put.status === 200, `${mode || "ask"}: gestellt`, put);
  const a = await waitFor(async () => {
    const x = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((q) => q.id === id);
    return x && x.status === "answered" && x;
  }, 120000);
  ok(a, `${mode || "ask"}: beantwortet`, a);
  const call = calls().filter((c) => c.args?.includes("-p")).at(-1);
  const opt = (k) => { const i = call?.args.indexOf(k) ?? -1; return i >= 0 ? call.args[i + 1] : ""; };
  return { id, a, prompt: opt("-p") };
}

/// Rückgängig verlangen und warten, bis es fertig ist (undone oder undoError)
async function undo(doc, id) {
  const r = await api("POST", `/api/doc/${doc}/asks/${id}/undo`);
  ok(r.status === 200 && r.data.asks.find((q) => q.id === id)?.undo === "pending", "Rückgängig verlangt", r.data);
  return waitFor(async () => {
    const x = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((q) => q.id === id);
    return x && x.status === "answered" && !x.undo && x;
  }, 120000);
}

async function strokesOf(doc) {
  const out = new Map();
  let since = 0;
  for (let g = 0; g < 50; g++) {
    const r = (await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`)).data;
    for (const ch of r.changes || []) { if (ch.data) out.set(ch.id, JSON.parse(ch.data)); else out.delete(ch.id); }
    since = r.last;
    if (!r.more) break;
  }
  return out;
}

/// Wörter der Seite (pdftotext -bbox) im PDF, das der Server hat
async function words(doc, page = 0) {
  const pdf = Buffer.from((await api("GET", `/api/pdf/${doc}`)).data);
  const file = path.join(TMP, "server.pdf");
  fs.writeFileSync(file, pdf);
  const html = execFileSync("pdftotext", ["-bbox", "-f", String(page + 1), "-l", String(page + 1), file, "-"], { encoding: "utf8" });
  return [...html.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
    .map((m) => ({ x0: Number(m[1]), y0: Number(m[2]), x1: Number(m[3]), y1: Number(m[4]), t: m[5] }));
}

/// Ein Strich wie aus der App (10 Werte je Punkt), Punkte im Dokument
function pen(points, w = 2) {
  return { c: [0.02, 0.27, 0.56, 1], ink: "com.apple.ink.pen",
    p: points.map(([x, y], i) => [+x.toFixed(2), +y.toFixed(2), i * 0.01, w, w, 1, 0.5, 0.8, 1.2, 0.5]) };
}

/// Strich durch die Wörter a…b einer gedruckten Zeile, eine Notiz rechts daneben; beide hochgeladen. Ergebnis: Striche,
/// IDs und die Stelle des Auftrags (Rechteck um beide)
async function strikeAndNote(doc, z, a, b) {
  const frame = pageFrames(z.pages)[0], sc = frame.scale;
  const y = (a.y0 + a.y1) / 2 + 1;
  const strike = pen(Array.from({ length: 12 }, (_, i) => [(a.x0 + 1 + (b.x1 - a.x0 - 2) * i / 11) * sc, frame.top + y * sc]));
  const note = pen(Array.from({ length: 30 }, (_, i) => [530 * sc + i * 1.2, frame.top + (y - 5) * sc + 4 * Math.sin(i * 0.8)]));
  const ids = [strokeID(strike), strokeID(note)];
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [strike, note].map((s, i) => ({ id: ids[i], data: JSON.stringify(s) })), remove: [] } });
  const xs = [...strike.p, ...note.p].map((q) => q[0]), ys = [...strike.p, ...note.p].map((q) => q[1] - frame.top);
  const anchor = { page: 0, x: Math.min(...xs) - 3, y: Math.min(...ys) - 3, w: Math.max(...xs) - Math.min(...xs) + 6,
    h: Math.max(...ys) - Math.min(...ys) + 6 };
  return { strike, note, ids, anchor };
}

async function main() {
  for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: F }));
  fs.writeFileSync(path.join(PROJ, "main.tex"), TEX);
  fs.writeFileSync(path.join(PROJ, "AUFTRAEGE.md"), "# Aufträge\n\n- 17.12. main: erster Auftrag\n");
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  fs.writeFileSync(path.join(FAKE, "stelle.json"), JSON.stringify({ fail: true }));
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
  let z = await waitFor(zustand, 120000);
  ok(z && z.doc && z.pages?.length >= 1, "main.tex gesetzt", z);
  if (!z) return;
  const doc = z.doc;
  let W = await words(doc);
  const w = (list, t, after = null) => list.find((x) => x.t === t && (!after || x.x0 > after.x0 && Math.abs(x.y0 - after.y0) < 2));

  console.log("== Edit 1: „the limit exists and equals“ weg; eine Notiz weiter unten bleibt stehen");
  const hence = w(W, "Hence"), the = w(W, "the", hence), exists = w(W, "exists", hence);
  const s1 = await strikeAndNote(doc, z, the, exists);
  const third = w(W, "third");
  const frame0 = pageFrames(z.pages)[0];
  const far = pen(Array.from({ length: 10 }, (_, i) => [(third.x0 + i * 3) * frame0.scale, frame0.top + (third.y1 + 3) * frame0.scale]));
  const farId = strokeID(far);
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: [{ id: farId, data: JSON.stringify(far) }], remove: [] } });
  const answer1 = "Deleted „the limit exists and equals“; now: „Hence the value of the dual problem“.";
  const e1 = await postAsk(doc, s1.anchor, "write", answer1,
    [{ datei: "main.tex", alt: "Hence the limit exists and equals the value", neu: "Hence the value" }]);
  const z1 = await rebuilt(z);
  ok(z1 && tex().includes("Hence the value of the dual"), "Quelle geändert und neu gesetzt", tex());
  let st = await strokesOf(doc);
  ok(!st.has(s1.ids[0]) && !st.has(s1.ids[1]), "Strich und Notiz des Auftrags weggeräumt", [...st.keys()]);
  const msg1 = git("log", "-n", "1", "--format=%B");
  ok(msg1.includes(`Notizbuch-Auftrag: ${e1.id}`) && /Notizbuch-Vorher: [0-9a-f]{40}/.test(msg1), "Commit mit Vermerk (Auftrag, Stand davor)", msg1);
  const kept = path.join(dd, "auftraege", e1.id);
  ok(fs.existsSync(path.join(kept, "striche.json")) && JSON.parse(fs.readFileSync(path.join(kept, "striche.json"), "utf8")).length === 2 &&
    fs.existsSync(path.join(kept, "stand", "seiten.json")), "Striche samt Stand aufgehoben (auftraege/<id>)",
    fs.existsSync(kept) ? fs.readdirSync(kept) : null);

  console.log("== Rückgängig 1: Quelle genau wie vorher, Striche wieder da");
  let a = await undo(doc, e1.id);
  ok(a && typeof a.undone === "number" && /^↶ \*\*Undone\.\*\*/.test(a.answer) && a.answer.includes(answer1) &&
    /Your 2 strokes are back/.test(a.answer), "Sprechblase: Undone, 2 Striche zurück, alte Antwort darunter", a);
  ok(tex() === TEX, "main.tex wieder genau wie vor dem Auftrag", tex());
  st = await strokesOf(doc);
  ok(st.has(s1.ids[0]) && st.has(s1.ids[1]), "Strich und Notiz wieder da, an derselben Stelle (gleiche IDs)", [...st.keys()]);
  const farNow = [...st.values()].find((s) => s.p.length === far.p.length && Math.abs(s.p[0][0] - far.p[0][0]) < 0.01);
  ok(farNow && Math.abs(farNow.p[0][1] - far.p[0][1]) < 1, "die Notiz weiter unten steht wieder, wo sie war",
    farNow && [farNow.p[0][1], far.p[0][1]]);
  const msgU = git("log", "-n", "1", "--format=%B");
  ok(msgU.startsWith("Rückgängig vom iPad (main): Deleted") && msgU.includes(`Notizbuch-Rueckgaengig: ${e1.id}`),
    "eigener Commit fürs Rückgängig", msgU);
  ok(/rückgängig gemacht \(„Undo Edit“ in der App\), der Auftrag „Deleted/.test(fs.readFileSync(path.join(PROJ, "AUFTRAEGE.md"), "utf8")),
    "Zeile in AUFTRAEGE.md");
  ok(/rückgängig gemacht nach \d+ s: git [0-9a-f]{7} zurück in main\.tex.*2 Striche zurückgeholt/.test(helferLog()), "Protokoll des Helfers");
  z = zustand();

  console.log("== Edit 2: Der Claude des Projekts erfährt vom Rückgängig; Konflikt");
  W = await words(doc);
  const which = w(W, "which"), expl = w(W, "explicitly", which);
  const s2 = await strikeAndNote(doc, z, expl, expl);
  const answer2 = "Deleted „explicitly“.";
  const e2 = await postAsk(doc, s2.anchor, "write", answer2,
    [{ datei: "main.tex", alt: "which we compute explicitly in", neu: "which we compute in" }]);
  ok(/mit „Undo Edit“ in der App zurückgenommen/.test(e2.prompt) && e2.prompt.includes("Deleted „the limit exists and equals“"),
    "nächste Nachricht an den Claude des Projekts nennt das Rückgängig", e2.prompt.slice(0, 1500));
  const z2 = await rebuilt(z);
  ok(z2 && tex().includes("which we compute in the next"), "Edit 2 umgesetzt");
  // Dieselbe Stelle danach von Hand geändert (etwa in einem anderen Thread)
  fs.writeFileSync(path.join(PROJ, "main.tex"), tex().replace("which we compute in the next", "which we compute carefully in the next"));
  const z2b = await rebuilt(z2);
  ok(z2b, "die Änderung von Hand ist gesetzt");
  a = await undo(doc, e2.id);
  ok(a && a.answer === answer2 && /Later changes touched the same lines \(main\.tex\)/.test(a.undoError || "") && !a.undone,
    "Konflikt: alte Antwort bleibt, Grund in undoError", a);
  ok(tex().includes("which we compute carefully in the next"), "Quelle unverändert (nichts halb zurückgenommen)");
  st = await strokesOf(doc);
  ok(!st.has(s2.ids[0]), "Striche nicht zurückgeholt");
  z = zustand();

  console.log("== Edit 3: später anderswo geändert; die Striche rücken mit ihren Zeilen");
  W = await words(doc);
  const some = w(W, "some"), words3 = w(W, "words", some);
  const s3 = await strikeAndNote(doc, z, some, words3);
  const answer3 = "Deleted „some more words“.";
  const e3 = await postAsk(doc, s3.anchor, "write", answer3,
    [{ datei: "main.tex", alt: "with some more words to fill", neu: "with words to fill" }]);
  const z3 = await rebuilt(z);
  ok(z3 && tex().includes("with words to fill"), "Edit 3 umgesetzt");
  // Oben ein neuer Absatz von Hand: Alles darunter rückt hinunter
  fs.writeFileSync(path.join(PROJ, "main.tex"), tex().replace("\\section{Introduction}\n",
    "\\section{Introduction}\nAn inserted paragraph that pushes everything below it further down the page, long enough to " +
    "take up at least two printed lines of text in this test document.\n\n"));
  const z3b = await rebuilt(z3);
  ok(z3b, "der neue Absatz ist gesetzt");
  a = await undo(doc, e3.id);
  ok(a && typeof a.undone === "number" && /Your 2 strokes are back/.test(a.answer), "Rückgängig 3 gelungen", a);
  const t3 = tex();
  ok(t3.includes("with some more words to fill") && t3.includes("An inserted paragraph") && t3.includes("which we compute carefully"), "Edit 3 zurück, die späteren Änderungen bleiben", t3);
  const z3c = zustand();
  W = await words(doc);
  const some2 = w(W, "some"), frame3 = pageFrames(z3c.pages)[0];
  st = await strokesOf(doc);
  const back = [...st.values()].find((s) => s.p.length === 12 && Math.abs(s.p[0][0] - s3.strike.p[0][0]) < 0.01);
  const lineY = some2 && frame3.top + ((some2.y0 + some2.y1) / 2 + 1) * frame3.scale;
  ok(back && some2 && back.p[0][1] - s3.strike.p[0][1] > 8 && Math.abs(back.p[0][1] - lineY) < 4,
    "der Strich liegt wieder auf „some more words“, mit der Zeile hinuntergerückt",
    back && { jetzt: back.p[0][1], vorher: s3.strike.p[0][1], zeile: lineY });
  z = z3c;

  console.log("== Edit 4: ein Auftrag von vor dem Update (Commit ohne Vermerk, Striche nur in geloescht/)");
  W = await words(doc);
  const withW = w(W, "with", w(W, "problems")), constraints = w(W, "constraints.", withW);
  const s4 = await strikeAndNote(doc, z, withW, constraints);
  const answer4 = "Deleted „with martingale constraints“.";
  const e4 = await postAsk(doc, s4.anchor, "write", answer4,
    [{ datei: "main.tex", alt: "problems with martingale constraints.", neu: "problems." }]);
  const z4 = await rebuilt(z);
  ok(z4 && tex().includes("transport problems.\n"), "Edit 4 umgesetzt");
  const msg4 = git("log", "-n", "1", "--format=%B");
  ok(msg4.includes(`Notizbuch-Auftrag: ${e4.id}`), "der letzte Commit ist der von Edit 4", msg4);
  git("commit", "-q", "--amend", "-m", `Auftrag vom iPad (main): ${answer4}`);
  fs.rmSync(path.join(dd, "auftraege", e4.id), { recursive: true, force: true });
  a = await undo(doc, e4.id);
  // 4 Striche: die zwei des Auftrags und die zwei von Edit 1 auf derselben gedruckten Zeile (beim Edit als Korrekturen an
  // einer umgeschriebenen Stelle mit weggeräumt, dropChanged)
  ok(a && typeof a.undone === "number" && /Your 4 strokes are back/.test(a.answer), "älterer Auftrag: zurückgenommen, Striche aus geloescht/", a);
  ok(tex().includes("problems with martingale constraints."), "Quelle zurück");
  st = await strokesOf(doc);
  // Die von Edit 1 rückten mit dem neuen Absatz hinunter (neue IDs): an ihrer Lage erkennen
  const s1Back = [...st.values()].some((s) => s.p.length === 12 && Math.abs(s.p[0][0] - s1.strike.p[0][0]) < 0.01);
  ok(st.has(s4.ids[0]) && st.has(s4.ids[1]) && s1Back, "Striche an ihrer alten Stelle, auch die auf derselben Zeile");
  ok(/älterer Auftrag \(an seiner Antwort gefunden\)/.test(helferLog()), "Protokoll: älterer Auftrag");

  console.log("== Ein Dokument, das nicht aus LaTeX kommt");
  const plain = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
  await api("PUT", `/api/library/${plain}`, { json: { id: plain, title: "Heft", kind: "notebook", created: now, modified: now, pageCount: 1, pagesVersion: 0 } });
  const e5 = await postAsk(plain, { page: 0, x: 100, y: 100, w: 100, h: 40 }, "write", "Wrote a note.");
  a = await undo(plain, e5.id);
  ok(a && /Only edits in LaTeX documents/.test(a.undoError || "") && a.answer.startsWith("Wrote a note.") && !a.undone,
    "geht nicht, mit Grund; Antwort bleibt", a);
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

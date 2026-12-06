// Listen (listen.mjs, schrift.mjs): erst die reinen Teile, dann mit lokalem Server, Helfer und fake-claude:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/listen-test.mjs
// Ohne BASE nur die reinen Teile.
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as L from "../listen.mjs";
import { lineStrokes, loadFont, strikeStroke, textWidth, wrap } from "../schrift.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 800) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const G = L.GRID;

// Ein Wort „von Hand“: ein paar kurze Striche in Karo-Zeile `row` (Seite `page`) ab x, Breite w
function handWord(x, w, row, page = 0, color = [0.021, 0.275, 0.56, 1]) {
  const top = L.pageTop(page) + row * G;
  const out = [];
  for (let k = 0; k < Math.max(1, Math.round(w / 6)); k++) {
    const x0 = x + k * 6;
    const p = [];
    for (let i = 0; i <= 6; i++) p.push([x0 + i * 0.8, top + 8 + (i % 3) * 3 + (k === 0 ? -6 : 0) * (i / 6), i * 0.01, 2.2, 2.2, 1, 0.1, 0.4, 0.9, 0.36]);
    out.push({ ink: "com.apple.ink.pen", c: color, p });
  }
  return out;
}

console.log("== Schrift");
const font = loadFont();
ok(font.glyphs.size > 150 && ["ä", "ö", "ü", "ß", "Ä", "Ö", "Ü"].every((c) => font.glyphs.get(c)?.paths.length), "Schrift mit Umlauten und ß");
const ln = lineStrokes(font, "Käse & Öl", { x: 50, baseline: 100, size: 26, pen: 1.6, color: [0, 0, 1, 1], seed: 7 });
ok(ln.strokes.length > 5 && ln.strokes.every((w) => w.p.length >= 2 && w.p.every((q) => q.length === 9)), "Striche mit neun Werten je Punkt");
ok(ln.box[0] >= 48 && ln.box[3] <= 108 && ln.box[1] > 70, "liegt an der Grundlinie", ln.box);
ok(Math.abs(ln.width - textWidth(font, "Käse & Öl", 26)) < 3, "Breite wie gemessen");
const ln2 = lineStrokes(font, "Käse & Öl", { x: 50, baseline: 100, size: 26, seed: 8 });
ok(JSON.stringify(ln.strokes) !== JSON.stringify(ln2.strokes), "nie zweimal genau gleich (Zufall je Aufruf)");
ok(wrap(font, "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf", 26, 200).length > 1, "lange Einträge werden umgebrochen");
ok(lineStrokes(font, "„Brot“ – 2 €", { x: 0, baseline: 50, size: 20 }).strokes.length > 3, "Zeichen ohne Glyphe werden ersetzt");
const st1 = strikeStroke({ x0: 10, x1: 110, y: 50 });
ok(st1.p[0][0] === 10 && st1.p.at(-1)[0] === 110 && st1.p.every((q) => Math.abs(q[1] - 50) < 2), "Durchstreich-Strich");

console.log("== Gruppen und Platz");
const wires = [...handWord(60, 40, 2), ...handWord(120, 30, 2), ...handWord(60, 50, 3), ...handWord(60, 20, 5, 1)];
const infos = wires.map((w, i) => L.strokeInfo(`s${i}`, JSON.stringify(w)));
const gs = L.groups(infos);
ok(gs.length === 4 && gs[0].row === 2 && gs[1].row === 2 && gs[2].row === 3 && gs[3].page === 1, "Zeilen und Wortgruppen", gs.map((g) => [g.page, g.row, g.ids.length]));
ok(gs.map((g) => g.n).join() === "1,2,3,4", "nummeriert in Lesereihenfolge");
const spot = L.placeNext(infos, 2);
ok(spot.page === 1 && Math.abs(spot.baseline - (L.pageTop(1) + 7 * G)) < 0.01 && spot.x === 60, "neuer Eintrag unter der letzten Zeile", spot);
const full = [...handWord(60, 20, 41)].map((w, i) => L.strokeInfo(`f${i}`, JSON.stringify(w)));
const sp2 = L.placeNext(full, 1);
ok(sp2.page === 1 && sp2.newPage === true, "Seite voll: auf eine neue Seite", sp2);
ok(L.placeNext([], 1).page === 0, "leere Liste: oben auf Seite 1");
const pen = L.penOf(infos);
ok(Math.abs(pen.pen - 1.25 * 2.2 * 0.36 * 2) < 0.01 && pen.color[2] === 0.56, "Stift wie seine Schrift", pen);

console.log("== Antwort von Claude");
const reading = L.parseReading('Hier:\n```json\n{"eintraege":[{"text":"Milch","gruppen":[1,2],"erledigt":true},{"text":"Brot","gruppen":[3]},{"text":"x","gruppen":[3]}],"ignoriert":[4]}\n```');
ok(reading && reading.eintraege.length === 3, "JSON aus dem Codeblock");
// Ein Durchstreich-Strich über Gruppe 1+2
const strike = { ink: "com.apple.ink.pen", c: [0, 0, 0, 1], p: [[55, L.pageTop(0) + 2 * G + 11, 0, 2, 2, 1, 1, 0, 1.5, 0.4], [155, L.pageTop(0) + 2 * G + 12, 0.1, 2, 2, 1, 1, 0, 1.5, 0.4]] };
const infos2 = [...infos, L.strokeInfo("strike", JSON.stringify(strike))];
const gs2 = L.groups(infos2);
const byId = new Map(infos2.map((s) => [s.id, s]));
const prev = [{ id: "ALT", strokes: infos.filter((s) => s.row === 2).map((s) => s.id), own: true, strike: [] }];
const b = L.buildEntries(L.parseReading(JSON.stringify({ eintraege: [{ text: "Milch Honig", gruppen: gs2.filter((g) => g.row === 2).map((g) => g.n), erledigt: true }, { text: "Brot", gruppen: [gs2.find((g) => g.row === 3).n] }], ignoriert: [] })), gs2, byId, prev);
ok(b.entries.length === 2 && b.entries[0].id === "ALT" && b.entries[0].own && b.entries[1].id !== "ALT", "Kennung bleibt bei gleichen Strichen", b.entries.map((e) => e.id));
ok(b.entries[0].done && b.entries[0].strike.join() === "strike", "Durchstreich-Strich erkannt", b.entries[0].strike);
ok(b.ignored.length > 0, "nicht zugeordnete Gruppen gelten als übergangen");

const BASE = process.env.BASE, KEY = process.env.KEY || "testkey";
if (!BASE) {
  console.log(`\n${passes} passed, ${failures} failed (ohne Server)`);
  process.exit(failures ? 1 : 0);
}
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server");
  process.exit(2);
}

// ---------- Mit Server und Helfer ----------
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-listen-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const F = "me" + Math.random().toString(36).slice(2, 8);
const H = { Authorization: `Bearer ${KEY}` };
async function api(method, p, json) {
  const r = await fetch(BASE + p, { method, headers: { ...H, ...(json !== undefined ? { "content-type": "application/json" } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const waitFor = async (fn, ms, step = 200) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
};
const alive = async (doc) => {
  const all = (await api("GET", `/api/doc/${doc}/strokes?since=0&limit=1000`)).data.changes;
  const m = new Map();
  for (const c of all) { if (c.data) m.set(c.id, c.data); else m.delete(c.id); }
  return m;
};
const listCalls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.liste); } catch { return []; } };
const listen = async () => (await api("GET", "/api/listen")).data;
const mcpKey = createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
const listKey = createHmac("sha256", KEY).update("listen").digest("base64url").slice(0, 32);
async function mcp(name, args) {
  const r = await fetch(`${BASE}/mcp/${mcpKey}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return (await r.json()).result;
}

let helper = null;
try {
  fs.mkdirSync(FAKE, { recursive: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.mkdirSync(path.join(ROOT, "ME"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "ME", "notizbuch.json"), JSON.stringify({ ordner: F, art: "fragen" }));
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    // iCloud-Pfade im Test-Ordner: am Mac sonst die echten iCloud-Projekte und iCloud Drive (RC-Runde 6.12.)
    pollSeconds: 300, latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
    listen: { ruheSekunden: 1, fehlerPauseSekunden: 2 },
  }), { mode: 0o600 });
  const now = Date.now() / 1000;
  const todo = crypto.randomUUID().toUpperCase(), ek = crypto.randomUUID().toUpperCase();
  await api("PUT", `/api/library/${todo}`, { id: todo, title: "todo liste", kind: "notebook", pageCount: 1, folder: F, created: now, modified: now });
  await api("PUT", `/api/library/${ek}`, { id: ek, title: "Einkaufsliste", kind: "notebook", pageCount: 1, folder: F, created: now, modified: now });
  // Auf der Todo-Liste: zwei Wörter in Zeile 2 (ein Eintrag), eines in Zeile 3
  const hw = [...handWord(60, 40, 2), ...handWord(120, 30, 2), ...handWord(60, 50, 3)];
  await api("POST", `/api/doc/${todo}/sync`, { since: 0, add: hw.map((w, i) => ({ id: `h${i}-${todo.slice(0, 6)}`, data: JSON.stringify(w) })), remove: [] });
  fs.writeFileSync(path.join(FAKE, "liste.json"), JSON.stringify({ eintraege: [{ text: "Steuer machen", gruppen: [1, 2], erledigt: false }, { text: "Arzt", gruppen: [3] }], ignoriert: [] }));

  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1", BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });

  console.log("== Helfer findet die Listen und liest die Todo-Liste");
  const first = await waitFor(async () => { const l = await listen(); return l.listen.todo?.entries?.length === 2 && l.listen.einkauf ? l : null; }, 20000);
  ok(first, "beide Listen am Server, Todo gelesen", await listen());
  ok(first && first.listen.todo.entries.map((e) => e.text).join("|") === "Steuer machen|Arzt" && first.listen.todo.doc === todo, "Einträge wie gelesen");
  ok(first && first.listen.einkauf.entries.length === 0, "Einkaufsliste leer");
  ok(listCalls().length === 1 && listCalls()[0].files.includes("seite-1.pdf"), "einmal gelesen, mit gezeichneter Seite", listCalls());

  console.log("== Eintragen über den Connector");
  const tools = await (await fetch(`${BASE}/mcp/${mcpKey}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json();
  ok(tools.result.tools.some((t) => t.name === "notizbuch_liste_eintragen") && tools.result.tools.some((t) => t.name === "notizbuch_liste_lesen"), "Werkzeuge da");
  const before = await alive(todo);
  const r1 = await mcp("notizbuch_liste_eintragen", { liste: "Todo-Liste", eintraege: ["Zahnarzt anrufen", "Öl für Großmama kaufen"] });
  ok(!r1.isError && /2 Einträge/.test(r1.content[0].text), "angenommen", r1);
  const added = await waitFor(async () => { const l = await listen(); return l.ops.length === 0 && l.listen.todo.entries.length === 4 ? l : null; }, 15000);
  ok(added, "geschrieben und als Einträge da", await listen());
  const after = await alive(todo);
  const neu = [...after.keys()].filter((id) => !before.has(id));
  ok(neu.length > 10, "Striche im Dokument", neu.length);
  const ws = neu.map((id) => JSON.parse(after.get(id)));
  ok(ws.every((w) => w.ink === "com.apple.ink.pen" && w.p.every((q) => q.length === 9) && Math.abs(w.c[2] - 0.56) < 0.01), "wie seine Schrift (Farbe, Stift)");
  const ys = ws.flatMap((w) => w.p.map((q) => q[1]));
  ok(Math.min(...ys) > L.pageTop(0) + 4 * G - 2, "unter seinen Zeilen", Math.min(...ys));
  ok(listCalls().length === 1, "eigene Striche lösen kein Lesen aus", listCalls().length);
  const lesen = await mcp("notizbuch_liste_lesen", { liste: "todo" });
  ok(JSON.parse(lesen.content[0].text).offen.join("|") === "Steuer machen|Arzt|Zahnarzt anrufen|Öl für Großmama kaufen", "lesen über den Connector", lesen);
  const unbekannt = await mcp("notizbuch_liste_eintragen", { liste: "Urlaub", eintraege: ["x"] });
  ok(unbekannt.isError && /Bekannt: einkauf, todo/.test(unbekannt.content[0].text), "unbekannte Liste: Fehler mit den bekannten", unbekannt);

  console.log("== Abhaken auf der Listen-Seite");
  const page = await fetch(`${BASE}/l/${listKey}/todo`);
  ok(page.status === 200 && (await page.text()).includes("New item"), "Seite da");
  ok((await fetch(`${BASE}/l/${"x".repeat(32)}/todo`)).status === 404, "falscher Schlüssel: 404");
  const web = await (await fetch(`${BASE}/l/${listKey}/api`)).json();
  const zahn = web.listen.todo.entries.find((e) => e.text === "Zahnarzt anrufen");
  ok(zahn && !("box" in zahn), "Seite sieht Einträge ohne Lage");
  const c1 = await fetch(`${BASE}/l/${listKey}/api/todo`, { method: "POST", body: JSON.stringify({ kind: "check", entry: zahn.id }) });
  ok(c1.status === 200, "Haken angenommen");
  const checked = await waitFor(async () => { const l = await listen(); return l.ops.length === 0 && l.listen.todo.entries.find((e) => e.id === zahn.id)?.done ? l : null; }, 15000);
  ok(checked, "erledigt");
  const after2 = await alive(todo);
  const strikeIds = [...after2.keys()].filter((id) => !after.has(id));
  ok(strikeIds.length === 1, "ein Durchstreich-Strich", strikeIds.length);
  const sw = JSON.parse(after2.get(strikeIds[0]));
  const zb = checked.listen.todo.entries.find((e) => e.id === zahn.id).box;
  ok(sw.p[0][0] < zb[0] && sw.p.at(-1)[0] > zb[2] && sw.p.every((q) => q[1] > zb[1] && q[1] < zb[3]), "quer durch den Eintrag", { zb, p: sw.p.map((q) => q.slice(0, 2)) });
  await fetch(`${BASE}/l/${listKey}/api/todo`, { method: "POST", body: JSON.stringify({ kind: "uncheck", entry: zahn.id }) });
  const unchecked = await waitFor(async () => { const l = await listen(); return l.ops.length === 0 && l.listen.todo.entries.find((e) => e.id === zahn.id)?.done === false ? l : null; }, 15000);
  ok(unchecked, "wieder offen");
  ok(!(await alive(todo)).has(strikeIds[0]), "Strich wieder weg");
  ok(listCalls().length === 1, "auch dabei kein neues Lesen");
  const add2 = await fetch(`${BASE}/l/${listKey}/api/einkauf`, { method: "POST", body: JSON.stringify({ kind: "add", text: "Milch" }) });
  ok(add2.status === 200 && await waitFor(async () => (await listen()).listen.einkauf.entries.some((e) => e.text === "Milch"), 15000), "Eintragen auf der Seite");

  console.log("== Er schreibt mit dem Stift dazu: neu lesen");
  fs.writeFileSync(path.join(FAKE, "liste.json"), JSON.stringify({ eintraege: [{ text: "Steuer machen", gruppen: [1, 2], erledigt: true }, { text: "Arzt", gruppen: [3] }, { text: "Zahnarzt anrufen", gruppen: [4] }, { text: "Öl für Großmama kaufen", gruppen: [5, 6, 7, 8] }, { text: "Fenster putzen", gruppen: [9] }], ignoriert: [] }));
  const extra = handWord(300, 40, 12);
  await api("POST", `/api/doc/${todo}/sync`, { since: 0, add: extra.map((w, i) => ({ id: `x${i}-${todo.slice(0, 6)}`, data: JSON.stringify(w) })), remove: [] });
  const reread = await waitFor(async () => (listCalls().length >= 2 ? listen() : null), 20000);
  ok(reread && listCalls().length === 2, "neu gelesen", listCalls().length);
  const l3 = await waitFor(async () => { const l = await listen(); return l.listen.todo.entries.length >= 3 && l.listen.todo.read ? l : null; }, 5000);
  ok(l3 && l3.listen.todo.entries[0].done === true && l3.listen.todo.entries[0].id === first.listen.todo.entries[0].id, "Kennung bleibt, erledigt erkannt", l3?.listen.todo.entries);
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  helper?.kill();
  await sleep(300);
  if (failures) {
    try { console.log(fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").slice(-5000)); } catch {}
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

// Test: Graue Schrift sieht nur Mathias (src/privat.js, Wunsch 18.12.).
// Teil 1 prüft die Regel für sich (ohne Server). Teil 2 gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den
// echten: Link-Gäste und ein anderes Konto (Walter) bekommen Mathias' Graues nicht, ihr eigenes Graues bleibt offen.
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8793 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8793 KEY=testkey node test/privat.mjs
// Teil 3, was schon vor der Privatheit da war (zwei Läufe mit demselben --persist-to):
//   1. Server mit dem ALTEN Code (ohne privat.js) starten:  BASE=… PHASE=alt STATE=/tmp/privat-stand.json node test/privat.mjs
//   2. Server anhalten, mit dem NEUEN Code und demselben Ordner starten:  BASE=… PHASE=neu STATE=/tmp/privat-stand.json node …
// Ohne BASE nur Teil 1.
import fs from "node:fs";
import { isGray, isPrivateData, isPrivateWire, markOpen } from "../src/privat.js";

const BASE = process.env.BASE;
const KEY = process.env.KEY || "testkey";
const PHASE = process.env.PHASE || "";
const STATE = process.env.STATE || "/tmp/privat-stand.json";
if (BASE && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Farben wie sie in den Strichen stehen: App (StrokeCodec, gerundet), Browser (viewer.html COLORS), Helfer (tinte.mjs)
const GRAY = [0.66, 0.66, 0.68, 1], OLD_GRAY = [0.52, 0.52, 0.54, 1], BLACK = [0.1, 0.1, 0.11, 1];
const BLUE = [0.021, 0.275, 0.56, 1], RED = [0.46, 0.008, 0, 1], GREEN = [0.012, 0.398, 0.322, 1];
const ORANGE = [0.96, 0.607, 0.145, 1];
let n = 0;
/// Ein Strich wie aus der App (Schlüssel sortiert wie JSONEncoder .sortedKeys, mit pk und Swifts \/)
function appStroke(c, extra = {}) {
  n++;
  const w = { ...(extra.by ? { by: extra.by } : {}), c, ink: "com.apple.ink.pen",
    p: [[10 + n, 20, 0, 2, 2, 1, 1, 0, 1.57, 0.5], [30 + n, 40, 0.01, 2, 2, 1, 1, 0, 1.57, 0.5]],
    pk: "d3Jk/aGFuZA==" + n, ...extra };
  return JSON.stringify(w).replace("d3Jk/aGFuZA", "d3Jk\\/aGFuZA");
}
/// Ein Strich wie aus dem Browser (c zuerst, neun Werte je Punkt)
const webStroke = (c) => JSON.stringify({ c, ink: "com.apple.ink.pen", p: [[1, 2, 0, 3, 3, 1, 1, 0, 1.571], [5, 6, 0.01, 3, 3, 1, 1, 0, 1.571]] });

// ---------- Teil 1: die Regel ----------
console.log("Teil 1: welche Striche privat sind");
ok(isGray(0.66, 0.66, 0.68) && isGray(0.52, 0.52, 0.54) && isGray(0.659, 0.659, 0.678), "Grautöne der Leiste (heute, bis 19.11., Browser)");
ok(![BLACK, BLUE, RED, GREEN, ORANGE].some((c) => isGray(...c)), "Schwarz und die Buntfarben der Leiste nicht");
ok(!isGray(0.95, 0.95, 0.95) && !isGray(0.2, 0.2, 0.2) && !isGray(0.7, 0.6, 0.6), "fast Weiß, fast Schwarz, rötliches Grau nicht");
ok(!isGray("0.66", 0.66, 0.68) && !isGray(NaN, 0.66, 0.68), "keine Zahl: nicht grau");
ok(isPrivateData(appStroke(GRAY)), "grauer Strich aus der App: privat");
ok(isPrivateData(appStroke(OLD_GRAY)), "grauer Strich von vor dem 19.11.: privat");
ok(isPrivateData(webStroke(GRAY)), "grauer Strich im Format des Browsers: privat");
ok(!isPrivateData(appStroke(BLUE)) && !isPrivateData(appStroke(BLACK)) && !isPrivateData(webStroke(ORANGE)), "bunte und schwarze nicht");
ok(!isPrivateData(appStroke(GRAY, { by: "claude" })), "Claudes graue Tinte nicht (by vor c, wie in der App)");
ok(!isPrivateData(JSON.stringify({ ink: "x", c: GRAY, p: [[1, 2, 0, 1, 1, 1, 1, 0, 1.571]], by: "claude" })), "… auch mit by am Ende (Helfer)");
ok(!isPrivateData(appStroke(GRAY, { offen: true })), "Graues mit offen: nicht privat");
ok(isPrivateData('{"c":[0.66,0.66,0.68,1],"p":[[1,2'), "unlesbares Graues gilt als privat");
ok(!isPrivateData('{"c":[0.1,0.1,0.11,1],"p":[[1,2') && !isPrivateData(null) && !isPrivateData(42) && !isPrivateData("{}"), "Unlesbares Buntes, null, keine Zeichenkette: nicht");
ok(isPrivateData('{"c" : [ 0.66 , 0.66 , 0.68 , 1 ], "p":[]}'), "mit Leerzeichen im JSON");
ok(!isPrivateWire(null) && !isPrivateWire({ c: [0.66] }) && isPrivateWire({ c: GRAY }), "isPrivateWire für Objekte");
ok(!isPrivateData(appStroke([0.66, 0.66, 0.68, 0.996])) && !isPrivateWire({ c: [0.66, 0.66, 0.68, 0.99] }),
  "Grau mit Deckkraft 254/255 (die App merkt so offenes Grau; eine ältere schickt nur das mit): nicht privat");
ok(isPrivateData(appStroke([0.66, 0.66, 0.68, 0.9985])) && isPrivateWire({ c: [0.66, 0.66, 0.68, 0.989] }) &&
  isPrivateWire({ c: [0.66, 0.66, 0.68] }) && isPrivateWire({ c: [0.66, 0.66, 0.68, "0.996"] }),
  "Deckkraft knapp daneben, ohne Deckkraft oder als Text: privat");
{
  const a = appStroke([0.66, 0.66, 0.68, 0.996]);
  ok(markOpen(a) === a, "markOpen lässt Grau mit Deckkraft 254/255 genau so");
}
const g = appStroke(GRAY);
const opened = markOpen(g);
ok(opened !== g && !isPrivateData(opened) && JSON.parse(opened).offen === true, "markOpen macht Graues offen", opened);
const og = JSON.parse(opened), orig = JSON.parse(g);
ok(og.pk === orig.pk && JSON.stringify(og.p) === JSON.stringify(orig.p) && JSON.stringify(og.c) === JSON.stringify(orig.c),
  "markOpen lässt pk, Punkte und Farbe gleich", [og.pk, orig.pk]);
const b = appStroke(BLUE);
ok(markOpen(b) === b, "markOpen lässt Buntes genau so (gleiche Zeichen)");
ok(markOpen(opened) === opened, "markOpen ein zweites Mal: unverändert");
ok(markOpen('{"c":[0.66,0.66,0.68,1],"p":[[1,2') === '{"c":[0.66,0.66,0.68,1],"p":[[1,2', "markOpen lässt Unlesbares, wie es ist");

if (!BASE) {
  console.log(`\n${passes} ok, ${failures} FAIL (ohne BASE nur Teil 1)`);
  process.exit(failures ? 1 : 0);
}

// ---------- Hilfen für Teil 2 und 3 ----------
async function api(method, p, { json, key = KEY } = {}) {
  const h = key ? { Authorization: `Bearer ${key}` } : {};
  let body;
  if (json !== undefined) { body = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const uuid = () => crypto.randomUUID().toUpperCase();
const nowS = () => Date.now() / 1000;
async function newDoc(folder, key = KEY) {
  const id = uuid();
  const r = await api("PUT", `/api/library/${id}`, { key, json: { id, title: "Grau " + id.slice(0, 4), kind: "notebook",
    created: nowS(), modified: nowS(), pageCount: 2, ...(folder ? { folder } : {}) } });
  if (r.status !== 200) throw new Error("newDoc " + r.status + " " + JSON.stringify(r.data));
  return id;
}
const sync = async (doc, body, key = KEY) => {
  const r = await api("POST", `/api/doc/${doc}/sync`, { key, json: { since: 0, add: [], remove: [], ...body } });
  if (r.status !== 200) throw new Error("sync " + r.status + " " + JSON.stringify(r.data));
  return r.data;
};
const asMap = (changes) => new Map(changes.map((c) => [c.id, c.data]));
function socket(p) {
  const ws = new WebSocket(BASE.replace(/^http/, "ws") + p);
  const msgs = [];
  ws.onmessage = (e) => { try { msgs.push(JSON.parse(String(e.data))); } catch {} };
  const opened = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return { ws, msgs, opened };
}
const guestChanges = (msgs) => msgs.filter((m) => m.type === "changes").flatMap((m) => m.changes);
async function makeKonto(id, wurzel) {
  let r = await api("PUT", `/api/konten/${id}`, { json: { name: "Walter", wurzel } });
  if (r.status !== 200) throw new Error("konto " + r.status);
  r = await api("POST", `/api/konten/${id}/schluessel`);
  return r.data.schluessel;
}

// ---------- Teil 3, erster Lauf: alter Server ----------
if (PHASE === "alt") {
  console.log("Teil 3a: Stand vor der Privatheit (alter Server)");
  const R = Math.random().toString(36).slice(2, 6);
  const W = "walter" + R, WROOT = "Walter" + R, SHARED = "Geteilt" + R;
  const WK = await makeKonto(W, WROOT);
  const mDoc = await newDoc(SHARED);
  let r = await api("POST", "/api/freigaben", { json: { ordner: SHARED, mit: W, an: true } });
  ok(r.status === 200, "Mathias teilt seinen Ordner mit Walter", r.data);
  const wDoc = await newDoc("Paper", WK);
  r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: "Paper", mit: "haupt", an: true } });
  ok(r.status === 200, "Walter teilt „Paper“ mit Mathias", r.data);
  const st = { W, WK, WROOT, SHARED, mDoc, wDoc,
    mGray: appStroke(GRAY), mBlue: appStroke(BLUE), mClaude: appStroke(GRAY, { by: "claude" }),
    wGray: appStroke(GRAY), wBlue: appStroke(BLUE), mGrayInW: appStroke(GRAY) };
  st.ids = { mGray: "alt-m-grau", mBlue: "alt-m-blau", mClaude: "alt-m-claude", wGray: "alt-w-grau", wBlue: "alt-w-blau", mGrayInW: "alt-m-grau-bei-w" };
  await sync(mDoc, { add: [{ id: st.ids.mGray, data: st.mGray }, { id: st.ids.mBlue, data: st.mBlue }, { id: st.ids.mClaude, data: st.mClaude }] });
  await sync(wDoc, { add: [{ id: st.ids.wGray, data: st.wGray }, { id: st.ids.wBlue, data: st.wBlue }] }, WK);
  await sync(wDoc, { add: [{ id: st.ids.mGrayInW, data: st.mGrayInW }] });
  // Walter hat beide Dokumente abgeglichen, alles bekommen (alter Server); Mathias' Gerät hat Walters Dokument auch
  const wm = await sync(mDoc, { since: 0 }, WK), ww = await sync(wDoc, { since: 0 }, WK);
  st.mSinceW = (await sync(wDoc, { since: 0 })).seq;
  ok(asMap(wm.changes).get(st.ids.mGray) === st.mGray, "alter Server: Walter bekommt Mathias' Graues (wie bisher)");
  st.wSinceM = wm.seq; st.wSinceW = ww.seq;
  r = await api("POST", `/api/share/${mDoc}`);
  st.token = r.data.token;
  r = await api("GET", `/s/${st.token}/data`, { key: null });
  ok(r.data.strokes.some((s) => s.id === st.ids.mGray), "alter Server: der Gast sieht Graues (wie bisher)");
  st.guestSeq = r.data.seq; st.pv = r.data.pagesVersion || 0; st.dv = r.data.pdfVersion || 0;
  fs.writeFileSync(STATE, JSON.stringify(st));
  console.log(`\n${passes} ok, ${failures} FAIL (Stand in ${STATE}; jetzt den neuen Server mit demselben Ordner starten)`);
  process.exit(failures ? 1 : 0);
}

// ---------- Teil 3, zweiter Lauf: neuer Server, alter Stand ----------
if (PHASE === "neu") {
  console.log("Teil 3b: der neue Server mit dem alten Stand");
  const st = JSON.parse(fs.readFileSync(STATE, "utf8"));
  let r = await sync(st.mDoc, { since: st.wSinceM }, st.WK);
  let m = asMap(r.changes);
  ok(m.has(st.ids.mGray) && m.get(st.ids.mGray) === null, "Walters Abgleich von vorher: Mathias' Graues kommt als gelöscht (weg bei ihm)", r.changes);
  ok(!m.has(st.ids.mBlue) && !m.has(st.ids.mClaude), "Blaues und Claudes Tinte bleiben bei ihm, kein Wort dazu", r.changes);
  const after = r.seq;
  r = await sync(st.mDoc, { since: after }, st.WK);
  ok(r.changes.length === 0 && after > st.wSinceM, "danach nicht noch einmal (sein Stand liegt jetzt nach der Grenze)", [r.changes, after]);
  r = await sync(st.wDoc, { since: st.wSinceW }, st.WK);
  m = asMap(r.changes);
  ok(r.changes.every((c) => c.data !== null) && JSON.parse(m.get(st.ids.wGray) || "{}").offen === true &&
    JSON.parse(m.get(st.ids.mGrayInW) || "{}").offen === true && !m.has(st.ids.wBlue),
  "in Walters eigenem Ordner verschwindet nichts; sein Graues kommt einmal neu, als offen", r.changes);
  r = await sync(st.wDoc, { since: r.seq }, st.WK);
  ok(r.changes.length === 0, "danach nicht noch einmal", r.changes);
  r = await sync(st.wDoc, { since: st.mSinceW });
  m = asMap(r.changes);
  ok(JSON.parse(m.get(st.ids.wGray) || "{}").offen === true && JSON.parse(m.get(st.ids.mGrayInW) || "{}").offen === true &&
    r.changes.length === 2, "Mathias' Gerät bekommt Walters Graues einmal neu, als offen (die App merkt es sich)", r.changes);
  r = await sync(st.wDoc, { since: 0 }, st.WK);
  m = asMap(r.changes);
  ok(m.get(st.ids.wGray) && JSON.parse(m.get(st.ids.wGray)).offen === true && m.get(st.ids.wBlue) === st.wBlue,
    "Walters Graues in seinem Ordner: beim ersten Start offen gemacht", r.changes);
  ok(m.get(st.ids.mGrayInW) && JSON.parse(m.get(st.ids.mGrayInW)).offen === true,
    "auch Mathias' früheres Graues in Walters Ordner bleibt für Walter (war schon bei ihm)");
  r = await sync(st.mDoc, { since: 0 });
  m = asMap(r.changes);
  ok(m.get(st.ids.mGray) === st.mGray, "Mathias selbst bekommt sein Graues unverändert");
  r = await sync(st.mDoc, { since: 0 }, st.WK);
  m = asMap(r.changes);
  ok(m.get(st.ids.mGray) === null && m.get(st.ids.mBlue) === st.mBlue, "Walter ganz neu (since 0): Graues als gelöscht, Blaues da");
  r = await api("GET", `/s/${st.token}/data`, { key: null });
  ok(r.status === 200 && !r.data.strokes.some((s) => s.id === st.ids.mGray) && r.data.strokes.some((s) => s.id === st.ids.mBlue),
    "Gast lädt neu: ohne Graues", r.data.strokes?.map((s) => s.id));
  r = await api("GET", `/s/${st.token}/changes?since=${st.guestSeq}&pv=${st.pv}&dv=${st.dv}`, { key: null });
  ok(r.data.pages === true, "Gast, der seit vorher offen ist: soll neu laden (er hat Graues)", r.data);
  const g = socket(`/s/${st.token}/ws?since=${st.guestSeq}&pv=${st.pv}&dv=${st.dv}`);
  await g.opened;
  await sleep(500);
  ok(g.msgs.some((x) => x.type === "pages"), "… ebenso beim Verbinden per WebSocket", g.msgs.map((x) => x.type));
  g.ws.close();
  r = await api("GET", `/s/${st.token}/data`, { key: null });
  const fresh = r.data.seq;
  r = await api("GET", `/s/${st.token}/changes?since=${fresh}&pv=${st.pv}&dv=${st.dv}`, { key: null });
  ok(r.data.pages === false && fresh > st.guestSeq, "nach dem Neuladen kein weiteres Neuladen", [r.data, fresh]);
  r = await sync(st.mDoc, { since: 0 });
  ok(asMap(r.changes).get("~privat") === null && asMap(r.changes).get(st.ids.mGray) === st.mGray,
    "Mathias' Gerät bekommt nur die leere Löschung dazu (übergeht sie), sein Graues bleibt", r.changes.map((c) => c.id));
  console.log(`\n${passes} ok, ${failures} FAIL`);
  process.exit(failures ? 1 : 0);
}

// ---------- Teil 2: frischer Server ----------
console.log("Teil 2: Gäste und andere Konten");
const R = Math.random().toString(36).slice(2, 6);
const W = "walter" + R, WROOT = "Walter" + R, SHARED = "Geteilt" + R;
const WK = await makeKonto(W, WROOT);
const doc = await newDoc(SHARED);
let r = await api("POST", "/api/freigaben", { json: { ordner: SHARED, mit: W, an: true } });
ok(r.status === 200, "Mathias teilt seinen Ordner mit Walter", r.data);
const S = { blue: appStroke(BLUE), gray: appStroke(GRAY), claude: appStroke(GRAY, { by: "claude" }), old: appStroke(OLD_GRAY) };
r = await sync(doc, { add: [{ id: "blau", data: S.blue }, { id: "grau", data: S.gray }, { id: "claude", data: S.claude },
  { id: "altgrau", data: S.old }] });
ok(r.changes.length === 0, "Mathias lädt vier Striche hoch (blau, grau, Claudes graue Tinte, altes Grau)");
r = await sync(doc, { since: 0 });
let m = asMap(r.changes);
ok(m.get("grau") === S.gray && m.get("blau") === S.blue && m.get("altgrau") === S.old && m.size === 4,
  "Mathias' anderes Gerät bekommt alles, unverändert", [...m.keys()]);
const seqAll = r.seq;
r = await sync(doc, { since: 0 }, WK);
m = asMap(r.changes);
ok(m.get("blau") === S.blue && m.get("claude") === S.claude, "Walter bekommt Blaues und Claudes Tinte", [...m.entries()]);
ok(m.get("grau") === null && m.get("altgrau") === null, "Walter bekommt Mathias' Graues nur als gelöscht, ohne Inhalt", [...m.entries()]);
ok(r.seq === seqAll, "Walters Stand ist trotzdem der ganze (sonst fragte er immer wieder)", [r.seq, seqAll]);
let wSeq = r.seq;
r = await api("GET", `/api/doc/${doc}/strokes?since=0`, { key: WK });
m = asMap(r.data.changes);
ok(r.status === 200 && m.get("grau") === null && m.get("blau") === S.blue, "Walter liest Striche direkt: Graues ohne Inhalt", r.data);
r = await api("GET", `/api/doc/${doc}/strokes?since=0&lite=1`);
m = asMap(r.data.changes);
ok(m.get("grau") && JSON.parse(m.get("grau")).c[0] === 0.66, "der Helfer (Hauptschlüssel) liest alles");

console.log("Link-Gäste");
r = await api("POST", `/api/share/${doc}`);
const token = r.data.token;
r = await api("GET", `/s/${token}/data`, { key: null });
let ids = r.data.strokes.map((s) => s.id);
ok(ids.includes("blau") && ids.includes("claude") && !ids.includes("grau") && !ids.includes("altgrau"),
  "Momentaufnahme für den Gast ohne Mathias' Graues", ids);
ok(r.data.seq === seqAll, "Stand der Momentaufnahme wie immer", r.data.seq);
const pv = r.data.pagesVersion || 0, dv = r.data.pdfVersion || 0;
r = await api("GET", `/s/${token}/changes?since=0&pv=${pv}&dv=${dv}`, { key: null });
m = asMap(r.data.changes);
ok(r.data.pages === false && m.get("grau") === null && m.get("blau") === S.blue, "Nachholen per Abfrage: Graues als gelöscht", r.data);
const guest = socket(`/s/${token}/ws?since=${seqAll}&pv=${pv}&dv=${dv}`);
await guest.opened;
await sleep(300);
ok(!guest.msgs.some((x) => x.type === "pages"), "frischer Gast: kein Neuladen nötig", guest.msgs.map((x) => x.type));
const S2 = { gray: appStroke(GRAY), blue: appStroke(BLUE) };
await sync(doc, { since: seqAll, add: [{ id: "grau2", data: S2.gray }, { id: "blau2", data: S2.blue }] });
await sleep(500);
let gc = asMap(guestChanges(guest.msgs));
ok(gc.get("blau2") === S2.blue, "live: Neues in Blau kommt beim Gast an", [...gc.entries()]);
ok(gc.has("grau2") && gc.get("grau2") === null, "live: Neues in Grau nur als gelöscht", [...gc.entries()]);
ok(!JSON.stringify(guest.msgs).includes(S2.gray.slice(0, 40)), "nichts vom grauen Strich im Live-Verkehr des Gasts");

console.log("Graues von Gästen und Walter ist offen");
const webGray = webStroke(GRAY);
guest.ws.send(JSON.stringify({ type: "add", stroke: { id: "gast-grau", data: webGray } }));
await sleep(500);
r = await sync(doc, { since: 0 });
m = asMap(r.changes);
ok(m.get("gast-grau") && JSON.parse(m.get("gast-grau")).offen === true, "Gast schreibt grau: gespeichert mit offen", m.get("gast-grau"));
r = await api("GET", `/s/${token}/data`, { key: null });
ok(r.data.strokes.some((s) => s.id === "gast-grau"), "… und andere Gäste sehen es");
const wGray = appStroke(GRAY);
r = await sync(doc, { since: wSeq, add: [{ id: "walter-grau", data: wGray }] }, WK);
r = await sync(doc, { since: 0 });
m = asMap(r.changes);
ok(m.get("walter-grau") && JSON.parse(m.get("walter-grau")).offen === true, "Walter schreibt grau: offen", m.get("walter-grau"));
r = await sync(doc, { since: 0 }, WK);
m = asMap(r.changes);
ok(m.get("walter-grau") && JSON.parse(m.get("walter-grau")).offen === true, "Walters anderes Gerät bekommt es");
r = await api("GET", `/s/${token}/data`, { key: null });
ok(r.data.strokes.some((s) => s.id === "walter-grau"), "der Gast sieht Walters Graues");
const wBlue = appStroke(BLUE);
await sync(doc, { add: [{ id: "walter-blau", data: wBlue }] }, WK);
r = await sync(doc, { since: 0 });
ok(asMap(r.changes).get("walter-blau") === wBlue, "Walters Blaues bleibt Zeichen für Zeichen, wie es war");

console.log("Walter und Gäste können Mathias' Graues weder überschreiben noch löschen");
r = await sync(doc, { add: [{ id: "grau", data: appStroke(GRAY) }], remove: ["altgrau"] }, WK);
r = await sync(doc, { since: 0 });
m = asMap(r.changes);
ok(m.get("grau") === S.gray, "Walter lädt denselben Strich neu hoch: Mathias' Fassung bleibt privat", m.get("grau"));
ok(m.get("altgrau") === S.old, "Walter löscht ihn: bleibt", m.get("altgrau"));
guest.ws.send(JSON.stringify({ type: "remove", id: "grau2" }));
guest.ws.send(JSON.stringify({ type: "add", stroke: { id: "grau2", data: webStroke(BLUE) } }));
await sleep(500);
r = await sync(doc, { since: 0 });
ok(asMap(r.changes).get("grau2") === S2.gray, "Gast löscht oder überschreibt Mathias' Graues: bleibt");
r = await sync(doc, { remove: ["blau"] }, WK);
r = await sync(doc, { since: 0 });
ok(asMap(r.changes).get("blau") === null, "Walter löscht Mathias' Blaues: gelöscht (wie bisher)");
await sync(doc, { remove: ["grau"] });
r = await sync(doc, { since: 0 });
ok(asMap(r.changes).get("grau") === null, "Mathias löscht sein Graues selbst: gelöscht");

console.log("Verschieben behält offen; Mathias' Gerät kann Offenes wieder privat machen (nur er)");
const moved = JSON.parse(m.get("walter-grau"));
moved.p = moved.p.map((q) => [q[0] + 5, q[1], ...q.slice(2)]);
await sync(doc, { add: [{ id: "walter-grau-verschoben", data: JSON.stringify(moved) }], remove: ["walter-grau"] });
r = await api("GET", `/s/${token}/data`, { key: null });
ok(r.data.strokes.some((s) => s.id === "walter-grau-verschoben"), "der Helfer verschiebt Walters Graues: bleibt offen (Feld bleibt)");
await sync(doc, { add: [{ id: "walter-blau", data: JSON.stringify({ ...JSON.parse(wBlue), c: GRAY }) }] });
r = await api("GET", `/s/${token}/data`, { key: null });
ok(!r.data.strokes.some((s) => s.id === "walter-blau"), "Mathias färbt einen Strich grau (gleiche Kennung): beim Gast weg");

console.log("Andere Zugänge");
r = await sync(doc, { since: 0 }, WK);
ok(r.changes.every((c) => c.data === null || !isPrivateData(c.data)), "in keiner Antwort an Walter steckt Privates", r.changes.length);
guest.ws.close();
console.log(`\n${passes} ok, ${failures} FAIL`);
process.exit(failures ? 1 : 0);

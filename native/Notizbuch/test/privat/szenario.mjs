// Szenario für die RC-Runde test/privat/rc-runde.md (graue Schrift sieht nur Mathias, Wunsch 18.12.). Nur gegen einen
// lokalen Test-Server (wrangler dev mit Wegwerf-Schlüssel), nie gegen den echten.
//
// Mathias' Ordner „Geteilt“ ist mit Walter geteilt. Darin ein Notizbuch „Grau-Test“ mit vier waagrechten Strichen auf
// Seite 1 (Höhe ab dem oberen Seitenrand): 150 schwarz (Mathias), 220 grau gewellt (Mathias, privat), 290 grau gerade
// (Walter, offen), 360 blau (Walter).
//
//   PHASE=vorher   legt Konto, Freigabe, Notizbuch und Striche an und prüft, was Mathias, Walter und ein Gast bekommen.
//                  Erste Zeile der Ausgabe: JSON {"doc":…} (ohne Schlüssel). Stand nach STATE, Walters Einrichtungslink
//                  nach LINK (Datei, nie auf die Konsole).
//   PHASE=nachher  nachdem die App vor Seite 1 eine Seite eingefügt hat: Alle Striche liegen eine Seite tiefer und sind
//                  neu hochgeladen (neue IDs). Wartet bis zu 150 s, bis das durch ist, und prüft dann dieselben drei Sichten:
//                  Walters Graues bleibt offen (die App schickt "offen":true mit), Mathias' Graues bleibt privat.
//   PHASE=app-ersatz  nur für eine Probe ohne App: macht am Server, was die App beim Einfügen tut (ALT=1: wie eine App
//                  ohne diese Änderung, die "offen" nicht mitschickt; dann muss „nachher“ scheitern. ALT=2: dieselbe
//                  alte App, die Walters Graues aber schon mit der Deckkraft 254/255 bekommen hat, weil eine neue App es
//                  hochgeladen hatte; das gilt am Server auch ohne "offen" als offen, „nachher“ geht durch).
//
//   BASE=http://127.0.0.1:8795 KEY=testkey STATE=/tmp/grau-stand.json LINK=/tmp/walter-link.txt PHASE=vorher node test/privat/szenario.mjs
import fs from "node:fs";

const BASE = process.env.BASE;
const KEY = process.env.KEY || "testkey";
const PHASE = process.env.PHASE || "";
const STATE = process.env.STATE || "/tmp/grau-stand.json";
const LINK = process.env.LINK || "/tmp/walter-link.txt";
if (!BASE || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ""); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seiten wie in der App (PageLayout): 768 breit, A4, 6 Punkte Abstand, Seite 1 beginnt bei 6
const GAP = 6, A4H = 768 * 297 / 210, TOP1 = GAP, TOP2 = GAP + A4H + GAP, SHIFT = A4H + GAP;
const BLACK = [0.1, 0.1, 0.11, 1], GRAY = [0.66, 0.66, 0.68, 1], BLUE = [0.021, 0.275, 0.56, 1];
const LINES = {
  mSchwarz: { c: BLACK, y: 150, wave: false, who: "m" },
  mGrau: { c: GRAY, y: 220, wave: true, who: "m" },
  wGrau: { c: GRAY, y: 290, wave: false, who: "w" },
  wBlau: { c: BLUE, y: 360, wave: false, who: "w" },
};
/// Ein Strich wie aus dem Browser: Punkte (x, y, Zeit, Breite, Höhe, Deckkraft, Druck, Azimut, Höhenwinkel), kein pk
function line({ c, y, wave }) {
  const p = [];
  for (let j = 0; j <= 25; j++) {
    const x = 100 + j * 20;
    p.push([x, TOP1 + y + (wave ? 12 * Math.sin(x / 20) : 0), j * 0.02, 5, 5, 1, 1, 0, 1.571]);
  }
  return JSON.stringify({ c, ink: "com.apple.ink.pen", p });
}

async function api(method, p, { json, key = KEY } = {}) {
  const h = key ? { Authorization: `Bearer ${key}` } : {};
  let body;
  if (json !== undefined) { body = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const sync = async (doc, body, key = KEY) => {
  const r = await api("POST", `/api/doc/${doc}/sync`, { key, json: { since: 0, add: [], remove: [], ...body } });
  if (r.status !== 200) throw new Error("sync " + r.status + " " + JSON.stringify(r.data));
  return r.data;
};
const parse = (data) => { try { return JSON.parse(data); } catch { return null; } };
const isGray = (c) => Array.isArray(c) && c.length >= 3 && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) <= 0.06 &&
  (c[0] + c[1] + c[2]) / 3 >= 0.35 && (c[0] + c[1] + c[2]) / 3 <= 0.85;
const isOpenAlpha = (a) => typeof a === "number" && a >= 0.99 && a < 0.9985;
/// Was ein Strich ist: Farbe, offen (das Feld oder die Deckkraft 254/255, wie am Server), Höhe der Mitte (Seitenpunkte
/// im ganzen Dokument)
function info(data) {
  const w = parse(data);
  if (!w) return null;
  const ys = (w.p || []).map((q) => q[1]);
  const mid = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : NaN;
  const alpha = Array.isArray(w.c) ? w.c[3] : undefined;
  return { gray: isGray(w.c), blue: Array.isArray(w.c) && w.c[2] > 0.4 && w.c[0] < 0.2, black: Array.isArray(w.c) && w.c[0] < 0.2 && w.c[2] < 0.2,
    offen: w.offen === true || isOpenAlpha(alpha), feld: w.offen === true, alpha, by: w.by || null, mid,
    minY: ys.length ? Math.min(...ys) : NaN };
}
/// Lebende Striche einer Antwort (ohne gelöschte und ohne den leeren Eintrag "~privat")
const alive = (changes) => changes.filter((c) => c.data !== null && c.data !== undefined).map((c) => ({ id: c.id, ...info(c.data) }));
/// Wo ein Strich liegt: welche Linie (Höhe ab dem Seitenrand) und welche Seite
function where(s) {
  const page = s.mid >= TOP2 - GAP ? 2 : 1;
  const y = s.mid - (page === 2 ? TOP2 : TOP1);
  const name = Object.entries(LINES).find(([, l]) => Math.abs(l.y - y) < 20)?.[0] || "?";
  return { page, y: Math.round(y), name };
}
const describe = (list) => list.map((s) => `${where(s).name}@S${where(s).page}${s.gray ? (s.offen ? " grau offen" : " grau privat") : ""}`).sort();

// ---------- vorher ----------
if (PHASE === "vorher") {
  const R = Math.random().toString(36).slice(2, 6);
  const W = "walter" + R;
  let r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: "Walter " + R } });
  if (r.status !== 200) throw new Error("Konto " + r.status + " " + JSON.stringify(r.data));
  r = await api("POST", `/api/konten/${W}/schluessel`);
  const WK = r.data.schluessel;
  const doc = crypto.randomUUID().toUpperCase();
  const now = Date.now() / 1000;
  r = await api("PUT", `/api/library/${doc}`, { json: { id: doc, title: "Grau-Test", kind: "notebook", created: now,
    modified: now, pageCount: 2, folder: "Geteilt" } });
  if (r.status !== 200) throw new Error("Notizbuch " + r.status + " " + JSON.stringify(r.data));
  r = await api("POST", "/api/freigaben", { json: { ordner: "Geteilt", mit: W, an: true } });
  const shared = r.status === 200;
  const ids = { mSchwarz: "sz-m-schwarz", mGrau: "sz-m-grau", wGrau: "sz-w-grau", wBlau: "sz-w-blau" };
  await sync(doc, { add: [{ id: ids.mSchwarz, data: line(LINES.mSchwarz) }, { id: ids.mGrau, data: line(LINES.mGrau) }] });
  await sync(doc, { add: [{ id: ids.wGrau, data: line(LINES.wGrau) }, { id: ids.wBlau, data: line(LINES.wBlau) }] }, WK);
  console.log(JSON.stringify({ doc, titel: "Grau-Test", ordner: "Geteilt", walter: W }));
  ok(shared, "Mathias teilt „Geteilt“ mit Walter");

  console.log("vorher: was jeder bekommt");
  const m = await sync(doc, { since: 0 });
  const mm = new Map(m.changes.map((c) => [c.id, c.data]));
  ok(alive(m.changes).length === 4 && mm.get(ids.mGrau) === line(LINES.mGrau), "Mathias: alle vier, sein Graues unverändert", describe(alive(m.changes)));
  ok(info(mm.get(ids.wGrau))?.offen === true && !info(mm.get(ids.mGrau))?.offen,
    "Walters Graues hat der Server offen gemacht, Mathias' nicht", [mm.get(ids.wGrau), mm.get(ids.mGrau)]);
  const w = await sync(doc, { since: 0 }, WK);
  const wm = new Map(w.changes.map((c) => [c.id, c.data]));
  ok(!wm.get(ids.mGrau) && alive(w.changes).length === 3 && wm.get(ids.mSchwarz) && wm.get(ids.wBlau) &&
    info(wm.get(ids.wGrau))?.offen === true, "Walter: Schwarz, sein Graues (offen), Blau; Mathias' Graues nicht", describe(alive(w.changes)));
  r = await api("POST", `/api/share/${doc}`);
  const token = r.data.token;
  r = await api("GET", `/s/${token}/data`, { key: null });
  const g = r.data.strokes || [];
  ok(r.status === 200 && g.length === 3 && !g.some((s) => s.id === ids.mGrau), "Gast im Browser: drei Striche, ohne Mathias' Graues",
    g.map((s) => s.id));
  fs.writeFileSync(STATE, JSON.stringify({ doc, W, WK, ids, wSeq: w.seq, mSeq: m.seq, token, guestSeq: r.data.seq,
    pv: r.data.pagesVersion || 0, dv: r.data.pdfVersion || 0 }));
  fs.writeFileSync(LINK, `notizbuch-walter://setup?url=${BASE}&key=${encodeURIComponent(WK)}\n`, { mode: 0o600 });
  console.log(`\n${passes} ok, ${failures} FAIL`);
  process.exit(failures ? 1 : 0);
}

const st = JSON.parse(fs.readFileSync(STATE, "utf8"));

// ---------- app-ersatz (nur Probe ohne App) ----------
if (PHASE === "app-ersatz") {
  // Wie CanvasController.insertBlankPage + Abgleich: alle Striche eine Seite tiefer, neue IDs, die alten weg. Die App
  // schickt bei offen gemerktem Grau "offen":true mit (StrokeCodec.wire); eine alte App nicht (ALT=1)
  const m = await sync(st.doc, { since: 0 });
  const add = [], remove = [];
  for (const c of m.changes) {
    const w = parse(c.data);
    if (!w || !Array.isArray(w.p)) continue;
    const moved = { c: w.c, ink: w.ink, p: w.p.map((q) => [q[0], q[1] + SHIFT, ...q.slice(2)]) };
    // Die App schickt offen gemerktes Grau mit dem Feld und der Deckkraft 254/255 (auf drei Stellen 0,996)
    if (w.offen === true && process.env.ALT !== "1") moved.c = [...w.c.slice(0, 3), 0.996];
    if (w.offen === true && !process.env.ALT) moved.offen = true;
    add.push({ id: "app-" + c.id, data: JSON.stringify(moved) });
    remove.push(c.id);
  }
  await sync(st.doc, { since: m.seq, add, remove });
  const how = { 1: " (wie eine alte App, ohne offen)", 2: " (wie eine alte App, ohne offen, mit Deckkraft 0,996)" }[process.env.ALT] || "";
  console.log(`app-ersatz: ${add.length} Striche eine Seite tiefer${how}`);
  process.exit(0);
}

// ---------- nachher ----------
if (PHASE === "nachher") {
  console.log("nachher: die App hat vor Seite 1 eine Seite eingefügt");
  let m, list, waited = 0;
  for (;;) {
    m = await sync(st.doc, { since: 0 });
    list = alive(m.changes);
    const old = new Map(m.changes.map((c) => [c.id, c.data]));
    const done = list.length === 4 && list.every((s) => s.minY > TOP2 - 20) && Object.values(st.ids).every((id) => !old.get(id));
    if (done || waited >= 150) break;
    await sleep(3000);
    waited += 3;
  }
  ok(list.length === 4 && list.every((s) => where(s).page === 2), `Mathias: vier Striche, alle auf Seite 2 (nach ${waited} s)`, describe(list));
  const mm = new Map(m.changes.map((c) => [c.id, c.data]));
  ok(Object.values(st.ids).every((id) => mm.has(id) && !mm.get(id)), "die alten vier sind gelöscht (neue IDs)",
    Object.values(st.ids).map((id) => [id, mm.has(id) ? (mm.get(id) ? "lebt" : "gelöscht") : "fehlt"]));
  const byName = (l, name) => l.filter((s) => where(s).name === name);
  const mGrau = byName(list, "mGrau"), wGrau = byName(list, "wGrau");
  ok(mGrau.length === 1 && mGrau[0].gray && !mGrau[0].offen, "Mathias' Graues kam ohne offen zurück: bleibt privat", mGrau);
  ok(wGrau.length === 1 && wGrau[0].gray && wGrau[0].offen, `Walters Graues kam offen zurück: bleibt für Walter (Feld offen: ${
    wGrau[0]?.feld ? "ja" : "nein"}, Deckkraft ${wGrau[0]?.alpha})`, wGrau);

  const w = await sync(st.doc, { since: 0 }, st.WK);
  const wl = alive(w.changes);
  ok(wl.length === 3 && wl.every((s) => where(s).page === 2) && !wl.some((s) => s.gray && !s.offen) &&
    byName(wl, "wGrau").length === 1 && byName(wl, "mSchwarz").length === 1 && byName(wl, "wBlau").length === 1,
  "Walter, Gerät neu: Schwarz, sein Graues, Blau auf Seite 2; Mathias' Graues nicht", describe(wl));
  ok(mGrau.length === 1 && !w.changes.find((c) => c.id === mGrau[0].id)?.data, "Mathias' verschobenes Graues: bei Walter höchstens als gelöscht",
    w.changes.find((c) => c.id === mGrau[0]?.id));
  const wi = await sync(st.doc, { since: st.wSeq }, st.WK);
  const wil = alive(wi.changes);
  const gone = new Set(wi.changes.filter((c) => !c.data).map((c) => c.id));
  ok(wil.length === 3 && !wil.some((s) => s.gray && !s.offen) && byName(wil, "wGrau").length === 1 &&
    [st.ids.mSchwarz, st.ids.wGrau, st.ids.wBlau].every((id) => gone.has(id)),
  "Walter, Gerät von vorher (fortlaufend): die drei alten weg, die drei neuen da, nichts Privates", describe(wil));
  const r = await api("GET", `/s/${st.token}/data`, { key: null });
  const g = (r.data.strokes || []).map((s) => ({ id: s.id, ...info(typeof s.data === "string" ? s.data : JSON.stringify(s)) }));
  ok(r.status === 200 && g.length === 3 && !g.some((s) => s.gray && !s.offen), "Gast lädt neu: drei Striche, ohne Mathias' Graues", describe(g));
  const ch = await api("GET", `/s/${st.token}/changes?since=${st.guestSeq}&pv=${st.pv}&dv=${st.dv}`, { key: null });
  const gc = alive(ch.data.changes || []);
  ok(ch.status === 200 && !gc.some((s) => s.gray && !s.offen), "Gast fortlaufend: nichts Privates", { pages: ch.data.pages, n: gc.length });
  console.log(`\n${passes} ok, ${failures} FAIL`);
  process.exit(failures ? 1 : 0);
}

console.error("PHASE=vorher, nachher oder app-ersatz");
process.exit(2);

// Test der Werkzeuge für Sati in der Claude-App (Wunsch 24.12.): notizbuch_projekt_datei_anhaengen und
// notizbuch_notiz_schreiben (src/mcp.js, src/projekte.js) gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen
// den echten. Den Helfer spielt der Test selbst: Er meldet die Aufträge als erledigt oder gescheitert, während der
// Connector noch wartet (das echte Anhängen und Zeichnen prüft claude-fragen/test/sati-helper-test.mjs).
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/sati.mjs
import { createHmac } from "node:crypto";

const BASE = process.env.BASE || "http://127.0.0.1:8792";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ""); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
const mcpKey = createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
const MCP = `${BASE}/mcp/${mcpKey}`;
let nextId = 1;
const rpc = async (method, params) => {
  const r = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }) });
  return (await r.json()).result;
};
const call = (name, args) => rpc("tools/call", { name, arguments: args });
const txt = (res) => res?.content?.find((c) => c.type === "text")?.text || "";
async function api(method, p, { json, key = KEY } = {}) {
  const h = { Authorization: `Bearer ${key}` };
  if (json !== undefined) h["content-type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const R = Math.random().toString(36).slice(2, 7);
const ME = "me" + R, K = ME.toLowerCase();
const now = Date.now() / 1000;
const uuid = () => crypto.randomUUID().toUpperCase();
const ops = async () => (await api("GET", "/api/projekte")).data.ops.filter((o) => o.k === K);
const open = async () => (await ops()).filter((o) => o.status === "offen");
const finish = (id, okFlag, meldung) => api("POST", `/api/projekte/ops/${id}`, { json: { ok: okFlag, meldung } });
/// Ein Werkzeug aufrufen und, während der Connector wartet, den Auftrag wie der Helfer melden (pick: welcher)
async function answered(name, args, pick, okFlag, meldung) {
  const pending = call(name, args);
  const op = await waitFor(async () => (await open()).find(pick), 5000, 50);
  if (op) await finish(op.id, okFlag, meldung);
  return { op, res: await pending };
}
const files = [{ pfad: "GESPRAECHE.md", size: 100, modified: now }, { pfad: "CLAUDE.md", size: 50, modified: now },
  { pfad: "SATI.md", size: 40, modified: now }];
const report = (extra = []) => api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ME, name: "me", dateien: files }, ...extra] } });

console.log("Vorbereitung: Projekt me, Dokumente darin");
let r = await report();
ok(r.status === 200, "Projekt gemeldet", r.data);
const doc = async (title, extra = {}) => {
  const id = uuid();
  await api("PUT", `/api/library/${id}`, { json: { id, title, kind: "notebook", created: now, modified: now, pageCount: 2, folder: ME, ...extra } });
  return id;
};
const NB = "Notizen 3. Dez. 2026 22:07";
const nb = await doc(NB);
const pdfDoc = await doc("Self-Therapy", { kind: "pdf", pageCount: 300 });
const listDoc = await doc("todo liste", { pageCount: 1 });
r = await api("PUT", `/api/listen/todo-${R}`, { json: { title: "todo liste", doc: listDoc, entries: [] } });
ok(r.status === 200, "eine Liste im Ordner", r.data);
await doc("Doppelt");
await doc("Doppelt");
await doc("Nur in temp", { folder: "temp" });
await doc("Weg", { deleted: true });

console.log("Werkzeuge und Hinweise");
const tools = (await rpc("tools/list", {})).tools;
const tA = tools.find((t) => t.name === "notizbuch_projekt_datei_anhaengen");
const tN = tools.find((t) => t.name === "notizbuch_notiz_schreiben");
ok(tA && JSON.stringify(tA.inputSchema.required) === JSON.stringify(["projekt", "pfad", "text"]) && tA.annotations.destructiveHint === false,
  "notizbuch_projekt_datei_anhaengen: projekt, pfad, text", tA);
ok(tN && JSON.stringify(tN.inputSchema.required) === JSON.stringify(["projekt", "dokument", "text"]) &&
  tN.inputSchema.properties.seite.type === "integer" && /Remove Claude's Notes/.test(tN.description), "notizbuch_notiz_schreiben", tN);
ok(/notizbuch_projekt_datei_anhaengen/.test(tools.find((t) => t.name === "notizbuch_projekt_datei_schreiben").description),
  "datei_schreiben verweist aufs Anhängen");
const instr = (await rpc("initialize", { protocolVersion: "2025-06-18" })).instructions || "";
ok(/notizbuch_projekt_datei_anhaengen/.test(instr) && /notizbuch_notiz_schreiben/.test(instr), "instructions nennen beide", instr.slice(-500));

console.log("Anhängen: was abgelehnt wird");
let res = await call("notizbuch_projekt_datei_anhaengen", { projekt: "gibtsnicht" + R, pfad: "GESPRAECHE.md", text: "x" });
ok(res.isError && /Projekt-Ordner: .*me/.test(txt(res)), "unbekanntes Projekt nennt die bekannten", txt(res));
for (const bad of ["../x.md", "a.sh", "notizbuch.json", ".git/x.md", "/etc/passwd"]) {
  res = await call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: bad, text: "x", neu: true });
  ok(res.isError && /pfad ungültig/.test(txt(res)), `abgelehnt: ${bad}`, txt(res));
}
res = await call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "GESPRAECHE.md", text: "  \n " });
ok(res.isError && /text fehlt/.test(txt(res)), "leerer Text", txt(res));
res = await call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "GESPRAECHE.md", text: "x".repeat(100001) });
ok(res.isError && /100 000/.test(txt(res)), "zu viel auf einmal", txt(res));
res = await call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "GESPRAECH.md", text: "x" });
ok(res.isError && /GESPRAECH\.md gibt es im Mac-Ordner/.test(txt(res)) && /GESPRAECHE\.md/.test(txt(res)) && /neu: true/.test(txt(res)),
  "Datei, die es nicht gibt: nennt die vorhandenen und neu", txt(res));
ok(!(await open()).length, "dabei kein Auftrag entstanden", await open());

console.log("Anhängen: der Mac meldet erledigt, während der Connector wartet");
let a = await answered("notizbuch_projekt_datei_anhaengen",
  { projekt: ME.toUpperCase(), pfad: "gespraeche.md", text: "\n## 24.12.2026 · Gespräch in der App\nFesthalten: a", nachricht: "Gespräch 24.12." },
  (o) => o.kind === "anhaengen", true, "48 Zeichen");
ok(a.op && a.op.pfad === "GESPRAECHE.md" && a.op.inhalt === "\n## 24.12.2026 · Gespräch in der App\nFesthalten: a" &&
  a.op.nachricht === "Gespräch 24.12." && !a.op.neu, "Auftrag: in der Schreibweise des Macs, Text unverändert (auch die Leerzeile)", a.op);
ok(!a.res.isError && txt(a.res) === `An GESPRAECHE.md im Mac-Ordner von „${ME}“ angehängt (48 Zeichen).`, "Claude erfährt es gleich", txt(a.res));
r = await api("GET", `/api/projekte/ops/${a.op.id}`);
ok(r.status === 200 && r.data.status === "erledigt" && r.data.meldung === "48 Zeichen" && r.data.kind === "anhaengen", "Stand des Auftrags", r.data);
ok((await ops()).find((o) => o.id === a.op.id)?.inhalt === undefined, "der Text liegt danach nicht mehr am Server");
r = await api("GET", "/api/projekte/ops/gibtsnicht");
ok(r.status === 404 && r.data.code === "gone", "unbekannter Auftrag: 404", r.data);

console.log("Anhängen: der Mac meldet einen Fehler");
a = await answered("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "SATI.md", text: "x" }, (o) => o.pfad === "SATI.md", false,
  "Am Mac nicht angehängt: ENOSPC");
ok(a.res.isError && txt(a.res) === "Nicht angehängt: Am Mac nicht angehängt: ENOSPC", "als Fehler", txt(a.res));

console.log("Anhängen: mehrere bleiben alle, in ihrer Reihenfolge, auch neben einer ganzen Datei");
const q1 = await api("POST", `/api/projekte/${ME}/anhaengen`, { json: { pfad: "CLAUDE.md", text: "eins" } });
const q2 = await api("POST", `/api/projekte/${ME}/anhaengen`, { json: { pfad: "CLAUDE.md", text: "zwei" } });
res = await call("notizbuch_projekt_datei_schreiben", { projekt: ME, pfad: "CLAUDE.md", inhalt: "# ganz neu\n" });
ok(q1.status === 200 && q2.status === 200 && q1.data.id !== q2.data.id && !res.isError, "angenommen", [q1.data, q2.data, txt(res)]);
let o = (await open()).filter((x) => x.pfad === "CLAUDE.md");
ok(o.length === 3 && o[0].inhalt === "eins" && o[1].inhalt === "zwei" && o[2].kind === "datei" && o[0].created < o[1].created,
  "drei Aufträge, die angehängten zuerst (die ganze Datei löscht sie nicht)", o.map((x) => [x.kind, x.inhalt, x.created]));
await call("notizbuch_projekt_datei_schreiben", { projekt: ME, pfad: "CLAUDE.md", inhalt: "# noch neuer\n" });
o = (await open()).filter((x) => x.pfad === "CLAUDE.md");
ok(o.length === 3 && o[2].inhalt === "# noch neuer\n", "eine zweite ganze Datei ersetzt nur die erste", o.map((x) => [x.kind, x.inhalt]));
for (const x of o) await finish(x.id, true, "ok");

console.log("Anhängen: neu");
r = await api("POST", `/api/projekte/${ME}/anhaengen`, { json: { pfad: "notizen/neu.md", text: "Erste Zeile", neu: true } });
o = (await open()).find((x) => x.id === r.data.id);
ok(r.status === 200 && o?.neu === true && o.pfad === "notizen/neu.md", "Datei, die es noch nicht gibt, mit neu: true", [r.data, o]);
await finish(r.data.id, true, "11 Zeichen, Datei neu angelegt");

console.log("Anhängen: der Mac schläft (der Connector wartet 15 s)");
const t0 = Date.now();
res = await call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "GESPRAECHE.md", text: "später" });
const waited = Date.now() - t0;
ok(!res.isError && /wartet auf den Mac/.test(txt(res)) && /Nicht noch einmal schicken/.test(txt(res)) && waited > 14000 && waited < 25000,
  `sagt es nach ${Math.round(waited / 1000)} s, ohne Fehler`, txt(res));
o = (await open()).filter((x) => x.inhalt === "später");
ok(o.length === 1, "der Auftrag bleibt für später", o);
await finish(o[0].id, true, "6 Zeichen");

console.log("Lieferungen in notizbuch_projekte");
let pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: ME })));
pj = Array.isArray(pj) ? pj[0] : pj;
const lf = pj?.lieferungen || [];
ok(lf.some((x) => x.pfad === "notizen/neu.md" && x.angehaengt === true && x.status === "erledigt") &&
  lf.some((x) => x.pfad === "CLAUDE.md" && !x.angehaengt), "angehängt: true nur beim Angehängten", lf);

console.log("notizbuch_projekte: PDFs gekennzeichnet, nur die letzten 20 Lieferungen");
const before = (await ops()).length;
for (let i = 0; i < 22; i++) {
  const q = await api("POST", `/api/projekte/${ME}/anhaengen`, { json: { pfad: "SATI.md", text: `Zeile ${i}` } });
  await finish(q.data.id, true, `Zeile ${i}`);
}
pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: ME })));
pj = Array.isArray(pj) ? pj[0] : pj;
ok(pj.lieferungen.length === 20 && pj.lieferungen.at(-1).meldung === "Zeile 21" && pj.lieferungen[0].meldung === "Zeile 2" &&
  pj.lieferungen_davor === before + 2, "die neuesten 20, ältere gezählt", { n: pj.lieferungen.length, davor: pj.lieferungen_davor, before });
ok(pj.dokumente.find((d) => d.titel === "Self-Therapy")?.pdf === true && pj.dokumente.find((d) => d.titel === NB)?.pdf === undefined,
  "PDF: pdf: true, Notizbuch ohne", pj.dokumente);

console.log("Anhängen: der Auftrag verschwindet (das Projekt meldet der Mac nicht mehr)");
let pending = call("notizbuch_projekt_datei_anhaengen", { projekt: ME, pfad: "GESPRAECHE.md", text: "weg" });
await waitFor(async () => (await open()).some((x) => x.inhalt === "weg"), 5000, 50);
await api("PUT", "/api/projekte", { json: { projekte: [] } });
res = await pending;
ok(res.isError && /verschwunden/.test(txt(res)), "Fehler statt Warten", txt(res));
await report();

console.log("Notiz: was abgelehnt wird");
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: "Gibt es nicht", text: "x" });
ok(res.isError && /kein Dokument „Gibt es nicht“/.test(txt(res)) && txt(res).includes(`„${NB}“`) && !/Nur in temp|„Weg“/.test(txt(res)),
  "unbekanntes Dokument: nennt die des Ordners (ohne gelöschte und fremde)", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: "Nur in temp", text: "x" });
ok(res.isError && /kein Dokument/.test(txt(res)), "nur im Ordner des Projekts", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: "self-therapy", text: "x" });
ok(res.isError && /ist ein PDF/.test(txt(res)), "PDF: abgelehnt", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: "todo liste", text: "Milch" });
ok(res.isError && /ist eine Liste/.test(txt(res)) && /notizbuch_liste_eintragen/.test(txt(res)), "Liste: verweist aufs Eintragen", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: "Doppelt", text: "x" });
ok(res.isError && /heißen 2 Dokumente/.test(txt(res)), "zwei gleichen Namens", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: NB, text: " " });
ok(res.isError && /text fehlt/.test(txt(res)), "leere Notiz", txt(res));
res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: NB, text: "x".repeat(8001) });
ok(res.isError && /8000/.test(txt(res)), "zu lang", txt(res));
for (const [seite, want] of [[0, /ab 1/], [4, /höchstens 3/], [1.5, /ab 1/], ["zwei", /ab 1/]]) {
  res = await call("notizbuch_notiz_schreiben", { projekt: ME, dokument: NB, text: "x", seite });
  ok(res.isError && want.test(txt(res)), `seite ${JSON.stringify(seite)} abgelehnt`, txt(res));
}
res = await call("notizbuch_notiz_schreiben", { projekt: "gibtsnicht" + R, dokument: NB, text: "x" });
ok(res.isError && /Projekt-Ordner/.test(txt(res)), "unbekanntes Projekt", txt(res));
ok(!(await open()).length, "dabei kein Auftrag entstanden", await open());

console.log("Notiz: der Mac zeichnet und sagt, wo sie steht");
const where = `Steht in „${NB}“ auf Seite 2, unter dem Geschriebenen, als Claudes Tinte (31 Striche).`;
a = await answered("notizbuch_notiz_schreiben",
  { projekt: ME, dokument: "notizen 3. dez. 2026 22:07", text: "Sati: **wichtig** $x^2$", seite: "2", farbe: "Rot", groesse: "groß" },
  (x) => x.kind === "notiz", true, where);
ok(a.op && a.op.doc === nb && a.op.titel === NB && a.op.inhalt === "Sati: **wichtig** $x^2$" && a.op.seite === 2 && a.op.farbe === "red" &&
  a.op.groesse === "large" && !a.op.neue_seite, "Auftrag: Dokument, Titel, Seite, Farbe und Größe übersetzt", a.op);
ok(!a.res.isError && txt(a.res) === where, "Claude bekommt die Meldung des Macs", txt(a.res));
a = await answered("notizbuch_notiz_schreiben", { projekt: ME, dokument: NB, text: "neu", neue_seite: true, farbe: "lila", größe: "riesig" },
  (x) => x.kind === "notiz", false, "Am Mac ist die Tinte ausgeschaltet (config.json: \"tinte\": false).");
ok(a.op && a.op.neue_seite === true && a.op.farbe === "blue" && a.op.groesse === "normal" && a.op.seite === undefined,
  "Vorgaben: blau, normal; neue_seite", a.op);
ok(a.res.isError && /^Nicht geschrieben: Am Mac ist die Tinte ausgeschaltet/.test(txt(a.res)), "Fehler des Macs kommt an", txt(a.res));
pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: ME })));
pj = Array.isArray(pj) ? pj[0] : pj;
ok((pj?.lieferungen || []).some((x) => x.notiz === NB && x.seite === 2 && x.status === "erledigt" && !x.pfad),
  "Lieferungen: notiz und seite statt pfad", pj?.lieferungen);

console.log("Konten (etwa Walter) dürfen beides nicht");
const W = "sati" + R;
await api("PUT", `/api/konten/${W}`, { json: { name: "Test", wurzel: "Test" + R } });
const WK = (await api("POST", `/api/konten/${W}/schluessel`)).data.schluessel;
r = await api("POST", `/api/projekte/${ME}/anhaengen`, { json: { pfad: "GESPRAECHE.md", text: "x" }, key: WK });
const r2 = await api("POST", `/api/projekte/${ME}/notiz`, { json: { dokument: NB, text: "x" }, key: WK });
const r3 = await api("GET", `/api/projekte/ops/${a.op.id}`, { key: WK });
ok(r.status === 403 && r2.status === 403 && r3.status === 403, "403", [r.status, r2.status, r3.status]);
await api("DELETE", `/api/konten/${W}`);

console.log("Aufräumen");
await api("PUT", `/api/listen/todo-${R}`, { json: { remove: true } });
for (const x of await open()) await finish(x.id, true, "aufgeräumt");
await api("PUT", "/api/projekte", { json: { projekte: [] } });

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

// Test der Projekt-Ordner (src/projekte.js, Connector-Werkzeuge notizbuch_projekt*) gegen einen lokalen Server mit
// Wegwerf-Schlüssel, nie gegen den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/projekte.mjs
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
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); }
};
const mcpKey = createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
const MCP = `${BASE}/mcp/${mcpKey}`;
let nextId = 1;
const call = async (name, args) => {
  const r = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }) });
  return (await r.json()).result;
};
const txt = (res) => res?.content?.find((c) => c.type === "text")?.text || "";
async function api(method, p, { json, body, headers } = {}) {
  const h = { Authorization: `Bearer ${KEY}`, ...(headers || {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}
const lib = async () => (await api("GET", "/api/library")).data;
const pdf = (s) => new TextEncoder().encode("%PDF-1.4\n" + s + "\n%%EOF");
const R = Math.random().toString(36).slice(2, 7);
const ORD = "SKR" + R, ME = "me" + R;
const now = Date.now() / 1000;

console.log("Der Helfer meldet die Projekt-Ordner");
const latexDoc = crypto.randomUUID().toUpperCase();
await api("PUT", `/api/library/${latexDoc}`, { json: { id: latexDoc, title: "skript", kind: "pdf", created: now, modified: now, pageCount: 3, folder: ORD } });
await api("PUT", `/api/pdf/${latexDoc}`, { body: pdf("latex"), headers: { "content-type": "application/pdf" } });
let r = await api("PUT", "/api/projekte", { json: { projekte: [
  { ordner: ORD, name: "SKR", latex: [{ doc: latexDoc, datei: "skript.tex" }], dateien: [{ pfad: "skript.tex", size: 10, modified: now }] },
  { ordner: ME, name: "me" }, { ordner: "temp", name: "x" }, { ordner: ME.toUpperCase(), name: "doppelt" },
] } });
ok(r.status === 200 && r.data.projekte === 2, "zwei Projekte (temp und doppelte nicht)", r.data);
let L = await lib();
ok(Array.isArray(L.projekte) && L.projekte.some((p) => p.ordner === ORD && p.name === "SKR") && !L.projekte.some((p) => p.ordner === "temp"),
  "Bibliothek nennt die Projekt-Ordner (für die Farbe in der App)", L.projekte);
r = await api("PUT", `/api/projekte/${ORD.toLowerCase()}/dateien`, { json: { alle: true, set: [
  { pfad: "skript.tex", text: "\\documentclass{article}\nHallo", modified: now }, { pfad: "CLAUDE.md", text: "# Gedächtnis", modified: now },
] } });
ok(r.status === 200, "Spiegel der Textdateien", r.data);

console.log("Connector: Projekte zeigen und lesen");
let t = txt(await call("notizbuch_projekte", {}));
ok(t.includes(ORD) && t.includes("aus_latex") && t.includes("skript.tex") && t.includes(ME), "notizbuch_projekte", t);
t = txt(await call("notizbuch_projekte", { projekt: "skr" }));
ok(t.includes(ORD) && !t.includes(`"${ME}"`), "nach Name des Mac-Ordners gefiltert", t);
t = txt(await call("notizbuch_projekt_datei_lesen", { projekt: ORD, pfad: "skript.tex" }));
ok(t.includes("\\documentclass{article}\nHallo"), "Datei lesen", t);
t = txt(await call("notizbuch_projekt_datei_lesen", { projekt: "SKR" }));
ok(t.includes("CLAUDE.md") && t.includes("skript.tex"), "Liste der Dateien", t);
let res = await call("notizbuch_projekt_datei_lesen", { projekt: "gibtsnicht" });
ok(res.isError && /Projekt-Ordner: .*SKR/.test(txt(res)), "unbekanntes Projekt nennt die bekannten", txt(res));

console.log("Connector: Datei in den Mac-Ordner schreiben");
for (const bad of ["../x.tex", ".notizbuch/a.tex", "notizbuch.json", "a.sh", "/etc/passwd", "x/../../y.md", ".git/config"]) {
  res = await call("notizbuch_projekt_datei_schreiben", { projekt: ORD, pfad: bad, inhalt: "x" });
  ok(res.isError, `abgelehnt: ${bad}`, txt(res));
}
res = await call("notizbuch_projekt_datei_schreiben", { projekt: ORD, pfad: "./kapitel/2.tex", inhalt: "Neu", nachricht: "Kapitel 2" });
ok(!res.isError && /kapitel\/2\.tex/.test(txt(res)), "Auftrag angenommen", txt(res));
await call("notizbuch_projekt_datei_schreiben", { projekt: ORD, pfad: "kapitel/2.tex", inhalt: "Neuer", nachricht: "nochmal" });
let all = (await api("GET", "/api/projekte")).data;
let ops = all.ops.filter((o) => o.k === ORD.toLowerCase());
ok(ops.length === 1 && ops[0].inhalt === "Neuer" && ops[0].pfad === "kapitel/2.tex" && ops[0].status === "offen", "nur der letzte Auftrag je Datei zählt", ops);
r = await api("POST", `/api/projekte/ops/${ops[0].id}`, { json: { ok: false, meldung: "Mac-Ordner fehlt" } });
all = (await api("GET", "/api/projekte")).data;
ops = all.ops.filter((o) => o.k === ORD.toLowerCase());
ok(ops[0].status === "fehler" && ops[0].meldung === "Mac-Ordner fehlt" && ops[0].inhalt === undefined, "Fehler gemeldet, Inhalt weg", ops);
t = txt(await call("notizbuch_projekte", { projekt: ORD }));
ok(t.includes("Mac-Ordner fehlt"), "Connector sieht den Fehler", t);

console.log("Connector: ablegen (neu und neue Fassung)");
t = txt(await call("notizbuch_projekt_ablegen", { projekt: ORD, markdown: "# Übersicht\n\nErste Fassung" }));
ok(t.includes(`Ordner „${ORD}“ angekommen`) && t.includes("Übersicht"), "Markdown neu im Projekt-Ordner", t);
L = await lib();
const md = L.docs.find((d) => d.folder === ORD && d.title === "Übersicht");
ok(md && md.source === "md" && md.kind === "pdf" && !md.hasPDF, "liegt im Ordner, nicht in temp, wartet aufs Setzen", md);
await api("PUT", `/api/pdf/${md.id}?ifMissing=1`, { body: pdf("erste"), headers: { "content-type": "application/pdf" } });
await api("PUT", `/api/library/${md.id}`, { json: { ...md, pageCount: 1, modified: now + 1 } });
t = txt(await call("notizbuch_projekt_ablegen", { projekt: ORD, title: "übersicht", markdown: "# Übersicht\n\nZweite Fassung" }));
ok(/Neue Fassung von „Übersicht“/.test(t), "gleicher Titel (Groß/klein egal) = neue Fassung", t);
L = await lib();
let d = L.docs.find((x) => x.id === md.id);
ok(d.neu && d.neu.type === "md" && d.neu.v > 0, "Bibliothek meldet die wartende Fassung", d);
ok(L.docs.filter((x) => x.folder === ORD && x.title === "Übersicht").length === 1, "kein zweites Dokument");
r = await api("GET", `/api/neu/${md.id}`);
ok(new TextDecoder().decode(r.data).includes("Zweite Fassung"), "App holt die neue Fassung");
r = await api("PUT", `/api/neu/${md.id}?v=${d.neu.v - 5000}&pages=2`, { body: pdf("veraltet"), headers: { "content-type": "application/pdf" } });
ok(r.data.ok === false && r.data.stale, "veraltete Fassung abgelehnt", r.data);
const before = d;
r = await api("PUT", `/api/neu/${md.id}?v=${d.neu.v}&pages=2`, { body: pdf("zweite"), headers: { "content-type": "application/pdf" } });
ok(r.data.ok === true && r.data.pageCount === 2, "übernommen", r.data);
L = await lib();
d = L.docs.find((x) => x.id === md.id);
ok(!d.neu && d.pageCount === 2 && d.pdfVersion > (before.pdfVersion || 0) && d.pagesVersion === d.pdfVersion && d.modified > before.modified,
  "neue pdfVersion, Seitenzahl, nichts wartet mehr", d);
r = await api("GET", `/api/pdf/${md.id}`);
ok(new TextDecoder().decode(r.data).includes("zweite"), "das neue PDF gilt");
r = await api("PUT", `/api/neu/${md.id}?v=${before.neu.v}&pages=2`, { body: pdf("doppelt"), headers: { "content-type": "application/pdf" } });
ok(r.data.ok === false && r.data.gone, "zweites Gerät: schon übernommen", r.data);

res = await call("notizbuch_projekt_ablegen", { projekt: ORD, title: "Skript", pdf_base64: Buffer.from(pdf("x")).toString("base64") });
ok(res.isError && /LaTeX/.test(txt(res)) && /datei_schreiben/.test(txt(res)), "LaTeX-Dokument: verweist auf die Quelle", txt(res));
t = txt(await call("notizbuch_projekt_ablegen", { projekt: ME, title: "Plan", pdf_base64: Buffer.from(pdf("plan")).toString("base64") }));
L = await lib();
ok(L.docs.some((x) => x.folder === ME && x.title === "Plan" && x.hasPDF), "PDF neu im anderen Projekt", t);
t = txt(await call("notizbuch_markdown_senden", { markdown: "# Eingang " + R }));
L = await lib();
ok(L.docs.some((x) => x.folder === "temp" && x.title === "Eingang " + R), "Eingang wie bisher in temp");

console.log("Projekt verschwindet");
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ME, name: "me" }] } });
all = (await api("GET", "/api/projekte")).data;
ok(!all.projekte.some((p) => p.k === ORD.toLowerCase()) && !all.ops.some((o) => o.k === ORD.toLowerCase()), "samt Aufträgen weg");
r = await api("GET", `/api/projekte/${ORD}/dateien?pfad=skript.tex`);
ok(r.status === 404, "und ohne Spiegel");

console.log("Aus der App: iCloud-Projekt anlegen, neue .tex");
const NEU = "Optimal Transport " + R;
r = await api("POST", `/api/projekte/${encodeURIComponent(NEU)}/anlegen`);
ok(r.status === 200 && r.data.ok && r.data.ordner === NEU, "Auftrag anlegen", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(NEU)}/anlegen`);
all = (await api("GET", "/api/projekte")).data;
ok(all.ops.filter((o) => o.kind === "anlegen" && o.k === NEU.toLowerCase() && o.status === "offen").length === 1 &&
  all.ops.find((o) => o.kind === "anlegen" && o.k === NEU.toLowerCase()).ordner === NEU, "zweimal: ein Auftrag", all.ops);
r = await api("POST", "/api/projekte/temp/anlegen");
ok(r.status === 400, "temp nicht", r.data);
// Der Helfer meldet die Projekte, das neue noch nicht: der Auftrag bleibt
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ME, name: "me" }] } });
all = (await api("GET", "/api/projekte")).data;
ok(all.ops.some((o) => o.kind === "anlegen" && o.k === NEU.toLowerCase()), "Auftrag bleibt, solange es das Projekt nicht gibt");
const anlegen = all.ops.find((o) => o.kind === "anlegen" && o.k === NEU.toLowerCase());
await api("POST", `/api/projekte/ops/${anlegen.id}`, { json: { ok: true } });
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ME, name: "me" }, { ordner: NEU, name: NEU, icloud: true }] } });
L = await lib();
ok(L.projekte.some((p) => p.ordner === NEU && p.icloud === true) && L.projekte.some((p) => p.ordner === ME && !p.icloud),
  "Bibliothek: icloud nur beim iCloud-Projekt", L.projekte);
r = await api("POST", `/api/projekte/${encodeURIComponent(NEU)}/anlegen`);
ok(r.data.ok && r.data.schon, "schon da: kein Auftrag", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(NEU.toLowerCase())}/tex`, { json: { name: "Martingale notes" } });
ok(r.status === 200 && r.data.ok && r.data.ordner === NEU, "Auftrag neue .tex", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(NEU)}/tex`, { json: { name: "" } });
ok(r.status === 400, "ohne Namen nicht", r.data);
r = await api("POST", "/api/projekte/gibtsnicht/tex", { json: { name: "x" } });
ok(r.status === 404, "unbekanntes Projekt", r.data);
all = (await api("GET", "/api/projekte")).data;
const tex = all.ops.find((o) => o.kind === "tex" && o.k === NEU.toLowerCase());
ok(tex && tex.name === "Martingale notes" && tex.status === "offen" && tex.konto === "haupt", "Auftrag für den Helfer (mit dem Konto, das anlegt)", tex);

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

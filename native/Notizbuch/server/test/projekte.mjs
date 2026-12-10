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
const rpc = async (method, params) => {
  const r = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }) });
  return { data: await r.json() };
};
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

console.log("Connector: LaTeX-Stand (gesetzt, Fehler, welche .tex)");
const gesetzt = "2026-12-07T15:02:38.885Z";
r = await api("PUT", "/api/projekte", { json: { projekte: [
  { ordner: ORD, name: "SKR", setzt: "alle", latex: [{ doc: latexDoc, datei: "skript.tex", gesetzt },
    { datei: "kaputt.tex", fehler: "! Undefined control sequence.\nl.3 \\foo" }, { datei: "ohne.tex" }],
    dateien: [{ pfad: "skript.tex", size: 10, modified: now }, { pfad: "kaputt.tex", size: 10, modified: now }] },
  { ordner: ME, name: "me", setzt: [], latex: [] },
] } });
ok(r.status === 200 && r.data.projekte === 2, "Meldung mit gesetzt, fehler, setzt angenommen", r.data);
all = (await api("GET", "/api/projekte")).data;
let pr = all.projekte.find((p) => p.k === ORD.toLowerCase());
ok(pr.setzt === "alle" && pr.latex.length === 2 && pr.latex[0].gesetzt === gesetzt && !pr.latex[1].doc && /Undefined/.test(pr.latex[1].fehler),
  "gespeichert: Dokument mit Zeit, .tex ohne Dokument mit Fehler, .tex ohne beides verworfen", pr);
t = txt(await call("notizbuch_projekte", { projekt: ORD }));
let pj = JSON.parse(t)[0];
let sk = pj.dokumente.find((x) => x.titel === "skript");
ok(sk?.aus_latex === "skript.tex" && sk.gesetzt === gesetzt, "Dokument: aus_latex und gesetzt", sk);
ok(pj.latex_fehler?.length === 1 && pj.latex_fehler[0].datei === "kaputt.tex" && /Undefined control sequence/.test(pj.latex_fehler[0].fehler),
  "latex_fehler nennt die .tex und den Fehler", pj.latex_fehler);
ok(/alle .tex mit \\documentclass/.test(pj.setzt_latex), "setzt_latex: alle", pj.setzt_latex);
pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: ME })))[0];
ok(/^keine/.test(pj.setzt_latex) && !pj.latex_fehler, "setzt_latex: keine (leere Liste)", pj);
r = await rpc("initialize", { protocolVersion: "2025-06-18" });
const instr = r.data.result?.instructions || "";
ok(/\\documentclass/.test(instr) && /notizbuch_projekt_dokument_entfernen/.test(instr) && /latex_fehler/.test(instr) && /\\input/.test(instr),
  "instructions erklären LaTeX in Projekt-Ordnern (neue .tex, \\input, prüfen, entfernen)", instr.slice(-600));

console.log("Connector: Dokument entfernen");
const strokeDoc = async (title) => {
  await call("notizbuch_projekt_ablegen", { projekt: ORD, title, pdf_base64: Buffer.from(pdf(title)).toString("base64") });
  return (await lib()).docs.find((x) => x.folder === ORD && x.title === title && !x.deleted);
};
const abzug = await strokeDoc("Abzug Fassung 2");
ok(abzug?.hasPDF, "Abzug liegt im Ordner", abzug);
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "abzug fassung 2" });
ok(!res.isError && /„Abzug Fassung 2“ ist aus dem Ordner/.test(txt(res)), "ohne Notizen: entfernt (Groß/klein egal)", txt(res));
L = await lib();
d = L.docs.find((x) => x.id === abzug.id);
ok(d?.deleted === true && d.folder === ORD && !d.hasPDF && d.modified > abzug.modified, "Grabstein wie aus der App, PDF weg", d);
r = await api("GET", `/api/pdf/${abzug.id}`);
ok(r.status === 404, "PDF nicht mehr abrufbar");
t = txt(await call("notizbuch_projekte", { projekt: ORD }));
ok(!t.includes("Abzug Fassung 2"), "notizbuch_projekte zeigt es nicht mehr", t);
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Abzug Fassung 2" });
ok(res.isError && /kein Dokument/.test(txt(res)), "zweimal: gibt es nicht mehr", txt(res));

const beschrieben = await strokeDoc("Mit Notizen");
await api("POST", `/api/doc/${beschrieben.id}/sync`, { json: { since: 0, add: [{ id: "s1", data: "{\"p\":[1,2]}" }, { id: "s2", data: "{\"p\":[3,4]}" }], remove: [] } });
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Mit Notizen" });
ok(res.isError && /2 Striche/.test(txt(res)) && /nur Mathias/.test(txt(res)), "mit Strichen: abgelehnt", txt(res));
L = await lib();
ok(L.docs.find((x) => x.id === beschrieben.id && !x.deleted && x.hasPDF), "und bleibt samt PDF");
await api("POST", `/api/doc/${beschrieben.id}/sync`, { json: { since: 0, add: [], remove: ["s1", "s2"] } });
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Mit Notizen" });
ok(!res.isError, "alle Striche wieder radiert: entfernt", txt(res));

const gefragt = await strokeDoc("Mit Frage");
const askForm = new FormData();
askForm.append("meta", JSON.stringify({ anchor: { page: 1, x: 10, y: 20, w: 100, h: 40 } }));
const png = new Uint8Array(200); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpg = new Uint8Array(300); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
askForm.append("question", new Blob([png], { type: "image/png" }), "question.png");
askForm.append("page", new Blob([jpg], { type: "image/jpeg" }), "page.jpg");
r = await api("PUT", `/api/doc/${gefragt.id}/asks/${crypto.randomUUID()}`, { body: askForm });
ok(r.status === 200, "Frage an Claude angelegt", r.data);
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Mit Frage" });
ok(res.isError && /Sprechblasen/.test(txt(res)), "mit Sprechblase: abgelehnt", txt(res));

res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "skript" });
ok(res.isError && /setzt der Mac aus skript\.tex/.test(txt(res)), "aus LaTeX: abgelehnt, nennt die .tex", txt(res));
ok((await lib()).docs.find((x) => x.id === latexDoc && !x.deleted), "LaTeX-Dokument bleibt");

const zwei = crypto.randomUUID().toUpperCase();
await strokeDoc("Doppelt");
await api("PUT", `/api/library/${zwei}`, { json: { id: zwei, title: "Doppelt", kind: "notebook", created: now, modified: now, pageCount: 1, folder: ORD } });
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Doppelt" });
ok(res.isError && /heißen 2 Dokumente/.test(txt(res)), "zwei gleichen Namens: abgelehnt", txt(res));
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Gibt es nicht" });
ok(res.isError && /kein Dokument/.test(txt(res)), "unbekannter Titel", txt(res));
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: "gibtsnicht", titel: "x" });
ok(res.isError && /Projekt-Ordner/.test(txt(res)), "unbekanntes Projekt", txt(res));
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD });
ok(res.isError && /titel fehlt/.test(txt(res)), "ohne Titel", txt(res));
const tempDoc = (await lib()).docs.find((x) => x.folder === "temp" && x.title === "Eingang " + R);
res = await call("notizbuch_projekt_dokument_entfernen", { projekt: ORD, titel: "Eingang " + R });
ok(res.isError && (await lib()).docs.find((x) => x.id === tempDoc.id && !x.deleted), "nur im Ordner des Projekts, nicht in temp", txt(res));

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

console.log("Aus der App: Projekt-Ordner löschen (Mac sichert, legt beiseite, löscht dann die Dokumente)");
const WEG = "Weg " + R;
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ME, name: "me" }, { ordner: NEU, name: NEU, icloud: true },
  { ordner: WEG, name: "weg-am-mac" }] } });
r = await api("POST", "/api/projekte/weg-am-mac/loeschen");
ok(r.status === 404 && r.data.code === "unknown", "nur nach dem Ordner im Notizbuch, nie nach dem Namen am Mac", r.data);
r = await api("POST", "/api/projekte/gibtsnicht/loeschen");
ok(r.status === 404, "unbekanntes Projekt", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(WEG.toLowerCase())}/loeschen`);
ok(r.status === 200 && r.data.ok && r.data.ordner === WEG, "Auftrag loeschen", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(WEG)}/loeschen`);
all = (await api("GET", "/api/projekte")).data;
let weg = all.ops.filter((o) => o.kind === "loeschen" && o.k === WEG.toLowerCase() && o.status === "offen");
ok(weg.length === 1 && weg[0].ordner === WEG && weg[0].konto === "haupt", "zweimal: ein Auftrag, mit Ordner und Konto", weg);
L = await lib();
ok(L.projekte.find((p) => p.ordner === WEG)?.loeschen === true && !L.projekte.some((p) => p.ordner !== WEG && p.loeschen),
  "Bibliothek: loeschen nur beim gelöschten Ordner (die Apps zeigen ihn nicht mehr)", L.projekte);
let pjWeg = JSON.parse(txt(await call("notizbuch_projekte", { projekt: WEG })));
pjWeg = Array.isArray(pjWeg) ? pjWeg[0] : pjWeg;
ok(pjWeg?.wird_geloescht === true && !pjWeg.lieferungen, "Connector: wird_geloescht (nicht als Lieferung)", pjWeg);
// Der Mac kann nicht: das Projekt ist wieder da, mit dem Grund
await api("POST", `/api/projekte/ops/${weg[0].id}`, { json: { ok: false, meldung: "Kein Zugriff" } });
L = await lib();
let wp = L.projekte.find((p) => p.ordner === WEG);
ok(wp && !wp.loeschen && wp.loeschenFehler === "Kein Zugriff", "Fehler am Mac: wieder ohne loeschen, mit Grund", wp);
// Noch einmal: der neue Auftrag zählt, der alte Fehler nicht mehr
r = await api("POST", `/api/projekte/${encodeURIComponent(WEG)}/loeschen`);
L = await lib();
wp = L.projekte.find((p) => p.ordner === WEG);
ok(wp?.loeschen === true && !wp.loeschenFehler, "zweiter Versuch: wieder loeschen, ohne den alten Grund", wp);
all = (await api("GET", "/api/projekte")).data;
weg = all.ops.filter((o) => o.kind === "loeschen" && o.k === WEG.toLowerCase() && o.status === "offen");
await api("PUT", `/api/projekte/${encodeURIComponent(WEG)}/dateien`, { json: { alle: true, set: [{ pfad: "CLAUDE.md", text: "x", modified: now }] } });
await api("POST", `/api/projekte/ops/${weg[0].id}`, { json: { ok: true, meldung: "beiseitegelegt" } });
all = (await api("GET", "/api/projekte")).data;
ok(!all.projekte.some((p) => p.k === WEG.toLowerCase()) && all.projekte.some((p) => p.ordner === ME),
  "erledigt: das Projekt ist gleich weg (nicht erst mit der nächsten Meldung), die anderen bleiben", all.projekte.map((p) => p.ordner));
r = await api("GET", `/api/projekte/${encodeURIComponent(WEG)}/dateien?pfad=CLAUDE.md`);
ok(r.status === 404, "samt Spiegel", r.data);
L = await lib();
ok(!L.projekte.some((p) => p.ordner === WEG), "Bibliothek: kein Projekt mehr", L.projekte);
r = await api("POST", "/api/projekte/temp/loeschen");
ok(r.status === 404, "temp ist nie ein Projekt", r.data);

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

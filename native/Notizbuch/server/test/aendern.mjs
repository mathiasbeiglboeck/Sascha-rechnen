// Test des Werkzeugs notizbuch_projekt_datei_aendern (Wunsch 29.12. aus dem Projekt „Elena“: eine Stelle in einer Datei
// eines Projekts ersetzen, statt die ganze Datei auszuschreiben; src/mcp.js, src/projekte.js) gegen einen lokalen Server
// mit Wegwerf-Schlüssel, nie gegen den echten. Den Helfer spielt der Test selbst: Er meldet die Aufträge als erledigt
// oder gescheitert, während der Connector noch wartet (das echte Ersetzen am Mac prüft
// claude-fragen/test/aendern-helper-test.mjs).
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/aendern.mjs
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
const change = (args) => call("notizbuch_projekt_datei_aendern", args);
const txt = (res) => res?.content?.find((c) => c.type === "text")?.text || "";
async function api(method, p, { json } = {}) {
  const h = { Authorization: `Bearer ${KEY}` };
  if (json !== undefined) h["content-type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const R = Math.random().toString(36).slice(2, 7);
const EL = "Elena" + R, K = EL.toLowerCase();
const now = Date.now() / 1000;
const ops = async () => (await api("GET", "/api/projekte")).data.ops.filter((o) => o.k === K);
const open = async () => (await ops()).filter((o) => o.status === "offen");
const finish = (id, okFlag, meldung) => api("POST", `/api/projekte/ops/${id}`, { json: { ok: okFlag, meldung } });
/// Ein Werkzeug aufrufen und, während der Connector wartet, den Auftrag wie der Helfer melden (pick: welcher)
async function answered(args, pick, okFlag, meldung) {
  const pending = change(args);
  const op = await waitFor(async () => (await open()).find(pick), 5000, 50);
  if (op) await finish(op.id, okFlag, meldung);
  return { op, res: await pending };
}
const files = [{ pfad: "everything on entropy.tex", size: 55000, modified: now }, { pfad: "CLAUDE.md", size: 50, modified: now },
  { pfad: "kapitel/teil 2.tex", size: 900, modified: now }, { pfad: "refs.bib", size: 400, modified: now }];
const report = (kann = ["aendern"]) => api("PUT", "/api/projekte", { json: { projekte: [{ ordner: EL, name: "Elena",
  dateien: files, ...(kann ? { kann } : {}) }] } });
const TEX = "everything on entropy.tex";

console.log("Werkzeug und Hinweise");
const tools = (await rpc("tools/list", {})).tools;
const t = tools.find((x) => x.name === "notizbuch_projekt_datei_aendern");
ok(t && JSON.stringify(t.inputSchema.required) === JSON.stringify(["projekt", "pfad", "alter_text", "neuer_text"]) &&
  t.annotations.destructiveHint === false && t.annotations.readOnlyHint === false, "notizbuch_projekt_datei_aendern: projekt, pfad, alter_text, neuer_text", t);
ok(/genau einmal/.test(t.inputSchema.properties.alter_text.description) && /leer: die Stelle löschen/.test(t.inputSchema.properties.neuer_text.description),
  "alter_text genau einmal, neuer_text leer = löschen", t.inputSchema.properties);
ok(/Sekunden/.test(t.description) && /Minuten/.test(t.description) && /ein Aufruf je Stelle/.test(t.description), "Beschreibung: schnell, eine Stelle je Aufruf", t.description);
const tS = tools.find((x) => x.name === "notizbuch_projekt_datei_schreiben");
ok(/notizbuch_projekt_datei_aendern/.test(tS.description.slice(0, 260)), "datei_schreiben verweist gleich am Anfang aufs Ändern", tS.description.slice(0, 260));
ok(/notizbuch_projekt_datei_aendern/.test(tools.find((x) => x.name === "notizbuch_projekt_ablegen").description), "ablegen verweist für LaTeX-Dokumente darauf");
const instr = (await rpc("initialize", { protocolVersion: "2025-06-18" })).instructions || "";
ok(/eine bestehende \.tex ändern: notizbuch_projekt_datei_aendern/.test(instr) && /nie dafür die ganze Datei neu/.test(instr),
  "instructions: Ändern statt ganz neu schreiben", instr.slice(-1400));

console.log("Ein Helfer ohne das Ändern (meldet kann nicht)");
let r = await report(null);
ok(r.status === 200, "Projekt gemeldet, ohne kann", r.data);
let res = await change({ projekt: EL, pfad: TEX, alter_text: "a", neuer_text: "b" });
ok(res.isError && /kann einzelne Stellen noch nicht ändern/.test(txt(res)) && /notizbuch_projekt_datei_schreiben/.test(txt(res)),
  "gleich abgelehnt, mit dem Weg bis dahin (statt 15 s zu warten)", txt(res));
ok(!(await open()).length, "dabei kein Auftrag entstanden", await open());
r = await report(["aendern", 5, "x".repeat(60)]);
const pr = (await api("GET", "/api/projekte")).data.projekte.find((p) => p.k === K);
ok(JSON.stringify(pr?.kann) === JSON.stringify(["aendern", "x".repeat(40)]), "kann: nur Zeichenketten, gekürzt", pr?.kann);

console.log("Was abgelehnt wird");
res = await change({ projekt: "gibtsnicht" + R, pfad: TEX, alter_text: "a", neuer_text: "b" });
ok(res.isError && new RegExp(`Projekt-Ordner: .*${EL}`).test(txt(res)), "unbekanntes Projekt nennt die bekannten", txt(res));
for (const bad of ["../x.tex", "a.sh", "notizbuch.json", ".git/config.txt", "/etc/passwd", "x.pdf"]) {
  res = await change({ projekt: EL, pfad: bad, alter_text: "a", neuer_text: "b" });
  ok(res.isError && /pfad ungültig/.test(txt(res)), `abgelehnt: ${bad}`, txt(res));
}
res = await change({ projekt: EL, pfad: TEX, alter_text: "", neuer_text: "b" });
ok(res.isError && /alter_text fehlt/.test(txt(res)) && /notizbuch_projekt_datei_anhaengen/.test(txt(res)), "leerer alter_text: verweist fürs Anfügen aufs Anhängen", txt(res));
res = await change({ projekt: EL, pfad: TEX, alter_text: "a" });
ok(res.isError && /neuer_text fehlt/.test(txt(res)), "neuer_text fehlt", txt(res));
res = await change({ projekt: EL, pfad: TEX, alter_text: "gleich", neuer_text: "gleich" });
ok(res.isError && /sind gleich/.test(txt(res)), "alt = neu: nichts zu ändern", txt(res));
res = await change({ projekt: EL, pfad: TEX, alter_text: "x".repeat(60000), neuer_text: "y".repeat(40001) });
ok(res.isError && /100 000/.test(txt(res)), "zu viel auf einmal", txt(res));
res = await change({ projekt: EL, pfad: "entropy.tex", alter_text: "a", neuer_text: "b" });
ok(res.isError && /entropy\.tex gibt es im Mac-Ordner/.test(txt(res)) && txt(res).includes(TEX) && /datei_schreiben/.test(txt(res)),
  "Datei, die es nicht gibt: nennt die vorhandenen", txt(res));
ok(!(await open()).length, "dabei kein Auftrag entstanden", await open());

console.log("Der Mac meldet erledigt, während der Connector wartet");
const ALT = "the entropy $H(X) = -\\sum_x p(x) \\log p(x)$\n";
const NEU = "the Shannon entropy $H(X) = -\\sum_{x} p(x) \\log_2 p(x)$\n";
let a = await answered({ projekt: EL.toUpperCase(), pfad: "Everything On Entropy.TEX", alter_text: ALT, neuer_text: NEU, nachricht: "log base 2" },
  (o) => o.kind === "aendern", true, "Zeile 120, +17 Zeichen, git 1a2b3c4");
ok(a.op && a.op.pfad === TEX && a.op.alt === ALT && a.op.ersatz === NEU && a.op.nachricht === "log base 2" && a.op.src === "api",
  "Auftrag: in der Schreibweise des Macs, Texte unverändert (Backslashes, Zeilenende)", a.op);
ok(!a.res.isError && txt(a.res) === `Geändert in ${TEX} im Mac-Ordner von „${EL}“: Zeile 120, +17 Zeichen, git 1a2b3c4. Eine .tex ` +
  "oder .py setzt der Mac in etwa einer Minute neu ins Notizbuch (prüfen: notizbuch_projekte, gesetzt und latex_fehler).",
  "Claude erfährt es gleich, mit den Zeilen", txt(a.res));
r = await api("GET", `/api/projekte/ops/${a.op.id}`);
ok(r.status === 200 && r.data.status === "erledigt" && r.data.kind === "aendern", "Stand des Auftrags", r.data);
const gone = (await ops()).find((o) => o.id === a.op.id);
ok(gone && gone.alt === undefined && gone.ersatz === undefined && gone.pfad === TEX, "alter und neuer Text liegen danach nicht mehr am Server", gone);

a = await answered({ projekt: EL, pfad: "CLAUDE.md", alter_text: "alt", neuer_text: "" }, (o) => o.pfad === "CLAUDE.md", true, "Zeile 3 gelöscht, −3 Zeichen");
ok(!a.res.isError && a.op.ersatz === "" && txt(a.res) === `Geändert in CLAUDE.md im Mac-Ordner von „${EL}“: Zeile 3 gelöscht, −3 Zeichen.`,
  "leerer neuer_text löscht die Stelle; keine Setz-Zeile bei .md", txt(a.res));

console.log("Auch mit den Namen anderer Werkzeuge (old_string/new_string, alt/neu)");
a = await answered({ projekt: EL, pfad: "refs.bib", old_string: "@article{a,", new_string: "@article{b," }, (o) => o.pfad === "refs.bib", true, "Zeile 1, ±0 Zeichen");
ok(!a.res.isError && a.op?.alt === "@article{a," && a.op.ersatz === "@article{b,", "old_string/new_string", a.op);
a = await answered({ projekt: EL, pfad: "kapitel/teil 2.tex", alt: "x", neu: "y" }, (o) => o.pfad === "kapitel/teil 2.tex", true, "Zeile 1, ±0 Zeichen");
ok(!a.res.isError && a.op?.alt === "x" && a.op.ersatz === "y", "alt/neu", a.op);

console.log("Der Mac lehnt ab (nicht oder mehrfach gefunden)");
a = await answered({ projekt: EL, pfad: TEX, alter_text: "\\section{Gibbs}", neuer_text: "\\section{Gibbs inequality}" }, (o) => o.kind === "aendern",
  false, "alter_text steht 2-mal in der Datei (Zeilen 40, 300): nimm so viel vom Text davor oder danach dazu, dass er nur an einer Stelle vorkommt");
ok(a.res.isError && txt(a.res).startsWith("Nicht geändert: alter_text steht 2-mal in der Datei (Zeilen 40, 300)"), "als Fehler, mit den Zeilen", txt(a.res));
const LONG = `alter_text steht nicht in der Datei (so steht er nur mit anderem Leerraum …; dort genau so: "${"x".repeat(1800)}")`;
a = await answered({ projekt: EL, pfad: TEX, alter_text: "lang", neuer_text: "kurz" }, (o) => o.alt === "lang", false, LONG);
ok(a.res.isError && txt(a.res) === `Nicht geändert: ${LONG}`, "eine lange Meldung (wie die Stelle genau dasteht) kommt ganz an", txt(a.res).length);

console.log("Mehrere bleiben alle, in ihrer Reihenfolge, auch neben einer ganzen Datei");
const q1 = await api("POST", `/api/projekte/${EL}/aendern`, { json: { pfad: TEX, alter_text: "eins", neuer_text: "1" } });
const q2 = await api("POST", `/api/projekte/${EL}/aendern`, { json: { pfad: TEX, alter_text: "zwei", neuer_text: "2" } });
res = await call("notizbuch_projekt_datei_schreiben", { projekt: EL, pfad: TEX, inhalt: "\\documentclass{article}\n" });
ok(q1.status === 200 && q2.status === 200 && q1.data.id !== q2.data.id && q1.data.pfad === TEX && !res.isError, "angenommen", [q1.data, q2.data, txt(res)]);
let o = (await open()).filter((x) => x.pfad === TEX);
ok(o.length === 3 && o[0].alt === "eins" && o[1].alt === "zwei" && o[2].kind === "datei" && o[0].created < o[1].created && o[1].created < o[2].created,
  "drei Aufträge, die Änderungen zuerst (die ganze Datei löscht sie nicht)", o.map((x) => [x.kind, x.alt, x.created]));
for (const x of o) await finish(x.id, true, "ok");
r = await api("POST", `/api/projekte/${EL}/aendern`, { json: { pfad: TEX, alter_text: 5, neuer_text: "x" } });
ok(r.status === 400 && r.data.code === "alt", "über die API: alter_text keine Zeichenkette", r.data);

console.log("Der Mac schläft (der Connector wartet 15 s)");
const t0 = Date.now();
res = await change({ projekt: EL, pfad: TEX, alter_text: "später", neuer_text: "bald" });
const waited = Date.now() - t0;
ok(!res.isError && /wartet auf den Mac/.test(txt(res)) && /genau einmal/.test(txt(res)) && /Nicht noch einmal schicken/.test(txt(res)) &&
  waited > 14000 && waited < 25000, `sagt es nach ${Math.round(waited / 1000)} s, ohne Fehler`, txt(res));
o = (await open()).filter((x) => x.alt === "später");
ok(o.length === 1, "der Auftrag bleibt für später", o);
await finish(o[0].id, false, "alter_text steht nicht in der Datei");

console.log("Lieferungen in notizbuch_projekte");
let pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: EL })));
pj = Array.isArray(pj) ? pj[0] : pj;
const lf = pj?.lieferungen || [];
ok(lf.some((x) => x.pfad === "CLAUDE.md" && x.geaendert === true && x.status === "erledigt") &&
  lf.some((x) => x.pfad === TEX && x.geaendert === true && x.status === "fehler" && /2-mal/.test(x.meldung)) &&
  lf.some((x) => x.pfad === TEX && !x.geaendert && x.status === "erledigt"), "geändert: true nur bei Änderungen, mit Meldung", lf);
ok(pj.kann === undefined && !JSON.stringify(pj).includes("ersatz"), "notizbuch_projekte zeigt weder kann noch Texte", pj);
ok(lf.some((x) => x.meldung?.length === 301 && x.meldung.endsWith("…")) && lf.every((x) => !x.meldung || x.meldung.length <= 301),
  "dort lange Meldungen gekürzt", lf.map((x) => x.meldung?.length));

console.log("Der Auftrag verschwindet (das Projekt meldet der Mac nicht mehr)");
const pending = change({ projekt: EL, pfad: TEX, alter_text: "weg", neuer_text: "da" });
await waitFor(async () => (await open()).some((x) => x.alt === "weg"), 5000, 50);
await api("PUT", "/api/projekte", { json: { projekte: [] } });
res = await pending;
ok(res.isError && /verschwunden/.test(txt(res)), "Fehler statt Warten", txt(res));

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

// Test der Konten, geteilten Ordner, Nutzung (src/konten.js) und Lücken (src/luecken.js) gegen einen lokalen Server mit
// Wegwerf-Schlüssel, nie gegen den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/konten.mjs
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
async function api(method, p, { json, body, headers, key = KEY } = {}) {
  const h = { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(headers || {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}
const R = Math.random().toString(36).slice(2, 6);
const W = "walter" + R, WROOT = "Walter" + R;
const uuid = () => crypto.randomUUID().toUpperCase();
const now = () => Date.now() / 1000;
const meta = (id, folder, extra = {}) => ({ id, title: "Dok " + id.slice(0, 4), kind: "notebook", created: now(), modified: now(),
  pageCount: 1, ...(folder !== undefined ? { folder } : {}), ...extra });
const lib = async (key = KEY, alle = false) => (await api("GET", `/api/library${alle ? "?alle=1" : ""}`, { key })).data;
const find = (L, id) => L.docs.find((d) => d.id === id);
const PNG = (n = 200) => { const b = new Uint8Array(n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const JPG = (n = 300) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
function form(m) {
  const f = new FormData();
  f.append("meta", JSON.stringify(m));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  return f;
}

console.log("Konten anlegen (nur mit dem Hauptschlüssel)");
let r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: WROOT } });
ok(r.status === 200 && r.data.wurzel === WROOT, "Konto Walter mit Wurzel", r.data);
r = await api("POST", `/api/konten/${W}/schluessel`);
const WK = r.data.schluessel;
ok(r.status === 200 && new RegExp(`^${W}\\.[A-Za-z0-9_-]{32}$`).test(WK), "Schlüssel für Walter", r.data);
r = await api("GET", "/api/konten", { key: WK });
ok(r.status === 403, "Walter darf keine Konten verwalten", r);
r = await api("PUT", `/api/konten/x${R}`, { json: { name: "X", wurzel: WROOT } });
ok(r.status === 409, "dieselbe Wurzel kein zweites Mal", r.data);
r = await api("GET", "/api/library", { key: WK.slice(0, -1) + (WK.endsWith("A") ? "B" : "A") });
ok(r.status === 401, "falscher Kontoschlüssel: 401", r.status);
r = await api("GET", "/api/library", { key: "niemand.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
ok(r.status === 401, "unbekanntes Konto: 401", r.status);
r = await api("GET", "/api/ich", { key: WK });
ok(r.status === 200 && r.data.ich?.id === W && r.data.ich?.name === "Walter" && r.data.konten.some((k) => k.id === "haupt"),
  "Walter weiß, wer er ist, und kann mit Mathias teilen", r.data);

console.log("Getrennte Bibliotheken");
const mDoc = uuid(), mJux = uuid(), mJux2 = uuid(), JUX = "JUX" + R;
await api("PUT", `/api/library/${mDoc}`, { json: meta(mDoc, "Privat" + R) });
await api("PUT", `/api/library/${mJux}`, { json: meta(mJux, JUX) });
await api("PUT", `/api/library/${mJux2}`, { json: meta(mJux2, JUX) });
const wDoc = uuid();
r = await api("PUT", `/api/library/${wDoc}`, { key: WK, json: meta(wDoc, "Paper") });
ok(r.status === 200 && r.data.folder === "Paper", "Walter legt ein Dokument in „Paper“ an (sieht seinen Ordnernamen)", r.data);
let LW = await lib(WK), LM = await lib(), LA = await lib(KEY, true);
ok(find(LW, wDoc)?.folder === "Paper" && !find(LW, mDoc) && !find(LW, mJux), "Walter sieht nur seins", LW.docs.map((d) => d.folder));
ok(!find(LM, wDoc) && find(LM, mDoc), "Mathias' App sieht Walters Dokument nicht", LM.docs.length);
ok(find(LA, wDoc)?.folder === `${WROOT}/Paper` && find(LA, wDoc)?.ersteller === W, "der Helfer (?alle=1) sieht es mit echtem Ordner", find(LA, wDoc));
ok(LW.konto?.id === W && LM.konto?.id === "haupt", "Bibliothek nennt das Konto", [LW.konto, LM.konto]);
r = await api("POST", `/api/doc/${mDoc}/sync`, { key: WK, json: { since: 0, add: [{ id: "s1", data: "x" }] } });
ok(r.status === 404, "Walter kann nicht in Mathias' Dokument schreiben", r.status);
r = await api("GET", `/api/pdf/${mDoc}`, { key: WK });
ok(r.status === 404, "… und sein PDF nicht holen", r.status);
for (const [m, p] of [["GET", "/api/asks/open"], ["GET", "/api/outbox"], ["GET", "/api/lernen"], ["GET", "/api/projekte"],
  ["PUT", "/api/nutzung"], ["GET", "/api/luecken/offen"], ["GET", "/api/listen"]]) {
  r = await api(m, p, { key: WK, json: m === "PUT" ? {} : undefined });
  ok(r.status === 403, `Walter: ${m} ${p} verboten`, r.status);
}
r = await api("POST", `/api/doc/${wDoc}/sync`, { key: WK, json: { since: 0, add: [{ id: "w1", data: "walter" }] } });
ok(r.status === 200, "Walter schreibt in sein Dokument", r.data);
// Ein Gerät, das sich einen fremden Kontoschlüssel in den Header schreibt, bleibt, wer es ist
r = await api("GET", "/api/library", { headers: { "x-nb-schluessel": WK } });
ok(r.status === 200 && r.data.konto?.id === "haupt", "x-nb-schluessel vom Gerät gilt nicht", r.data.konto);

console.log("Teilen");
r = await api("POST", "/api/freigaben", { json: { ordner: JUX, mit: W } });
ok(r.status === 200 && r.data.meine.some((f) => f.ordner === JUX && f.mit.some((m) => m.id === W)), "Mathias teilt JUX mit Walter", r.data);
r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: JUX, mit: "haupt" } });
ok(r.status === 403, "Walter kann Mathias' Ordner nicht weiterteilen", r.data);
r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: "Neu" + R, mit: "haupt" } });
ok(r.status === 200, "einen eigenen (noch leeren) Ordner teilen geht", r.data);
r = await api("POST", "/api/freigaben", { json: { ordner: "Neu" + R, mit: W } });
ok(r.status === 409 && r.data.code === "clash", "gleichnamiger Ordner bei Walter: Mathias' Ordner nicht teilen", r.data);
await api("POST", "/api/freigaben", { key: WK, json: { ordner: "Neu" + R, mit: "haupt", an: false } });
LW = await lib(WK);
ok(find(LW, mJux)?.folder === JUX && find(LW, mJux2) && !find(LW, mDoc), "Walter sieht JUX", LW.docs.map((d) => d.folder));
ok(LW.freigaben?.[JUX]?.von === "Mathias", "… als geteilt von Mathias", LW.freigaben);
LM = await lib();
ok(LM.freigaben?.[JUX]?.mit?.includes("Walter"), "Mathias sieht: JUX ist mit Walter geteilt", LM.freigaben);
r = await api("POST", `/api/doc/${mJux}/sync`, { key: WK, json: { since: 0, add: [{ id: "w2", data: "von walter" }] } });
ok(r.status === 200, "Walter schreibt in ein geteiltes Dokument", r.data);
const wJux = uuid();
r = await api("PUT", `/api/library/${wJux}`, { key: WK, json: meta(wJux, JUX) });
ok(r.data.folder === JUX && find(await lib(KEY, true), wJux)?.folder === JUX, "Walters neues Dokument in JUX liegt im geteilten Ordner", r.data);
ok(find(await lib(), wJux), "… und Mathias sieht es", null);
r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: "Paper", mit: "haupt" } });
ok(r.status === 200, "Walter teilt Paper mit Mathias", r.data);
LM = await lib();
ok(find(LM, wDoc)?.folder === `${WROOT}/Paper` && LM.freigaben?.[`${WROOT}/Paper`]?.von === "Walter", "Mathias sieht Walters Paper", LM.freigaben);
r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: "", mit: "haupt" } });
ok(r.status === 400, "ohne Ordner geht nicht", r.status);

console.log("Rechte in geteilten Ordnern");
// Walter löscht Mathias' Dokument aus JUX: verschwindet nur bei ihm
r = await api("PUT", `/api/library/${mJux2}`, { key: WK, json: { id: mJux2, title: "", kind: "notebook", deleted: true, created: now(), modified: now() + 5, pageCount: 0 } });
ok(r.data.deleted === true && r.data.entzogen === true, "Walter löscht fremdes Dokument: nur bei ihm weg", r.data);
LW = await lib(WK); LM = await lib();
ok(find(LW, mJux2)?.deleted === true && find(LM, mJux2) && !find(LM, mJux2).deleted, "Mathias hat es noch", [find(LW, mJux2), find(LM, mJux2)]);
// Walter verschiebt sein Dokument aus JUX in seinen Ordner: bleibt (JUX gehört Mathias)
const before = find(await lib(KEY, true), wJux);
r = await api("PUT", `/api/library/${wJux}`, { key: WK, json: { ...before, folder: "Paper", folderSet: now() + 1, modified: now() + 1 } });
ok(r.data.folder === JUX && r.data.folderSet > now(), "aus fremdem geteiltem Ordner verschieben: bleibt, mit neuerem Zeitpunkt", r.data);
// Mathias verschiebt ein JUX-Dokument in seinen privaten Ordner: Walter bekommt einen Grabstein
const mj = find(await lib(KEY, true), mJux);
await api("PUT", `/api/library/${mJux}`, { json: { ...mj, folder: "Privat" + R, modified: now() + 2 } });
LW = await lib(WK);
ok(find(LW, mJux)?.deleted === true, "aus dem geteilten Ordner genommen: Walter räumt es weg", find(LW, mJux));
r = await api("POST", `/api/doc/${mJux}/sync`, { key: WK, json: { since: 0 } });
ok(r.status === 404, "… und kommt nicht mehr hinein", r.status);
// Ein Gerät mit veralteter Kopie schickt sie: Grabstein statt Fehler (sonst hinge der Abgleich)
r = await api("PUT", `/api/library/${mJux}`, { key: WK, json: { ...mj, modified: now() + 9 } });
ok(r.status === 200 && r.data.deleted === true && find(await lib(), mJux)?.folder === "Privat" + R, "veraltete Kopie: Grabstein, Mathias' Dokument unverändert", r.data);
// Zurück nach JUX: Walter sieht es wieder
await api("PUT", `/api/library/${mJux}`, { json: { ...mj, folder: JUX, modified: now() + 20 } });
LW = await lib(WK);
ok(find(LW, mJux) && !find(LW, mJux).deleted, "zurück in JUX: wieder da", find(LW, mJux));

console.log("Teilen beenden");
r = await api("POST", "/api/freigaben", { json: { ordner: JUX, mit: W, an: false } });
ok(r.status === 200 && !r.data.meine.some((f) => f.ordner === JUX), "Mathias teilt JUX nicht mehr", r.data);
LW = await lib(WK);
ok(find(LW, mJux)?.deleted === true && find(LW, wJux)?.deleted === true, "Walter bekommt Grabsteine für JUX", LW.docs.filter((d) => d.deleted).length);
ok(find(await lib(), wJux) && !find(await lib(), wJux).deleted, "Walters Dokument in JUX bleibt bei Mathias", null);
r = await api("POST", "/api/freigaben", { json: { ordner: JUX, mit: W } });
LW = await lib(WK);
ok(find(LW, mJux) && !find(LW, mJux).deleted && find(LW, wJux) && !find(LW, wJux).deleted, "wieder geteilt: wieder da", find(LW, mJux));
r = await api("POST", "/api/freigaben", { key: WK, json: { ordner: JUX, verlassen: true } });
ok(r.status === 200 && !r.data.fuerMich.some((f) => f.ordner === JUX), "Walter verlässt JUX", r.data);
ok(find(await lib(WK), mJux)?.deleted === true, "… und es verschwindet bei ihm", null);

console.log("Löschen durch den Besitzer");
const wDoc2 = uuid();
await api("PUT", `/api/library/${wDoc2}`, { key: WK, json: meta(wDoc2, "Paper") });
ok(find(await lib(), wDoc2), "Mathias sieht Walters neues Dokument in Paper", null);
r = await api("PUT", `/api/library/${wDoc2}`, { key: WK, json: { id: wDoc2, title: "", kind: "notebook", deleted: true, created: now(), modified: now() + 30, pageCount: 0 } });
ok(r.data.deleted === true && !r.data.entzogen, "Walter löscht sein Dokument wirklich", r.data);
const tomb = find(await lib(), wDoc2);
ok(tomb?.deleted === true && tomb.folder === `${WROOT}/Paper`, "Mathias bekommt den Grabstein (Ordner bleibt daran)", tomb);

console.log("Projekte aus Walters App");
r = await api("POST", `/api/projekte/${encodeURIComponent("Thesis")}/anlegen`, { key: WK });
ok(r.status === 200 && r.data.ordner === "Thesis", "Walter macht „Thesis“ zum iCloud-Projekt (sieht seinen Namen)", r.data);
const ops = (await api("GET", "/api/projekte")).data.ops;
ok(ops.some((o) => o.kind === "anlegen" && o.ordner === `${WROOT}/Thesis`), "der Helfer bekommt den echten Ordner", ops);
r = await api("POST", `/api/projekte/${encodeURIComponent("")}/anlegen`, { key: WK });
ok(r.status !== 200, "seine Wurzel selbst nicht", r.status);
r = await api("POST", `/api/projekte/${JUX}/ablegen`, { key: WK, body: "x" });
ok(r.status === 403, "Lieferungen an Projekte nicht", r.status);

console.log("Neue .tex: der Helfer erfährt, wer sie anlegt (Autor der Vorlage)");
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: `${WROOT}/Thesis`, name: "Thesis", icloud: true }] } });
r = await api("POST", `/api/projekte/${encodeURIComponent("Thesis")}/tex`, { key: WK, json: { name: "Draft" } });
ok(r.status === 200 && r.data.ordner === "Thesis" && r.data.name === "Draft", "Walter legt in „Thesis“ eine .tex an", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(`${WROOT}/Thesis`)}/tex`, { json: { name: "Notes" } });
ok(r.status === 200, "Mathias auch", r.data);
const texOps = (await api("GET", "/api/projekte")).data.ops.filter((o) => o.kind === "tex");
ok(texOps.find((o) => o.name === "Draft")?.konto === W && texOps.find((o) => o.name === "Notes")?.konto === "haupt",
  "je Auftrag das Konto dessen, der anlegt", texOps);

console.log("Projekt löschen: nur, wem der Ordner gehört");
r = await api("POST", `/api/projekte/${encodeURIComponent(`${WROOT}/Thesis`)}/loeschen`);
ok(r.status === 403 && r.data.code === "owner", "Mathias' App löscht Walters Projekt nicht", r.data);
// Mathias' Ordner sieht Walter gar nicht: Bei ihm hieße „JUX…“ ein eigener Ordner, und den gibt es nicht als Projekt
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: `${WROOT}/Thesis`, name: "Thesis", icloud: true }, { ordner: JUX, name: "JUX" }] } });
r = await api("POST", `/api/projekte/${encodeURIComponent(JUX)}/loeschen`, { key: WK });
ok((r.status === 403 || r.status === 404) && !(await api("GET", "/api/projekte")).data.ops.some((o) => o.kind === "loeschen" && o.ordner === JUX),
  "Walter löscht kein Projekt von Mathias", r);
r = await api("POST", `/api/projekte/${encodeURIComponent("Thesis")}/loeschen`, { key: WK });
ok(r.status === 200 && r.data.ordner === "Thesis", "Walter löscht sein Projekt (sieht seinen Namen)", r.data);
const delOp = (await api("GET", "/api/projekte")).data.ops.find((o) => o.kind === "loeschen" && o.ordner === `${WROOT}/Thesis`);
ok(delOp && delOp.konto === W && delOp.status === "offen", "der Helfer bekommt den echten Ordner und das Konto", delOp);
const projW = (await lib(WK)).projekte || [];
ok(projW.some((p) => p.ordner === "Thesis" && p.loeschen === true), "Walters Bibliothek: loeschen bei seinem Namen", projW);
await api("POST", `/api/projekte/ops/${delOp.id}`, { json: { ok: false, meldung: "Test" } });

console.log("Fragen tragen das Konto");
const pdfDoc = uuid();
await api("PUT", `/api/library/${pdfDoc}`, { key: WK, json: { ...meta(pdfDoc, "Paper"), kind: "pdf", pagesVersion: 3 } });
const askId = crypto.randomUUID();
r = await api("PUT", `/api/doc/${pdfDoc}/asks/${askId}`, { key: WK, body: form({ anchor: { page: 1, x: 10, y: 20, w: 100, h: 40 }, pv: 3,
  effort: "quick", mode: "typeset", luecke: "gap-1", created: now() }) });
ok(r.status === 200 && r.data.asks.some((a) => a.id === askId && a.mode === "typeset" && a.luecke === "gap-1"),
  "Walter stellt eine Typeset-Frage (die Apps sehen die Lücke)", r.data);
r = await api("POST", `/api/asks/${askId}/claim`, { json: { lease: 120 } });
ok(r.status === 200 && r.data.konto === W && r.data.luecke === "gap-1" && r.data.mode === "typeset", "der Helfer sieht Konto, Modus und Lücke", r.data);
await api("PUT", `/api/asks/${askId}/answer`, { json: { claim: r.data.claim, error: "Test" } });

console.log("Lücken");
const gid = "op" + R;
r = await api("PUT", `/api/doc/${pdfDoc}/luecken/${gid}`, { key: WK, json: { op: "open", page: 0, y: 312.5, h: 140, pv: 3 } });
ok(r.status === 200 && r.data.ops.some((o) => o.id === gid && o.status === "open" && o.op === "open" && o.h === 140), "Walter öffnet eine Lücke", r.data);
r = await api("PUT", `/api/doc/${pdfDoc}/luecken/${gid}`, { key: WK, json: { op: "open", page: 0, y: 1, h: 10, pv: 3 } });
ok(r.data.ops.filter((o) => o.id === gid).length === 1 && r.data.ops.find((o) => o.id === gid).y === 312.5, "derselbe Auftrag zweimal: einmal", r.data.ops);
r = await api("PUT", `/api/doc/${pdfDoc}/luecken/x${R}`, { key: WK, json: { op: "open", page: 0, y: 10, h: 40, pv: 2 } });
ok(r.status === 409, "auf altem Seitenstand: abgelehnt", r.data);
r = await api("PUT", `/api/doc/${pdfDoc}/luecken/y${R}`, { key: WK, json: { op: "grow", page: 0 } });
ok(r.status === 400, "unbekannter Auftrag: 400", r.data);
r = await api("PUT", `/api/doc/${mDoc}/luecken/z${R}`, { key: WK, json: { op: "close", gap: "a" } });
ok(r.status === 404, "nicht in fremden Dokumenten", r.status);
r = await api("GET", "/api/luecken/offen");
const mine = r.data.ops.find((o) => o.id === gid);
ok(mine && mine.doc === pdfDoc && mine.op === "open" && mine.konto === W, "der Helfer holt den Auftrag", r.data);
r = await api("PUT", `/api/luecken/${pdfDoc}`, { json: { pv: 3, dv: 7, gaps: [{ id: "g1", page: 0, y: 320, h: 140 }, { id: "bad" }], erledigt: [gid] } });
ok(r.status === 200 && r.data.dv === 7 && r.data.gaps.length === 1 && !r.data.ops.some((o) => o.id === gid), "der Helfer meldet die Lücke, der Auftrag ist erledigt", r.data);
r = await api("GET", `/api/doc/${pdfDoc}/luecken`, { key: WK });
ok(r.data.gaps[0]?.id === "g1" && r.data.gaps[0].h === 140 && r.data.pv === 3, "die App sieht die Lücke", r.data);
r = await api("PUT", `/api/doc/${pdfDoc}/luecken/c${R}`, { key: WK, json: { op: "close", gap: "g1" } });
await api("PUT", `/api/luecken/${pdfDoc}`, { json: { fehler: [{ id: `c${R}`, note: "Nicht leer" }] } });
r = await api("GET", `/api/doc/${pdfDoc}/luecken`, { key: WK });
ok(r.data.ops.some((o) => o.id === `c${R}` && o.status === "fehler" && o.note === "Nicht leer"), "gescheitert: mit Meldung", r.data.ops);
r = await api("DELETE", `/api/doc/${pdfDoc}/luecken/c${R}`, { key: WK });
ok(!r.data.ops.some((o) => o.id === `c${R}`), "Meldung weggeräumt", r.data.ops);
// Dokument gelöscht: Lücken mit
await api("PUT", `/api/library/${pdfDoc}`, { key: WK, json: { id: pdfDoc, title: "", kind: "notebook", deleted: true, created: now(), modified: now() + 50, pageCount: 0 } });
r = await api("GET", `/api/doc/${pdfDoc}/luecken`);
ok(r.data.gaps.length === 0 && r.data.ops.length === 0, "gelöscht: Lücken weg", r.data);

console.log("Nutzung");
const heute = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
r = await api("PUT", "/api/nutzung", { json: { tage: [
  { konto: "haupt", tag: heute, eingabe: 1000, ausgabe: 200, cacheSchreiben: 50, cacheLesen: 5000, kosten: 0.12, laeufe: 3 },
  { konto: W, tag: heute, eingabe: 400, ausgabe: 100, cacheSchreiben: 0, cacheLesen: 900, kosten: 0.05, laeufe: 1 },
  { konto: "BAD KONTO", tag: heute, eingabe: 1 },
], limit: { fiveHour: { utilization: 0.4, resetsAt: 1765000000 }, sevenDay: { utilization: 0.31 } } } });
ok(r.status === 200, "der Helfer meldet die Tagessummen", r.data);
r = await api("PUT", "/api/nutzung", { json: { tage: [{ konto: "haupt", tag: heute, eingabe: 1500, ausgabe: 300, cacheSchreiben: 50, cacheLesen: 6000, kosten: 0.2, laeufe: 4 }] } });
r = await api("GET", "/api/nutzung");
const hk = r.data.konten.find((k) => k.id === "haupt"), wk = r.data.konten.find((k) => k.id === W);
ok(hk?.woche.eingabe === 1500 && hk.woche.laeufe === 4 && wk?.woche.ausgabe === 100 && r.data.limit?.arten?.sevenDay?.utilization === 0.31 && r.data.limit?.gemeldet > 0,
  "Mathias sieht beide Wochensummen und das Limit (die letzte Meldung je Tag gilt)", r.data);
ok(r.data.konten[0].id === "haupt" && /^\d{4}-\d{2}-\d{2}$/.test(r.data.wocheAb), "eigenes Konto zuerst, Woche ab Montag", r.data.wocheAb);
r = await api("GET", "/api/nutzung", { key: WK });
ok(r.data.konten.length === 1 && r.data.konten[0].id === W && r.data.konten[0].woche.eingabe === 400, "Walter sieht nur sich", r.data);

console.log("Schlüssel sperren");
r = await api("POST", `/api/konten/${W}/sperren`);
const WK2 = r.data.schluessel;
ok(r.status === 200 && WK2 !== WK, "neuer Schlüssel", r.data);
ok((await api("GET", "/api/library", { key: WK })).status === 401, "alter Schlüssel gilt nicht mehr", null);
ok((await api("GET", "/api/library", { key: WK2 })).status === 200, "neuer gilt", null);
r = await api("DELETE", `/api/konten/${W}`);
ok(r.status === 200 && (await api("GET", "/api/library", { key: WK2 })).status === 401, "Konto aus: kein Zugang mehr", r.data);
ok(find(await lib(KEY, true), wDoc), "seine Dokumente bleiben (für den Helfer)", null);

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

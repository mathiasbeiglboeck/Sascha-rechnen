// Test von „Edit rückgängig“ (Wunsch 18.12.) am Server, gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den
// echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/undo.mjs
// Kein Helfer darf dabei laufen (er nähme die Aufträge selbst)
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const H = { Authorization: `Bearer ${KEY}` };
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();

async function api(method, path, { json, body, headers } = {}) {
  const h = { ...H, ...(headers || {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + path, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer());
  return { status: r.status, data, ct };
}

const PNG = (n = 200) => { const b = new Uint8Array(n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); for (let i = 8; i < n; i++) b[i] = (i * 7) & 255; return b; };
const JPG = (n = 300) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) b[i] = (i * 13) & 255; return b; };

function form(meta) {
  const f = new FormData();
  f.append("meta", JSON.stringify(meta));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  return f;
}
const createAsk = (doc, id, meta) => api("PUT", `/api/doc/${doc}/asks/${id}`, { body: form(meta) });
const anchor = (page = 0, x = 100, y = 200) => ({ page, x, y, w: 150, h: 40 });
const undo = (doc, id) => api("POST", `/api/doc/${doc}/asks/${id}/undo`);
const find = (r, id) => (r.data?.asks || []).find((a) => a.id === id);

function socket(path) {
  const url = BASE.replace(/^http/, "ws") + path;
  const ws = new WebSocket(url, { headers: H });
  const msgs = [];
  ws.onmessage = (e) => msgs.push(typeof e.data === "string" ? e.data : "<bin>");
  const opened = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return { ws, msgs, opened, json: () => msgs.filter((m) => m.startsWith("{")).map((m) => JSON.parse(m)) };
}

async function newDoc(title = "Test") {
  const id = uuid(), now = Date.now() / 1000;
  const r = await api("PUT", `/api/library/${id}`, { json: { id, title, kind: "pdf", created: now, modified: now, pageCount: 3, pagesVersion: 0 } });
  if (r.status !== 200) throw new Error("newDoc " + r.status);
  return id;
}

/// Ein Auftrag bis „beantwortet“: anlegen, übernehmen, antworten
async function answered(doc, mode, answer) {
  const id = uuid();
  let r = await createAsk(doc, id, { anchor: anchor(), pv: 0, effort: "quick", ...(mode ? { mode } : {}) });
  if (r.status !== 200) throw new Error("create " + r.status + JSON.stringify(r.data));
  r = await api("POST", `/api/asks/${id}/claim`, { json: { lease: 900 } });
  if (r.status !== 200) throw new Error("claim " + r.status);
  r = await api("PUT", `/api/asks/${id}/answer`, { json: { claim: r.data.claim, markdown: answer } });
  if (r.status !== 200) throw new Error("answer " + r.status + JSON.stringify(r.data));
  return id;
}

async function main() {
  console.log("== setup");
  const doc = await newDoc("Undo-Test");
  const app = socket(`/api/doc/${doc}/ws`);
  const helper = socket(`/api/asks/ws`);
  await Promise.all([app.opened, helper.opened]);

  console.log("== nur Aufträge, die die Quelle ändern, und nur fertige");
  const edit = await answered(doc, "write", "Deleted „the limit exists“ in line 6.");
  const question = await answered(doc, null, "Just an answer.");
  const annot = await answered(doc, "annotate", "Two notes in the margin.");
  let r = await undo(doc, question);
  ok(r.status === 400 && r.data.code === "not-undoable", "Ask (ohne mode): nicht zurückzunehmen", r);
  r = await undo(doc, annot);
  ok(r.status === 400 && r.data.code === "not-undoable", "Annotate: nicht zurückzunehmen (ändert die Quelle nicht)", r);
  r = await undo(doc, uuid());
  ok(r.status === 404 && r.data.code === "gone", "unbekannte Markierung: 404", r);
  const other = await newDoc("Anderes");
  r = await undo(other, edit);
  ok(r.status === 404, "Markierung eines anderen Dokuments: 404", r);
  const waitingId = uuid();
  r = await createAsk(doc, waitingId, { anchor: anchor(1), pv: 0, mode: "write" });
  r = await undo(doc, waitingId);
  ok(r.status === 409 && r.data.code === "not-answered", "wartender Auftrag: 409 not-answered", r);
  await api("DELETE", `/api/doc/${doc}/asks/${waitingId}`);

  console.log("== Rückgängig verlangt");
  helper.msgs.length = 0;
  app.msgs.length = 0;
  r = await undo(doc, edit);
  let a = find(r, edit);
  ok(r.status === 200 && a && a.status === "open" && a.undo === "pending" && a.answer === "Deleted „the limit exists“ in line 6.",
    "200: wieder offen, undo pending, die alte Antwort steht noch", a);
  await sleep(300);
  ok(helper.json().some((m) => m.type === "ask"), "der Helfer wird geweckt", helper.msgs);
  ok(app.json().some((m) => m.type === "asks"), "die App bekommt den Hinweis", app.msgs);
  const v1 = r.data.v;
  r = await undo(doc, edit);
  ok(r.status === 200 && r.data.v === v1 && find(r, edit)?.undo === "pending", "zweimal verlangt: nichts Neues", r.data);

  console.log("== ältere Helfer sehen es nicht");
  r = await api("GET", "/api/asks/open");
  ok(r.status === 200 && !r.data.asks.some((x) => x.id === edit), "ohne ?kann=undo nicht in der Liste", r.data);
  r = await api("GET", "/api/asks/open?kann=undo");
  const listed = r.data.asks.find((x) => x.id === edit);
  ok(listed && listed.undo === true && listed.mode === "write", "mit ?kann=undo: in der Liste, undo: true, mode write", r.data);

  console.log("== der Helfer übernimmt und antwortet");
  r = await api("POST", `/api/asks/${edit}/claim`, { json: { lease: 900 } });
  ok(r.status === 200 && r.data.undo && r.data.undo.answer === "Deleted „the limit exists“ in line 6." && r.data.mode === "write" &&
    !r.data.images.question && !r.data.images.page, "claim: undo mit der alten Antwort, keine Bilder", r.data);
  let claim = r.data.claim;
  r = await api("GET", `/api/doc/${doc}/asks`);
  ok(find(r, edit)?.status === "claimed" && find(r, edit)?.undo === "pending", "die App sieht: in Arbeit, undo pending", find(r, edit));
  // Zurückgeben (etwa: Claude des Projekts arbeitet noch) und wieder übernehmen: Es bleibt ein Rückgängig
  r = await api("PUT", `/api/asks/${edit}/answer`, { json: { claim, release: true, retryAfter: 0, count: false } });
  ok(r.status === 200, "zurückgegeben", r);
  r = await api("GET", "/api/asks/open?kann=undo");
  ok(r.data.asks.find((x) => x.id === edit)?.undo === true, "nach dem Zurückgeben weiter ein Rückgängig", r.data);
  r = await api("POST", `/api/asks/${edit}/claim`, { json: { lease: 900 } });
  claim = r.data.claim;
  const undoneText = "↶ **Undone.** The source is back to how it was before this edit.\n\n---\n\nDeleted „the limit exists“ in line 6.";
  r = await api("PUT", `/api/asks/${edit}/answer`, { json: { claim, undone: true, markdown: undoneText } });
  ok(r.status === 200 && r.data.ok, "Antwort undone: 200", r);
  r = await api("GET", `/api/doc/${doc}/asks`);
  a = find(r, edit);
  ok(a.status === "answered" && a.answer === undoneText && typeof a.undone === "number" && !a.undo && !a.undoError,
    "beantwortet, neue Antwort, undone gesetzt", a);
  r = await undo(doc, edit);
  ok(r.status === 200 && find(r, edit)?.status === "answered" && !find(r, edit)?.undo, "schon zurückgenommen: nichts Neues", find(r, edit));
  r = await api("GET", "/api/asks/open?kann=undo");
  ok(!r.data.asks.some((x) => x.id === edit), "nicht mehr offen", r.data);

  console.log("== ging nicht: die alte Antwort bleibt");
  const sug = await answered(doc, "suggest", "Suggested a shorter proof below line 12.");
  r = await undo(doc, sug);
  ok(find(r, sug)?.undo === "pending", "Suggestion lässt sich zurücknehmen", find(r, sug));
  r = await api("POST", `/api/asks/${sug}/claim`, { json: { lease: 900 } });
  r = await api("PUT", `/api/asks/${sug}/answer`, { json: { claim: r.data.claim, error: "Later edits changed the same lines." } });
  ok(r.status === 200, "Fehler gemeldet: 200", r);
  r = await api("GET", `/api/doc/${doc}/asks`);
  a = find(r, sug);
  ok(a.status === "answered" && a.answer === "Suggested a shorter proof below line 12." && a.undoError === "Later edits changed the same lines." &&
    !a.undo && !a.undone, "wieder beantwortet mit der alten Antwort, undoError", a);
  r = await undo(doc, sug);
  a = find(r, sug);
  ok(a?.undo === "pending" && !a.undoError, "noch einmal versuchen geht; der alte Fehler ist weg", a);
  r = await api("POST", `/api/asks/${sug}/claim`, { json: { lease: 900 } });
  r = await api("PUT", `/api/asks/${sug}/answer`, { json: { claim: r.data.claim, markdown: "no flag" } });
  r = await api("GET", `/api/doc/${doc}/asks`);
  a = find(r, sug);
  ok(a.status === "answered" && a.answer === "Suggested a shorter proof below line 12." && a.undoError && !a.undone,
    "Antwort ohne undone: true gilt als nicht gelungen", a);

  console.log("== Typeset und Fotos gehen auch, Löschen während des Rückgängig");
  const typ = await answered(doc, "typeset", "Typeset 2 lines.");
  r = await undo(doc, typ);
  ok(find(r, typ)?.undo === "pending", "Typeset lässt sich zurücknehmen", find(r, typ));
  r = await api("POST", `/api/asks/${typ}/claim`, { json: { lease: 900 } });
  helper.msgs.length = 0;
  r = await api("DELETE", `/api/doc/${doc}/asks/${typ}`);
  ok(r.status === 200 && !find(r, typ), "gelöscht, während der Helfer zurücknimmt", r.data);
  await sleep(300);
  ok(helper.json().some((m) => m.type === "cancel" && m.id === typ), "der Helfer erfährt es (cancel)", helper.msgs);

  for (const s of [app, helper]) s.ws.close();
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL Ausnahme:", e.stack || e.message);
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

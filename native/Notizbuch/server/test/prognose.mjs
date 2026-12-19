// Test der Prognose (Countdown in der App, Wunsch 19.12.): PUT/GET /api/asks/prognose, `later` in /api/asks/open, Hinweise
// an die Apps. Seit 19.12. abends auch für Konten (Walters App): jedes Konto sieht nur seine Fragen, Hinweise gehen nur an
// die Apps der Konten, deren Fragen sich geändert haben. Gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den
// echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8793 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8793 KEY=testkey node test/prognose.mjs
const BASE = process.env.BASE || "http://127.0.0.1:8793";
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();
const now = () => Date.now() / 1000;

async function api(method, p, { json, body, key = KEY } = {}) {
  const h = key ? { Authorization: `Bearer ${key}` } : {};
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}
const PNG = () => { const b = new Uint8Array(200); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const JPG = () => { const b = new Uint8Array(300); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
function form(meta) {
  const f = new FormData();
  f.append("meta", JSON.stringify(meta));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  return f;
}
const anchor = { page: 1, x: 10, y: 20, w: 100, h: 40 };
const ask = (doc, id, extra = {}, key = KEY) =>
  api("PUT", `/api/doc/${doc}/asks/${id}`, { key, body: form({ anchor, pv: 0, effort: "quick", created: now(), from: "iPad", ...extra }) });
async function newDoc(key = KEY, folder) {
  const id = uuid(), t = now();
  const r = await api("PUT", `/api/library/${id}`, { key, json: { id, title: "Dok", kind: "notebook", created: t, modified: t, pageCount: 2,
    ...(folder ? { folder } : {}) } });
  if (r.status !== 200) throw new Error("newDoc " + r.status + " " + JSON.stringify(r.data));
  return id;
}
function socket(path, key = KEY) {
  const ws = new WebSocket(BASE.replace(/^http/, "ws") + path, { headers: { Authorization: `Bearer ${key}` } });
  const msgs = [];
  ws.onmessage = (e) => msgs.push(String(e.data));
  const opened = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const hints = () => msgs.filter((m) => m.includes('"prognose"')).length;
  return { ws, msgs, opened, hints };
}

console.log("== nichts offen");
let r = await api("GET", "/api/asks/prognose");
ok(r.status === 200 && Array.isArray(r.data.asks) && typeof r.data.now === "number" && Math.abs(r.data.now - now()) < 5,
  "GET liefert now und eine Liste", r.data);
ok(r.data.helper === false, "ohne Helfer: helper false", r.data);
const leer = r.data.asks.length;

console.log("== Fragen zweier Dokumente, ohne Prognose");
const docA = await newDoc(), docB = await newDoc();
const a1 = crypto.randomUUID(), a2 = crypto.randomUUID();
const appA = socket(`/api/doc/${docA}/ws`), appB = socket(`/api/doc/${docB}/ws`);
await Promise.all([appA.opened, appB.opened]);
r = await ask(docA, a1);
ok(r.status === 200, "Frage 1 angelegt", r.data);
r = await ask(docB, a2, { mode: "write", effort: "thorough" });
ok(r.status === 200, "Auftrag 2 (Edit+) angelegt", r.data);
r = await api("GET", "/api/asks/prognose");
const mine = r.data.asks.filter((a) => a.id === a1 || a.id === a2);
ok(r.data.asks.length === leer + 2 && mine.length === 2 && mine.every((a) => a.eta === null && a.status === "open"),
  "beide offen, eta null", r.data);
ok(mine.find((a) => a.id === a2)?.mode === "write" && mine.find((a) => a.id === a2)?.effort === "thorough" &&
  mine.find((a) => a.id === a1)?.doc === docA, "Art, Stufe und Dokument stehen dabei", mine);

console.log("== Lernwörter und Fragen anderer Konten zählen nicht");
const lern = crypto.randomUUID();
r = await ask("lernwoerter", lern, { wort: "Fahrrad", satz: "Ich fahre mit dem Fahrrad.", versuch: 1 });
ok(r.status === 200, "Lernwort-Frage angelegt", r.data);
const R = Math.random().toString(36).slice(2, 6);
const W = "walter" + R, WROOT = "Walter" + R;
r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: WROOT } });
ok(r.status === 200, "Konto angelegt", r.data);
const WK = (await api("POST", `/api/konten/${W}/schluessel`)).data.schluessel;
const docW = await newDoc(WK, "Paper");
const aw = crypto.randomUUID();
r = await ask(docW, aw, {}, WK);
ok(r.status === 200, "Walter stellt eine Frage", r.data);
r = await api("GET", "/api/asks/prognose");
ok(!r.data.asks.some((a) => a.id === lern || a.id === aw) && r.data.asks.length === leer + 2,
  "Hauptkonto sieht weder das Lernwort noch Walters Frage", r.data.asks.map((a) => a.id));
r = await api("GET", "/api/asks/prognose", { key: WK });
ok(r.status === 200 && r.data.asks.length === 1 && r.data.asks[0].id === aw && r.data.asks[0].eta === null &&
  r.data.asks[0].doc === docW, "Walters Konto bekommt die Prognose, nur mit seiner Frage", r.data);
const appW = socket(`/api/doc/${docW}/ws`, WK);
const share = (await api("POST", `/api/share/${docA}`)).data.token;
const guest = socket(`/s/${share}/ws`, null);
await Promise.all([appW.opened, guest.opened]);

console.log("== der Helfer verbindet sich");
const helper = socket("/api/asks/ws");
await helper.opened;
await sleep(400);
r = await api("GET", "/api/asks/prognose");
ok(r.data.helper === true, "helper true, sobald der Helfer verbunden ist", r.data);
ok(appA.hints() >= 1 && appB.hints() >= 1, "Apps hören davon (offene Fragen)", [appA.msgs, appB.msgs]);
ok(appW.hints() >= 1, "Walters App auch (seine Frage ist offen)", appW.msgs);
ok(guest.hints() === 0, "Gäste nicht", guest.msgs);

console.log("== Prognose melden");
const w0 = appW.hints();
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 30, [a2]: 95.5, [aw]: 200 } } });
ok(r.status === 200 && r.data.changed === true, "PUT angenommen, geändert", r.data);
await sleep(400);
let nA = appA.hints(), nB = appB.hints(), nW = appW.hints();
ok(nA >= 2 && nB >= 2, "jede App des Hauptkontos bekommt {type: prognose}, gleich welches Dokument offen ist", [appA.msgs, appB.msgs]);
ok(nW === w0 + 1, "Walters App auch (seine Frage hat jetzt eine Prognose)", appW.msgs);
ok(guest.hints() === 0, "Gäste nicht", guest.msgs);
r = await api("GET", "/api/asks/prognose", { key: WK });
ok(r.data.asks.length === 1 && Math.abs(r.data.asks[0].eta - (r.data.now + 200)) < 3, "Walter: eta seiner Frage", r.data);
r = await api("GET", "/api/asks/prognose");
const e1 = r.data.asks.find((a) => a.id === a1)?.eta, e2 = r.data.asks.find((a) => a.id === a2)?.eta;
ok(Math.abs(e1 - (r.data.now + 30)) < 3 && Math.abs(e2 - (r.data.now + 95.5)) < 3, "eta = Uhr des Servers + Sekunden", { e1, e2, now: r.data.now });
ok(typeof r.data.t === "number" && Math.abs(r.data.t - r.data.now) < 5, "t: wann der Helfer zuletzt meldete", r.data.t);
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 30, [a2]: 95, [aw]: 200 } } });
await sleep(400);
ok(r.status === 200 && r.data.changed === false && appA.hints() === nA && appW.hints() === nW,
  "dieselbe Prognose: kein neuer Hinweis", [r.data, appA.msgs, appW.msgs]);
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 30, [a2]: 95, [aw]: 260 } } });
await sleep(400);
ok(r.data.changed === true && appW.hints() === nW + 1 && appA.hints() === nA && appB.hints() === nB,
  "nur Walters Frage anders: nur seine App hört davon", [appA.msgs.length, appW.msgs.length]);
nW = appW.hints();
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 45, [a2]: 95, [aw]: 260 } } });
await sleep(400);
ok(r.data.changed === true && appA.hints() === nA + 1 && appB.hints() === nB + 1 && appW.hints() === nW,
  "nur eine Frage des Hauptkontos anders: nur seine Apps", [appA.msgs.length, appW.msgs.length]);
nA = appA.hints(), nB = appB.hints();
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 30, [a2]: 95, [aw]: 200 } } });
await sleep(400);
ok(appA.hints() === nA + 1 && appW.hints() === nW + 1, "beide anders: beide", [appA.msgs.length, appW.msgs.length]);
nA = appA.hints(), nB = appB.hints(), nW = appW.hints();

console.log("== ungültige Meldungen");
for (const [what, body] of [["ohne asks", {}], ["Liste statt Objekt", { asks: [1, 2] }], ["negativ", { asks: { [a1]: -5 } }],
  ["über eine Woche", { asks: { [a1]: 8 * 86400 } }], ["keine Zahl", { asks: { [a1]: "bald" } }],
  ["falsche Kennung", { asks: { "a b": 5 } }], ["zu viele", { asks: Object.fromEntries([...Array(501)].map((_, i) => ["x" + i, 1])) }]]) {
  r = await api("PUT", "/api/asks/prognose", { json: body });
  ok(r.status === 400 && r.data.code === "prognose", `abgelehnt: ${what}`, r);
}
r = await api("PUT", "/api/asks/prognose", { json: { asks: { [a1]: 1 } }, key: WK });
ok(r.status === 403, "ein Konto meldet keine Prognose", r);
r = await api("GET", "/api/asks/prognose");
ok(Math.abs(r.data.asks.find((a) => a.id === a1)?.eta - (r.data.now + 30)) < 5, "die gültige Prognose bleibt", r.data.asks);

console.log("== offene Liste: later");
r = await api("POST", `/api/asks/${a2}/claim`, { json: { lease: 600 } });
ok(r.status === 200, "Auftrag 2 übernommen", r.data);
const claim2 = r.data.claim;
r = await api("GET", "/api/asks/open?kann=undo");
const l2 = (r.data.later || []).find((a) => a.id === a2);
ok(l2 && l2.claimed === true && l2.mode === "write" && l2.effort === "thorough" && Math.abs(l2.ab - (now() + 600)) < 5 &&
  l2.doc === docB && typeof l2.created === "number", "der übernommene steht in later, mit Frist", r.data.later);
ok(r.data.asks.some((a) => a.id === a1) && !r.data.asks.some((a) => a.id === a2), "asks wie bisher", r.data.asks);
ok(typeof r.data.next === "number" && r.data.next > 0, "next wie bisher", r.data.next);
r = await api("GET", "/api/asks/prognose");
ok(r.data.asks.find((a) => a.id === a2)?.status === "claimed", "Prognose zeigt ihn als übernommen", r.data.asks);

console.log("== fertig (hier gescheitert): fällt aus der Prognose");
r = await api("PUT", `/api/asks/${a2}/answer`, { json: { claim: claim2, error: "Test" } });
ok(r.status === 200, "Antwort angenommen", r);
r = await api("GET", "/api/asks/prognose");
ok(!r.data.asks.some((a) => a.id === a2) && r.data.asks.some((a) => a.id === a1), "fertig: nicht mehr dabei, die andere schon", r.data.asks);

console.log("== der Helfer geht");
const before = appA.hints(), beforeW = appW.hints();
helper.ws.close();
await sleep(600);
r = await api("GET", "/api/asks/prognose");
ok(r.data.helper === false, "helper false, sobald er weg ist", r.data);
ok(appA.hints() > before, "Apps hören davon", appA.msgs);
ok(appW.hints() > beforeW, "Walters App auch (seine Frage ist offen)", appW.msgs);
r = await api("GET", "/api/asks/prognose", { key: WK });
ok(r.status === 200 && r.data.helper === false && r.data.asks.length === 1, "Walter sieht: Mac offline", r.data);

console.log("== Walters Frage fertig: nur noch Fragen des Hauptkontos offen");
r = await api("DELETE", `/api/doc/${docW}/asks/${aw}`, { key: WK });
ok(r.status === 200, "Walters Frage gelöscht", r);
const h2 = socket("/api/asks/ws");
await h2.opened;
await sleep(500);
ok(appW.hints() === beforeW + 1, "der Helfer kommt wieder: Walters App ohne offene Frage hört nichts", appW.msgs);
ok(appA.hints() > before + 1, "die des Hauptkontos schon", appA.msgs);
h2.ws.close();
await sleep(300);

// Aufräumen: die eigenen Fragen löschen, Konto weg
for (const [d, id] of [[docA, a1], [docB, a2], ["lernwoerter", lern]]) await api("DELETE", `/api/doc/${d}/asks/${id}`);
await api("DELETE", `/api/konten/${W}`);
for (const s of [appA, appB, appW, guest]) s.ws.close();
console.log(`\n${passes} ok, ${failures} FAIL`);
process.exit(failures ? 1 : 0);

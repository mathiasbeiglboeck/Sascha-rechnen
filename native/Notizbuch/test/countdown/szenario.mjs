// Countdown für offene Fragen an Claude (Wunsch 19.12.): Testdaten auf einem lokalen Server für die RC-Runde
// (rc-runde.md). Ein Notizbuch „Countdown-Test“ mit Fragen, ein Helfer-Ersatz (nur der WebSocket mit Ping, wie der echte
// Helfer, damit der Server ihn für verbunden hält) und Prognosen von Hand. Nie gegen den echten Server:
//   BASE=http://127.0.0.1:8796 KEY=testkey STATE=/tmp/…/countdown.json node szenario.mjs anlegen
//   … helfer          (läuft bis SIGTERM: der Mac ist „verbunden“)
//   … eta 200 230     (Prognose: erste Frage in 200 s fertig, zweite in 230 s)
//   … stand           (was der Server der App gibt)
//   … loeschen        (die Fragen weg)
import fs from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:8796";
const KEY = process.env.KEY || "testkey";
const STATE = process.env.STATE || "/tmp/countdown-szenario.json";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}

const H = { Authorization: `Bearer ${KEY}` };
async function api(method, p, { json, body } = {}) {
  const h = { ...H };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const state = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const PNG = () => { const b = new Uint8Array(200); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const JPG = () => { const b = new Uint8Array(300); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };

async function newAsk(doc) {
  const id = crypto.randomUUID().toUpperCase();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor: { page: 0, x: 100, y: 200, w: 150, h: 40 }, pv: 0, effort: "quick",
    created: Date.now() / 1000, from: "Test" }));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  const r = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  if (r.status !== 200) throw new Error(`Frage: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return id;
}

async function stand() {
  const r = await api("GET", "/api/asks/prognose");
  if (r.status !== 200) return `GET /api/asks/prognose: HTTP ${r.status}`;
  const p = r.data;
  const rest = p.asks.map((a) => (a.eta == null ? "keine Schätzung" : `${Math.round(a.eta - p.now)} s`));
  return `Server: ${p.asks.length} offen, Helfer ${p.helper ? "verbunden" : "nicht verbunden"}` +
    (rest.length ? `, fertig in ${rest.join(" / ")}` : "");
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "anlegen") {
  const doc = crypto.randomUUID().toUpperCase(), t = Date.now() / 1000;
  const r = await api("PUT", `/api/library/${doc}`, { json: { id: doc, title: "Countdown-Test", kind: "notebook", created: t,
    modified: t, pageCount: 1 } });
  if (r.status !== 200) throw new Error(`Notizbuch: HTTP ${r.status}`);
  const asks = [await newAsk(doc), await newAsk(doc)];
  fs.writeFileSync(STATE, JSON.stringify({ doc, asks }));
  console.log(JSON.stringify({ doc, asks: asks.length }));
  console.log(await stand());
} else if (cmd === "helfer") {
  // Wie der Helfer: WebSocket /api/asks/ws, alle 30 s "ping" (der Server merkt sich die Zeit der Auto-Antwort)
  const ws = new WebSocket(BASE.replace(/^http/, "ws") + "/api/asks/ws", { headers: H });
  ws.addEventListener("open", () => console.log(new Date().toISOString(), "Helfer-Ersatz verbunden"));
  ws.addEventListener("close", () => { console.log(new Date().toISOString(), "Helfer-Ersatz getrennt"); process.exit(0); });
  setInterval(() => { try { ws.send("ping"); } catch {} }, 30000);
  const quit = () => { try { ws.close(); } catch {} setTimeout(() => process.exit(0), 300); };
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
} else if (cmd === "eta") {
  const { asks } = state();
  const secs = args.map(Number);
  if (secs.length !== asks.length || secs.some((s) => !Number.isFinite(s))) throw new Error(`je Frage eine Zahl (${asks.length})`);
  const r = await api("PUT", "/api/asks/prognose", { json: { asks: Object.fromEntries(asks.map((id, i) => [id, secs[i]])) } });
  console.log(`PUT: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  console.log(await stand());
} else if (cmd === "stand") {
  console.log(await stand());
} else if (cmd === "loeschen") {
  const { doc, asks } = state();
  for (const id of asks) await api("DELETE", `/api/doc/${doc}/asks/${id}`);
  console.log(await stand());
} else {
  console.error("anlegen | helfer | eta <s> <s> | stand | loeschen");
  process.exit(2);
}

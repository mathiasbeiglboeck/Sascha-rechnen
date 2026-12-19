// Prognose im Helfer (Countdown in der App, Wunsch 19.12.): Der Helfer meldet nach jedem Nachsehen, wann jede offene Frage
// voraussichtlich fertig ist (PUT /api/asks/prognose), aus den Dauern früherer Antworten (dauer.json) und seiner
// Warteschlange; braucht eine laufende Frage länger als geschätzt, meldet er neu; jede beantwortete Frage kommt in
// dauer.json. Gegen einen lokalen Server wie helper-test.mjs (mit Fake-Claude, nie gegen den echten):
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8793 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8793 KEY=testkey node native/Notizbuch/claude-fragen/test/prognose-helper-test.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8793";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-prognose-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const F = "pg" + Math.random().toString(36).slice(2, 8);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID().toUpperCase();
const setMode = (m) => fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify(m));
const helperLog = () => { try { return fs.readFileSync(path.join(HOME, "helfer.log"), "utf8"); } catch { return ""; } };
const dauer = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, "dauer.json"), "utf8")); } catch { return null; } };

async function api(method, p, { json, body } = {}) {
  const h = { Authorization: `Bearer ${KEY}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
const PNG = () => { const b = new Uint8Array(1000); b.set([0x89, 0x50, 0x4e, 0x47]); return b; };
const JPG = () => { const b = new Uint8Array(3000); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
async function createAsk(doc, { effort = "quick", mode = null } = {}) {
  const id = uuid();
  const f = new FormData();
  f.append("meta", JSON.stringify({ anchor: { page: 0, x: 10, y: 20, w: 100, h: 30 }, pv: 0, effort, created: Date.now() / 1000,
    from: "iPad", ...(mode ? { mode } : {}) }));
  f.append("question", new Blob([PNG()], { type: "image/png" }), "question.png");
  f.append("page", new Blob([JPG()], { type: "image/jpeg" }), "page.jpg");
  const r = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  if (r.status !== 200) throw new Error("create " + r.status + JSON.stringify(r.data));
  return id;
}
async function waitFor(fn, ms, step = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
const prognose = async () => (await api("GET", "/api/asks/prognose")).data;
const etaOf = (p, id) => p.asks.find((a) => a.id === id)?.eta ?? null;

/// Ein Vermittler vor dem Server (auch für den WebSocket des Helfers): solange block gilt, antwortet er auf
/// PUT /api/asks/prognose mit 404, wie ein Server von vor dem 19.12. oder ein eben deployter, dessen Durable Object noch
/// den alten Code hat
function proxy(target) {
  const t = new URL(target);
  const state = { block: false, blocked: 0 };
  const server = http.createServer((req, res) => {
    if (state.block && req.method === "PUT" && req.url.startsWith("/api/asks/prognose")) {
      state.blocked++;
      req.resume();
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Unbekannte Adresse" }));
      return;
    }
    const up = http.request({ host: t.hostname, port: t.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { try { res.writeHead(502); res.end(); } catch {} });
    req.pipe(up);
  });
  server.on("upgrade", (req, socket, head) => {
    const up = net.connect(Number(t.port), t.hostname, () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n` +
        Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1",
    () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

let helper = null;
async function startHelper(url = BASE) {
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    // Eins nach dem anderen, keine Fragen nebenher: Die Warteschlange ist genau vorherzusagen
    pollSeconds: 300, parallel: 1, nebenher: 0,
    latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  const vorher = (helperLog().match(/verbunden/g) || []).length;
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  await waitFor(() => (helperLog().match(/verbunden/g) || []).length > vorher, 15000);
}
async function stopHelper() {
  if (!helper) return;
  const h = helper;
  helper = null;
  const gone = new Promise((r) => h.once("exit", r));
  h.kill();
  await Promise.race([gone, sleep(5000)]);
}

async function main() {
  for (const d of [FAKE, HOME, ROOT]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  // Frühere Antworten: Ask schnell 4 s, Ask eilig 1 s, Annotate in einem Heft (notes) schnell 6 s
  const t = Date.now() - 86400000;
  fs.writeFileSync(path.join(HOME, "dauer.json"), JSON.stringify({ v: 1, proben: {
    "ask|quick|dok|h": [[t, 4], [t + 1, 4], [t + 2, 4]],
    "ask|fast|dok|h": [[t, 1], [t + 1, 1], [t + 2, 1]],
    "notes|quick|dok|h": [[t, 6], [t + 1, 6], [t + 2, 6]],
  } }));
  // Jede Antwort braucht 2,5 s
  setMode({ mode: "ok", delayMs: 2500 });
  const now = Date.now() / 1000;
  const put = (id, meta) => api("PUT", `/api/library/${id}`, { json: { id, created: now, modified: now, ...meta } });
  const A = uuid(), B = uuid();
  await put(A, { title: "Heft A", kind: "notebook", pageCount: 1, folder: F });
  await put(B, { title: "Heft B", kind: "notebook", pageCount: 1, folder: F });
  await startHelper();
  ok(helperLog().includes("verbunden") && !helperLog().includes("Prognose aus"), "Helfer läuft, Prognose an", helperLog().slice(-800));

  console.log("== drei Aufträge hintereinander (parallel 1): die Prognose zählt sie nacheinander");
  const q1 = await createAsk(A);
  const q2 = await createAsk(B, { mode: "write" });
  const q3 = await createAsk(A);
  const p = await waitFor(async () => {
    const x = await prognose();
    return [q1, q2, q3].every((id) => etaOf(x, id) != null) ? x : null;
  }, 8000);
  ok(p, "alle drei haben eine Prognose", p);
  if (p) {
    const [e1, e2, e3] = [q1, q2, q3].map((id) => etaOf(p, id));
    ok(e1 < e2 && e2 < e3, "in der Reihenfolge, in der sie dran sind", { e1, e2, e3 });
    ok(Math.abs(e2 - e1 - 6) < 1.5, "der Auftrag (Annotate im Heft) braucht wie früher 6 s nach der ersten", e2 - e1);
    ok(Math.abs(e3 - e2 - 4) < 1.5, "die dritte (Ask) 4 s nach dem Auftrag", e3 - e2);
    // Eine laufende Frage braucht mindestens noch 5 s (Antwort schicken, die App holt sie): REST_MIN in prognose.mjs
    ok(e1 - p.now > 0 && e1 - p.now <= 5.5, "die erste läuft: ihre übliche Dauer, mindestens 5 s", e1 - p.now);
    ok(p.helper === true, "der Helfer ist verbunden", p);
  }
  const fertig = await waitFor(async () => {
    const x = await prognose();
    return ![q1, q2, q3].some((id) => x.asks.some((a) => a.id === id)) ? x : null;
  }, 30000, 300);
  ok(fertig, "alle beantwortet: keine mehr in der Prognose", fertig);
  const d = dauer();
  ok(d?.proben?.["ask|quick|dok|h"]?.length === 5 && d.proben["notes|quick|dok|h"]?.length === 4,
    "jede beantwortete Frage steht in dauer.json (Ask zweimal, Annotate im Heft einmal)", d?.proben);
  const neue = (d?.proben?.["ask|quick|dok|h"] || []).slice(3).map((x) => x[1]);
  ok(neue.length === 2 && neue.every((s) => s >= 2 && s <= 8), "gemessen ab der Übernahme (etwa 2,5 s)", neue);

  console.log("== eine Frage braucht länger als geschätzt: der Helfer meldet neu");
  setMode({ mode: "ok", delayMs: 12000 });
  const q4 = await createAsk(A, { effort: "fast" });
  const p1 = await waitFor(async () => {
    const x = await prognose();
    return etaOf(x, q4) != null ? x : null;
  }, 6000, 100);
  ok(p1 && etaOf(p1, q4) - p1.now <= 5.5, "zuerst wie früher: 1 s, also die 5 s, die eine laufende mindestens braucht",
    p1 && etaOf(p1, q4) - p1.now);
  const p2 = await waitFor(async () => {
    const x = await prognose();
    return p1 && etaOf(x, q4) != null && etaOf(x, q4) > etaOf(p1, q4) + 5 ? x : null;
  }, 9000, 200);
  ok(p2 && etaOf(p2, q4) > p2.now + 5, "nach dem Überziehen: später, noch in der Zukunft", p2 && { eta: etaOf(p2, q4), now: p2.now });
  ok(p2 && p2.t > p1.t, "neu gemeldet", p2 && [p1.t, p2.t]);
  ok(await waitFor(async () => !(await prognose()).asks.some((a) => a.id === q4), 20000, 300), "beantwortet: weg");
  ok(!/Prognose: /.test(helperLog().replace(/Prognose: \d+ Antwortzeiten/g, "")), "keine Fehler der Prognose im Protokoll",
    helperLog().split("\n").filter((l) => l.includes("Prognose")));

  console.log("== eben deployt: der Server kennt die Prognose kurz noch nicht (404), der Helfer versucht es bald wieder");
  await stopHelper();
  const px = await proxy(BASE);
  try {
    px.state.block = true;
    setMode({ mode: "ok", delayMs: 25000 });
    const vorher = (helperLog().match(/verbunden/g) || []).length;
    await startHelper(px.url);
    ok((helperLog().match(/verbunden/g) || []).length > vorher, "Helfer über den Vermittler verbunden", helperLog().slice(-400));
    const q5 = await createAsk(A);
    ok(await waitFor(() => helperLog().includes("kennt die Prognose noch nicht"), 10000), "404: einmal ins Protokoll",
      helperLog().slice(-600));
    ok(px.state.blocked >= 1, "die Meldung bekam 404", px.state);
    px.state.block = false;
    const t0 = Date.now();
    const p3 = await waitFor(async () => {
      const x = await prognose();
      return etaOf(x, q5) != null ? x : null;
    }, 22000, 300);
    const s = (Date.now() - t0) / 1000;
    ok(p3, "bald danach doch gemeldet (nach höchstens 15 s, nicht erst nach 10 Minuten)", s);
    ok(helperLog().includes("Server kennt die Prognose jetzt"), "ins Protokoll: kennt sie jetzt");
    ok((helperLog().match(/kennt die Prognose noch nicht/g) || []).length === 1, "die Zeile mit 404 nur einmal",
      helperLog().split("\n").filter((l) => l.includes("Prognose")));
    ok(await waitFor(async () => !(await prognose()).asks.some((a) => a.id === q5), 30000, 300), "beantwortet: weg");
  } finally {
    await stopHelper();
    px.server.close();
  }
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  await stopHelper();
  if (failures) {
    console.log("--- helfer.log ---");
    console.log(helperLog().slice(-5000));
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

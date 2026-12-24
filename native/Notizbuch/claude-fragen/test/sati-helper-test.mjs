// Die Werkzeuge für Sati in der Claude-App (Wunsch 24.12.) mit dem echten Helfer: Text unten an eine Datei im
// Mac-Ordner hängen (notizbuch_projekt_datei_anhaengen) und eine Notiz als Claudes Tinte in ein Notizbuch des Ordners
// schreiben (notizbuch_notiz_schreiben). Gegen einen lokalen Server wie projekte-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/sati-helper-test.mjs
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-sati-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const ME = path.join(ROOT, "me"), OUT = path.join(TMP, "draussen");
const F = "me" + Math.random().toString(36).slice(2, 7);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 800) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
async function api(method, p, json) {
  const r = await fetch(BASE + p, { method, headers: { Authorization: `Bearer ${KEY}`, ...(json ? { "content-type": "application/json" } : {}) },
    body: json ? JSON.stringify(json) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const mcpKey = createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
let nextId = 1;
const call = async (name, args) => {
  const r = await fetch(`${BASE}/mcp/${mcpKey}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }) });
  return (await r.json()).result;
};
const txt = (res) => res?.content?.find((c) => c.type === "text")?.text || "";
const project = async () => (await api("GET", "/api/projekte")).data.projekte.find((p) => p.k === F);
const append = (pfad, text, extra = {}) => call("notizbuch_projekt_datei_anhaengen", { projekt: F, pfad, text, ...extra });
const note = (dokument, text, extra = {}) => call("notizbuch_notiz_schreiben", { projekt: F, dokument, text, ...extra });
const read = (rel) => fs.readFileSync(path.join(ME, rel), "utf8");

// Seiten wie in der App (annotate.mjs)
const PAGE_W = 768, GAP = 6, A4_H = (PAGE_W * 297) / 210;
const top = (i) => GAP + i * (A4_H + GAP);
const uuid = () => crypto.randomUUID().toUpperCase();
const line = (x0, y0, x1, y1) => JSON.stringify({ c: [0.021, 0.275, 0.56, 1], ink: "com.apple.ink.pen",
  p: [[x0, y0, 0, 2, 2, 1, 1, 0, 1.571], [x1, y1, 0.1, 2, 2, 1, 1, 0, 1.571]] });
async function newDoc(title, pageCount, strokes = [], extra = {}) {
  const id = uuid(), t0 = Date.now() / 1000;
  await api("PUT", `/api/library/${id}`, { id, title, kind: "notebook", created: t0, modified: t0, pageCount, folder: F, ...extra });
  if (strokes.length) {
    await api("POST", `/api/doc/${id}/sync`, { since: 0, add: strokes.map((data, i) => ({ id: `${id.slice(0, 8)}-s${i}`, data })), remove: [] });
  }
  return id;
}
async function strokes(doc) {
  const r = await api("GET", `/api/doc/${doc}/strokes?since=0&limit=1000&lite=1`);
  return (r.data.changes || []).filter((c) => c.data).map((c) => ({ id: c.id, w: JSON.parse(c.data) }));
}
const claudes = async (doc) => (await strokes(doc)).filter((s) => s.w.by === "claude");
const ys = (list) => list.flatMap((s) => s.w.p.map((q) => q[1]));
const pageCount = async (doc) => (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc)?.pageCount;

let helper = null;
async function main() {
  for (const d of [FAKE, HOME, ME, OUT]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(ME, "notizbuch.json"), JSON.stringify({ ordner: F }));
  // Wie am Mac: GESPRAECHE.md endet ohne Zeilenende
  fs.writeFileSync(path.join(ME, "GESPRAECHE.md"), "# Gespräche\n\n## 1.12.2026 · Gespräch in der App\nalt");
  fs.writeFileSync(path.join(ME, "CLAUDE.md"), "# Gedächtnis\n");
  fs.writeFileSync(path.join(ME, "WEG.md"), "gleich weg\n");
  fs.writeFileSync(path.join(OUT, "ziel.md"), "draußen\n");
  fs.symlinkSync(path.join(OUT, "ziel.md"), path.join(ME, "verweis.md"));
  fs.symlinkSync(OUT, path.join(ME, "link"));
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    pollSeconds: 300, latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });

  // Dokumente im Ordner: ein Notizbuch mit Schrift auf zwei Seiten, eines, dessen erste Seite fast voll ist (und auf
  // Seite 3 geht es weiter), ein leeres, ein PDF
  const nb = await newDoc("Notizen 3. Dez.", 2, [line(60, top(0) + 100, 600, top(0) + 300), line(80, top(1) + 100, 500, top(1) + 200)]);
  const voll = await newDoc("Voll", 3, [line(60, top(0) + 80, 600, top(0) + 1040), line(60, top(2) + 80, 600, top(2) + 120)]);
  const leer = await newDoc("Leer", 1);
  await newDoc("Buch", 120, [], { kind: "pdf" });

  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  const p = await waitFor(async () => { const x = await project(); return x?.dateien?.some((f) => f.pfad === "GESPRAECHE.md") && x; }, 20000);
  ok(p, "Projekt gemeldet, samt GESPRAECHE.md", p);
  // Der Helfer hört auf den Server (WebSocket), sonst wartete er bis zu einer Minute
  await sleep(1500);

  console.log("== Anhängen");
  let t0 = Date.now();
  let res = await append("GESPRAECHE.md", "\n## 24.12.2026 · Gespräch in der App\nFesthalten: Sati darf anhängen", { nachricht: "Gespräch 24.12." });
  ok(!res.isError && /^An GESPRAECHE\.md im Mac-Ordner von „me\w+“ angehängt \(\d+ Zeichen\)\.$/.test(txt(res)),
    `gleich bestätigt (${Date.now() - t0} ms)`, txt(res));
  ok(read("GESPRAECHE.md") === "# Gespräche\n\n## 1.12.2026 · Gespräch in der App\nalt\n\n## 24.12.2026 · Gespräch in der App\nFesthalten: Sati darf anhängen\n",
    "unten angehängt, auf einer neuen Zeile, mit Zeilenende", read("GESPRAECHE.md"));
  // Zwei kurz nacheinander (Sati wartet nicht): beide, in ihrer Reihenfolge
  const first = append("GESPRAECHE.md", "Festhalten: eins");
  await sleep(40);
  const second = append("gespraeche.md", "Festhalten: zwei");
  const both = await Promise.all([first, second]);
  ok(both.every((x) => !x.isError && /angehängt/.test(txt(x))), "zwei Aufrufe, beide bestätigt", both.map(txt));
  ok(read("GESPRAECHE.md").endsWith("Festhalten: Sati darf anhängen\nFesthalten: eins\nFesthalten: zwei\n"), "in ihrer Reihenfolge",
    read("GESPRAECHE.md").slice(-120));
  ok(!fs.existsSync(path.join(ME, "gespraeche.md")) || fs.realpathSync(path.join(ME, "gespraeche.md")) === fs.realpathSync(path.join(ME, "GESPRAECHE.md")),
    "Groß- und Kleinschreibung: in die Datei des Macs, keine zweite");
  const mirror = await waitFor(async () => { const x = txt(await call("notizbuch_projekt_datei_lesen", { projekt: F, pfad: "GESPRAECHE.md" })); return x.includes("Festhalten: zwei") && x; }, 10000);
  ok(mirror, "der Spiegel hat gleich den neuen Stand (notizbuch_projekt_datei_lesen)", mirror);
  ok(!fs.existsSync(path.join(ME, ".git")), "kein git angelegt (me hat keins)");

  res = await append("notizen/sati.md", "# Satis Notizen\nErste", { neu: true });
  ok(!res.isError && /Datei neu angelegt/.test(txt(res)) && read("notizen/sati.md") === "# Satis Notizen\nErste\n", "neu: true legt sie an",
    txt(res));
  res = await append("verweis.md", "x", { neu: true });
  ok(res.isError && /Nicht angehängt: Ziel ist ein symbolischer Link/.test(txt(res)) && fs.readFileSync(path.join(OUT, "ziel.md"), "utf8") === "draußen\n",
    "nie über einen symbolischen Link hinaus (Datei)", txt(res));
  res = await append("link/boese.md", "x", { neu: true });
  ok(res.isError && /aus dem Projekt hinaus/.test(txt(res)) && !fs.existsSync(path.join(OUT, "boese.md")), "… und Ordner", txt(res));
  // Am Mac gelöscht, bevor der Helfer es dem Server meldet: Der Mac legt sie ohne neu nicht wieder an
  fs.rmSync(path.join(ME, "WEG.md"));
  res = await append("WEG.md", "x");
  ok(res.isError && /gibt es im Mac-Ordner/.test(txt(res)) && !fs.existsSync(path.join(ME, "WEG.md")), "gelöschte Datei kommt nicht wieder", txt(res));

  console.log("== Notiz ins Notizbuch");
  t0 = Date.now();
  res = await note("notizen 3. dez.", "Sati: **Termin** am Montag, $\\int_0^1 x\\,dx = \\tfrac12$");
  const ms = Date.now() - t0;
  ok(!res.isError && /^Steht in „Notizen 3\. Dez\.“ auf Seite 2, unter dem Geschriebenen, als Claudes Tinte \(\d+ Striche\)\.$/.test(txt(res)),
    `ohne seite: unter das zuletzt Geschriebene (${ms} ms)`, txt(res));
  let mine = await claudes(nb);
  let y = ys(mine);
  ok(mine.length > 10 && Math.min(...y) > top(1) + 200 && Math.max(...y) < top(1) + A4_H, "Striche auf Seite 2 unter seiner Schrift", [Math.min(...y), Math.max(...y)]);
  ok(mine.every((s) => JSON.stringify(s.w.c) === JSON.stringify([0.021, 0.275, 0.56, 1])), "blau (Vorgabe)", mine[0]?.w.c);
  const firstIds = new Set(mine.map((s) => s.id));

  res = await note("Notizen 3. Dez.", "Zur ersten Seite", { seite: 1, farbe: "rot", groesse: "klein" });
  ok(!res.isError && /auf Seite 1, unter dem Geschriebenen/.test(txt(res)), "seite: 1", txt(res));
  mine = (await claudes(nb)).filter((s) => !firstIds.has(s.id));
  y = ys(mine);
  ok(mine.length && Math.min(...y) > top(0) + 300 && Math.max(...y) < top(1), "unter seiner Schrift auf Seite 1", [Math.min(...y), Math.max(...y)]);
  ok(mine.every((s) => JSON.stringify(s.w.c) === JSON.stringify([0.46, 0.008, 0, 1])), "rot", mine[0]?.w.c);

  res = await note("Notizen 3. Dez.", "Neue Seite", { neue_seite: true });
  ok(!res.isError && /oben auf Seite 3 \(die war leer\)/.test(txt(res)) && /Das Dokument hat jetzt 3 Seiten\./.test(txt(res)), "neue_seite", txt(res));
  ok(await pageCount(nb) === 3, "das Notizbuch hat jetzt 3 Seiten", await pageCount(nb));

  const long = Array.from({ length: 70 }, (_, i) => `Punkt ${i + 1}: etwas, das Sati festhalten soll`).join("\n\n");
  res = await note("Voll", long, { seite: 1 });
  ok(res.isError && /^Nicht geschrieben: Auf Seite 1 ist unter dem Geschriebenen kein Platz mehr, die Notiz braucht etwa \d+ Zeilen/.test(txt(res)),
    "kein Platz auf einer Seite mitten im Dokument: sagt es, schreibt nichts", txt(res));
  ok(!(await claudes(voll)).length, "nichts gezeichnet");
  res = await note("Leer", long);
  ok(!res.isError && /auf Seite 1 (und|bis) \d+ \(beginnt oben auf Seite 1\)/.test(txt(res)) && /Das Dokument hat jetzt \d+ Seiten\./.test(txt(res)),
    "lange Notiz in ein leeres Notizbuch: läuft über mehrere Seiten", txt(res));
  const pages = Number(txt(res).match(/jetzt (\d+) Seiten/)?.[1]);
  ok(pages >= 2 && await pageCount(leer) === pages, "Seiten kommen dazu", [pages, await pageCount(leer)]);
  res = await note("Buch", "x");
  ok(res.isError && /ist ein PDF/.test(txt(res)), "PDF: abgelehnt (am Server)", txt(res));

  const pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: F })));
  const lf = (Array.isArray(pj) ? pj[0] : pj)?.lieferungen || [];
  ok(lf.filter((x) => x.notiz === "Notizen 3. Dez." && x.status === "erledigt").length === 3 &&
    lf.some((x) => x.notiz === "Voll" && x.status === "fehler") && lf.some((x) => x.pfad === "GESPRAECHE.md" && x.angehaengt),
    "notizbuch_projekte: Lieferungen mit Notizen und Angehängtem", lf);
  const log = fs.readFileSync(path.join(HOME, "helfer.log"), "utf8");
  ok(/Notiz für „Notizen 3\. Dez\.“: Steht in/.test(log) && /an GESPRAECHE\.md angehängt/.test(log), "im Log des Helfers", log.slice(-600));
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  helper?.kill();
  await sleep(300);
  if (failures) {
    console.log("--- helfer.log ---");
    try { console.log(fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").slice(-5000)); } catch {}
  }
  // Projekt wieder abmelden (der Helfer läuft nicht mehr)
  await api("PUT", "/api/projekte", { projekte: [] }).catch(() => null);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

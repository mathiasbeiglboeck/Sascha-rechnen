// Projekt-Ordner im Helfer (projekte.mjs): melden, Textdateien spiegeln, Lieferungen vom Connector in den Mac-Ordner
// schreiben. Gegen einen lokalen Server wie helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/projekte-test.mjs
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { safePath } from "../projekte.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-projekte-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const SKR = path.join(ROOT, "SKR"), OUT = path.join(TMP, "draussen");
const F = "skr" + Math.random().toString(36).slice(2, 7);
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
const opsOf = async () => (await api("GET", "/api/projekte")).data.ops.filter((o) => o.k === F);

console.log("== safePath");
ok(safePath("a/b.tex") === "a/b.tex" && safePath("./x.md") === "x.md", "gute Pfade");
ok(["../a.tex", "a/../../b.md", ".git/x.md", "notizbuch.json", "a.sh", "a", "", null, "x/.versteckt/y.md"].every((p) => safePath(p) === null), "schlechte Pfade");

let helper = null;
async function main() {
  for (const d of [FAKE, HOME, path.join(SKR, "kapitel"), OUT]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(SKR, "notizbuch.json"), JSON.stringify({ ordner: F }));
  fs.writeFileSync(path.join(SKR, "CLAUDE.md"), "# Gedächtnis SKR\n");
  fs.writeFileSync(path.join(SKR, "kapitel", "1.tex"), "Kapitel eins\n");
  fs.writeFileSync(path.join(SKR, "bild.png"), "kein Text");
  fs.mkdirSync(path.join(SKR, ".notizbuch"), { recursive: true });
  fs.writeFileSync(path.join(SKR, ".notizbuch", "geheim.md"), "nicht spiegeln");
  fs.symlinkSync(OUT, path.join(SKR, "link"));
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    // iCloud-Pfade im Test-Ordner: am Mac sonst die echten iCloud-Projekte und iCloud Drive (RC-Runde 6.12.)
    pollSeconds: 300, latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });

  console.log("== Melden und spiegeln");
  const p = await waitFor(project, 15000);
  ok(p && p.name === "SKR" && p.ordner === F, "Projekt gemeldet", p);
  const paths = (p?.dateien || []).map((f) => f.pfad).sort();
  ok(JSON.stringify(paths) === JSON.stringify(["CLAUDE.md", "kapitel/1.tex"]), "nur Textdateien, nichts Verstecktes", paths);
  const lib = (await api("GET", "/api/library")).data;
  ok(lib.projekte.some((x) => x.ordner === F), "Bibliothek kennt den Projekt-Ordner");
  let t = await waitFor(async () => { const x = txt(await call("notizbuch_projekt_datei_lesen", { projekt: "skr", pfad: "CLAUDE.md" })); return x.includes("Gedächtnis") && x; }, 10000);
  ok(t, "Spiegel lesbar über den Connector (nach Mac-Ordner-Name)", t);

  console.log("== Lieferung vom Connector");
  let res = await call("notizbuch_projekt_datei_schreiben", { projekt: F, pfad: "kapitel/2.tex", inhalt: "Kapitel zwei\n", nachricht: "Kapitel 2 neu" });
  ok(!res.isError, "angenommen", txt(res));
  const file = path.join(SKR, "kapitel", "2.tex");
  ok(await waitFor(() => fs.existsSync(file) && fs.readFileSync(file, "utf8") === "Kapitel zwei\n", 10000), "liegt im Mac-Ordner");
  let ops = await waitFor(async () => { const o = await opsOf(); return o.length && o.every((x) => x.status !== "offen") && o; }, 10000);
  ok(ops && ops[0].status === "erledigt", "als erledigt gemeldet", ops);
  ok(!fs.existsSync(path.join(SKR, ".git")), "kein git in einem Ordner ohne LaTeX und ohne git");
  t = await waitFor(async () => { const x = txt(await call("notizbuch_projekt_datei_lesen", { projekt: F, pfad: "kapitel/2.tex" })); return x.includes("Kapitel zwei") && x; }, 10000);
  ok(t, "neue Datei gleich im Spiegel", t);
  ok(!fs.readdirSync(path.join(SKR, "kapitel")).some((n) => n.includes(".tmp")), "keine Zwischendatei übrig");

  console.log("== Mit git: Commit je Lieferung");
  const g = spawn("/usr/bin/git", ["init", "-q"], { cwd: SKR });
  await new Promise((r) => g.on("exit", r));
  res = await call("notizbuch_projekt_datei_schreiben", { projekt: F, pfad: "CLAUDE.md", inhalt: "# Neu\n", nachricht: "Gedächtnis" });
  ops = await waitFor(async () => { const o = (await opsOf()).filter((x) => x.pfad === "CLAUDE.md"); return o.length && o[0].status !== "offen" && o; }, 10000);
  ok(ops && ops[0].status === "erledigt" && /git [0-9a-f]+/.test(ops[0].meldung || ""), "git-Commit gemeldet", ops);

  console.log("== Ausbruch über einen symbolischen Link");
  res = await call("notizbuch_projekt_datei_schreiben", { projekt: F, pfad: "link/boese.md", inhalt: "x" });
  ops = await waitFor(async () => { const o = (await opsOf()).filter((x) => x.pfad === "link/boese.md"); return o.length && o[0].status !== "offen" && o; }, 10000);
  ok(ops && ops[0].status === "fehler" && !fs.existsSync(path.join(OUT, "boese.md")), "abgelehnt, draußen nichts", ops);

  console.log("== Datei gelöscht: fällt aus dem Spiegel");
  fs.rmSync(path.join(SKR, "kapitel", "1.tex"));
  await call("notizbuch_projekt_datei_schreiben", { projekt: F, pfad: "notiz.txt", inhalt: "anstoßen" });
  t = await waitFor(async () => { const r = await call("notizbuch_projekt_datei_lesen", { projekt: F, pfad: "kapitel/1.tex" }); return r.isError && txt(r); }, 10000);
  ok(t, "kapitel/1.tex nicht mehr im Spiegel", t);

  console.log("== LaTeX-Stand gemeldet (welche .tex, gesetzt bzw. Fehler)");
  let pr = await project();
  ok(pr?.setzt === "alle", "setzt: alle .tex mit \\documentclass", pr?.setzt);
  // Eine Haupt-.tex direkt im Ordner: Mit TeX (am Mac) wird sie ein Dokument mit Zeit, ohne TeX (Cloud) scheitert das
  // Setzen, und der Fehler kommt beim Connector an
  fs.writeFileSync(path.join(SKR, "haupt.tex"), "\\documentclass{article}\n\\begin{document}\nHallo\n\\end{document}\n");
  await call("notizbuch_projekt_datei_schreiben", { projekt: F, pfad: "notiz.txt", inhalt: "anstoßen 2" });
  const tex = await waitFor(async () => (await project())?.latex?.find((x) => x.datei === "haupt.tex" && ((x.doc && x.gesetzt) || x.fehler)), 90000, 1000);
  ok(tex, "haupt.tex gemeldet: Dokument mit gesetzt oder fehler", (await project())?.latex);
  t = JSON.parse(txt(await call("notizbuch_projekte", { projekt: F })))[0];
  ok(/^alle/.test(t.setzt_latex) && (tex?.fehler ? t.latex_fehler?.some((x) => x.datei === "haupt.tex" && x.fehler) : t.dokumente.some((d) => d.aus_latex === "haupt.tex" && d.gesetzt)),
    "Connector zeigt es (setzt_latex, latex_fehler bzw. gesetzt)", t);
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
    try { console.log(fs.readFileSync(path.join(HOME, "helfer.log"), "utf8").slice(-4000)); } catch {}
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

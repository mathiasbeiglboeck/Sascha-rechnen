// notizbuch_projekt_datei_aendern (Wunsch 29.12. aus dem Projekt „Elena“) mit dem echten Helfer: eine Stelle in einer
// Datei im Mac-Ordner ersetzen, in dem Stand, den sie am Mac gerade hat, nur wenn der alte Text genau einmal darin steht.
// Gegen einen lokalen Server wie sati-helper-test.mjs:
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/aendern-helper-test.mjs
import { execFileSync, spawn } from "node:child_process";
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
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-aendern-test-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const EL = path.join(ROOT, "Elena"), OUT = path.join(TMP, "draussen");
const F = "Elena" + Math.random().toString(36).slice(2, 7);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 900) : ""); } };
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
const project = async () => (await api("GET", "/api/projekte")).data.projekte.find((p) => p.k === F.toLowerCase());
const change = (pfad, alter_text, neuer_text, extra = {}) => call("notizbuch_projekt_datei_aendern", { projekt: F, pfad, alter_text, neuer_text, ...extra });
const mirror = async (pfad) => txt(await call("notizbuch_projekt_datei_lesen", { projekt: F, pfad }));
const read = (rel) => fs.readFileSync(path.join(EL, rel), "utf8");
const write = (rel, s) => fs.writeFileSync(path.join(EL, rel), s);
const git = (...args) => execFileSync("/usr/bin/git", ["-C", EL, ...args], { encoding: "utf8" }).trim();
const commits = () => Number(git("rev-list", "--count", "HEAD"));
/// Die Meldung des Helfers wartet, bis der Spiegel den Stand der Datei am Mac hat (sonst wäre ein Test des „veralteten“
/// Spiegels Zufall)
const mirrored = (rel) => waitFor(async () => (await mirror(rel)).endsWith(read(rel)), 90000, 300);

// Eine lange .tex wie „everything on entropy.tex“ (~55 000 Zeichen): lauter verschiedene Absätze, zweimal \section{Gibbs}
const para = (i) => `Paragraph ${i}: for a random variable $X_{${i}}$ with law $p_{${i}}$ the entropy $H(X_{${i}})$ is ` +
  `bounded by $\\log|\\mathcal X_{${i}}|$, with equality iff $p_{${i}}$ is uniform.\n`;
let BIG = "% everything on entropy\n\\section{Entropy}\n";
for (let i = 1; BIG.length < 55000; i++) {
  BIG += para(i);
  if (i === 40 || i === 300) BIG += "\\section{Gibbs}\n";
}
const lineOf = (s, needle) => s.slice(0, s.indexOf(needle)).split("\n").length;
/// Der Server kennt diese Dateien noch (wie kurz bevor der Helfer meldet, dass sie weg oder ein Link sind): So kommt der
/// Auftrag sicher bis zum Helfer, statt dass der Server ihn schon ablehnt
async function pretend(...paths) {
  const p = await project();
  const dateien = [...p.dateien, ...paths.filter((x) => !p.dateien.some((f) => f.pfad === x)).map((pfad) => ({ pfad, size: 10, modified: 1 }))];
  await api("PUT", "/api/projekte", { projekte: [{ ordner: p.ordner, name: p.name, latex: p.latex, dateien, kann: p.kann }] });
}
const TEX = "everything on entropy.tex";

let helper = null;
async function main() {
  for (const d of [FAKE, HOME, EL, OUT, path.join(EL, "kapitel")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(EL, "notizbuch.json"), JSON.stringify({ ordner: F }));
  write(TEX, BIG);
  write("CLAUDE.md", "# Elena\n\nalt\n");
  // Ein langer Absatz (die Meldung zeigt, wie er genau dasteht, auch wenn er lang ist)
  const LANG = Array.from({ length: 12 }, (_, i) => `Satz ${i + 1} über die relative Entropie $D(P\\|Q)$ und ihre Folgen.`).join(" ");
  write("lang.md", `# Lang\n\n${LANG}\n`);
  write("crlf.tex", "Erste Zeile\r\nzweite Zeile\r\ndritte Zeile\r\n");
  fs.writeFileSync(path.join(EL, "latin1.txt"), Buffer.from([0x47, 0x72, 0xf6, 0xdf, 0x65, 0x0a])); // „Größe“ in Latin-1
  fs.writeFileSync(path.join(EL, "bom.md"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# Notizen\nalt\n")]));
  write("tausch.tex", "wird gleich ein Link\n");
  write("kapitel/teil.tex", "im Unterordner\n");
  write("weg.md", "gleich weg\n");
  fs.writeFileSync(path.join(OUT, "tausch.tex"), "draußen\n");
  fs.writeFileSync(path.join(OUT, "teil.tex"), "im Unterordner\n");
  // Ein Ordner mit git (wie die LaTeX-Ordner); was schon da ist, ist noch nicht gesichert
  execFileSync("/usr/bin/git", ["init", "-q", EL]);
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "ok" }));
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    pollSeconds: 300, latex: { wurzeln: [ROOT], icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });

  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });
  const p = await waitFor(async () => { const x = await project(); return x?.dateien?.some((f) => f.pfad === TEX) && x; }, 20000);
  ok(p && JSON.stringify(p.kann) === JSON.stringify(["aendern"]), "Projekt gemeldet, samt der langen .tex und kann: aendern", p && { kann: p.kann, dateien: p.dateien });
  ok(await mirrored(TEX), "der Spiegel hat die lange .tex");
  // Der Helfer hört auf den Server (WebSocket), sonst wartete er bis zu einer Minute
  await sleep(1500);

  console.log("== Eine Stelle in der langen .tex");
  const ALT = para(123), NEU = para(123).replace("is uniform", "is the uniform law");
  let t0 = Date.now();
  let res = await change(TEX, ALT, NEU, { nachricht: "uniform law" });
  const ms = Date.now() - t0;
  const line = lineOf(BIG, ALT);
  ok(!res.isError && txt(res).startsWith(`Geändert in ${TEX} im Mac-Ordner von „${F}“: Zeile ${line}, +8 Zeichen, git `) &&
    /setzt der Mac in etwa einer Minute neu/.test(txt(res)), `gleich bestätigt, mit Zeile und Commit (${ms} ms)`, txt(res));
  ok(ms < 8000, "in Sekunden, nicht Minuten", ms);
  let want = BIG.replace(ALT, NEU);
  ok(read(TEX) === want, "genau diese Stelle ersetzt, sonst alles wie vorher");
  ok(git("log", "--format=%s").split("\n").join(" | ") === "Über den Connector: uniform law | Stand vor einer Lieferung über den Connector",
    "zwei Commits: der Stand davor (bis dahin ungesichert) und die Änderung", git("log", "--format=%s"));
  ok((await mirror(TEX)).endsWith(want), "der Spiegel hat sofort den neuen Stand (notizbuch_projekt_datei_lesen gleich danach)");

  console.log("== Mathias ändert am Mac, der Spiegel weiß es noch nicht");
  // Er schreibt oben etwas dazu, gleich danach kommt die Änderung über den Connector an eine andere Stelle
  write(TEX, "% Mathias: Notiz von eben\n" + read(TEX));
  res = await change(TEX, para(7), para(7).replace("bounded by", "at most"));
  want = "% Mathias: Notiz von eben\n" + want.replace(para(7), para(7).replace("bounded by", "at most"));
  ok(!res.isError && read(TEX) === want, "seine Änderung bleibt, die Stelle ist ersetzt (am Stand des Macs)", txt(res));
  ok(git("log", "-n", "2", "--format=%s").split("\n")[1] === "Stand vor einer Lieferung über den Connector" &&
    git("show", "HEAD~1:" + TEX).startsWith("% Mathias: Notiz von eben\n"), "seine Änderung als eigener Commit davor");
  await mirrored(TEX);

  console.log("== Abgelehnt, Datei bleibt, wie sie ist");
  let n = commits();
  res = await change(TEX, para(50).replace("random variable", "random varaible"), "x");
  const l50 = lineOf(want, para(50));
  ok(res.isError && txt(res).startsWith(`Nicht geändert: alter_text steht nicht in der Datei (die ersten 30 Zeichen stehen ab Zeile ${l50}, ` +
    `dann weicht es ab, in Zeile ${l50}: in der Datei „iable $X_{50}$`) && /in alter_text „aible \$X_\{50\}/.test(txt(res)),
  "Tippfehler: sagt, ab wo es abweicht", txt(res));
  ok(read(TEX) === want && commits() === n, "nichts geändert, kein Commit", commits());
  res = await change(TEX, para(60).replace(/ /g, "  ").replace("with equality", "\nwith equality"), "x");
  const l60 = lineOf(want, para(60));
  ok(res.isError && txt(res).includes(`mit anderem Leerraum, also Leerzeichen, Tabs oder Zeilenumbrüchen, in Zeile ${l60}; ` +
    `dort genau so: ${JSON.stringify(para(60).trimEnd())})`), "anderer Leerraum: nennt die Zeile und wie es dort genau steht", txt(res));
  // LANG von oben, so wie es in lang.md steht
  res = await change("lang.md", LANG.replace(/\. /g, ".\n"), "kurz");
  ok(res.isError && LANG.length > 700 && txt(res).includes(`in Zeile 3; dort genau so: ${JSON.stringify(LANG)})`), `auch bei einem langen Absatz (${LANG.length} Zeichen)`,
    txt(res).slice(-300));
  res = await change(TEX, "\\section{Gibbs}\n", "\\section{Gibbs inequality}\n");
  ok(res.isError && new RegExp(`steht 2-mal in der Datei \\(Zeilen ${lineOf(want, "\\section{Gibbs}")}, \\d+\\): nimm so viel`).test(txt(res)),
    "zweimal: nennt beide Zeilen", txt(res));
  ok(read(TEX) === want && commits() === n, "immer noch nichts geändert, kein Commit");

  console.log("== Claude las einen älteren Stand (der Spiegel ist hinterher)");
  write(TEX, read(TEX).replace(para(200), para(200).replace("entropy", "Shannon entropy")));
  res = await change(TEX, para(200), "x");
  ok(res.isError && /Die Datei hat sich am Mac geändert \(zuletzt 20\d\d-.*\), seit notizbuch_projekt_datei_lesen sie gezeigt hat; jetzt zeigt es den neuen Stand/.test(txt(res)),
    "sagt, dass die Datei am Mac neuer ist", txt(res));
  ok((await mirror(TEX)).includes(para(200).replace("entropy", "Shannon entropy")), "… und der Spiegel hat sofort den neuen Stand");
  want = read(TEX);

  console.log("== Mehrere Aufrufe kurz nacheinander, Löschen, andere Dateien");
  const first = change(TEX, para(301), "");
  await sleep(40);
  const second = change(TEX, para(302), para(302).replace("Paragraph 302", "Paragraph 302 (revised)"));
  const both = await Promise.all([first, second]);
  want = want.replace(para(301), "").replace(para(302), para(302).replace("Paragraph 302", "Paragraph 302 (revised)"));
  ok(both.every((x) => !x.isError) && read(TEX) === want, "beide angekommen, in ihrer Reihenfolge", both.map(txt));
  ok(/: Zeile \d+ gelöscht, −\d+ Zeichen/.test(txt(both[0])), "Löschen: sagt, welche Zeile weg ist", txt(both[0]));
  res = await change("crlf.tex", "zweite Zeile\ndritte", "Zeile 2\nZeile 2b\ndritte");
  ok(!res.isError && read("crlf.tex") === "Erste Zeile\r\nZeile 2\r\nZeile 2b\r\ndritte Zeile\r\n" && /jetzt Zeilen 2–4 \(vorher Zeilen 2–3\)/.test(txt(res)),
    "Datei mit \\r\\n: alter_text mit \\n passt, das Neue bekommt \\r\\n", [txt(res), read("crlf.tex")]);
  res = await change("bom.md", "alt", "neu");
  const bom = fs.readFileSync(path.join(EL, "bom.md"));
  ok(!res.isError && bom.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) && bom.subarray(3).toString() === "# Notizen\nneu\n", "BOM bleibt", [txt(res), bom]);
  res = await change("latin1.txt", "Gr", "Kl");
  ok(res.isError && /nicht in UTF-8 gespeichert/.test(txt(res)) &&
    fs.readFileSync(path.join(EL, "latin1.txt")).equals(Buffer.from([0x47, 0x72, 0xf6, 0xdf, 0x65, 0x0a])), "Latin-1: abgelehnt, Bytes unverändert", txt(res));
  res = await change("CLAUDE.md", "\nalt\n", "\nEntschieden: Stellen statt ganzer Dateien\n");
  ok(!res.isError && read("CLAUDE.md") === "# Elena\n\nEntschieden: Stellen statt ganzer Dateien\n" && !/setzt der Mac/.test(txt(res)), ".md: ohne Satz übers Setzen", txt(res));

  console.log("== Nie über symbolische Links hinaus, gelöschte Dateien kommen nicht wieder");
  fs.rmSync(path.join(EL, "tausch.tex"));
  fs.symlinkSync(path.join(OUT, "tausch.tex"), path.join(EL, "tausch.tex"));
  fs.rmSync(path.join(EL, "kapitel"), { recursive: true });
  fs.symlinkSync(OUT, path.join(EL, "kapitel"));
  fs.rmSync(path.join(EL, "weg.md"));
  await pretend("tausch.tex", "kapitel/teil.tex", "weg.md");
  res = await change("tausch.tex", "draußen", "drinnen");
  ok(res.isError && /Ziel ist ein symbolischer Link/.test(txt(res)) && fs.readFileSync(path.join(OUT, "tausch.tex"), "utf8") === "draußen\n", "Datei als Link: abgelehnt", txt(res));
  await pretend("kapitel/teil.tex", "weg.md");
  res = await change("kapitel/teil.tex", "im Unterordner", "draußen geändert");
  ok(res.isError && /aus dem Projekt hinaus/.test(txt(res)) && fs.readFileSync(path.join(OUT, "teil.tex"), "utf8") === "im Unterordner\n", "Ordner als Link: abgelehnt", txt(res));
  await pretend("weg.md");
  res = await change("weg.md", "gleich weg", "doch da");
  ok(res.isError && /weg\.md gibt es im Mac-Ordner nicht \(mehr\)/.test(txt(res)) && !fs.existsSync(path.join(EL, "weg.md")), "gelöscht: kommt nicht wieder", txt(res));
  ok(!fs.readdirSync(EL).some((f) => f.includes(".notizbuch-")), "keine Reste von Zwischendateien", fs.readdirSync(EL));

  const pj = JSON.parse(txt(await call("notizbuch_projekte", { projekt: F })));
  const lf = (Array.isArray(pj) ? pj[0] : pj)?.lieferungen || [];
  ok(lf.filter((x) => x.pfad === TEX && x.geaendert && x.status === "erledigt").length === 4 &&
    lf.some((x) => x.pfad === TEX && x.geaendert && x.status === "fehler" && /2-mal/.test(x.meldung)), "notizbuch_projekte: Lieferungen mit geändert", lf);
  const log = fs.readFileSync(path.join(HOME, "helfer.log"), "utf8");
  ok(/everything on entropy\.tex geändert, Zeile \d+ \(\+8 Zeichen, git [0-9a-f]+\)/.test(log) && /crlf\.tex nicht geändert|tausch\.tex nicht geändert/.test(log),
    "im Log des Helfers", log.slice(-900));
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
  console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
  process.exit(failures ? 1 : 0);
}

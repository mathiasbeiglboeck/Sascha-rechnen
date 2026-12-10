// Annotate in einem LaTeX-Dokument, ganzer Ablauf: Der Helfer setzt ein Projekt (echtes LaTeX, Ansicht A4), eine Frage
// mit mode "annotate" kommt, der Claude des Projekts (fake-claude) darf nur lesen und nennt Quellzeilen; der Helfer
// schreibt die Anmerkungen als Tinte in den Rand daneben, weicht seiner Schrift aus, ändert keine Quelle und räumt
// nichts weg. Danach rücken die Anmerkungen beim Neusetzen mit ihrer Zeile mit.
//   BASE=http://127.0.0.1:8791 KEY=testkey node native/Notizbuch/claude-fragen/test/latex-annotate-test.mjs [texbin]
// Braucht latexmk und pdflatex und einen lokalen Server (wie helper-test.mjs), nie den echten.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pageFrames, strokeID } from "../latex.mjs";

const S = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: Test übersprungen`);
  process.exit(0);
}
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-annotate-latex-"));
const HOME = path.join(TMP, "home"), FAKE = path.join(TMP, "fake"), ROOT = path.join(TMP, "ClaudeCode");
const PROJ = path.join(ROOT, "Annotate Probe");
const F = "anno" + Math.random().toString(36).slice(2, 7);
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 800) : ""); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}
async function api(method, p, { json, body } = {}) {
  const h = { Authorization: `Bearer ${KEY}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer() };
}
async function allStrokes(doc) {
  const out = new Map();
  let since = 0;
  for (let k = 0; k < 100; k++) {
    const r = (await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`)).data;
    for (const ch of r.changes || []) { if (ch.data) out.set(ch.id, JSON.parse(ch.data)); else out.delete(ch.id); }
    since = r.last;
    if (!r.more) break;
  }
  return out;
}
const boxOf = (w) => {
  const xs = w.p.map((q) => q[0]), ys = w.p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const union = (ws) => ws.map(boxOf).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
const calls = () => { try { return fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const helferLog = () => { try { return fs.readFileSync(path.join(TMP, "helfer.out"), "utf8"); } catch { return ""; } };

// Ein Dokument mit nummerierten Sätzen: je Satz eine Quellzeile, dazwischen eine abgesetzte Formel
const sentence = (k) => `Sentence ${k} says that the value of the game equals the limit of the finite horizon values ` +
  `and that the optimal strategy is stationary for every discount factor.`;
const SRC = (extra = []) => ["\\documentclass{article}", "\\begin{document}", "\\section{Values}", ...extra,
  ...Array.from({ length: 12 }, (_, i) => sentence(i + 1)), "", "\\begin{equation}",
  "  \\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}", "\\end{equation}", "",
  ...Array.from({ length: 12 }, (_, i) => sentence(i + 13)), "\\end{document}", ""].join("\n");
const lineOf = (src, k) => src.split("\n").findIndex((l) => l.startsWith(`Sentence ${k} `)) + 1;

let helper = null;
async function main() {
  for (const d of [FAKE, HOME, PROJ]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(PROJ, "notizbuch.json"), JSON.stringify({ ordner: F }));
  const src = SRC();
  fs.writeFileSync(path.join(PROJ, "main.tex"), src);
  fs.writeFileSync(path.join(FAKE, "help.json"), JSON.stringify({ version: "new" }));
  fs.writeFileSync(path.join(FAKE, "auth.json"), JSON.stringify({ loggedIn: true }));
  fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify({
    url: BASE, key: KEY, claude: path.join(S, "fake-claude"), retrySeconds: 3, minPauseSeconds: 4, readyCheckSeconds: 2,
    // iCloud-Ordner im Wegwerf-Ordner: Sonst nähme der Test-Helfer am Mac die echten iCloud-Projekte
    // (~/Documents/ClaudeCode/Notizbuch, iCloud Drive) in den Test-Server und gliche sie ab
    pollSeconds: 300, tinte: true, latex: { wurzeln: [ROOT], texbin, sekunden: 1, ruhe: 1, abstand: 1,
      icloudProjekte: path.join(TMP, "icloud-lokal"), icloud: path.join(TMP, "icloud-drive") },
  }), { mode: 0o600 });
  const out = fs.openSync(path.join(TMP, "helfer.out"), "a");
  helper = spawn(process.execPath, [path.join(S, "..", "helfer.mjs")], {
    env: { ...process.env, BETTERNOTES_HELFER_HOME: HOME, BETTERNOTES_HELFER_ECHO: "1",
      BETTERNOTES_HELFER_OSASCRIPT: path.join(S, "fake-osascript"), FAKE_STATE: FAKE },
    stdio: ["ignore", out, out],
  });

  console.log("== Gesetzt, Stand mit Rändern");
  // Nur das Projekt des Tests (keine echten Ordner des Rechners)
  const roots = await waitFor(() => /LaTeX-Modus an \(([^)]*)\)/.exec(helferLog())?.[1], 20000);
  ok(roots && roots.split(", ").every((r) => r.startsWith(TMP)), "nur Ordner des Tests", roots);
  const zfile = path.join(PROJ, ".notizbuch", "main", "zustand.json");
  const z = await waitFor(() => { try { return JSON.parse(fs.readFileSync(zfile, "utf8")); } catch { return null; } }, 120000);
  ok(z && z.doc && z.ansicht === "a4" && z.pages?.length >= 1, "Dokument gesetzt (A4 gestapelt)", z);
  if (!z) return;
  const doc = z.doc;
  const sync = JSON.parse(fs.readFileSync(path.join(PROJ, ".notizbuch", "main", "stand", "sync.json"), "utf8"));
  const mainTag = sync.inputs.find(([, p]) => p.endsWith("main.tex"))?.[0];
  const rowsOf = (s, line) => s.rows.filter((r) => r.tag === mainTag && r.line === line && r.n > 0);
  ok(sync.rows.length > 10 && sync.rows.every((r) => Number.isFinite(r.x) && Number.isFinite(r.w)), "Zeilen im Stand mit linkem Rand und Breite");
  const W = z.pages[0].width, sc = 768 / W;
  const R = Math.max(...sync.rows.filter((r) => r.tag === mainTag && r.w > 200).map((r) => r.x + r.w));
  const n5 = lineOf(src, 5), n20 = lineOf(src, 20);
  const row5 = rowsOf(sync, n5)[0];
  ok(row5 && row5.page === 1, "Zeile von Satz 5 gesetzt", row5);
  const top = 6; // erste Seite in der App
  const y5 = top + row5.top * sc;

  // Seine Frage: Lasso um Satz 5 (Lage in Seitenpunkten der App), seine Schrift im rechten Rand neben Satz 5
  const pen = (x, y) => ({ c: [0.1, 0.1, 0.11, 1], ink: "com.apple.ink.pen",
    p: [[x, y, 0, 2, 2, 1, 1, 0, 1.5], [x + 30, y + 4, 0.1, 2, 2, 1, 1, 0, 1.5], [x + 60, y + 2, 0.2, 2, 2, 1, 1, 0, 1.5]] });
  const his = [pen((R + 12) * sc, y5 + 2), pen((R + 12) * sc, y5 + 12)];
  const hisIds = his.map((w) => strokeID(w));
  await api("POST", `/api/doc/${doc}/sync`, { json: { since: 0, add: his.map((w, i) => ({ id: hisIds[i], data: JSON.stringify(w) })), remove: [] } });
  const hisBox = union(his);

  console.log("== Annotate: Anmerkungen mit Quellzeilen");
  const answer = "Zwei Stellen angemerkt.\n\n```notizen\n" + JSON.stringify([
    { datei: "main.tex", zeile: n5, text: "sign: $-\\tfrac12$", farbe: "rot", kasten: true },
    { stelle: "markiert", text: "see Lemma 2" },
    { datei: "main.tex", zeile: n20, text: "needs $n \\ge 1$" },
    { datei: "fehlt.tex", zeile: 3, text: "lost remark" },
  ]) + "\n```\n";
  fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "text", text: answer }));
  const before = await allStrokes(doc);
  const id = crypto.randomUUID().toUpperCase();
  const f = new FormData();
  // Seitenstand der Frage: der des Dokuments (der Helfer setzt ihn beim Setzen)
  const meta = (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc);
  f.append("meta", JSON.stringify({ anchor: { page: row5.page - 1, x: 120, y: row5.top * sc, w: 300, h: (row5.bottom - row5.top) * sc },
    pv: Number(meta?.pagesVersion) || 0, effort: "quick", created: Date.now() / 1000, from: "iPad", mode: "annotate" }));
  const png = new Uint8Array(1000); png.set([0x89, 0x50, 0x4e, 0x47]);
  const jpg = new Uint8Array(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
  f.append("question", new Blob([png], { type: "image/png" }), "question.png");
  f.append("page", new Blob([jpg], { type: "image/jpeg" }), "page.jpg");
  const put = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: f });
  ok(put.status === 200, "Frage gestellt", put);
  const a = await waitFor(async () => {
    const x = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((q) => q.id === id);
    return x && x.status === "answered" && x;
  }, 90000);
  ok(a, "beantwortet", a);
  if (!a) return;
  ok(/Zwei Stellen angemerkt/.test(a.answer) && /keinen Platz/.test(a.answer) && /lost remark/.test(a.answer) && !/```/.test(a.answer),
    "Sprechblase: Sätze, die Anmerkung ohne Platz ist aufgeführt, kein Block", a.answer);
  ok(!a.notes || !a.notes.length, "keine gedruckten Notizen (Tinte)", a.notes);
  const call = calls().filter((c) => c.args?.includes("-p")).at(-1);
  const tools = call?.args[call.args.indexOf("--tools") + 1];
  ok(tools && !/Edit|Write/.test(tools) && /Read/.test(tools), "Claude darf nur lesen", tools);
  const opt = (f) => { const i = call?.args.indexOf(f) ?? -1; return i >= 0 ? call.args[i + 1] : undefined; };
  let pdfArgs = [];
  try { pdfArgs = JSON.parse(opt("--mcp-config")).mcpServers.pdf.args; } catch {}
  const pdfOrdner = pdfArgs[pdfArgs.indexOf("--ordner") + 1] || "";
  ok(/,mcp__pdf__laden,mcp__pdf__seiten,mcp__pdf__text$/.test(opt("--allowedTools") || "") && path.dirname(pdfOrdner) === path.join(HOME, "pdf", "ordner") &&
    call.args[call.args.lastIndexOf("--add-dir") + 1] === pdfOrdner && /mcp__pdf__seiten/.test(opt("--append-system-prompt") || ""),
    "PDF-Werkzeug auch beim Projekt-Claude (PDF-Ordner unter dem Helfer, Read darf dort lesen)", pdfArgs);
  const prompt = call?.args[call.args.indexOf("-p") + 1] || "";
  const spotLine = prompt.match(/liegt main\.tex, Zeilen? (\d+)(?: bis (\d+))?/);
  ok(/Annotate/.test(prompt) && /```notizen/.test(prompt) && /Sprache des Dokuments/.test(prompt) && spotLine &&
    Number(spotLine[1]) <= n5 && n5 <= Number(spotLine[2] || spotLine[1]),
    "Auftrag nennt Annotate, das Format und die Zeile unter der Markierung", prompt.slice(0, 400));

  const after = await waitFor(async () => { const s = await allStrokes(doc); return s.size > before.size && s; }, 20000);
  ok(after, "Striche dazugekommen");
  if (!after) return;
  const added = [...after].filter(([k]) => !before.has(k)).map(([, w]) => w);
  const red = added.filter((w) => Math.abs(w.c[0] - 0.459) < 0.01 && w.c[1] < 0.01);
  const blue = added.filter((w) => !red.includes(w));
  ok(hisIds.every((k) => after.has(k)), "seine Schrift bleibt (nichts weggeräumt)");
  ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8") === src, "Quelle unverändert");
  // Der Kasten: die vier Seiten um die Zeile von Satz 5 (links vom Text bis rechts davon)
  const redBox = union(red);
  const L = Math.min(...sync.rows.filter((r) => r.tag === mainTag && r.w > 200).map((r) => r.x));
  ok(red.length > 3 && redBox.x0 < (L - 1) * sc && redBox.x1 > (R + 8) * sc, "rot: Kasten um die Zeile und Anmerkung im Rand", redBox);
  const redText = red.filter((w) => boxOf(w).x0 >= (R + 5) * sc);
  const tb = union(redText);
  ok(redText.length > 3 && tb.x0 >= (R + 6) * sc && tb.x1 <= W * sc, "Anmerkung rechts im Rand", tb);
  const overlap = (p, q, pad = 1) => p.x0 < q.x1 + pad && q.x0 < p.x1 + pad && p.y0 < q.y1 + pad && q.y0 < p.y1 + pad;
  ok(!overlap(tb, hisBox), "nicht über seiner Schrift", [tb, hisBox]);
  ok(Math.abs(tb.y0 - y5) < 120, "nah an der Zeile von Satz 5", [tb.y0, y5]);
  // Satz 20: blau, auf seiner Höhe (keine andere Schrift dort)
  const row20 = rowsOf(sync, n20)[0], y20 = top + row20.top * sc;
  const near20 = blue.filter((w) => Math.abs(boxOf(w).y0 - y20) < 30);
  ok(near20.length > 3 && near20.every((w) => boxOf(w).x0 >= (R + 6) * sc), "zweite Anmerkung neben Satz 20", union(near20));
  ok(/als Tinte \(\d+ Striche\)/.test(helferLog()), "Protokoll: als Tinte");

  console.log("== Neusetzen: die Anmerkungen rücken mit ihrer Zeile");
  const src2 = SRC(["A new first paragraph that pushes everything down by a few lines and is long enough to wrap " +
    "over several lines of the page, so that the rows below move by a clear amount.", ""]);
  fs.writeFileSync(path.join(PROJ, "main.tex"), src2);
  const z2 = await waitFor(() => { try { const x = JSON.parse(fs.readFileSync(zfile, "utf8")); return x.hash !== z.hash && x; } catch { return null; } }, 120000);
  ok(z2, "neu gesetzt");
  if (!z2) return;
  const sync2 = JSON.parse(fs.readFileSync(path.join(PROJ, ".notizbuch", "main", "stand", "sync.json"), "utf8"));
  const tag2 = sync2.inputs.find(([, p]) => p.endsWith("main.tex"))?.[0];
  const row20b = sync2.rows.find((r) => r.tag === tag2 && r.line === lineOf(src2, 20) && r.n > 0);
  // Höhen im ganzen Dokument (Koordinaten der App): Seit 10.12. ist jede A4-Seite eine eigene Seite, Satz 20 kann dabei
  // auf die nächste rücken
  const yAll = (zz, r) => { const f = pageFrames(zz.pages)[r.page - 1]; return f.top + r.v * f.scale; };
  const dy = yAll(z2, row20b) - yAll(z, row20);
  // Jeder Strich der Anmerkung zu Satz 20 liegt danach genau um dy tiefer (gleiche Form, gleiches x)
  const movedAll = (s) => near20.every((w) => [...s.values()].some((w2) => w2.p.length === w.p.length &&
    Math.abs(w2.p[0][0] - w.p[0][0]) < 0.01 && Math.abs(w2.p[0][1] - w.p[0][1] - dy) < 1.5));
  const moved = await waitFor(async () => movedAll(await allStrokes(doc)), 60000);
  ok(dy > 10 && moved, "Anmerkung zu Satz 20 rückt um die neue Zeilenlage mit", { dy });

  console.log("== „lösch deine Kommentare“ (Wunsch 9.12.): Claudes Anmerkungen weg, seine Schrift bleibt");
  {
    const cur = await allStrokes(doc);
    const claudes = [...cur.values()].filter((w) => w.by === "claude"), others = cur.size - claudes.length;
    ok(claudes.length === added.length && others === his.length, "nach dem Neusetzen tragen Claudes Striche das Kennzeichen noch", { claudes: claudes.length, added: added.length, others });
    fs.writeFileSync(path.join(FAKE, "mode.json"), JSON.stringify({ mode: "text",
      text: "Ich entferne meine Anmerkungen.\n\n```entfernen\n{\"alle\": true}\n```" }));
    const meta2 = (await api("GET", "/api/library")).data.docs.find((d) => d.id === doc);
    const id2 = crypto.randomUUID().toUpperCase();
    const f2 = new FormData();
    f2.append("meta", JSON.stringify({ anchor: { page: 0, x: 120, y: 200, w: 300, h: 40 }, pv: Number(meta2?.pagesVersion) || 0,
      effort: "quick", created: Date.now() / 1000, from: "iPad", mode: "write" }));
    const png2 = new Uint8Array(1000); png2.set([0x89, 0x50, 0x4e, 0x47]);
    const jpg2 = new Uint8Array(3000); jpg2.set([0xff, 0xd8, 0xff, 0xe0]);
    f2.append("question", new Blob([png2], { type: "image/png" }), "question.png");
    f2.append("page", new Blob([jpg2], { type: "image/jpeg" }), "page.jpg");
    ok((await api("PUT", `/api/doc/${doc}/asks/${id2}`, { body: f2 })).status === 200, "Edit: „lösch deine Kommentare“ gestellt");
    const a2 = await waitFor(async () => {
      const x = (await api("GET", `/api/doc/${doc}/asks`)).data.asks.find((q) => q.id === id2);
      return x && x.status === "answered" && x;
    }, 90000);
    const left = await allStrokes(doc);
    ok(a2 && a2.answer.startsWith("Ich entferne meine Anmerkungen.") && a2.answer.includes(`entfernt: ${claudes.length} Striche`) && !a2.answer.includes("```"),
      "Sprechblase: ohne Block, mit der Zahl", a2?.answer);
    ok(left.size === others && [...left.values()].every((w) => w.by !== "claude"), "nur Claudes Striche weg, seine bleiben", { left: left.size, others });
    ok(fs.readFileSync(path.join(PROJ, "main.tex"), "utf8") === src2, "Quelle unverändert");
    const c2 = calls().filter((c) => c.args?.includes("-p")).at(-1);
    const p2 = c2?.args[c2.args.indexOf("-p") + 1] || "", sys2 = c2?.args[c2.args.indexOf("--append-system-prompt") + 1] || "";
    ok(/Im Notizbuch steht die Stelle auf Seite 1\./.test(p2) && sys2.includes("```entfernen") && sys2.includes("grünen Vorschläge"),
      "Nachricht nennt die Seite, Systemhinweis erklärt das Entfernen (ohne die grünen Vorschläge)", p2.slice(0, 600));
    ok(/Claudes Tinte entfernt: \d+ von \d+ Strichen/.test(helferLog()), "Protokoll: entfernt");
  }
}

try {
  await main();
} catch (e) {
  failures++;
  console.log("  FAIL", e.stack);
} finally {
  if (helper) helper.kill("SIGTERM");
  if (failures) console.log("Helfer-Protokoll:\n" + helferLog().split("\n").slice(-40).join("\n"));
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

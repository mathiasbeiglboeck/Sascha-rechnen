#!/usr/bin/env node
// Am Mac: prüft das PDF-Werkzeug mit dem echten PDFKit und dem echten Claude Code, bevor der Helfer es bekommt.
//
//   node test/pdf-probe.mjs [--claude <Pfad>] [--nur-werkzeug]
//
// Teil 1: pdf-werkzeug.mjs allein (osascript/PDFKit): ein Paper von arXiv laden, Text durchsuchen, einen Auszug machen,
//         eine fremde Adresse ablehnen.
// Teil 2: claude -p mit den Schaltern des Helfers für Fragen im Dokument (--restricted, dontAsk, --tools
//         Read,WebSearch,WebFetch, --mcp-config, --strict-mcp-config, stream-json): Sieht Claude die drei Werkzeuge, darf
//         es sie benutzen, liest es den Auszug mit Read? Dazu eine Websuche: Stehen die Treffer im stream-json dort, wo der
//         Helfer sie liest (tool_use_result.results[].content[].url), und lädt laden eine Adresse aus den Treffern?
//         Sieht Claude die Werkzeuge nicht, ein zweiter Lauf mit den Werkzeugen auch in --tools.
// Teil 3: wie ein Themen-Claude (acceptEdits, ohne --restricted, PDF-Ordner per --add-dir).
// Am Ende eine kurze Übersicht; alles Weitere (ganze Streams, Protokoll des Werkzeugs) im Ordner, den sie nennt.
// Nichts davon berührt den Helfer, seine Einstellungen oder den Server.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(S, "..", "pdf-werkzeug.mjs");
const argv = process.argv.slice(2);
const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const T = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-probe-"));
const summary = [];
const note = (ok, text) => {
  summary.push(`${ok === true ? "OK  " : ok === false ? "FEHLT" : "--  "} ${text}`);
  console.log(`${ok === true ? "  ok  " : ok === false ? "  FEHLT" : "  --  "} ${text}`);
};
const short = (s, n = 600) => String(s ?? "").replace(/\s+\n/g, "\n").slice(0, n);

// ---------- Teil 1: das Werkzeug allein ----------

function startTool(args) {
  const child = spawn(process.execPath, [TOOL, ...args], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "", next = 1, stderr = "";
  const waiting = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        waiting.get(m.id)?.(m);
        waiting.delete(m.id);
      } catch {}
    }
  });
  child.stderr.on("data", (d) => (stderr += d));
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const t = setTimeout(() => reject(new Error(`keine Antwort auf ${method} (${stderr.slice(-300)})`)), 400000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const tool = async (name, args) => {
    const t0 = Date.now();
    const r = await request("tools/call", { name, arguments: args });
    return { text: r.result?.content?.[0]?.text || JSON.stringify(r.error || r), error: !!r.result?.isError || !!r.error, s: ((Date.now() - t0) / 1000).toFixed(1) };
  };
  return { request, tool, close: () => child.stdin.end() };
}

async function teil1() {
  console.log("Teil 1: pdf-werkzeug.mjs allein, mit PDFKit");
  const dir = path.join(T, "werkzeug");
  const ordner = path.join(dir, "pdfs");
  const t = startTool(["--ordner", ordner, "--lesen", dir, "--laden", "--site", "*.arxiv.org", "--seiten", "20",
    "--osascript", "/usr/bin/osascript", "--skript", path.join(T, "pdf-werkzeug.js"), "--log", path.join(T, "werkzeug.log"), "--id", "PROBE"]);
  const init = await t.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1" } });
  note(init.result?.serverInfo?.name === "pdf", `initialize (${init.result?.protocolVersion})`);
  let r = await t.tool("laden", { url: "https://arxiv.org/abs/1706.03762" });
  console.log(short(r.text, 900));
  const file = (/^Datei: (.+)$/m.exec(r.text) || [])[1];
  note(!r.error && file && fs.existsSync(file), `laden von arXiv (${r.s} s): ${r.text.split("\n")[0]}`);
  const mha = r.text.split("\n").find((l) => /Multi-Head Attention/.test(l)) || "";
  note(/\(S\. 4\)/.test(mha), `Inhaltsverzeichnis mit den richtigen Seiten: ${mha.trim() || "kein Eintrag „Multi-Head Attention“"} (richtig: S. 4)`);
  if (!file) return t.close();
  r = await t.tool("text", { datei: file, suche: "Multi-Head Attention" });
  console.log(short(r.text, 500));
  note(!r.error && /Fundstelle/.test(r.text), `text mit suche (${r.s} s): ${r.text.split("\n")[0]}`);
  r = await t.tool("seiten", { datei: file, von: 4, bis: 5 });
  console.log(short(r.text, 300));
  const auszug = (/Read: (.+\.pdf)/.exec(r.text) || [])[1];
  const pages = auszug && fs.existsSync(auszug) ? countPages(auszug) : null;
  note(!r.error && auszug && fs.existsSync(auszug) && pages === 2, `seiten 4–5 (${r.s} s): ${auszug ? path.basename(auszug) : "kein Auszug"}, ${pages ?? "?"} Seiten, ${auszug && fs.existsSync(auszug) ? fs.statSync(auszug).size : 0} Bytes`);
  r = await t.tool("text", { datei: file, von: 1, bis: 1 });
  note(!r.error && /Attention/.test(r.text), `text Seite 1 (${r.s} s): ${short(r.text.replace(/\n/g, " "), 160)}`);
  r = await t.tool("laden", { url: "https://example.com/paper.pdf" });
  note(r.error && /Suchergebnissen/.test(r.text), `fremde Adresse abgelehnt: ${short(r.text, 120)}`);
  r = await t.tool("laden", { url: "https://arxiv.org/pdf/1706.03762" });
  note(!r.error && /^Schon geladen/.test(r.text), "dasselbe noch einmal: nicht neu geladen");
  t.close();
}

// Seitenzahl eines PDFs mit PDFKit (JXA)
function countPages(file) {
  const js = `ObjC.import("PDFKit"); function run(a) { const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])); return d.isNil() ? -1 : d.pageCount; }`;
  const r = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", js, file], { encoding: "utf8" });
  return Number(r.stdout.trim());
}

// ---------- Teil 2 und 3: der echte Claude Code ----------

function findClaude() {
  const list = [opt("--claude"), path.join(os.homedir(), ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  return list.find((p) => p && fs.existsSync(p));
}

/// Ein Lauf von claude -p; Antwort: die Zeilen des Streams (geparst), die gesehenen Adressen, Dauer
function runClaude(bin, args, cwd, gesehen) {
  return new Promise((resolve) => {
    fs.mkdirSync(cwd, { recursive: true });
    const t0 = Date.now();
    const child = spawn(bin, args, { cwd, env: { ...process.env, DISABLE_AUTOUPDATER: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    const lines = [], searches = new Set(), urls = new Set();
    let buf = "", err = "";
    const raw = fs.createWriteStream(path.join(cwd, "..", `${path.basename(cwd)}.jsonl`));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      raw.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(l); } catch { continue; }
        lines.push(m);
        // Wie helfer.mjs (pdfTool, onLine): nur die Liste der Treffer eines WebSearch
        const content = Array.isArray(m?.message?.content) ? m.message.content : [];
        if (m.type === "assistant") {
          for (const c of content) if (c?.type === "tool_use" && c.name === "WebSearch") searches.add(c.id);
        } else if (m.type === "user" && gesehen) {
          const results = content.filter((c) => c?.type === "tool_result");
          if (results.length === 1 && searches.has(results[0].tool_use_id)) {
            for (const r of Array.isArray(m.tool_use_result?.results) ? m.tool_use_result.results : []) {
              for (const hit of Array.isArray(r?.content) ? r.content : []) if (typeof hit?.url === "string") urls.add(hit.url);
            }
            fs.writeFileSync(gesehen + ".tmp", JSON.stringify([...urls]));
            fs.renameSync(gesehen + ".tmp", gesehen);
          }
        }
      }
    });
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), 15 * 60000);
    child.on("close", (code) => {
      clearTimeout(timer);
      raw.end();
      resolve({ lines, urls: [...urls], code, err: err.slice(-2000), s: Math.round((Date.now() - t0) / 1000) });
    });
  });
}

/// Was in einem Lauf geschah: Werkzeuge laut init, MCP-Server, benutzte Werkzeuge, Fehler, Ablehnungen, Antwort
function report(name, run) {
  const init = run.lines.find((m) => m.type === "system" && m.subtype === "init");
  const result = run.lines.find((m) => m.type === "result");
  const uses = [], errors = [];
  const byId = new Map();
  for (const m of run.lines) {
    for (const c of Array.isArray(m?.message?.content) ? m.message.content : []) {
      if (m.type === "assistant" && c?.type === "tool_use") {
        byId.set(c.id, c.name);
        uses.push(`${c.name}(${short(JSON.stringify(c.input), 140)})`);
      }
      if (m.type === "user" && c?.type === "tool_result" && c.is_error) {
        errors.push(`${byId.get(c.tool_use_id) || "?"}: ${short(typeof c.content === "string" ? c.content : JSON.stringify(c.content), 200)}`);
      }
    }
  }
  const searchLine = run.lines.find((m) => m.type === "user" && m.tool_use_result && byId.get(m.message?.content?.[0]?.tool_use_id) === "WebSearch");
  const pdfTools = (init?.tools || []).filter((x) => /^mcp__pdf__/.test(x));
  console.log(`\n${name}: Exit ${run.code}, ${run.s} s`);
  console.log(`  init: ${init ? `tools ${JSON.stringify(init.tools)}, mcp_servers ${JSON.stringify(init.mcp_servers)}, permissionMode ${init.permissionMode}` : "keine Zeile init"}`);
  console.log(`  Werkzeuge benutzt: ${uses.join("\n    ") || "keine"}`);
  if (errors.length) console.log(`  Fehler der Werkzeuge:\n    ${errors.join("\n    ")}`);
  if (result?.permission_denials?.length) console.log(`  abgelehnt: ${JSON.stringify(result.permission_denials).slice(0, 800)}`);
  if (searchLine) {
    const tr = searchLine.tool_use_result;
    console.log(`  Websuche im Stream: tool_use_result mit ${Object.keys(tr).join(", ")}; results: ${(tr.results || []).map((x) => (typeof x === "string" ? "Text" : `${Object.keys(x).join("+")} (${(x.content || []).length} Treffer)`)).join(", ")}`);
    console.log(`  erste Treffer: ${JSON.stringify((tr.results || []).flatMap((x) => x?.content || []).slice(0, 3))}`);
  }
  console.log(`  Antwort: ${short(result?.result, 700)}`);
  if (run.code !== 0 && run.err) console.log(`  stderr: ${short(run.err, 600)}`);
  return { init, result, uses, errors, pdfTools, searchLine };
}

function mcpConfig(dir, { laden, gesehen, sites }) {
  const args = [TOOL, "--ordner", path.join(dir, "pdfs"), "--lesen", dir, "--seiten", "40", "--mb", "60",
    "--osascript", "/usr/bin/osascript", "--skript", path.join(T, "pdf-werkzeug.js"), "--log", path.join(T, "werkzeug.log"), "--id", path.basename(dir),
    ...(laden ? ["--laden", ...sites.flatMap((s) => ["--site", s]), "--gesehen", gesehen] : [])];
  return JSON.stringify({ mcpServers: { pdf: { type: "stdio", command: process.execPath, args } } });
}

const SYSTEM = `\n- PDFs: Braucht die Frage ein Paper oder ein anderes PDF aus dem Internet, lade es mit mcp__pdf__laden: von \
Fachseiten wie arXiv oder mit einer Adresse aus deinen Suchergebnissen (eine selbst zusammengesetzte Adresse auf einer \
anderen Seite lehnt es ab; such dann nach dem PDF). Ein PDF mit höchstens 10 Seiten liest du ganz mit Read, ein längeres \
in Teilen: mcp__pdf__seiten macht dir einen Auszug von höchstens 10 Seiten, den du danach mit Read liest; mit \
mcp__pdf__text und suche findest du die richtigen Seiten. Lies gezielt, was die Frage braucht, und nenne ein geladenes \
PDF bei den Quellen.`;
const TOOLS = ["mcp__pdf__laden", "mcp__pdf__seiten", "mcp__pdf__text"];
const SITES = ["*.arxiv.org", "doi.org", "*.wikipedia.org"];

async function teil2(bin) {
  console.log("\nTeil 2: claude -p wie bei einer Frage im Dokument (eingeschränkter Modus)");
  const ask = async (name, prompt, extraTools) => {
    const dir = path.join(T, name);
    fs.mkdirSync(dir, { recursive: true });
    const gesehen = path.join(T, `${name}-gesehen.json`);
    fs.writeFileSync(gesehen, "[]");
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose",
      "--tools", ["Read", "WebSearch", "WebFetch", ...(extraTools ? TOOLS : [])].join(","),
      "--allowedTools", ["WebSearch", "WebFetch(domain:arxiv.org)", "WebFetch(domain:*.wikipedia.org)", ...TOOLS].join(","),
      "--permission-mode", "dontAsk", "--restricted",
      "--mcp-config", mcpConfig(dir, { laden: true, gesehen, sites: SITES }),
      "--strict-mcp-config", "--append-system-prompt", SYSTEM, "--max-turns", "30", "--effort", "low"];
    const run = await runClaude(bin, args, dir, gesehen);
    const rep = report(name, run);
    return { ...rep, run, dir };
  };
  // a) arXiv direkt: laden, seiten, Read des Auszugs
  let a = await ask("frage-arxiv", "Lade das Paper arXiv:1706.03762 mit mcp__pdf__laden. Finde mit mcp__pdf__text (suche) die Seite " +
    "mit Abschnitt 3.2.2 Multi-Head Attention, lies diese Seite als Auszug (mcp__pdf__seiten, dann Read) und sag in zwei " +
    "Sätzen, wie viele Köpfe h das Basismodell hat und wie groß d_k ist.", false);
  const sees = a.pdfTools.length === 3;
  note(sees, `Frage-Claude sieht die PDF-Werkzeuge (init: ${a.pdfTools.join(", ") || "keine"}; mcp_servers ${JSON.stringify(a.init?.mcp_servers || [])})`);
  if (!sees) {
    const b = await ask("frage-arxiv-tools", "Lade das Paper arXiv:1706.03762 mit mcp__pdf__laden und sag mir seinen Titel.", true);
    note(b.pdfTools.length === 3 && b.uses.some((u) => u.startsWith("mcp__pdf__laden")), `… mit den Werkzeugen auch in --tools: ${b.pdfTools.join(", ") || "auch nicht"}`);
  }
  const used = (n) => a.uses.some((u) => u.startsWith(n));
  const readExcerpt = a.uses.some((u) => u.startsWith("Read(") && /-seiten-\d+-\d+\.pdf/.test(u));
  note(used("mcp__pdf__laden") && used("mcp__pdf__seiten") && readExcerpt && !a.errors.length && !(a.result?.permission_denials || []).length,
    `arXiv: laden ${used("mcp__pdf__laden") ? "ja" : "nein"}, seiten ${used("mcp__pdf__seiten") ? "ja" : "nein"}, Read des Auszugs ${readExcerpt ? "ja" : "nein"}, Fehler ${a.errors.length}, abgelehnt ${(a.result?.permission_denials || []).length}`);
  note(/\b8\b/.test(a.result?.result || "") && /64/.test(a.result?.result || ""), `Antwort nennt h = 8 und d_k = 64: ${short(a.result?.result, 200)}`);
  // b) Websuche: ein PDF auf einer Seite, die nicht erlaubt ist, über die Adresse aus den Treffern
  const w = await ask("frage-suche", "Such mit WebSearch das PDF von „Deep Residual Learning for Image Recognition“ (He, Zhang, Ren, Sun, " +
    "CVPR 2016) auf openaccess.thecvf.com (nicht arXiv), lade es mit mcp__pdf__laden über die Adresse aus den Suchergebnissen " +
    "und sag, wie viele Schichten das tiefste Netz in Tabelle 1 hat.", !sees);
  note(Boolean(w.searchLine), `Websuche: Treffer stehen im stream-json in tool_use_result (${w.searchLine ? "ja" : "nein"}), gesehen: ${w.run.urls.length} Adressen`);
  const loads = w.run.lines.flatMap((m) => (Array.isArray(m?.message?.content) ? m.message.content : []))
    .filter((c) => c?.type === "tool_use" && c.name === "mcp__pdf__laden").map((c) => c.input?.url);
  const ok = w.run.lines.flatMap((m) => (Array.isArray(m?.message?.content) ? m.message.content : []))
    .filter((c) => c?.type === "tool_result" && !c.is_error && /^(Geladen|Schon geladen)/.test(typeof c.content === "string" ? c.content : c.content?.[0]?.text || ""));
  note(ok.length > 0, `laden über einen Suchtreffer: ${ok.length ? "ja" : "nein"} (versucht: ${loads.join(", ") || "nichts"})`);
}

async function teil3(bin) {
  console.log("\nTeil 3: claude -p wie ein Themen-Claude (acceptEdits, PDF-Ordner per --add-dir)");
  const dir = path.join(T, "thema"), pdfDir = path.join(dir, "pdfs");
  fs.mkdirSync(pdfDir, { recursive: true });
  const gesehen = path.join(T, "thema-gesehen.json");
  fs.writeFileSync(gesehen, "[]");
  const tools = "Read,Edit,Write,Glob,Grep,WebSearch";
  const args = ["-p", "Lade arXiv:1512.03385 mit mcp__pdf__laden, lies die erste Seite als Auszug (mcp__pdf__seiten 1 bis 1, dann Read) " +
    "und nenne in einem Satz den Titel und die Autoren.", "--output-format", "stream-json", "--verbose",
    "--tools", tools, "--allowedTools", [tools, ...TOOLS].join(","), "--permission-mode", "acceptEdits",
    "--add-dir", pdfDir, "--mcp-config", mcpConfig(dir, { laden: true, gesehen, sites: SITES }), "--strict-mcp-config",
    "--append-system-prompt", SYSTEM, "--max-turns", "20", "--effort", "low"];
  const run = await runClaude(bin, args, dir, gesehen);
  const t = report("thema", run);
  note(t.uses.some((u) => u.startsWith("mcp__pdf__laden")) && t.uses.some((u) => u.startsWith("Read(")) && !t.errors.length && /He/.test(t.result?.result || ""),
    `Themen-Claude: laden, Auszug gelesen, Fehler ${t.errors.length}: ${short(t.result?.result, 160)}`);
}

try {
  await teil1();
  if (!argv.includes("--nur-werkzeug")) {
    const bin = findClaude();
    if (!bin) note(false, "claude nicht gefunden (--claude <Pfad>)");
    else {
      const v = spawnSync(bin, ["--version"], { encoding: "utf8" });
      console.log(`\nClaude Code: ${bin} ${v.stdout.trim()}`);
      await teil2(bin);
      await teil3(bin);
    }
  }
} catch (e) {
  note(false, `Ausnahme: ${e.stack}`);
}
const log = path.join(T, "werkzeug.log");
console.log(`\nProtokoll des Werkzeugs:\n${fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim() : "(leer)"}`);
console.log(`\nÜbersicht (Ordner ${T}):\n${summary.join("\n")}`);

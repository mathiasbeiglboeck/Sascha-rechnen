// Test des PDF-Werkzeugs (pdf-werkzeug.mjs) allein: ein lokaler Webserver mit PDFs, Weiterleitungen und Webseiten, das
// Werkzeug als MCP-Server über stdio (wie Claude Code es startet), fake-osascript statt PDFKit (braucht poppler:
// pdfinfo, pdftotext, pdfseparate, pdfunite). Kein Notizbuch-Server nötig:
//   node native/Notizbuch/claude-fragen/test/pdf-test.mjs
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(S, "..", "pdf-werkzeug.mjs");
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bn-pdf-test-"));
const FAKE = path.join(TMP, "fake");
fs.mkdirSync(FAKE, { recursive: true });
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ""); } };

/// Ein einfaches PDF: je Seite eine Zeile Text (nur ASCII), Titel und Autor im Info-Wörterbuch
function makePdf(pages, title = "") {
  const objs = [];
  const n = pages.length;
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${n} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  pages.forEach((text, i) => {
    const content = `BT /F1 14 Tf 72 720 Td (${text.replace(/[\\()]/g, (c) => "\\" + c)}) Tj ET`;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  });
  const info = 4 + n * 2;
  objs[info] = `<< /Title (${title}) /Author (A. Autor) >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let id = 1; id <= info; id++) {
    offsets[id] = Buffer.byteLength(out, "latin1");
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${info + 1}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const pagesOf = (file) => Number((execFileSync("pdfinfo", [file], { encoding: "utf8" }).match(/^Pages:\s+(\d+)/m) || [])[1]);

const PAPER = makePdf(Array.from({ length: 25 }, (_, i) => i === 11 ? "Seite 12: Lemma 3.2 (Hauptlemma) und Beweis" : `Seite ${i + 1}: Text ohne Besonderes`), "Ein Paper");
const SHORT = makePdf(["Kurz eins", "Kurz zwei", "Kurz drei"], "Kurz");

// ---------- Webserver ----------
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(`${req.headers.host.split(":")[0]} ${req.url}`);
  const port = server.address().port;
  const send = (status, type, body, extra = {}) => res.writeHead(status, { "content-type": type, ...extra }).end(body);
  if (req.url === "/paper.pdf") return send(200, "application/pdf", PAPER);
  if (req.url === "/short.pdf") return send(200, "application/pdf", SHORT);
  if (req.url === "/octet") return send(200, "application/octet-stream", SHORT);
  if (req.url === "/abs-page") return send(200, "text/html; charset=utf-8", '<html><head><meta content="/short.pdf" name="citation_pdf_url"><title>x</title></head><body>Artikel</body></html>');
  if (req.url === "/html-ohne") return send(200, "text/html", "<html><body>Bitte anmelden</body></html>");
  if (req.url === "/text.txt") return send(200, "text/plain", "hallo");
  if (req.url === "/forbidden.pdf") return send(403, "text/html", "nein");
  if (req.url === "/missing.pdf") return send(404, "text/html", "weg");
  if (req.url === "/big.pdf") return send(200, "application/pdf", Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1_500_000, 32)]));
  if (req.url === "/big-chunked") {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.write("%PDF-1.4\n");
    let i = 0;
    const t = setInterval(() => { if (i++ < 30 && !res.destroyed) res.write(Buffer.alloc(100_000, 32)); else { clearInterval(t); res.end(); } }, 5);
    return;
  }
  if (req.url === "/redirect-same") return send(302, "text/html", "", { location: "/short.pdf" });
  if (req.url === "/redirect-other") return send(302, "text/html", "", { location: `http://localhost:${port}/short.pdf` });
  if (req.url === "/redirect-back") return send(301, "text/html", "", { location: `http://127.0.0.1:${port}/short.pdf` });
  if (req.url === "/loop") return send(302, "text/html", "", { location: "/loop" });
  send(404, "text/plain", "?");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
// auch unter „localhost“ erreichbar (andere Seite für die Regeln, gleicher Server)
const PORT = server.address().port;
const A = `http://127.0.0.1:${PORT}`, B = `http://localhost:${PORT}`;

// ---------- MCP-Client ----------
function start(args, env = {}) {
  const child = spawn(process.execPath, [TOOL, ...args], { env: { ...process.env, FAKE_STATE: FAKE, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let buf = "", next = 1, stderr = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  child.stderr.on("data", (d) => (stderr += d));
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const t = setTimeout(() => reject(new Error(`keine Antwort auf ${method}`)), 20000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const tool = async (name, args) => {
    const r = await request("tools/call", { name, arguments: args });
    return { text: r.result?.content?.[0]?.text || "", error: !!r.result?.isError, raw: r };
  };
  return { child, request, tool, stderr: () => stderr, close: () => child.stdin.end() };
}

const ORDNER = path.join(TMP, "chat", "pdfs"), LESEN = path.join(TMP, "projekt"), LOG = path.join(TMP, "helfer.log");
const GESEHEN = path.join(TMP, "gesehen.json");
fs.mkdirSync(LESEN, { recursive: true });
fs.writeFileSync(path.join(LESEN, "Literatur.pdf"), makePdf(Array.from({ length: 12 }, (_, i) => `Buch Seite ${i + 1}`), "Buch"));
fs.writeFileSync(path.join(LESEN, "notiz.txt"), "kein pdf");
fs.writeFileSync(path.join(LESEN, "falsch.pdf"), "kein pdf, nur der Name");
fs.writeFileSync(path.join(TMP, "draussen.pdf"), SHORT);
fs.symlinkSync(path.join(TMP, "draussen.pdf"), path.join(LESEN, "verweis.pdf"));
fs.writeFileSync(GESEHEN, "[]");
const base = ["--ordner", ORDNER, "--lesen", LESEN, "--osascript", path.join(S, "fake-osascript"), "--skript", path.join(TMP, "pdf-werkzeug.js"), "--log", LOG, "--id", "FRAGE1", "--lokal"];

try {
  console.log("Protokoll");
  {
    const t = start([...base, "--laden", "--site", "127.0.0.1", "--gesehen", GESEHEN]);
    const init = await t.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    ok(init.result?.protocolVersion === "2025-06-18" && init.result?.capabilities?.tools && init.result?.serverInfo?.name === "pdf" && /mcp__pdf__laden/.test(init.result?.instructions), "initialize: protocol version echoed, tools capability, instructions", init);
    t.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const list = await t.request("tools/list", {});
    const names = (list.result?.tools || []).map((x) => x.name);
    ok(names.join(",") === "laden,seiten,text" && list.result.tools.every((x) => x.inputSchema?.type === "object"), "tools/list: laden, seiten, text with schemas", names);
    const ping = await t.request("ping", {});
    ok(ping.result && !ping.error, "ping answers");
    const unknown = await t.request("resources/list", {});
    ok(unknown.error?.code === -32601, "unknown method: -32601");
    const bad = await t.tool("gibtsnicht", {});
    ok(bad.error && /Unbekanntes Werkzeug/.test(bad.text), "unknown tool: error result", bad);
    t.close();
  }
  {
    const t = start([...base]);
    await t.request("initialize", { protocolVersion: "2025-03-26" });
    const names = ((await t.request("tools/list", {})).result?.tools || []).map((x) => x.name);
    ok(names.join(",") === "seiten,text", "without --laden: only seiten and text", names);
    const l = await t.tool("laden", { url: `${A}/short.pdf` });
    ok(l.error && hits.length === 0, "and laden is refused, nothing fetched", l);
    t.close();
  }

  console.log("laden");
  const t = start([...base, "--laden", "--site", "127.0.0.1", "--gesehen", GESEHEN, "--seiten", "15", "--max", "40"]);
  await t.request("initialize", { protocolVersion: "2025-06-18" });
  let r = await t.tool("laden", { url: `${A}/paper.pdf` });
  const paperFile = (r.text.match(/^Datei: (.+)$/m) || [])[1];
  ok(!r.error && /Geladen: „Ein Paper“, A\. Autor, 25 Seiten/.test(r.text) && paperFile && path.dirname(paperFile) === ORDNER && fs.existsSync(paperFile) && /mcp__pdf__seiten/.test(r.text) && /noch 15 Seiten/.test(r.text), "allowed site: loaded into the PDF folder, 25 pages, read in parts", r.text);
  const ix = JSON.parse(fs.readFileSync(path.join(ORDNER, "index.json"), "utf8"));
  ok(ix.files[path.basename(paperFile)]?.pages === 25 && ix.files[path.basename(paperFile)]?.url === `${A}/paper.pdf`, "index.json: pages and address", ix);
  ok(/^paper-[0-9a-f]{6}\.pdf$/.test(path.basename(paperFile)), "file name from the address plus a short hash", paperFile);
  ok(/FRAGE1 PDF geladen: 127\.0\.0\.1\/paper\.pdf \(25 Seiten/.test(fs.readFileSync(LOG, "utf8")), "helper log: what was loaded");
  let before = hits.length;
  r = await t.tool("laden", { url: `${A}/paper.pdf#seite=3` });
  ok(!r.error && /^Schon geladen/.test(r.text) && hits.length === before, "same address again (with #…): not fetched again", r.text);
  r = await t.tool("laden", { url: `${B}/short.pdf` });
  ok(r.error && /Suchergebnissen/.test(r.text) && hits.length === before, "other site, not in the search results: refused before any request", r.text);
  fs.writeFileSync(GESEHEN, JSON.stringify([`${B}/short.pdf`, `${B}/redirect-back`, "kein link"]));
  r = await t.tool("laden", { url: `${B}/short.pdf` });
  ok(!r.error && /3 Seiten/.test(r.text) && /Lies es ganz mit Read/.test(r.text), "address from the search results: loaded, short one read whole", r.text);
  r = await t.tool("laden", { url: `${B}/short.pdf?x=geheim` });
  ok(r.error && /Suchergebnissen/.test(r.text), "the same address with something appended is not in the search results", r.text);
  r = await t.tool("laden", { url: `${B}/redirect-back` });
  ok(!r.error && /Schon geladen|Geladen/.test(r.text), "search result that redirects to another site: followed", r.text);
  r = await t.tool("laden", { url: `${A}/redirect-same` });
  ok(!r.error && /3 Seiten/.test(r.text), "allowed site redirecting within the site: followed", r.text);
  before = hits.length;
  r = await t.tool("laden", { url: `${A}/redirect-other` });
  ok(r.error && /leitet auf localhost weiter/.test(r.text) && !hits.slice(before).some((h) => h.startsWith("localhost")), "allowed site redirecting to another site: not followed (open redirects)", r.text);
  r = await t.tool("laden", { url: `${A}/abs-page` });
  ok(!r.error && /3 Seiten/.test(r.text), "web page with citation_pdf_url: the PDF from it", r.text);
  r = await t.tool("laden", { url: `${A}/html-ohne` });
  ok(r.error && /kein PDF, sondern eine Webseite/.test(r.text), "web page without a PDF: explained", r.text);
  r = await t.tool("laden", { url: `${A}/text.txt` });
  ok(r.error && /kein PDF \(text\/plain\)/.test(r.text), "not a PDF: refused", r.text);
  r = await t.tool("laden", { url: `${A}/forbidden.pdf` });
  ok(r.error && /Zugriff verweigert \(HTTP 403\)/.test(r.text) && /Uni-Zugang/.test(r.text), "403: explained", r.text);
  r = await t.tool("laden", { url: "ftp://127.0.0.1/x.pdf" });
  ok(r.error && /Nur https/.test(r.text), "only https (and http in tests)", r.text);
  ok(fs.readdirSync(ORDNER).every((f) => !f.endsWith(".part")), "no half files left over", fs.readdirSync(ORDNER));

  console.log("seiten");
  r = await t.tool("seiten", { datei: paperFile, von: 11, bis: 25 });
  const ex = (r.text.match(/Lies ihn jetzt mit Read: (.+)$/m) || [])[1];
  ok(!r.error && /Höchstens 10 Seiten auf einmal: Seiten 11 bis 20/.test(r.text) && ex && path.basename(ex) === path.basename(paperFile, ".pdf") + "-seiten-11-20.pdf" && pagesOf(ex) === 10 && /noch 5 Seiten/.test(r.text), "excerpt of at most 10 pages, named with its pages, budget counted", r.text);
  r = await t.tool("seiten", { datei: path.basename(paperFile), von: 1, bis: 8 });
  ok(!r.error && /In dieser Frage gehen nur noch 5 Seiten: Seiten 1 bis 5/.test(r.text) && /noch 0 Seiten/.test(r.text), "bare file name works; clipped to what is left in the chat", r.text);
  r = await t.tool("seiten", { datei: paperFile, von: 21, bis: 22 });
  ok(r.error && /kein Platz mehr/.test(r.text) && /mcp__pdf__text/.test(r.text), "nothing left: refused, points to text", r.text);
  t.close();

  const u = start([...base, "--seiten", "40"]);
  await u.request("initialize", {});
  r = await u.tool("seiten", { datei: "Literatur.pdf", von: 3, bis: 4 });
  const lit = (r.text.match(/Lies ihn jetzt mit Read: (.+)$/m) || [])[1];
  ok(!r.error && lit && path.dirname(lit) === ORDNER && /^Literatur-[0-9a-f]{6}-seiten-3-4\.pdf$/.test(path.basename(lit)) && pagesOf(lit) === 2, "a PDF in a readable folder (relative name): excerpt goes to the PDF folder", r.text);
  r = await u.tool("seiten", { datei: path.join(TMP, "draussen.pdf"), von: 1, bis: 1 });
  ok(r.error && /außerhalb deiner Ordner/.test(r.text), "outside the folders: refused", r.text);
  r = await u.tool("seiten", { datei: path.join(LESEN, "verweis.pdf"), von: 1, bis: 1 });
  ok(r.error && /außerhalb deiner Ordner/.test(r.text), "a link pointing outside: refused", r.text);
  r = await u.tool("seiten", { datei: path.join(LESEN, "..", "draussen.pdf"), von: 1, bis: 1 });
  ok(r.error && /außerhalb deiner Ordner/.test(r.text), "../ out of the folder: refused", r.text);
  r = await u.tool("seiten", { datei: path.join(LESEN, "notiz.txt"), von: 1, bis: 1 });
  ok(r.error && /keine PDF-Datei/.test(r.text), "not a .pdf: refused", r.text);
  r = await u.tool("seiten", { datei: path.join(LESEN, "falsch.pdf"), von: 1, bis: 1 });
  ok(r.error && /kein PDF/.test(r.text), ".pdf that is no PDF: refused", r.text);
  r = await u.tool("seiten", { datei: "Literatur.pdf", von: 30, bis: 31 });
  ok(r.error && /nur 12 Seiten/.test(r.text), "beyond the last page: says how many there are", r.text);
  const calls0 = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter((l) => l.includes('"seiten"')).length;
  r = await u.tool("seiten", { datei: "Literatur.pdf", von: 3, bis: 4 });
  const calls1 = fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter((l) => l.includes('"seiten"')).length;
  ok(!r.error && calls1 === calls0, "the same excerpt again: reused, PDFKit not asked again", r.text);

  console.log("text");
  r = await u.tool("text", { datei: paperFile, suche: "lemma 3.2" });
  ok(!r.error && /„lemma 3\.2“: 1 Fundstelle \(Seiten 12\)/.test(r.text) && /S\. 12: …seite 12: lemma 3\.2 \(hauptlemma\)/.test(r.text), "search: page and context", r.text);
  r = await u.tool("text", { datei: paperFile, suche: "Satz 9" });
  ok(!r.error && /kommt auf den Seiten 1 bis 25 nicht vor/.test(r.text), "search without hits: said so", r.text);
  r = await u.tool("text", { datei: paperFile, von: 2, bis: 3 });
  ok(!r.error && /--- Seite 2 ---\nSeite 2: Text ohne Besonderes/.test(r.text) && /--- Seite 3 ---/.test(r.text) && !/--- Seite 4 ---/.test(r.text) && /\[Seiten 2 bis 3 von 25\.\]/.test(r.text), "text of pages 2 to 3", r.text);
  ok(fs.existsSync(path.join(ORDNER, path.basename(paperFile, ".pdf") + ".text.json")), "text read once and kept next to the PDF");
  r = await u.tool("text", { datei: "Literatur.pdf" });
  ok(!r.error && /--- Seite 12 ---/.test(r.text) && /von 12\.\]/.test(r.text), "whole text of a short PDF from a readable folder", r.text.slice(-200));
  u.close();

  console.log("Grenzen");
  {
    const v = start([...base, "--laden", "--site", "127.0.0.1", "--mb", "1", "--max", "2"]);
    await v.request("initialize", {});
    r = await v.tool("laden", { url: `${A}/big.pdf` });
    ok(r.error && /größer als 1 MB/.test(r.text), "too big (Content-Length): refused", r.text);
    r = await v.tool("laden", { url: `${A}/big-chunked` });
    ok(r.error && /größer als 1 MB/.test(r.text) && fs.readdirSync(ORDNER).every((f) => !f.endsWith(".part")), "too big without Content-Length: stopped, nothing left over", r.text);
    r = await v.tool("laden", { url: `${A}/paper.pdf?neu` });
    ok(r.error && /Höchstens 2 PDFs je Frage/.test(r.text), "at most --max loads per run", r.text);
    r = await v.tool("laden", { url: `${A}/paper.pdf` });
    ok(!r.error && /Schon geladen/.test(r.text), "after the limit, an already loaded PDF is still found", r.text);
    v.close();
  }
  {
    // Ohne --lokal: nur https, nie der Mac selbst oder das Heimnetz, kein eigener Port, keine Anmeldedaten
    const w = start(["--ordner", ORDNER, "--osascript", path.join(S, "fake-osascript"), "--laden", "--site", "localhost", "--site", "127.0.0.1", "--site", "*.example.org"]);
    await w.request("initialize", {});
    r = await w.tool("laden", { url: "https://localhost/x.pdf" });
    ok(r.error && /keine öffentliche Adresse/.test(r.text), "a name that points to the Mac itself: refused", r.text);
    r = await w.tool("laden", { url: "https://127.0.0.1/x.pdf" });
    ok(r.error && /keine öffentliche Adresse/.test(r.text), "the Mac's own address: refused", r.text);
    r = await w.tool("laden", { url: "https://a.example.org:8443/x.pdf" });
    ok(r.error && /eigenem Port/.test(r.text), "own port: refused", r.text);
    r = await w.tool("laden", { url: "https://user:pw@a.example.org/x.pdf" });
    ok(r.error && /Anmeldedaten/.test(r.text), "credentials in the address: refused", r.text);
    r = await w.tool("laden", { url: "https://evil.example.com/x.pdf" });
    ok(r.error && /Suchergebnissen/.test(r.text), "without --gesehen: only the allowed sites", r.text);
    w.close();
  }
  {
    // Adressen als Zahlen: auch IPv6 mit eingebetteter IPv4 (die URL schreibt ::ffff:127.0.0.1 als ::ffff:7f00:1)
    const w = start(["--ordner", ORDNER, "--osascript", path.join(S, "fake-osascript"), "--laden", "--site", "*", "--max", "1"]);
    await w.request("initialize", {});
    const intern = ["https://[::ffff:127.0.0.1]/x.pdf", "https://[::1]/x.pdf", "https://[::]/x.pdf", "https://[::127.0.0.1]/x.pdf",
      "https://[64:ff9b::7f00:1]/x.pdf", "https://[2002:c0a8:1b8::1]/x.pdf", "https://[fe80::1]/x.pdf", "https://[fd7a:115c:a1e0::1]/x.pdf",
      "https://[::ffff:192.168.1.184]/x.pdf", "https://[ff02::1]/x.pdf", "https://[2001:0:4136:e378::1]/x.pdf",
      "https://2130706433/x.pdf", "https://0x7f.1/x.pdf", "https://100.112.29.38/x.pdf", "https://169.254.169.254/x.pdf",
      "https://192.168.1.184/x.pdf", "https://10.0.0.1/x.pdf", "https://172.20.0.1/x.pdf", "https://0.0.0.0/x.pdf"];
    const through = [];
    for (const u of intern) {
      r = await w.tool("laden", { url: u });
      if (!(r.error && /keine öffentliche Adresse/.test(r.text))) through.push([u, r.text]);
    }
    ok(through.length === 0, `${intern.length} addresses of the Mac, the home network or the tailnet (also written as IPv6): refused before any connection`, through);
    w.close();
    // Die Prüfung selbst (aus dem Quelltext): öffentliche Adressen gehen durch
    const src = fs.readFileSync(TOOL, "utf8");
    const fn = (name) => src.slice(src.indexOf(`function ${name}(`), src.indexOf("\n}\n", src.indexOf(`function ${name}(`)) + 3);
    const check = new Function("net", `${fn("isPublic")}\n${fn("ipv6Groups")}\nreturn { isPublic, ipv6Groups };`)(net);
    const pub = ["1.1.1.1", "140.78.3.1", "2606:4700:4700::1111", "2a00:1450:4001:80b::200e", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"];
    const priv = ["::ffff:7f00:1", "::ffff:c0a8:1", "::7f00:1", "fec0::1", "100::1", "2001:db8::1", "192.0.2.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "255.255.255.255", "100.64.0.1", "1:2:3:4:5:6:7:8:9", "::ffff:999.1.1.1", "1::2::3"];
    ok(pub.every((x) => check.isPublic(x)) && priv.every((x) => !check.isPublic(x)), "public addresses pass, the rest (and broken ones) not", { pub: pub.map((x) => [x, check.isPublic(x)]), priv: priv.map((x) => [x, check.isPublic(x)]) });
    ok(JSON.stringify(check.ipv6Groups("::ffff:127.0.0.1")) === JSON.stringify([0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]) && JSON.stringify(check.ipv6Groups("2001:db8::1")) === JSON.stringify([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]) && check.ipv6Groups("1::2::3") === null, "IPv6 groups", [check.ipv6Groups("::ffff:127.0.0.1"), check.ipv6Groups("2001:db8::1")]);
  }
  {
    // PDFKit scheitert: verständlicher Fehler, die halbe Datei weg
    fs.writeFileSync(path.join(FAKE, "pdf.json"), JSON.stringify({ fail: true }));
    const x = start([...base, "--laden", "--site", "127.0.0.1"]);
    await x.request("initialize", {});
    r = await x.tool("laden", { url: `${A}/octet` });
    ok(r.error && /lässt sich nicht öffnen/.test(r.text) && !fs.readdirSync(ORDNER).some((f) => f.startsWith("octet")), "PDFKit fails: error, file removed", r.text);
    fs.rmSync(path.join(FAKE, "pdf.json"));
    x.close();
  }
} catch (e) {
  failures++;
  console.log("  FAIL (Ausnahme)", e.stack);
} finally {
  server.close();
  server.closeAllConnections?.();
  console.log(`\n${passes} ok, ${failures} failed`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(failures ? 1 : 0);
}

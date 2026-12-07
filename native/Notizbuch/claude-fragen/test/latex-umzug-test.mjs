// Test für tools/latex-umzug.mjs (LaTeX-Ausgabe eines Projekts in ein iCloud-Projekt umziehen, 7.12.): ohne TeX, mit
// einem kleinen Server, der die Bibliothek und die Striche spielt. Danach prüft der echte latex.mjs den neuen Ordner
// (findDoc, standInfo, Abgleich mit iCloud).
// node test/latex-umzug-test.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as L from "../latex.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "tools", "latex-umzug.mjs");
let pass = 0, failed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) pass++;
  else { failed++; console.log("FEHLER:", name, extra); }
};

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-umzug-")));
const helfer = path.join(root, "helfer");
const cc = path.join(root, "ClaudeCode");
const icloud = path.join(root, "iCloud");
const local = path.join(cc, "Notizbuch");
for (const d of [helfer, cc, local, path.join(icloud, "Claude icloud", "Notizbuch"), path.join(icloud, "SKR", "SKR", "main_more_numerics"),
  path.join(icloud, "halftime")]) fs.mkdirSync(d, { recursive: true });
const put = (p, text, mtime = null) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  if (mtime) fs.utimesSync(p, mtime, mtime);
};

// ---------- Server ----------
const lib = new Map();
const strokeSets = new Map();
const puts = [];
let badAuth = 0;
lib.set("DOC-SKR", { id: "DOC-SKR", title: "SKR_submission_rev", kind: "pdf", folder: "SKR", modified: 1000, created: 900,
  pageCount: 2, pdfVersion: 5, pagesVersion: 5, strokeSeq: 77, hasPDF: true });
lib.set("DOC-JUX", { id: "DOC-JUX", title: "main_for_notes", kind: "pdf", folder: "JUX", modified: 2000, created: 900,
  pageCount: 2, pdfVersion: 7, pagesVersion: 7, folderSet: 950 });
strokeSets.set("DOC-SKR", Array.from({ length: 1500 }, (_, i) => ({ id: `s${i}`, data: `{"p":${i}}` })));
strokeSets.set("DOC-JUX", [{ id: "j1", data: "{}" }]);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.headers.authorization !== "Bearer geheim-123") { badAuth++; return send(401, { error: "auth" }); }
  let m;
  if (req.method === "GET" && url.pathname === "/api/library") return send(200, { docs: [...lib.values()] });
  if (req.method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(url.pathname))) {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const meta = JSON.parse(body);
      puts.push({ id: m[1], meta, alle: url.searchParams.get("alle") });
      const before = lib.get(m[1]);
      const result = before && before.modified > meta.modified ? before : { ...meta };
      lib.set(m[1], result);
      send(200, result);
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/doc/DOC-ERR/strokes") return send(500, { error: "kaputt" });
  if (req.method === "GET" && (m = /^\/api\/doc\/(.+)\/strokes$/.exec(url.pathname))) {
    const all = strokeSets.get(m[1]) || [];
    const since = Number(url.searchParams.get("since")) || 0, limit = Number(url.searchParams.get("limit")) || 1000;
    const page = all.slice(since, since + limit);
    return send(200, { changes: page, last: since + page.length, more: since + page.length < all.length, top: all.length });
  }
  send(404, { error: "unbekannt" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
fs.writeFileSync(path.join(helfer, "config.json"), JSON.stringify({ url: `http://127.0.0.1:${port}/`, key: "geheim-123",
  latex: { wurzeln: [cc], icloud, icloudProjekte: local, texbin: "/gibt/es/nicht" } }));
fs.writeFileSync(path.join(helfer, "helfer.log"), "2026-12-07T10:00:00.000Z Start\n");

// ---------- Alte Projekte ----------
// SKR: A4, Quelle in iCloud Drive/SKR, Literatur in einem Unterordner, Abbildungen nur am Mac, viel Fremdes daneben
const skr = path.join(cc, "SKR");
const t0 = new Date("2026-12-05T08:00:00Z");
const skrTex = String.raw`\documentclass{amsart}
\usepackage{graphicx}
% \bibliography{auskommentiert}
\begin{document}
\input{sections/intro}
\includegraphics{figures/plot.pdf}
\bibliographystyle{plain}
\bibliography{main_more_numerics/references_new}
\end{document}
`;
put(path.join(skr, "SKR_submission_rev.tex"), skrTex, t0);
put(path.join(skr, "sections", "intro.tex"), "Intro.\n", t0);
put(path.join(skr, "figures", "plot.pdf"), "%PDF-1.4 plot\n", t0);
put(path.join(skr, "main_more_numerics", "references_new.bib"), "@article{a, title={A}}\n", t0);
put(path.join(skr, "original_paper_code", "DemoSKR", "x.csv"), "1,2\n");
put(path.join(skr, "SKR", "old", "main.tex"), "\\documentclass{article}\n");
put(path.join(skr, "CLAUDE.md"), "# SKR\n");
put(path.join(skr, "AUFTRAEGE.md"), "# Aufträge\n");
put(path.join(skr, "SKR_submission_rev.pdf"), "%PDF-1.4 a4\n");
const skrCfg = { ordner: "SKR", dateien: ["SKR_submission_rev.tex"],
  icloud: { "SKR_submission_rev.tex": "SKR/SKR_submission_rev.tex", "main_more_numerics/references_new.bib": "SKR/SKR/main_more_numerics/references_new.bib" } };
put(path.join(skr, "notizbuch.json"), JSON.stringify(skrCfg, null, 2));
put(path.join(icloud, "SKR", "SKR_submission_rev.tex"), skrTex, t0);
put(path.join(icloud, "SKR", "SKR", "main_more_numerics", "references_new.bib"), "@article{a, title={A}}\n", t0);
const skrState = path.join(skr, ".notizbuch", "SKR_submission_rev");
const skrSync = { inputs: [[1, `${skr}/./SKR_submission_rev.tex`], [2, `${skr}/./sections/intro.tex`],
  [3, "/usr/local/texlive/2026/texmf-dist/tex/latex/amsart.cls"]],
  rows: [{ tag: 1, line: 4, page: 1, top: 100, bottom: 110, n: 3, x: 72, w: 400 }, { tag: 2, line: 1, page: 1, top: 120, bottom: 130, n: 2, x: 72, w: 400 }] };
put(path.join(skrState, "zustand.json"), JSON.stringify({ doc: "DOC-SKR", hash: "a:b", ansicht: "a4", version: 5,
  inputs: ["SKR_submission_rev.tex", "figures/plot.pdf", "sections/intro.tex"], pages: [{ width: 595.3, height: 3000 }, { width: 595.3, height: 1200 }] }));
put(path.join(skrState, "stand", "sync.json"), JSON.stringify(skrSync));
put(path.join(skrState, "stand", "quellen", "SKR_submission_rev.tex"), skrTex);
put(path.join(skrState, "stand", "quellen", "sections", "intro.tex"), "Intro.\n");
put(path.join(skrState, "stand.txt"), "Built 5 Dec 09:00 · source saved 08:00");
put(path.join(skrState, "luecken.json"), JSON.stringify({ gaps: [{ id: "g1", file: "SKR_submission_rev.tex", line: 5, k: 0, h: 40 }], done: [] }));
put(path.join(skrState, "vor-ansicht", "2026-12-06T07-15-00-000Z-lang.json"), "[]");
put(path.join(skrState, "a4", "SKR_submission_rev.fls"), `PWD ${skr}\nINPUT ./SKR_submission_rev.tex\nINPUT /usr/local/texlive/2026/texmf-dist/tex/latex/amsart.cls\nINPUT /Users/jemand/anderswo/bild.pdf\n`);
put(path.join(skrState, "a4", "SKR_submission_rev.pdf"), "%PDF a4-lauf\n");
put(path.join(skrState, "gestapelt.pdf"), "%PDF gestapelt\n");
put(path.join(skrState, "fehler.txt"), "alt");

// JUX: lange Seite (stand/synctex.gz), Abbildungen über den iCloud-Abgleich, kein "dateien"
const jux = path.join(cc, "JUX");
const juxTex = "\\documentclass{amsart}\n\\begin{document}\n\\includegraphics{fig1.pdf}\nText.\n\\end{document}\n";
put(path.join(jux, "main_for_notes.tex"), juxTex, t0);
put(path.join(jux, "fig1.pdf"), "%PDF fig1\n", t0);
put(path.join(jux, "notizbuch.json"), JSON.stringify({ ordner: "JUX", icloud: { "main_for_notes.tex": "halftime/main_for_notes.tex", "fig1.pdf": "halftime/fig1.pdf" } }));
put(path.join(icloud, "halftime", "main_for_notes.tex"), juxTex, t0);
put(path.join(icloud, "halftime", "fig1.pdf"), "%PDF fig1\n", t0);
const juxState = path.join(jux, ".notizbuch", "main_for_notes");
put(path.join(juxState, "zustand.json"), JSON.stringify({ doc: "DOC-JUX", hash: "c:d", inputs: ["main_for_notes.tex", "fig1.pdf"],
  pages: [{ width: 595.3, height: 9000 }] }));
put(path.join(juxState, "stand", "synctex.gz"), zlib.gzipSync(Buffer.from(
  `SyncTeX Version:1\nInput:1:${jux}/./main_for_notes.tex\nInput:2:/usr/local/texlive/2026/amsart.cls\nOutput:pdf\nContent:\n`)));
put(path.join(juxState, "stand", "quellen", "main_for_notes.tex"), juxTex);

// Ein Projekt, bei dem der Server beim Sichern der Striche scheitert: alles muss zurück
const err = path.join(cc, "Fehler");
put(path.join(err, "doc.tex"), "\\documentclass{article}\n\\begin{document}x\\end{document}\n", t0);
const errCfg = { ordner: "Fehler", dateien: ["doc.tex"] };
put(path.join(err, "notizbuch.json"), JSON.stringify(errCfg));
put(path.join(err, ".notizbuch", "doc", "zustand.json"), JSON.stringify({ doc: "DOC-ERR", inputs: ["doc.tex"], pages: [] }));
lib.set("DOC-ERR", { id: "DOC-ERR", title: "doc", kind: "pdf", folder: "Fehler", modified: 3000, pageCount: 1 });

// Ein drittes Projekt besetzt schon einen Namen
put(path.join(cc, "Andere", "notizbuch.json"), JSON.stringify({ ordner: "Besetzt" }));

const tree = (dir) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(`${path.relative(root, p)}:${fs.statSync(p).size}:${fs.statSync(p).mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort().join("\n");
};
const run = (args, { onWait = null } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, BETTERNOTES_HELFER_HOME: helfer } });
  let out = "";
  child.stdout.on("data", (c) => {
    out += c;
    if (onWait && /notizbuch\.json geschrieben, Ordner in iCloud angelegt/.test(out)) { const f = onWait; onWait = null; f(); }
  });
  child.stderr.on("data", (c) => { out += c; });
  child.on("close", (code) => resolve({ code, out }));
});

// ---------- 1. Nur ansehen ----------
const before = tree(root);
let r = await run(["SKR", "SKR LaTeX"]);
ok(r.code === 0, "Ansehen: Ende ohne Fehler", r.out);
ok(tree(root) === before, "Ansehen ändert nichts");
ok(/Dateien \(4\): SKR_submission_rev\.tex, figures\/plot\.pdf, main_more_numerics\/references_new\.bib, sections\/intro\.tex/.test(r.out),
  "Ansehen: genau die vier Dateien", r.out);
ok(/\/Users\/jemand\/anderswo\/bild\.pdf \(außerhalb/.test(r.out), "Ansehen: Hinweis auf Dateien außerhalb", r.out);
ok(!/auskommentiert/.test(r.out), "auskommentierte \\bibliography zählt nicht", r.out);
ok(/im Notizbuch „SKR_submission_rev“ in „SKR“/.test(r.out), "Ansehen: Dokument im Notizbuch gefunden", r.out);
ok(!r.out.includes("geheim-123"), "Schlüssel nie ausgegeben");
ok(puts.length === 0, "Ansehen schreibt nichts an den Server");

// ---------- 2. Abbrüche ----------
r = await run(["SKR", "Besetzt", "--los"]);
ok(r.code === 1 && /hat schon das Projekt/.test(r.out), "Name schon vergeben: Abbruch", r.out);
fs.mkdirSync(path.join(icloud, "Claude icloud", "Notizbuch", "Schon Da"));
r = await run(["SKR", "Schon Da", "--los"]);
ok(r.code === 1 && /In iCloud gibt es „Claude icloud\/Notizbuch\/Schon Da“ schon/.test(r.out), "Ordner in iCloud schon da: Abbruch", r.out);
fs.rmdirSync(path.join(icloud, "Claude icloud", "Notizbuch", "Schon Da"));
r = await run(["gibtsnicht", "X"]);
ok(r.code === 1 && /nicht gefunden/.test(r.out), "unbekannter Ordner: Abbruch", r.out);
ok(tree(root) === before, "Abbrüche ändern nichts");

// ---------- 3. Umzug SKR, der Helfer meldet sich im Protokoll ----------
r = await run(["SKR", "SKR LaTeX", "--los", "--ruhe", "1", "--warten", "20"], {
  onWait: () => setTimeout(() => fs.appendFileSync(path.join(helfer, "helfer.log"),
    "2026-12-07T10:01:00.000Z LaTeX: SKR LaTeX/SKR_submission_rev.tex → iCloud (neu)\n" +
    "2026-12-07T10:01:30.000Z LaTeX: SKR LaTeX/SKR_submission_rev.tex neu gesetzt (2 S., 0 Striche verschoben, 0 an umgeschriebenen Stellen, 0 gelöscht, 40 s, geändert)\n"), 1500),
});
ok(r.code === 0, "Umzug SKR: Ende ohne Fehler", r.out);
const nd = path.join(local, "SKR LaTeX");
const ncfg = JSON.parse(fs.readFileSync(path.join(nd, "notizbuch.json"), "utf8"));
ok(ncfg.ordner === "SKR LaTeX" && ncfg.icloudOrdner === "Claude icloud/Notizbuch/SKR LaTeX" && ncfg.ansicht === "a4" && !("dateien" in ncfg),
  "neue notizbuch.json", JSON.stringify(ncfg));
ok(JSON.stringify(ncfg.icloud) === JSON.stringify(skrCfg.icloud), "iCloud-Abgleich zieht mit", JSON.stringify(ncfg.icloud));
for (const f of ["SKR_submission_rev.tex", "sections/intro.tex", "figures/plot.pdf", "main_more_numerics/references_new.bib"]) {
  ok(fs.existsSync(path.join(nd, f)), `kopiert: ${f}`);
}
ok(fs.statSync(path.join(nd, "SKR_submission_rev.tex")).mtimeMs === t0.getTime(), "Änderungszeit bleibt");
for (const f of ["original_paper_code", "SKR", "AUFTRAEGE.md", "SKR_submission_rev.pdf"]) ok(!fs.existsSync(path.join(nd, f)), `nicht mit: ${f}`);
const ns = path.join(nd, ".notizbuch", "SKR_submission_rev");
for (const f of ["zustand.json", "stand/sync.json", "stand/quellen/sections/intro.tex", "stand.txt", "luecken.json", "vor-ansicht"]) {
  ok(fs.existsSync(path.join(ns, f)), `Zustand mit: ${f}`);
}
for (const f of ["a4", "gestapelt.pdf", "fehler.txt"]) ok(!fs.existsSync(path.join(ns, f)), `Zustand ohne: ${f}`);
const moved = JSON.parse(fs.readFileSync(path.join(ns, "stand", "sync.json"), "utf8"));
ok(moved.inputs[0][1] === `${nd}/./SKR_submission_rev.tex` && moved.inputs[1][1] === `${nd}/./sections/intro.tex` &&
  moved.inputs[2][1].startsWith("/usr/local/texlive"), "SyncTeX-Pfade umgeschrieben", JSON.stringify(moved.inputs));
ok(JSON.stringify(moved.rows) === JSON.stringify(skrSync.rows), "SyncTeX-Zeilen unverändert");
const backups = fs.readdirSync(path.join(ns, "vor-umzug"));
ok(backups.length === 1 && JSON.parse(fs.readFileSync(path.join(ns, "vor-umzug", backups[0]), "utf8")).length === 1500,
  "alle 1500 Striche gesichert (zwei Seiten am Server)");
const oc = JSON.parse(fs.readFileSync(path.join(skr, "notizbuch.json"), "utf8"));
ok(Array.isArray(oc.dateien) && oc.dateien.length === 0 && oc.ordner === "SKR" && JSON.stringify(oc.icloud) === JSON.stringify(skrCfg.icloud),
  "alter Ordner setzt nicht mehr, Abgleich bleibt", JSON.stringify(oc));
ok(fs.readdirSync(path.join(skr, ".notizbuch")).some((n) => /^notizbuch\.vor-umzug-.*\.json$/.test(n)), "alte notizbuch.json gesichert");
ok(!fs.existsSync(skrState), "alter Zustand umbenannt");
const renamed = fs.readdirSync(path.join(skr, ".notizbuch")).find((n) => n.startsWith("SKR_submission_rev.umgezogen-"));
ok(renamed && fs.existsSync(path.join(skr, ".notizbuch", renamed, "vor-umzug")), "alter Zustand mit Sicherung der Striche", renamed);
ok(fs.existsSync(path.join(icloud, "Claude icloud", "Notizbuch", "SKR LaTeX")), "Ordner in iCloud angelegt");
const mv = puts.find((p) => p.id === "DOC-SKR");
ok(mv && mv.meta.folder === "SKR LaTeX" && mv.meta.folderSet > 1e9 && mv.meta.modified > 1000 && !("strokeSeq" in mv.meta) &&
  !("hasPDF" in mv.meta) && mv.meta.pdfVersion === 5 && mv.alle === "1", "Dokument verschoben (folderSet, alle=1)", JSON.stringify(mv));
ok(lib.get("DOC-SKR").folder === "SKR LaTeX", "Server: Dokument im neuen Ordner");
ok(/neu gesetzt \(2 S\., 0 Striche verschoben/.test(r.out), "Umzug: Meldung des Helfers ausgegeben", r.out);
ok(fs.readFileSync(path.join(nd, "CLAUDE.md"), "utf8").startsWith("# SKR LaTeX"), "CLAUDE.md (Vorlage) geschrieben");
ok(fs.existsSync(path.join(nd, ".git")) || !fs.existsSync("/usr/bin/git"), "git angelegt");
const logText = fs.readFileSync(path.join(helfer, "helfer.log"), "utf8");
ok(/Umzug SKR → SKR LaTeX: neuer Ordner eingerichtet/.test(logText), "Umzug steht im Protokoll des Helfers");
ok(!r.out.includes("geheim-123") && !logText.includes("geheim-123"), "Schlüssel nie ausgegeben");
ok(badAuth === 0, "Server: immer mit Schlüssel gefragt");

// ---------- 4. Der echte latex.mjs mit dem neuen Ordner ----------
const logs = [];
const api = async (method, p, { json } = {}) => {
  let m;
  if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
  if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
  return { data: {} };
};
const H = L.create({ api, upload: async () => {}, log: (...a) => logs.push(a.join(" ")),
  getConfig: () => ({ latex: { wurzeln: [cc], icloud, icloudProjekte: local, texbin: "/gibt/es/nicht" } }) });
const found = H.findDoc("doc-skr");
ok(found && found.project.dir === nd && found.file === "SKR_submission_rev.tex", "findDoc: Dokument gehört jetzt dem neuen Ordner",
  JSON.stringify(found && { dir: found.project.dir, file: found.file }));
const info = found && H.standInfo(found.project, found.file);
ok(info && info.files.get(1) === "SKR_submission_rev.tex" && info.files.get(2) === "sections/intro.tex" && !info.files.has(3),
  "standInfo: Zeilen hängen an den Quellen im neuen Ordner", info && JSON.stringify([...info.files]));
const oldProject = L.findProjects([cc]).find((p) => p.dir === skr);
ok(oldProject && L.mainFiles(oldProject).length === 0, "alter Ordner: keine Haupt-.tex mehr");
ok(L.mainFiles(found.project).join() === "SKR_submission_rev.tex", "neuer Ordner: nur die Haupt-.tex");
ok(H.icloudSync(found.project) === 0, "Abgleich mit iCloud Drive/SKR: gleich, nichts kopiert", logs.join("\n"));
const mirrored = H.folderSync(found.project);
const rd = path.join(icloud, "Claude icloud", "Notizbuch", "SKR LaTeX");
ok(mirrored >= 5 && fs.existsSync(path.join(rd, "SKR_submission_rev.tex")) && fs.existsSync(path.join(rd, "figures", "plot.pdf")) &&
  fs.existsSync(path.join(rd, "CLAUDE.md")) && !fs.existsSync(path.join(rd, "notizbuch.json")) && !fs.existsSync(path.join(rd, ".notizbuch")),
  "Spiegel in iCloud: Quellen und CLAUDE.md, ohne Einstellungen und Zustand", `${mirrored}`);
// Eine Änderung in iCloud Drive/SKR kommt an, eine im Spiegel geht nach iCloud Drive/SKR
put(path.join(icloud, "SKR", "SKR_submission_rev.tex"), skrTex + "% neu in SKR\n");
H.icloudSync(found.project);
H.folderSync(found.project);
ok(fs.readFileSync(path.join(rd, "SKR_submission_rev.tex"), "utf8").endsWith("% neu in SKR\n"), "iCloud Drive/SKR → Mac → Spiegel");
await new Promise((r2) => setTimeout(r2, 20));
put(path.join(rd, "SKR_submission_rev.tex"), skrTex + "% neu im Spiegel\n");
H.folderSync(found.project);
H.icloudSync(found.project);
ok(fs.readFileSync(path.join(icloud, "SKR", "SKR_submission_rev.tex"), "utf8").endsWith("% neu im Spiegel\n"), "Spiegel → Mac → iCloud Drive/SKR");
// Der alte Ordner gleicht weiter ab (seine Kopie bleibt aktuell)
H.icloudSync(oldProject);
ok(fs.readFileSync(path.join(skr, "SKR_submission_rev.tex"), "utf8").endsWith("% neu im Spiegel\n"), "alte Kopie bleibt aktuell");

// ---------- 5. Umzug JUX (lange Seite, synctex.gz, eigene CLAUDE.md), ohne Meldung des Helfers ----------
const claudeFile = path.join(root, "jux-claude.md");
fs.writeFileSync(claudeFile, "# JUX LaTeX\n\nEigene Fassung.\n");
r = await run(["JUX", "JUX LaTeX", "--los", "--ruhe", "1", "--warten", "3", "--claude", claudeFile]);
ok(r.code === 1 && /noch nicht gesetzt/.test(r.out), "JUX: ohne Helfer Ende mit Hinweis", r.out);
const jd = path.join(local, "JUX LaTeX");
const gz = zlib.gunzipSync(fs.readFileSync(path.join(jd, ".notizbuch", "main_for_notes", "stand", "synctex.gz"))).toString();
ok(gz.includes(`Input:1:${jd}/./main_for_notes.tex`) && gz.includes("Input:2:/usr/local/texlive/2026/amsart.cls"), "synctex.gz umgeschrieben", gz);
ok(fs.readFileSync(path.join(jd, "CLAUDE.md"), "utf8") === "# JUX LaTeX\n\nEigene Fassung.\n", "eigene CLAUDE.md");
ok(fs.existsSync(path.join(jd, "fig1.pdf")), "JUX: Abbildung kopiert");
const jc = JSON.parse(fs.readFileSync(path.join(jux, "notizbuch.json"), "utf8"));
ok(Array.isArray(jc.dateien) && jc.dateien.length === 0, "JUX alt: \"dateien\": [] (vorher ohne)");
ok(lib.get("DOC-JUX").folder === "JUX LaTeX" && lib.get("DOC-JUX").folderSet > 950, "JUX: Dokument verschoben");
ok(H.findDoc("DOC-JUX")?.project.dir === jd, "JUX: findDoc im neuen Ordner");

// ---------- 6. Fehler beim Sichern der Striche: zurückgenommen ----------
r = await run(["Fehler", "Fehler LaTeX", "--los", "--ruhe", "1", "--warten", "3"]);
ok(r.code === 1 && /Zurückgenommen/.test(r.out), "Fehler am Server: zurückgenommen", r.out);
ok(JSON.stringify(JSON.parse(fs.readFileSync(path.join(err, "notizbuch.json"), "utf8"))) === JSON.stringify(errCfg), "Fehler: alte notizbuch.json wie vorher");
ok(fs.existsSync(path.join(err, ".notizbuch", "doc", "zustand.json")), "Fehler: alter Zustand bleibt");
ok(!fs.existsSync(path.join(local, "Fehler LaTeX", ".notizbuch", "doc")) && !fs.existsSync(path.join(local, "Fehler LaTeX", "notizbuch.json")),
  "Fehler: kein Zustand und keine notizbuch.json im neuen Ordner");
ok(lib.get("DOC-ERR").folder === "Fehler" && !puts.some((x) => x.id === "DOC-ERR"), "Fehler: nichts verschoben");
ok(!fs.existsSync(path.join(icloud, "Claude icloud", "Notizbuch", "Fehler LaTeX")), "Fehler: kein Ordner in iCloud");
ok(/Umzug Fehler → Fehler LaTeX abgebrochen/.test(fs.readFileSync(path.join(helfer, "helfer.log"), "utf8")), "Fehler: steht im Protokoll");

// ---------- 7. Noch einmal: geht nicht ----------
r = await run(["SKR", "SKR LaTeX", "--los"]);
ok(r.code === 1, "zweiter Umzug desselben Ordners: Abbruch", r.out);

server.close();
fs.rmSync(root, { recursive: true, force: true });
console.log(`latex-umzug: ${pass} ok, ${failed} Fehler`);
process.exit(failed ? 1 : 0);

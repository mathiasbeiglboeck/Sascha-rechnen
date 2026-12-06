// Test für die Ansicht „a4“ (stapel.mjs) und iCloud-Projekte (latex.mjs): A4-PDF ohne Ränder gestapelt, Striche wandern
// mit, Links bleiben; Ordnerabgleich mit iCloud, Anlegen von Projekten und neuen .tex. Braucht latexmk und pdflatex.
// node test/latex-a4-test.mjs [texbin]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";
import * as S from "../stapel.mjs";

let pass = 0, failed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) pass++;
  else { failed++; console.log("FEHLER:", name, extra); }
};

// ---------- reine Teile ----------
{
  ok(L.texFileName("Martingale notes") === "Martingale notes.tex", "Dateiname mit Leerzeichen");
  ok(L.texFileName("a/b: c.tex") === "a-b- c.tex", "Sonderzeichen ersetzt", L.texFileName("a/b: c.tex"));
  ok(L.texFileName("  ") === null && L.texFileName("..") === null, "leerer Name");
  ok(L.folderFileName("Optimal Transport/2026") === "Optimal Transport-2026", "Ordnername");
  ok(/\\title\{Martingale notes\}/.test(L.texTemplate("Martingale notes")) && /\\documentclass/.test(L.texTemplate("x")), "Vorlage");
  ok(L.standText(new Date(2026, 11, 5, 22, 10).getTime(), new Date(2026, 11, 5, 22, 9).getTime(), true) ===
    "Built 5 Dec 22:10 · source saved 22:09", "graue Zeile ohne LaTeX");
  const geo = S.parseGeo("845.04694 116.48 650 30 14\nkaputt\n");
  ok(geo.length === 1 && geo[0].text === 650, "Satzspiegel lesen");
  const crops = S.cropsFrom(geo, [
    { page: 1, v: 100, top: 93, bottom: 102, n: 10 }, // Kopfzeile (Grundlinie bei 116.48 − 14 pt)
    { page: 1, v: 140, top: 130, bottom: 143, n: 30 },
    { page: 1, v: 799, top: 790, bottom: 802, n: 30 }, // \enlargethispage: eine Zeile unter dem Satzspiegel
    { page: 1, v: 795.5, top: 789, bottom: 797, n: 2 }, // Fußzeile? nein: zu nah am Text (bleibt)
  ], [841.89]);
  ok(crops[0].top > 100 && crops[0].top < 116 && crops[0].bottom >= 804, "Streifen: ohne Kopfzeile, mit der Zeile darunter", JSON.stringify(crops));
}

// SyncTeX: Dateien, die erst nach der ersten Seite aufgehen (\input mitten im Dokument), stehen mitten im Inhalt
{
  const text = ["SyncTeX Version:1", "Input:1:/p/./main.tex", "Output:pdf", "Magnification:1000", "Unit:1", "X Offset:0",
    "Y Offset:0", "Content:", "!100", "{1", "[1,10:0,0:100,200,0", "(1,11:10,20:50,10,2", "x1,11:10,20", ")", "]", "}1",
    "Input:2:/p/./sections/two.tex", "{2", "[1,30:0,0:100,200,0", "(2,3:10,40:50,10,2", "x2,3:10,40", ")", "]", "}2",
    "Postamble:", ""].join("\n");
  const sync = L.parseSynctex(text);
  ok(sync.inputs.get(2) === "/p/./sections/two.tex" && sync.rows.some((r) => r.page === 2 && r.tag === 2 && r.line === 3),
    "SyncTeX: Datei, die mitten im Inhalt aufgeht", JSON.stringify([[...sync.inputs], sync.rows]));
}
// SyncTeX: linker Rand und Breite jeder Zeile (Annotate setzt Anmerkungen daneben in den Rand): 1 in = 4736286 sp = 72 bp
{
  const text = ["SyncTeX Version:1", "Input:1:/p/./main.tex", "Output:pdf", "Magnification:1000", "Unit:1", "X Offset:0",
    "Y Offset:0", "Content:", "!100", "{1", "[1,10:0,0:100,200,0", "(1,11:4736286,6553600:22609920,655360,0",
    "x1,11:4736286,6553600", ")", "]", "}1", "Postamble:", ""].join("\n");
  const r = L.parseSynctex(text).rows[0];
  ok(r && Math.abs(r.x - 72) < 0.01 && Math.abs(r.w - 343.71) < 0.01, "SyncTeX: linker Rand und Breite der Zeile", JSON.stringify(r));
}

// ---------- mit LaTeX ----------
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: nur die reinen Teile getestet`);
} else {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-a4-")));
  // Am Mac lägen sonst echte Ordner im Weg: das Schreib-Budget des Helfers (BETTERNOTES_HELFER_HOME), die iCloud-Projekte
  // (~/Documents/ClaudeCode/Notizbuch) und iCloud Drive (RC-Runde 6.12.)
  process.env.BETTERNOTES_HELFER_HOME = path.join(root, "helfer");
  fs.mkdirSync(process.env.BETTERNOTES_HELFER_HOME, { recursive: true });
  const icloud = path.join(root, "iCloud Drive");
  const local = path.join(root, "ClaudeCode", "Notizbuch");
  fs.mkdirSync(icloud, { recursive: true });
  fs.mkdirSync(path.join(root, "ClaudeCode"), { recursive: true });

  // Server im Speicher
  const lib = new Map(), pdfs = new Map(), strokes = new Map(), asks = new Map();
  let seq = 0;
  const api = async (method, p, { json } = {}) => {
    let m;
    if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
    if (method === "GET" && (m = /^\/api\/doc\/([^/]+)\/asks$/.exec(p))) {
      return { data: { v: 1, asks: [...asks.values()].filter((a) => a.doc === m[1]) } };
    }
    if (method === "PATCH" && (m = /^\/api\/doc\/([^/]+)\/asks$/.exec(p))) {
      // Wie der Server (moveAsks): nur Fragen dieses Dokuments, nie zurück zu einem älteren Seitenstand
      for (const [id, anchor] of Object.entries(json.anchors || {})) {
        const a = asks.get(id);
        if (a && a.doc === m[1] && a.pv <= json.pv) Object.assign(a, { anchor, pv: json.pv });
      }
      return { data: {} };
    }
    if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
    if (method === "GET" && (m = /^\/api\/doc\/([^/]+)\/strokes/.exec(p))) {
      const changes = [...strokes.entries()].filter(([, v]) => v.doc === m[1]).map(([id, v]) => ({ id, seq: v.seq, data: v.data }));
      return { data: { top: seq, last: seq, more: false, changes } };
    }
    if (method === "POST" && (m = /^\/api\/doc\/([^/]+)\/sync$/.exec(p))) {
      for (const a of json.add) strokes.set(a.id, { doc: m[1], data: a.data, seq: ++seq });
      for (const id of json.remove) strokes.delete(id);
      return { data: {} };
    }
    throw new Error("unbekannt " + method + " " + p);
  };
  const upload = async (p, bytes) => { pdfs.set(p, bytes); };
  const logs = [];
  let clock = Date.now();
  const H = L.create({ api, upload, log: (...a) => logs.push(a.join(" ")), now: () => clock,
    getConfig: () => ({ latex: { wurzeln: [path.join(root, "ClaudeCode")], texbin, icloud, icloudProjekte: local } }) });

  // Anlegen wie aus der App
  const made = H.createProject("Optimal Transport");
  const remote = path.join(icloud, "Claude icloud", "Notizbuch", "Optimal Transport");
  const proj = path.join(local, "Optimal Transport");
  ok(made.ok && made.neu && fs.existsSync(remote) && fs.existsSync(path.join(proj, "notizbuch.json")), "iCloud-Projekt angelegt",
    JSON.stringify(made) + logs.join("\n"));
  const cfgJSON = JSON.parse(fs.readFileSync(path.join(proj, "notizbuch.json"), "utf8"));
  ok(cfgJSON.ordner === "Optimal Transport" && cfgJSON.ansicht === "a4" && cfgJSON.icloudOrdner === "Claude icloud/Notizbuch/Optimal Transport",
    "notizbuch.json", JSON.stringify(cfgJSON));
  ok(H.createProject("Optimal Transport").ok && !H.createProject("Optimal Transport").neu, "zweimal anlegen: nichts Neues");
  let project = L.findProjects(H.cfg().roots).find((p) => p.dir === proj);
  ok(project && project.folder === "Optimal Transport", "Projekt gefunden", JSON.stringify(H.cfg().roots));

  // Neue .tex aus der Vorlage, dann der Abgleich: CLAUDE.md und .tex gehen nach iCloud
  const nt = H.newTex(project, "Martingale notes");
  ok(nt.ok && nt.file === "Martingale notes.tex" && !H.newTex(project, "Martingale notes").ok, "neue .tex", JSON.stringify(nt));
  ok(H.folderSync(project) === 2 && fs.existsSync(path.join(remote, "Martingale notes.tex")) && fs.existsSync(path.join(remote, "CLAUDE.md")),
    "nach iCloud kopiert", logs.slice(-3).join("\n"));
  ok(H.folderSync(project) === 0, "zweiter Abgleich: nichts");

  // Ein längeres Dokument in iCloud (wie am Air geschrieben): kommt her
  const words = "martingale coupling transport measure optimal convex stopping time filtration process value".split(" ");
  const par = (k, n = 70) => Array.from({ length: n }, (_, i) => words[(i * 7 + k) % words.length]).join(" ") + ".";
  const doc = (extra) => [
    "\\documentclass[11pt]{amsart}", "\\usepackage[a4paper]{geometry}", "\\usepackage{hyperref}",
    "\\title{Stacking}", "\\begin{document}", "\\maketitle",
    "\\section{Intro}\\label{intro}", par(1), "", ...extra, par(2), "", par(3), "", par(4), "", par(5), "",
    "\\section{Goal}", "See Section~\\ref{intro}.", "", par(6), "", par(7), "", par(8), "",
    "ZIELZEILE " + par(9), "", par(10), "", par(11), "", par(12), "", "\\end{document}", ""].join("\n");
  fs.writeFileSync(path.join(remote, "paper.tex"), doc([]));
  fs.mkdirSync(path.join(remote, "figures"));
  fs.writeFileSync(path.join(remote, "figures", "data.csv"), "1,2\n");
  fs.writeFileSync(path.join(remote, "paper.aux"), "junk");
  ok(H.folderSync(project) === 2 && fs.existsSync(path.join(proj, "paper.tex")) && fs.existsSync(path.join(proj, "figures", "data.csv")) &&
    !fs.existsSync(path.join(proj, "paper.aux")), "aus iCloud geholt (ohne Hilfsdateien)", logs.slice(-3).join("\n"));
  ok(JSON.stringify(L.mainFiles(project)) === JSON.stringify(["Martingale notes.tex", "paper.tex"]), "alle .tex mit \\documentclass",
    JSON.stringify(L.mainFiles(project)));

  // Setzen: gestapelt
  let r = await H.build(project, "paper.tex", "Test");
  ok(r.ok && r.doc, "gesetzt", JSON.stringify(r) + logs.slice(-5).join("\n"));
  const z = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "zustand.json"), "utf8"));
  const a4 = new S.PDFReader(fs.readFileSync(path.join(proj, "paper.pdf")));
  const a4n = a4.pages().length;
  ok(a4n >= 2, "A4-PDF mit mehreren Seiten neben der .tex", String(a4n));
  ok(z.pages.length === 1 && z.pages[0].height < a4n * 841.89 - 150 && z.pages[0].height > a4n * 500, "eine hohe Seite, kürzer als alle A4-Seiten",
    JSON.stringify(z.pages) + " " + a4n);
  ok(lib.get(r.doc).folder === "Optimal Transport" && lib.get(r.doc).pageCount === 1 && lib.get(r.doc).title === "paper", "im Ordner",
    JSON.stringify(lib.get(r.doc)));
  ok(fs.existsSync(path.join(proj, ".notizbuch", "paper", "stand", "sync.json")), "Stand als sync.json");
  const out = new S.PDFReader(pdfs.get(`/api/pdf/${r.doc}`));
  const names = out.resolve(out.resolve(out.catalog().get("Names")).get("Dests"));
  const keys = out.resolve(names.get("Names")).filter((x) => x instanceof S.Str).map((x) => x.bytes.toString("latin1"));
  ok(keys.includes("nbTeX") && keys.includes("nbS2") && keys.includes("section.1"), "Sprungmarken", keys.join(" "));
  const annots = out.resolve(out.pages()[0].dict.get("Annots")) || [];
  ok(annots.length >= 1, "Link \\ref bleibt", String(annots.length));
  ok(fs.existsSync(path.join(proj, ".notizbuch", "paper", "stand.txt")), "graue Zeile");

  // Ein Wort neben der Zielzeile
  const rowY = (needle) => {
    const sync = S.syncFromJSON(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "stand", "sync.json"), "utf8"));
    const zz = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "zustand.json"), "utf8"));
    const src = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n");
    const line = src.findIndex((l) => l.startsWith(needle)) + 1;
    const row = sync.rows.find((x) => x.line === line);
    const f = L.pageFrames(zz.pages)[row.page - 1];
    return { y: f.top + row.v * f.scale, a4: row.a4 };
  };
  const before = rowY("ZIELZEILE");
  const wire = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
  const put = (w) => { const id = L.strokeID(w); strokes.set(id, { doc: r.doc, data: JSON.stringify(w), seq: ++seq }); return id; };
  put(wire(700, before.y - 3));
  ok((await H.build(project, "paper.tex", "Test")).unchanged, "ohne Änderung nichts neu");

  // Oben viel Text dazu (in iCloud, wie am Air): die Zielzeile rutscht auf eine spätere A4-Seite, das Wort wandert mit
  clock += 60000;
  fs.writeFileSync(path.join(remote, "paper.tex"), doc(["NEU " + par(13, 140), "", "NEU2 " + par(14, 140), "", "NEU3 " + par(15, 140), ""]));
  ok(H.folderSync(project) >= 1 && /NEU3/.test(fs.readFileSync(path.join(proj, "paper.tex"), "utf8")), "Änderung aus iCloud geholt");
  r = await H.build(project, "paper.tex", "Test");
  const after = rowY("ZIELZEILE");
  ok(r.ok && r.moved === 1, "Wort verschoben", JSON.stringify(r) + logs.slice(-3).join("\n"));
  const ys = [...strokes.values()].map((v) => JSON.parse(v.data)).map((w) => w.p[0][1]);
  ok(ys.some((y) => Math.abs(y - (after.y - 3)) < 0.6), "Wort sitzt wieder neben der Zielzeile", `${JSON.stringify(before)} → ${JSON.stringify(after)}: ${ys}`);
  ok(after.a4 > before.a4, "auf einer späteren A4-Seite", `${before.a4} → ${after.a4}`);
  const spot = H.sourceSpot(project, "paper.tex", { page: 0, x: 690, y: after.y - L.PAGE_GAP - 6, w: 40, h: 10 });
  const zline = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n").findIndex((l) => l.startsWith("ZIELZEILE")) + 1;
  ok(spot && spot.file === "paper.tex" && spot.from <= zline && spot.to >= zline, "Stelle → Quellzeile", JSON.stringify(spot) + " " + zline);

  // Das A4-PDF geht nach iCloud (nur in diese Richtung)
  H.folderSync(project);
  ok(fs.existsSync(path.join(remote, "paper.pdf")), "A4-PDF in iCloud");
  fs.writeFileSync(path.join(remote, "paper.pdf"), "am Air gesetzt");
  H.folderSync(project);
  ok(fs.readFileSync(path.join(proj, "paper.pdf"), "utf8").startsWith("%PDF") &&
    fs.readFileSync(path.join(remote, "paper.pdf"), "utf8").startsWith("%PDF"), "A4-PDF von hier gilt");

  // Beide Seiten geändert: iCloud gilt, die Fassung von hier unter Conflicts/
  fs.writeFileSync(path.join(proj, "CLAUDE.md"), "hier geändert\n");
  fs.writeFileSync(path.join(remote, "CLAUDE.md"), "in iCloud geändert\n");
  H.folderSync(project);
  const conflicts = fs.existsSync(path.join(remote, "Conflicts")) ? fs.readdirSync(path.join(remote, "Conflicts")) : [];
  ok(fs.readFileSync(path.join(proj, "CLAUDE.md"), "utf8") === "in iCloud geändert\n" && conflicts.length === 1 &&
    fs.readFileSync(path.join(remote, "Conflicts", conflicts[0]), "utf8") === "hier geändert\n", "Konflikt: iCloud gilt", conflicts.join(","));
  H.folderSync(project); // Conflicts/ kommt auch hierher

  // Löschen in iCloud: hier auch, aufgehoben
  fs.rmSync(path.join(remote, "figures", "data.csv"));
  H.folderSync(project);
  ok(!fs.existsSync(path.join(proj, "figures", "data.csv")) && fs.existsSync(path.join(proj, ".notizbuch", "icloud-geloescht")),
    "in iCloud gelöscht → hier aufgehoben und weg");
  // Hier gelöscht: in iCloud auch
  fs.rmSync(path.join(proj, "Martingale notes.tex"));
  H.folderSync(project);
  ok(!fs.existsSync(path.join(remote, "Martingale notes.tex")), "hier gelöscht → in iCloud weg");

  // Ein Ordner, am Air in iCloud angelegt, wird ein Projekt
  fs.mkdirSync(path.join(icloud, "Claude icloud", "Notizbuch", "Air Ordner"));
  fs.writeFileSync(path.join(icloud, "Claude icloud", "Notizbuch", "Air Ordner", "note.tex"), "\\documentclass{article}\\begin{document}Hi\\end{document}\n");
  clock += 60000;
  await H.tick();
  const air = L.findProjects(H.cfg().roots).find((p) => p.folder === "Air Ordner");
  ok(air && fs.existsSync(path.join(air.dir, "note.tex")), "Ordner aus iCloud übernommen", logs.slice(-6).join("\n"));

  // Ein bestehendes Projekt mit langer Seite wird A4 (Standard seit 6.12.): Striche wandern mit, vorher gesichert
  {
    const altDir = path.join(root, "ClaudeCode", "Alt");
    fs.mkdirSync(altDir, { recursive: true });
    const setView = (extra) => fs.writeFileSync(path.join(altDir, "notizbuch.json"), JSON.stringify({ ordner: "Alt", ...extra }));
    ok(L.viewOf({}) === "a4" && L.viewOf({ ansicht: "lang" }) === "lang" && L.viewOf({ ansicht: "a4" }) === "a4", "A4 ist Standard");
    setView({ ansicht: "lang" });
    fs.writeFileSync(path.join(altDir, "alt.tex"), [
      "\\documentclass[11pt]{amsart}", "\\usepackage[a4paper]{geometry}", "\\begin{document}",
      "ZEILEA " + par(1, 120), "", par(2, 120), "", par(3, 120), "",
      "\\begin{figure}[t]\\centering\\rule{5cm}{4cm}\\caption{A figure that floats on A4}\\end{figure}", "",
      par(4, 120), "", par(5, 120), "", "ZEILEB " + par(6, 120), "", par(7, 120), "", par(8, 120), "", par(9, 120), "",
      "ZEILEC " + par(10, 120), "", "\\end{document}", ""].join("\n"));
    const altProject = () => L.findProjects(H.cfg().roots).find((p) => p.dir === altDir);
    const zdir = path.join(altDir, ".notizbuch", "alt");
    const zustandAlt = () => JSON.parse(fs.readFileSync(path.join(zdir, "zustand.json"), "utf8"));
    // Wo eine Quellzeile gerade im Notizbuch steht (erste gesetzte Zeile, Koordinaten der App), aus dem Stand
    const where = (needle) => {
      const json = path.join(zdir, "stand", "sync.json");
      const sync = fs.existsSync(json) ? S.syncFromJSON(fs.readFileSync(json, "utf8")) : L.readSynctex(path.join(zdir, "stand", "synctex.gz"));
      const line = fs.readFileSync(path.join(altDir, "alt.tex"), "utf8").split("\n").findIndex((l) => l.includes(needle)) + 1;
      const rows = sync.rows.filter((x) => x.line === line && x.n > 0);
      const frames = L.pageFrames(zustandAlt().pages);
      const ys = rows.map((x) => { const f = frames[x.page - 1]; return { y: f.top + x.v * f.scale, y0: f.top + x.top * f.scale, y1: f.top + x.bottom * f.scale }; });
      return { y: ys[0].y, y0: Math.min(...ys.map((v) => v.y0)), y1: Math.max(...ys.map((v) => v.y1)) };
    };
    let ra = await H.build(altProject(), "alt.tex", "Test");
    ok(ra.ok && zustandAlt().ansicht === "lang" && fs.existsSync(path.join(zdir, "stand", "synctex.gz")), "lange Seite wie bisher",
      JSON.stringify(ra) + logs.slice(-3).join("\n"));
    const marks = { ZEILEA: where("ZEILEA"), ZEILEB: where("ZEILEB"), ZEILEC: where("ZEILEC"), figure: where("A figure that floats") };
    const wireAt = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
    const mine = new Map(); // x des Strichs → Stelle
    let x = 700;
    for (const [name, m] of Object.entries(marks)) {
      const w = wireAt(x, name === "figure" ? (m.y0 + m.y1) / 2 : m.y - 3);
      strokes.set(L.strokeID(w), { doc: ra.doc, data: JSON.stringify(w), seq: ++seq });
      mine.set(x, name);
      x += 10;
    }
    const docStrokes = () => [...strokes.values()].filter((v) => v.doc === ra.doc).map((v) => JSON.parse(v.data));
    // Eine Sprechblase (Frage) an ZEILEC: Stelle auf ihrer Seite, 10 Punkte über der Grundlinie
    const askAt = (m, pages) => {
      const frames = L.pageFrames(pages);
      let page = 0;
      frames.forEach((f, i) => { if (f.top <= m.y - 10) page = i; });
      return { page, x: 650, y: m.y - 10 - frames[page].top, w: 40, h: 12 };
    };
    asks.set("ASK-C", { id: "ASK-C", doc: ra.doc, status: "answered", anchor: askAt(marks.ZEILEC, zustandAlt().pages),
      pv: zustandAlt().version });
    // Eine Frage mit Notizen bleibt bei ihren Notizen (deren Lage kann der Helfer nicht ändern)
    const notesAnchor = askAt(marks.ZEILEC, zustandAlt().pages);
    asks.set("ASK-N", { id: "ASK-N", doc: ra.doc, status: "answered", mode: "write", anchor: { ...notesAnchor },
      pv: zustandAlt().version, notes: [{ page: notesAnchor.page, x: 0.8, y: 0.5, w: 0.15, text: "Notiz" }] });
    const askY = () => { const a = asks.get("ASK-C"); return L.pageFrames(zustandAlt().pages)[a.anchor.page].top + a.anchor.y; };

    // Ohne „ansicht“: A4
    clock += 60000;
    setView({});
    const rb = await H.build(altProject(), "alt.tex", "Start");
    ok(rb.ok && !rb.unchanged && rb.doc === ra.doc && rb.moved === 4, "umgestellt, alle vier Striche gerückt",
      JSON.stringify(rb) + logs.slice(-3).join("\n"));
    const z2 = zustandAlt();
    ok(z2.ansicht === "a4" && fs.existsSync(path.join(zdir, "stand", "sync.json")) && !fs.existsSync(path.join(zdir, "stand", "synctex.gz")),
      "jetzt A4 gestapelt", JSON.stringify(z2.pages));
    const saved = fs.existsSync(path.join(zdir, "vor-ansicht")) ? fs.readdirSync(path.join(zdir, "vor-ansicht")) : [];
    const savedList = saved.length ? JSON.parse(fs.readFileSync(path.join(zdir, "vor-ansicht", saved[0]), "utf8")) : [];
    ok(saved.length === 1 && saved[0].endsWith("-lang.json") && savedList.length === 4 && savedList.every((it) => it.id && JSON.parse(it.data).p),
      "vorher alle Striche gesichert", saved.join(","));
    ok(logs.some((l) => /alt\.tex: Ansicht lange Seite → A4, 4 Striche vorher gesichert/.test(l)), "im Protokoll", logs.slice(-4).join("\n"));
    const check = (label) => {
      const after = Object.fromEntries(Object.keys(marks).map((k) => [k, where(k === "figure" ? "A figure that floats" : k)]));
      const bad = [];
      for (const w of docStrokes()) {
        const name = mine.get(w.p[0][0]);
        const m = after[name], y = w.p[0][1];
        const fine = name === "figure" ? y >= m.y0 - 2 && y <= m.y1 + 2 : Math.abs(y - (m.y - 3)) < 0.6;
        if (!fine) bad.push({ name, y, want: m });
      }
      ok(docStrokes().length === 4 && !bad.length, `${label}: jeder Strich neben seiner Zeile`, JSON.stringify(bad));
      return after;
    };
    const afterA4 = check("A4");
    ok(afterA4.ZEILEC.y !== marks.ZEILEC.y, "auf A4 steht das Ende woanders", `${marks.ZEILEC.y} → ${afterA4.ZEILEC.y}`);
    ok(Math.abs(askY() - (afterA4.ZEILEC.y - 10)) < 0.6 && rb.asksMoved === 1 && asks.get("ASK-C").pv === zustandAlt().version,
      "Sprechblase rückt mit ihrer Zeile", JSON.stringify({ ask: asks.get("ASK-C"), want: afterA4.ZEILEC.y - 10, got: askY(), rb }));
    ok(JSON.stringify(asks.get("ASK-N").anchor) === JSON.stringify(notesAnchor), "Frage mit Notizen bleibt stehen",
      JSON.stringify(asks.get("ASK-N")));
    ok((await H.build(altProject(), "alt.tex", "Start")).unchanged, "zweiter Start: nichts neu");

    // Zurück zur langen Seite (notizbuch.json "ansicht": "lang"): ebenso
    clock += 60000;
    setView({ ansicht: "lang" });
    const rc = await H.build(altProject(), "alt.tex", "Start");
    ok(rc.ok && rc.moved === 4 && zustandAlt().ansicht === "lang", "zurück zur langen Seite", JSON.stringify(rc));
    ok(fs.readdirSync(path.join(zdir, "vor-ansicht")).some((f) => f.endsWith("-a4.json")), "auch dann gesichert");
    const backLang = check("wieder lang");
    ok(Math.abs(askY() - (backLang.ZEILEC.y - 10)) < 0.6, "Sprechblase auch zurück an ihrer Zeile",
      JSON.stringify({ want: backLang.ZEILEC.y - 10, got: askY() }));
  }

  // Ein PDF, das sich nicht lesen lässt: das A4-PDF kommt so ins Notizbuch (Stapeln geht nicht)
  {
    let threw = false;
    try { S.stack(Buffer.from("%PDF-1.5\nkaputt")); } catch { threw = true; }
    ok(threw, "kaputtes PDF: Fehler statt Unsinn");
  }
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

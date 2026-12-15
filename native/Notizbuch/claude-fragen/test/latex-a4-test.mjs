// Test für die Ansicht „a4“ (stapel.mjs) und iCloud-Projekte (latex.mjs): A4-PDF ohne Ränder gestapelt, Striche wandern
// mit, Links bleiben; Ordnerabgleich mit iCloud, Anlegen von Projekten und neuen .tex. Braucht latexmk und pdflatex.
// node test/latex-a4-test.mjs [texbin]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  // Lücken: offene Aufträge (wie /api/luecken/offen) und was der Helfer meldet (PUT /api/luecken/<doc>)
  const gapOps = [], gapReports = [];
  let seq = 0;
  // Konten (GET /api/konten): null wie ein älterer Server ohne Konten
  let kontenList = null;
  const api = async (method, p, { json } = {}) => {
    let m;
    if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
    if (method === "GET" && p === "/api/konten" && kontenList) return { data: { konten: kontenList } };
    if (method === "GET" && p === "/api/luecken/offen") return { data: { ops: gapOps.filter((o) => !o.fertig) } };
    if (method === "PUT" && (m = /^\/api\/luecken\/(.+)$/.exec(p))) {
      gapReports.push({ doc: m[1], ...json });
      for (const id of json.erledigt || []) { const o = gapOps.find((x) => x.id === id); if (o) o.fertig = "erledigt"; }
      for (const f of json.fehler || []) { const o = gapOps.find((x) => x.id === f.id); if (o) Object.assign(o, { fertig: "fehler", note: f.note }); }
      return { data: {} };
    }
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
  // Seit 10.12. jede A4-Seite eine eigene Seite (Mathias: „ganz normale Länge“), ohne oberen und unteren Rand kürzer als
  // A4; die letzte trägt dazu den Raum am Ende
  ok(z.pages.length === a4n && z.stapel === "seiten" &&
    z.pages.slice(0, -1).every((p) => p.height < 841.89 - 100 && p.height > 500) &&
    z.pages[a4n - 1].height > L.END_SPACE && z.pages[a4n - 1].height < 841.89 - 100 + L.END_SPACE,
    "je A4-Seite eine Seite, kürzer als A4", JSON.stringify(z.pages) + " " + a4n);
  ok(lib.get(r.doc).folder === "Optimal Transport" && lib.get(r.doc).pageCount === a4n && lib.get(r.doc).title === "paper", "im Ordner",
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
  // Stelle der App (Seite ab 0, y auf ihr) zu einer Höhe im ganzen Dokument (Koordinaten wie die Striche)
  const at = (yAll) => {
    const frames = L.pageFrames(JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "zustand.json"), "utf8")).pages);
    let page = 0;
    frames.forEach((f, i) => { if (f.top <= yAll) page = i; });
    return { page, y: yAll - frames[page].top };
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
  const spotAt = at(after.y - 6);
  const spot = H.sourceSpot(project, "paper.tex", { page: spotAt.page, x: 690, y: spotAt.y, w: 40, h: 10 });
  const zline = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n").findIndex((l) => l.startsWith("ZIELZEILE")) + 1;
  ok(spot && spot.file === "paper.tex" && spot.from <= zline && spot.to >= zline, "Stelle → Quellzeile", JSON.stringify(spot) + " " + zline);

  // ---------- Lücken (6.12.) ----------
  {
    const zf = () => JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "zustand.json"), "utf8"));
    const frameOf = (page) => L.pageFrames(zf().pages)[page];
    const lastPub = () => gapReports.filter((g) => Array.isArray(g.gaps)).pop();
    const ys2 = () => [...strokes.entries()].filter(([, v]) => v.doc === r.doc).map(([id, v]) => ({ id, y: JSON.parse(v.data).p[0][1] }));
    // Raum am Ende: unter der letzten Zeile mindestens END_SPACE (in Punkten der App)
    {
      const sync = S.syncFromJSON(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "stand", "sync.json"), "utf8"));
      const zz = zf(), lastRow = sync.rows[sync.rows.length - 1], pg = zz.pages[lastRow.page - 1];
      ok(pg.height - lastRow.bottom >= L.END_SPACE, "Raum am Ende", `${pg.height} - ${lastRow.bottom}`);
    }
    // Ein Strich zwei Absätze unter der Zielzeile: rückt mit der Lücke
    const target = rowY("ZIELZEILE");
    const below = rowY(par(11).slice(0, 30));
    put(wire(700, below.y - 3));
    const yBelow = below.y - 3;
    // Linie nach unten knapp unter der ersten Zeile der Zielzeile, 150 lang
    const z0 = zf(), tAt = at(target.y);
    gapOps.push({ id: "op1", doc: r.doc, op: "open", page: tAt.page, y: tAt.y + 4, h: 150, pv: z0.version });
    clock += 60000;
    await H.lueckenTick();
    const pub1 = lastPub();
    const g1 = pub1?.gaps?.find((g) => g.id === "op1");
    ok(gapOps[0].fertig === "erledigt" && g1 && Math.abs(g1.h - 150) < 0.6, "Lücke geöffnet und gemeldet", JSON.stringify({ op: gapOps[0], pub1 }) + logs.slice(-4).join("\n"));
    ok(g1 && g1.page === tAt.page && g1.y > tAt.y && g1.y < tAt.y + 30, "Lücke direkt unter der Zeile", JSON.stringify({ g1, tAt }));
    ok(ys2().some((s) => Math.abs(s.y - (yBelow + 150)) < 0.8), "Strich darunter um die Lücke gerückt", JSON.stringify({ yBelow, ys: ys2() }));
    ok(Math.abs(rowY(par(11).slice(0, 30)).y - (below.y + 150)) < 0.8, "Zeilen darunter um die Lücke gerückt");
    ok(JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "luecken.json"), "utf8")).gaps[0]?.line === zline, "Lücke hängt an der Zielzeile");
    // Verkleinern auf 80
    gapOps.push({ id: "op2", doc: r.doc, op: "resize", gap: "op1", h: 80 });
    clock += 60000;
    await H.lueckenTick();
    const g2 = lastPub()?.gaps?.find((g) => g.id === "op1");
    ok(gapOps[1].fertig === "erledigt" && g2 && Math.abs(g2.h - 80) < 0.6, "Lücke verkleinert", JSON.stringify(g2));
    ok(ys2().some((s) => Math.abs(s.y - (yBelow + 80)) < 0.8), "Strich rückt hinauf", JSON.stringify(ys2()));
    // Tinte in der Lücke: schließen geht nicht, verkleinern nur bis unter die Tinte
    const gTop = frameOf(g2.page).top + g2.y;
    const inkId = put(wire(200, gTop + 40));
    gapOps.push({ id: "op3", doc: r.doc, op: "close", gap: "op1" });
    gapOps.push({ id: "op4", doc: r.doc, op: "resize", gap: "op1", h: 10 });
    clock += 60000;
    await H.lueckenTick();
    const g4 = lastPub()?.gaps?.find((g) => g.id === "op1");
    ok(gapOps[2].fertig === "fehler" && /writing/.test(gapOps[2].note || ""), "mit Tinte: nicht schließen", JSON.stringify(gapOps[2]));
    ok(gapOps[3].fertig === "erledigt" && g4 && g4.h >= 40 && g4.h < 60, "verkleinern: nie unter die Tinte", JSON.stringify(g4));
    // Neu setzen nach einer Änderung weiter oben: die Lücke bleibt an ihrer Zeile
    clock += 60000;
    const src = fs.readFileSync(path.join(proj, "paper.tex"), "utf8");
    fs.writeFileSync(path.join(proj, "paper.tex"), src.replace("\\section{Goal}", "OBEN " + par(16, 60) + "\n\n\\section{Goal}"));
    r = await H.build(project, "paper.tex", "Test");
    const zl2 = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n").findIndex((l) => l.startsWith("ZIELZEILE")) + 1;
    const g5 = lastPub()?.gaps?.find((g) => g.id === "op1");
    const t2 = rowY("ZIELZEILE"), t2At = at(t2.y);
    ok(r.ok && JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "paper", "luecken.json"), "utf8")).gaps[0]?.line === zl2,
      "Lücke folgt ihrer Zeile in der Quelle", zl2);
    ok(g5 && g5.page === t2At.page && g5.y > t2At.y && g5.y < t2At.y + 30, "… und liegt wieder direkt darunter", JSON.stringify({ g5, t2At }));
    // Typeset (wie latexClaudeHeld): Lücke weg, Text in die Quelle, Handschrift darin gelöscht
    const lage = H.luecke(project, "paper.tex", "op1");
    ok(lage && lage.rect && lage.gap.line === zl2, "Lage der Lücke für Typeset", JSON.stringify(lage));
    ok(H.lueckeEntfernen(project, "paper.tex", "op1"), "Lücke entfernt");
    clock += 60000;
    const src2 = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n");
    src2.splice(zl2, 0, "", "GESETZT aus der Handschrift.", "");
    fs.writeFileSync(path.join(proj, "paper.tex"), src2.join("\n"));
    r = await H.build(project, "paper.tex", "Typeset", { erase: lage.rect });
    ok(r.ok && r.erased >= 1 && !strokes.has(inkId), "Handschrift der Lücke gelöscht", JSON.stringify(r));
    ok((lastPub()?.gaps || []).length === 0, "keine Lücke mehr gemeldet", JSON.stringify(lastPub()));
  }

  // ---------- Lücken während eines Auftrags (15.12.) ----------
  // Arbeitet Claude an einer Frage oder einem Edit, hält der Auftrag das Projekt (latexClaude). Eine Lücke, die Walter
  // dann aufzieht, stapelt der Helfer ohne LaTeX neu (restackA4): Der Platz ist gleich da. Was Claude an den Quellen
  // ändert, setzt erst der Lauf nach dem Auftrag, und die Lücke bleibt dabei an ihrer Zeile. Hält der Helfer das Projekt
  // fest (Annotate, nach Claudes Lauf), wartet sie
  {
    const zdir = path.join(proj, ".notizbuch", "paper");
    const zf = () => JSON.parse(fs.readFileSync(path.join(zdir, "zustand.json"), "utf8"));
    const lastPub = () => gapReports.filter((g) => Array.isArray(g.gaps)).pop();
    const op = (id) => gapOps.find((o) => o.id === id);
    const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    // lueckenTick, bis der Auftrag umgesetzt ist (ein zurückgestellter Durchgang kann inzwischen von selbst laufen)
    const tickUntil = async (id) => {
      for (let i = 0; i < 200 && !op(id)?.fertig; i++) {
        await H.lueckenTick();
        if (!op(id)?.fertig) await new Promise((res) => setTimeout(res, 50));
      }
    };
    const docId = r.doc;
    const mineY = () => [...strokes.values()].filter((v) => v.doc === docId).map((v) => JSON.parse(v.data))
      .filter((w) => w.p[0][0] === 720).map((w) => w.p[0][1]);
    const z0 = zf();
    ok(typeof z0.a4 === "string" && z0.a4 === sha(path.join(zdir, "a4", "paper.pdf")), "Stand kennt seinen A4-Lauf", String(z0.a4));
    ok(H.docVersion(project, "paper.tex") === z0.version, "Seitenstand des Dokuments", String(H.docVersion(project, "paper.tex")));
    const target = rowY("ZIELZEILE");
    const yBelow = rowY(par(11).slice(0, 30)).y - 3;
    put(wire(720, yBelow));
    // Die Stelle eines Edits, der gerade läuft (weiter unten): Seine Sprechblase rückt mit
    const bAt = at(yBelow);
    asks.set("ASK-E", { id: "ASK-E", doc: docId, status: "claimed", mode: "write", anchor: { page: bAt.page, x: 650, y: bAt.y, w: 20, h: 3 },
      pv: z0.version });
    const askY = () => { const a = asks.get("ASK-E").anchor; return L.pageFrames(zf().pages)[a.page].top + a.y; };
    const a4Before = sha(path.join(zdir, "a4", "paper.pdf"));
    const standBefore = fs.readFileSync(path.join(zdir, "stand", "quellen", "paper.tex"), "utf8");
    const srcBefore = fs.readFileSync(path.join(proj, "paper.tex"), "utf8");

    // Claude arbeitet (latexClaude hält das Projekt) und schreibt oben etwas dazu; Walter zieht unter der Zielzeile Platz auf
    H.hold(project.dir, true);
    fs.writeFileSync(path.join(proj, "paper.tex"), srcBefore.replace("\\section{Goal}", "CLAUDE " + par(17, 120) + "\n\n\\section{Goal}"));
    clock += 60000;
    const tAt = at(target.y);
    gapOps.push({ id: "op5", doc: docId, op: "open", page: tAt.page, y: tAt.y + 4, h: 120, pv: z0.version });
    await tickUntil("op5");
    const g5 = lastPub()?.gaps?.find((g) => g.id === "op5");
    ok(op("op5").fertig === "erledigt" && g5 && Math.abs(g5.h - 120) < 0.6, "während eines Auftrags: Lücke gleich da",
      JSON.stringify({ op: op("op5"), pub: lastPub() }) + logs.slice(-4).join("\n"));
    ok(g5 && g5.page === tAt.page && g5.y > tAt.y && g5.y < tAt.y + 30, "… direkt unter der Zeile", JSON.stringify({ g5, tAt }));
    ok(logs.some((l) => /paper\.tex neu gestapelt, ohne LaTeX .*Lücke während eines Auftrags/.test(l)), "ohne LaTeX gestapelt",
      logs.slice(-4).join("\n"));
    ok(sha(path.join(zdir, "a4", "paper.pdf")) === a4Before, "kein LaTeX-Lauf (A4-Lauf unverändert)");
    ok(fs.readFileSync(path.join(zdir, "stand", "quellen", "paper.tex"), "utf8") === standBefore, "Stand: noch die Quellen von vorher");
    const z5 = zf();
    const gapH = () => JSON.parse(fs.readFileSync(path.join(zdir, "luecken.json"), "utf8")).gaps.find((g) => g.id === "op5")?.h;
    const h5 = gapH();
    ok(z5.hash.split(":")[0] === z0.hash.split(":")[0] && z5.hash !== z0.hash && z5.gesetzt === z0.gesetzt && z5.gestapelt &&
      z5.version > z0.version && z5.a4 === z0.a4, "Zustand: Quellen wie gesetzt, PDF neu", JSON.stringify({ z0, z5 }));
    ok(lib.get(docId).pagesVersion === z5.version, "neuer Seitenstand im Notizbuch", JSON.stringify(lib.get(docId)));
    ok(mineY().some((y) => Math.abs(y - (yBelow + 120)) < 0.8), "Strich darunter um die Lücke gerückt", JSON.stringify({ yBelow, ys: mineY() }));
    ok(Math.abs(askY() - (yBelow + 120)) < 0.8 && asks.get("ASK-E").pv === z5.version, "Sprechblase des Auftrags rückt mit",
      JSON.stringify({ yBelow, ask: asks.get("ASK-E") }));

    // Nach Claudes Lauf hält der Helfer fest (setzen, Auftrag wegräumen): Eine Änderung an der Lücke wartet
    H.hold(project.dir, true, true);
    ok(await H.settle(project, 2000), "nichts mehr in Arbeit");
    gapOps.push({ id: "op6", doc: docId, op: "resize", gap: "op5", h: 60 });
    await H.lueckenTick();
    ok(!op("op6").fertig && h5 > 0 && gapH() === h5, "fest gehalten: Auftrag wartet", JSON.stringify({ op: op("op6"), h5, h: gapH() }));
    ok(H.restackA4(project, "paper.tex", { ...zf(), a4: "0" }) === null, "anderer A4-Lauf: nicht ohne LaTeX");
    // Das Setzen nach dem Auftrag: Claudes Änderung kommt, die Lücke bleibt an ihrer Zeile
    clock += 60000;
    const built = await H.buildProject(project, "Auftrag");
    const mine = built.find((b) => b.file === "paper.tex");
    const zl5 = fs.readFileSync(path.join(proj, "paper.tex"), "utf8").split("\n").findIndex((l) => l.startsWith("ZIELZEILE")) + 1;
    const t5 = rowY("ZIELZEILE"), t5At = at(t5.y), b5 = rowY(par(11).slice(0, 30));
    const g5b = lastPub()?.gaps?.find((g) => g.id === "op5");
    ok(mine?.ok && !mine.unchanged, "nach dem Auftrag gesetzt", JSON.stringify(built));
    ok(/CLAUDE/.test(fs.readFileSync(path.join(zdir, "stand", "quellen", "paper.tex"), "utf8")) && zf().gesetzt !== z0.gesetzt &&
      !zf().gestapelt && zf().a4 === sha(path.join(zdir, "a4", "paper.pdf")), "jetzt mit Claudes Änderung", JSON.stringify(zf()));
    ok(JSON.parse(fs.readFileSync(path.join(zdir, "luecken.json"), "utf8")).gaps.find((g) => g.id === "op5")?.line === zl5,
      "Lücke hängt weiter an der Zielzeile", String(zl5));
    ok(g5b && g5b.page === t5At.page && g5b.y > t5At.y && g5b.y < t5At.y + 30 && Math.abs(g5b.h - 120) < 0.6,
      "… und liegt direkt darunter", JSON.stringify({ g5b, t5At }));
    ok(mineY().some((y) => Math.abs(y - (b5.y - 3)) < 0.8), "Strich wieder neben seiner Zeile", JSON.stringify({ b5, ys: mineY() }));
    ok(Math.abs(askY() - (b5.y - 3)) < 0.8, "Sprechblase auch", JSON.stringify({ b5, ask: asks.get("ASK-E") }));

    // Auftrag fertig: Der wartende Auftrag geht durch (mit LaTeX, wie sonst)
    H.hold(project.dir, false, true);
    H.hold(project.dir, false);
    clock += 60000;
    await tickUntil("op6");
    const g6 = lastPub()?.gaps?.find((g) => g.id === "op5");
    ok(op("op6").fertig === "erledigt" && g6 && Math.abs(g6.h - 60) < 0.6, "danach: wartender Auftrag umgesetzt", JSON.stringify({ op: op("op6"), g6 }));
    ok(mineY().some((y) => Math.abs(y - (b5.y - 63)) < 0.8), "Strich rückt hinauf", JSON.stringify(mineY()));
    // Aufräumen: Lücke zu, Frage weg
    gapOps.push({ id: "op7", doc: docId, op: "close", gap: "op5" });
    clock += 60000;
    await tickUntil("op7");
    ok(op("op7").fertig === "erledigt" && (lastPub()?.gaps || []).length === 0, "Lücke wieder zu", JSON.stringify(op("op7")));
    asks.delete("ASK-E");
  }

  // Gestapeltes PDF mit Lücken, wie es aussieht (RC-Runde 6.12.: das Stück unter einer Lücke lag um seinen Abstand zum
  // Anfang des Streifens zu tief, die Seite darunter war überdeckt): gegen dasselbe PDF ohne Lücken, Zeile für Zeile
  {
    const a4bytes = fs.readFileSync(path.join(proj, "paper.pdf"));
    const crops = (hs) => hs.map((h) => ({ top: 70, bottom: h - 80 }));
    const plain = S.stack(a4bytes, { crops, marks: false });
    const gaps = [{ id: "a", a4: 0, at: 300, h: 100 }, { id: "b", a4: 0, at: 520, h: 60 }, { id: "c", a4: 1, at: 200, h: 40 }];
    const withGaps = S.stack(a4bytes, { crops, marks: false, gaps });
    const A = renderRows(plain.pdf), B = renderRows(withGaps.pdf);
    if (!A || !B) console.log("(Bild des gestapelten PDFs nicht geprüft: weder pdftoppm noch gs)");
    else {
      // 36 dpi: ein Bildpunkt = 2 bp
      const g = withGaps.gaps.filter((x) => x.tall === 1).map((x) => ({ y: x.y / 2, h: x.h / 2 })).sort((p, q) => p.y - q.y);
      ok(g.length === 3, "drei Lücken auf der hohen Seite", JSON.stringify(withGaps.gaps));
      let blankBad = 0, shiftBad = 0, compared = 0;
      for (let yb = 0; yb < B.length; yb++) {
        let shift = 0, inGap = false, near = false;
        for (const x of g) {
          if (Math.abs(yb - x.y) <= 2 || Math.abs(yb - (x.y + x.h)) <= 2) near = true;
          if (yb >= x.y + x.h) shift += x.h;
          else if (yb >= x.y) inGap = true;
        }
        if (near) continue;
        if (inGap) { if (B[yb] > 0) blankBad++; continue; }
        const ya = Math.round(yb - shift);
        if (ya < 0 || ya >= A.length) continue;
        compared++;
        if (Math.abs(A[ya] - B[yb]) > 1) shiftBad++;
      }
      ok(blankBad === 0, "Lücken im Bild leer", String(blankBad));
      ok(compared > 300 && shiftBad <= compared * 0.01, "Inhalt um genau die Lücken verschoben, sonst gleich", `${shiftBad} von ${compared}`);
      ok(Math.abs(B.length - A.length - 100) <= 1, "Seite um die Lücken länger", `${A.length} → ${B.length}`);
    }
  }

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

  // Ein Konto (Walter): sein Ordner in iCloud und am Mac, ohne Meldung „nicht lesbar“; seine Unterordner werden Projekte
  {
    kontenList = [{ id: "haupt", name: "Mathias" }, { id: "walter", name: "Walter Schachermayer", wurzel: "Walter" }];
    const wIcloud = path.join(icloud, "Claude icloud", "Notizbuch", "Walter");
    clock += 61000;
    await H.tick();
    ok(fs.existsSync(wIcloud) && fs.existsSync(path.join(local, "Walter")) && !logs.some((l) => /Walter.*nicht lesbar/.test(l)),
      "Konto: Ordner in iCloud und am Mac, keine Meldung", logs.slice(-6).join("\n"));
    fs.mkdirSync(path.join(wIcloud, "Paper"));
    fs.writeFileSync(path.join(wIcloud, "Paper", "paper.tex"), "\\documentclass{article}\\begin{document}Hi\\end{document}\n");
    clock += 31000;
    await H.tick();
    const wp = L.findProjects(H.cfg().roots).filter((p) => p.folder.startsWith("Walter"));
    ok(wp.length === 1 && wp[0].folder === "Walter/Paper" && wp[0].dir === fs.realpathSync(path.join(local, "Walter", "Paper")) &&
      fs.existsSync(path.join(wp[0].dir, "paper.tex")), "Konto: Unterordner wird Projekt „Walter/Paper“, der Ordner selbst nicht",
      JSON.stringify(wp.map((p) => [p.folder, p.dir])) + logs.slice(-6).join("\n"));
    // Autor neuer .tex (Wunsch 6.12.): wer anlegt; ohne Angabe (älterer Server) wem der Ordner gehört
    const authorOf = (p, f) => (/\\author\{([^}]*)\}/.exec(fs.readFileSync(path.join(p.dir, f), "utf8")) || [])[1];
    const a1 = H.newTex(wp[0], "Draft", "walter"), a2 = H.newTex(wp[0], "Notes", "haupt"), a3 = H.newTex(wp[0], "Old");
    const a4 = H.newTex(project, "Joint", "walter");
    ok(a1.ok && a2.ok && a3.ok && a4.ok && authorOf(wp[0], "Draft.tex") === "Walter Schachermayer" &&
      authorOf(wp[0], "Notes.tex") === 'Mathias Beiglb\\"ock' && authorOf(wp[0], "Old.tex") === "Walter Schachermayer" &&
      authorOf(project, "Joint.tex") === "Walter Schachermayer",
      "Autor: Walter in seinen Papers und in Mathias' Ordner, Mathias in Walters Ordner, ohne Angabe der Besitzer",
      [a1, a2, a3, a4, authorOf(wp[0], "Draft.tex"), authorOf(wp[0], "Notes.tex"), authorOf(wp[0], "Old.tex"), authorOf(project, "Joint.tex")]);
    for (const [p, f] of [[wp[0], "Draft.tex"], [wp[0], "Notes.tex"], [wp[0], "Old.tex"], [project, "Joint.tex"]]) fs.rmSync(path.join(p.dir, f));
    kontenList = null;
  }

  // Eine .tex, die ein PDF einbindet, das nicht im Ordner liegt (RC 15.12.: Walters OT_Lecture_Notes(1).tex mit
  // \includepdf seiner Mitschrift wurde seit 10.12. jede Minute vergeblich gesetzt): einmal versucht, dann erst wieder,
  // wenn sich etwas ändert. Kommt das PDF dazu, setzt der Helfer von selbst neu, obwohl die .tex gleich blieb (latexmk
  // kannte die fehlende Datei nicht und meldete ohne -g nur den alten Fehler)
  {
    const sample = path.join(proj, "paper.pdf");
    ok(fs.existsSync(sample), "A4-PDF als Beispiel-PDF da");
    fs.writeFileSync(path.join(proj, "anhang.tex"), ["\\documentclass{article}", "\\usepackage{pdfpages}", "\\begin{document}",
      "Vorwort.", "", "\\includepdf[pages=-]{scan.pdf}", "\\end{document}", ""].join("\n"));
    const tries = () => logs.filter((l) => l.includes("anhang.tex lässt sich nicht setzen")).length;
    const dd = path.join(proj, ".notizbuch", "anhang");
    for (let i = 0; i < 2; i++) { clock += 61000; await H.tick(); }
    ok(tries() === 1 && /scan\.pdf/.test(fs.existsSync(path.join(dd, "fehler.txt")) ? fs.readFileSync(path.join(dd, "fehler.txt"), "utf8") : ""),
      "fehlendes PDF: versucht, Fehler in fehler.txt", logs.slice(-4).join("\n"));
    for (let i = 0; i < 4; i++) { clock += 61000; await H.tick(); }
    ok(tries() === 1, "nicht jede Minute wieder, solange sich nichts ändert", logs.filter((l) => l.includes("anhang")).join("\n"));
    // Eine andere Datei im Ordner ändert sich (das A4-PDF einer anderen .tex): kein neuer Versuch
    fs.utimesSync(sample, new Date(), new Date(clock));
    for (let i = 0; i < 2; i++) { clock += 61000; await H.tick(); }
    ok(tries() === 1, "das PDF neben einer anderen .tex zählt nicht", logs.filter((l) => l.includes("anhang")).join("\n"));
    fs.copyFileSync(sample, path.join(proj, "scan.pdf"));
    for (let i = 0; i < 3; i++) { clock += 61000; await H.tick(); }
    const za = fs.existsSync(path.join(dd, "zustand.json")) ? JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")) : null;
    ok(tries() === 1 && za && za.doc && lib.has(za.doc) && !fs.existsSync(path.join(dd, "fehler.txt")),
      "PDF dazugelegt: von selbst gesetzt", logs.filter((l) => l.includes("anhang")).join("\n"));
    if (za && za.doc) lib.delete(za.doc);
    for (const f of ["anhang.tex", "anhang.pdf", "scan.pdf"]) fs.rmSync(path.join(proj, f), { force: true });
    H.folderSync(project);
  }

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
    ok(logs.some((l) => /alt\.tex: Ansicht lange Seite → A4, je Seite eine, 4 Striche vorher gesichert/.test(l)), "im Protokoll", logs.slice(-4).join("\n"));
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

  // Hohe Seiten (6.–10.12.) → je A4-Seite eine eigene Seite (Mathias 10.12.: „alle LaTeX-Dokumente sollen ganz normale
  // Länge haben“): Beim ersten Start nach dem Update rücken Striche und Sprechblasen mit, vorher alles gesichert.
  // notizbuch.json "ansicht": "a4-hoch" behält die hohen Seiten
  {
    const hochDir = path.join(root, "ClaudeCode", "Hoch");
    fs.mkdirSync(hochDir, { recursive: true });
    const setView = (extra) => fs.writeFileSync(path.join(hochDir, "notizbuch.json"), JSON.stringify({ ordner: "Hoch", ...extra }));
    ok(L.stackOf({}) === "seiten" && L.stackOf({ ansicht: "a4" }) === "seiten" && L.stackOf({ ansicht: "a4-hoch" }) === "hoch" &&
      L.stackOf({ ansicht: "A4 hoch" }) === "hoch" && L.viewOf({ ansicht: "a4-hoch" }) === "a4" && L.viewOf({ ansicht: "lang" }) === "lang",
      "je A4-Seite eine Seite ist Standard, a4-hoch bleibt Ansicht A4");
    setView({ ansicht: "a4-hoch" });
    fs.writeFileSync(path.join(hochDir, "hoch.tex"), [
      "\\documentclass[11pt]{amsart}", "\\usepackage[a4paper]{geometry}", "\\begin{document}",
      "ZEILEA " + par(1, 120), "", par(2, 120), "", par(3, 120), "",
      "\\begin{figure}[t]\\centering\\rule{5cm}{4cm}\\caption{A figure that floats on A4}\\end{figure}", "",
      par(4, 120), "", par(5, 120), "", "ZEILEB " + par(6, 120), "", par(7, 120), "", par(8, 120), "", par(9, 120), "",
      par(10, 120), "", par(11, 120), "", "ZEILEC " + par(12, 120), "", "\\end{document}", ""].join("\n"));
    const hochProject = () => L.findProjects(H.cfg().roots).find((p) => p.dir === hochDir);
    const zdir = path.join(hochDir, ".notizbuch", "hoch");
    const zustandHoch = () => JSON.parse(fs.readFileSync(path.join(zdir, "zustand.json"), "utf8"));
    // Wo eine Quellzeile gerade im Notizbuch steht (erste gesetzte Zeile, Koordinaten der App), aus dem Stand
    const where = (needle) => {
      const sync = S.syncFromJSON(fs.readFileSync(path.join(zdir, "stand", "sync.json"), "utf8"));
      const line = fs.readFileSync(path.join(hochDir, "hoch.tex"), "utf8").split("\n").findIndex((l) => l.includes(needle)) + 1;
      const rows = sync.rows.filter((x) => x.line === line && x.n > 0);
      const frames = L.pageFrames(zustandHoch().pages);
      const f = frames[rows[0].page - 1];
      return { y: f.top + rows[0].v * f.scale, page: rows[0].page, a4: rows[0].a4 };
    };
    const ra = await H.build(hochProject(), "hoch.tex", "Test");
    const a4n = new S.PDFReader(fs.readFileSync(path.join(hochDir, "hoch.pdf"))).pages().length;
    ok(ra.ok && zustandHoch().stapel === "hoch" && zustandHoch().pages.length === 1 && a4n >= 3,
      "a4-hoch: alle A4-Seiten auf einer hohen Seite", JSON.stringify({ ra, pages: zustandHoch().pages, a4n }));
    const marks = { ZEILEA: where("ZEILEA"), ZEILEB: where("ZEILEB"), ZEILEC: where("ZEILEC") };
    const wireAt = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
    const mine = new Map();
    let x = 700;
    for (const [name, m] of Object.entries(marks)) {
      const w = wireAt(x, m.y - 3);
      strokes.set(L.strokeID(w), { doc: ra.doc, data: JSON.stringify(w), seq: ++seq });
      mine.set(x, name);
      x += 10;
    }
    const docStrokes = () => [...strokes.values()].filter((v) => v.doc === ra.doc).map((v) => JSON.parse(v.data));
    const askAt = (m, pages) => {
      const frames = L.pageFrames(pages);
      let page = 0;
      frames.forEach((f, i) => { if (f.top <= m.y - 10) page = i; });
      return { page, x: 650, y: m.y - 10 - frames[page].top, w: 40, h: 12 };
    };
    asks.set("ASK-H", { id: "ASK-H", doc: ra.doc, status: "answered", anchor: askAt(marks.ZEILEC, zustandHoch().pages),
      pv: zustandHoch().version });
    const askY = () => { const a = asks.get("ASK-H"); return L.pageFrames(zustandHoch().pages)[a.anchor.page].top + a.anchor.y; };
    const check = (label) => {
      const after = Object.fromEntries(Object.keys(marks).map((k) => [k, where(k)]));
      const bad = [];
      for (const w of docStrokes()) {
        const name = mine.get(w.p[0][0]), m = after[name];
        if (Math.abs(w.p[0][1] - (m.y - 3)) >= 0.6) bad.push({ name, y: w.p[0][1], want: m.y - 3 });
      }
      ok(docStrokes().length === 3 && !bad.length, `${label}: jeder Strich neben seiner Zeile`, JSON.stringify(bad));
      return after;
    };

    // Erster Start nach dem Update: notizbuch.json ohne „ansicht“
    clock += 60000;
    setView({});
    const rb = await H.build(hochProject(), "hoch.tex", "Start");
    const z2 = zustandHoch();
    // Auf der ersten A4-Seite bleibt alles, wo es war; ab der zweiten rückt jede um die Abstände zwischen den Seiten
    const later = Object.values(marks).filter((m) => m.a4 > 1).length;
    ok(rb.ok && !rb.unchanged && rb.doc === ra.doc && later >= 2 && rb.moved === later && rb.asksMoved === 1,
      "umgestellt, Striche und Sprechblase ab der zweiten A4-Seite gerückt", JSON.stringify({ rb, marks }) + logs.slice(-3).join("\n"));
    ok(z2.ansicht === "a4" && z2.stapel === "seiten" && z2.pages.length === a4n && lib.get(ra.doc).pageCount === a4n,
      "jetzt je A4-Seite eine Seite", JSON.stringify({ pages: z2.pages, a4n, meta: lib.get(ra.doc) }));
    const saved = fs.readdirSync(path.join(zdir, "vor-ansicht"));
    const savedList = JSON.parse(fs.readFileSync(path.join(zdir, "vor-ansicht", saved[0]), "utf8"));
    ok(saved.length === 1 && saved[0].endsWith("-a4-hoch.json") && savedList.length === 3, "vorher alle Striche gesichert", saved.join(","));
    ok(logs.some((l) => /hoch\.tex: Ansicht A4 auf hohen Seiten → A4, je Seite eine, 3 Striche vorher gesichert/.test(l)), "im Protokoll",
      logs.slice(-4).join("\n"));
    const afterSeiten = check("je Seite eine");
    ok(afterSeiten.ZEILEC.page > afterSeiten.ZEILEA.page, "ZEILEC jetzt auf einer späteren Seite als ZEILEA", JSON.stringify(afterSeiten));
    ok(Math.abs(askY() - (afterSeiten.ZEILEC.y - 10)) < 0.6 && asks.get("ASK-H").anchor.page === afterSeiten.ZEILEC.page - 1,
      "Sprechblase auf der Seite ihrer Zeile", JSON.stringify({ ask: asks.get("ASK-H"), want: afterSeiten.ZEILEC }));
    ok((await H.build(hochProject(), "hoch.tex", "Start")).unchanged, "zweiter Start: nichts neu");
    // Die Seitenübersicht der App: an jedem Seitenanfang ab der zweiten die Sprungmarke nbS<n>, oben auf ihrer Seite
    {
      const out = new S.PDFReader(pdfs.get(`/api/pdf/${ra.doc}`));
      const pageRefs = out.pages().map((pg) => pg.ref.num);
      const names = out.resolve(out.resolve(out.catalog().get("Names")).get("Dests"));
      const arr = out.resolve(names.get("Names"));
      const bad = [];
      for (let n = 2; n <= a4n; n++) {
        const k = arr.findIndex((v) => v instanceof S.Str && v.bytes.toString("latin1") === `nbS${n}`);
        const dest = k >= 0 ? out.resolve(arr[k + 1]) : null;
        const page = dest ? pageRefs.indexOf(dest[0].num) : -1;
        const top = dest ? out.resolve(dest[3]) : null;
        if (page !== n - 1 || !(Math.abs(z2.pages[n - 1].height - top - 16) < 0.5)) bad.push({ n, page, top, h: z2.pages[n - 1].height });
      }
      ok(!bad.length, "nbS<n> oben auf Seite n (unter dem Band mit „p. n“)", JSON.stringify(bad));
    }

    // Zurück zu den hohen Seiten ("ansicht": "a4-hoch"): ebenso gesichert und gerückt
    clock += 60000;
    setView({ ansicht: "a4-hoch" });
    const rc = await H.build(hochProject(), "hoch.tex", "Start");
    ok(rc.ok && rc.moved === later && zustandHoch().stapel === "hoch" && zustandHoch().pages.length === 1, "zurück zu den hohen Seiten",
      JSON.stringify(rc));
    ok(fs.readdirSync(path.join(zdir, "vor-ansicht")).some((f) => /Z-a4\.json$/.test(f)), "auch dann gesichert",
      fs.readdirSync(path.join(zdir, "vor-ansicht")).join(","));
    check("wieder hoch");
  }

  // Seiten mit Lücken (perPage): Lücken verlängern ihre Seite, jede A4-Seite bleibt eine Seite
  {
    const a4bytes = fs.readFileSync(path.join(proj, "paper.pdf"));
    const n = new S.PDFReader(a4bytes).pages().length;
    const crops = (hs) => hs.map((h) => ({ top: 70, bottom: h - 80 }));
    const plain = S.stack(a4bytes, { crops, perPage: true });
    const gaps = [{ id: "a", a4: 0, at: 300, h: 100 }, { id: "b", a4: 0, at: 520, h: 60 }, { id: "c", a4: 1, at: 200, h: 40 }];
    const withGaps = S.stack(a4bytes, { crops, perPage: true, gaps, endSpace: 320 });
    ok(plain.pages.length === n && withGaps.pages.length === n, "perPage: so viele Seiten wie A4-Seiten", `${plain.pages.length} ${withGaps.pages.length} ${n}`);
    ok(Math.abs(withGaps.pages[0].height - plain.pages[0].height - 160) < 0.01 && Math.abs(withGaps.pages[1].height - plain.pages[1].height - 40) < 0.01,
      "Lücken verlängern ihre Seite", JSON.stringify([plain.pages, withGaps.pages]));
    ok(withGaps.gaps.map((g) => g.tall).join() === "1,1,2", "Lücken auf der Seite ihrer A4-Seite", JSON.stringify(withGaps.gaps));
    ok(withGaps.end && withGaps.end.tall === n && Math.abs(withGaps.pages[n - 1].height - plain.pages[n - 1].height - 320) < 0.01,
      "Raum am Ende auf der letzten Seite", JSON.stringify(withGaps.end));
    ok(plain.place.every((pl, i) => pl.tall === i + 1 && pl.y === (i ? 16 : 24)), "jede A4-Seite oben auf ihrer Seite", JSON.stringify(plain.place));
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

/// Erste Seite eines PDFs als Graubild (36 dpi): je Bildzeile die Zahl dunkler Punkte; null ohne pdftoppm und gs
function renderRows(pdf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nb-bild-"));
  try {
    const f = path.join(dir, "in.pdf");
    fs.writeFileSync(f, pdf);
    const has = (cmd) => { try { execFileSync("/bin/sh", ["-c", `command -v ${cmd}`], { stdio: "pipe" }); return true; } catch { return false; } };
    if (has("pdftoppm")) execFileSync("pdftoppm", ["-r", "36", "-gray", "-f", "1", "-l", "1", f, path.join(dir, "out")], { stdio: "pipe" });
    else if (has("gs")) {
      execFileSync("gs", ["-q", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pgmraw", "-r36", "-dFirstPage=1", "-dLastPage=1",
        "-sOutputFile=" + path.join(dir, "out.pgm"), f], { stdio: "pipe" });
    } else return null;
    const name = fs.readdirSync(dir).find((n) => n.endsWith(".pgm"));
    if (!name) return null;
    const buf = fs.readFileSync(path.join(dir, name));
    // P5: Kennung, Breite, Höhe, Maximum (dazwischen Leerraum, # bis Zeilenende), dann ein Byte je Bildpunkt
    const space = (c) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
    let pos = 0;
    const fields = [];
    while (fields.length < 4) {
      while (space(buf[pos])) pos++;
      if (buf[pos] === 0x23) { while (buf[pos] !== 0x0a) pos++; continue; }
      let t = "";
      while (!space(buf[pos])) t += String.fromCharCode(buf[pos++]);
      fields.push(t);
    }
    pos++;
    if (fields[0] !== "P5") return null;
    const w = Number(fields[1]), h = Number(fields[2]);
    const rows = [];
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let x = 0; x < w; x++) if (buf[pos + y * w + x] < 160) n++;
      rows.push(n);
    }
    return rows;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

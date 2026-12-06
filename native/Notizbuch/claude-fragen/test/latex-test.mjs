// Test für latex.mjs: setzt echte LaTeX-Dokumente (braucht latexmk und pdflatex) gegen einen Server im Speicher.
// Die Projekte hier haben "ansicht": "lang": Getestet wird die lange Seite (seit 6.12. nicht mehr Standard, A4 ist es).
// node test/latex-test.mjs [texbin]   (texbin: Ordner mit latexmk, Vorgabe /Library/TeX/texbin bzw. /usr/bin)
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";

let pass = 0, failed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) pass++;
  else { failed++; console.log("FEHLER:", name, extra); }
};

// ---------- reine Teile ----------
{
  const m = L.lineMap("a\nb\nc\nd\ne", "a\nX\nb\nc\nd\ne");
  ok(m[1].line === 1 && !m[1].changed, "Präfix bleibt");
  ok(m[2].line === 3 && !m[2].changed, "eingefügte Zeile schiebt b", JSON.stringify(m[2]));
  ok(m[5].line === 6 && !m[5].changed, "Suffix rückt");
  const r = L.lineMap("a\nb\nc\nd", "a\nB1\nB2\nc\nd");
  ok(r[2].changed && r[2].line === 2, "umgeschriebene Zeile → Anfang der neuen Fassung", JSON.stringify(r[2]));
  ok(r[3].line === 4 && !r[3].changed, "danach unverändert");
  const d = L.lineMap("a\nb\nc", "a\nc");
  ok(d[2].changed && d[2].line === 2, "gelöschte Zeile → Zeile danach", JSON.stringify(d[2]));
  const g = L.groupStrokes([
    { id: 1, box: { x0: 0, y0: 0, x1: 10, y1: 10 } },
    { id: 2, box: { x0: 12, y0: 2, x1: 20, y1: 12 } },
    { id: 3, box: { x0: 200, y0: 300, x1: 210, y1: 310 } },
  ]);
  ok(g.length === 2, "Gruppen", JSON.stringify(g.map((x) => x.map((y) => y.id))));
  // Zeilen ineinander (Tabelle, die als Ganzes in einer Zeile steht, deren Quelle \end{table} ist): Auf A4 fehlt die
  // äußere Zeile, die Tabelle rückt als Gleitumgebung 500 nach unten, der Text danach 120 nach oben
  {
    const R = (line, v, top, bottom) => ({ page: 1, tag: 1, line, v, top, bottom, n: 3 });
    const oldRows = [R(10, 50, 41, 53), R(21, 110, 102, 113), R(22, 122, 114, 125), R(23, 134, 126, 137),
      R(24, 146, 138, 149), R(30, 150, 100, 200), R(25, 158, 150, 161), R(28, 195, 186, 198), R(40, 230, 221, 233)];
    const newRows = [R(10, 50, 41, 53), R(40, 110, 101, 113),
      ...oldRows.filter((r) => r.line >= 21 && r.line <= 28 && r.line !== 30).map((r) => R(r.line, r.v + 500, r.top + 500, r.bottom + 500))];
    const side = (rows) => ({ sync: { rows, inputs: new Map() }, frames: [{ top: 0, scale: 1 }], files: new Map([[1, "main.tex"]]) });
    const text = Array.from({ length: 50 }, (_, i) => `Zeile ${i + 1}`).join("\n");
    const maps = new Map([["main.tex", L.lineMap(text, text)]]);
    const at = (y0, y1) => [{ id: `${y0}`, box: { x0: 700, y0, x1: 708, y1 } }];
    const plan = L.planMoves([at(142, 146), at(100.5, 101.5), at(225, 229), at(45, 49)], side(oldRows), side(newRows), maps);
    const dyOf = (id) => plan.find((m) => m.items[0].id === id)?.dy ?? 0;
    ok(dyOf("142") === 500, "Tabellenzeile in der Zeile der ganzen Tabelle: rückt mit der Tabelle", JSON.stringify(plan));
    ok(dyOf("100.5") === 500, "nur in der äußeren Zeile (fehlt auf A4): mit der nächsten Zeile, die es gibt", JSON.stringify(plan));
    ok(dyOf("225") === -120, "Text danach rückt mit seiner Zeile", JSON.stringify(plan));
    ok(dyOf("45") === 0 && plan.length === 3, "Text davor bleibt", JSON.stringify(plan));
  }
  // longtable wie in JUX: An der ersten Grundlinie jeder Tabellenzeile liegen vier Zeilen übereinander (erste Spalte,
  // zweite, dritte, ganze Tabellenzeile). Die erste Spalte gehört zu \end{longtable} (Zeile 99), die gibt es auf der
  // langen Seite dreimal, auf A4 nur zweimal: Die k-te führte auf eine andere Tabellenzeile. Die übrigen stimmen dagegen
  {
    const R = (line, v, top, bottom) => ({ page: 1, tag: 1, line, v, top, bottom, n: 5 });
    const tableRow = (i, b, end = true) => [...(end ? [R(99, b, b - 10.4, b)] : []), R(10 + i, b, b - 10.4, b),
      R(20 + i, b, b - 10.4, b + 2.2), R(10 + i, b, b - 10.4, b + 75)];
    const oldRows = [...tableRow(1, 1000), ...tableRow(2, 1100), ...tableRow(3, 1200)];
    const newRows = [...tableRow(1, 600), ...tableRow(2, 700, false), ...tableRow(3, 800)];
    const side = (rows) => ({ sync: { rows, inputs: new Map() }, frames: [{ top: 0, scale: 1 }], files: new Map([[1, "main.tex"]]) });
    const text = Array.from({ length: 120 }, (_, i) => `Zeile ${i + 1}`).join("\n");
    const maps = new Map([["main.tex", L.lineMap(text, text)]]);
    const plan = L.planMoves([[{ id: "z2", box: { x0: 700, y0: 1096, x1: 708, y1: 1100 } }]], side(oldRows), side(newRows), maps);
    ok(plan.length === 1 && plan[0].dy === -400, "longtable: Strich bleibt bei seiner Tabellenzeile", JSON.stringify(plan));
  }
  // Gleichstand zweier Zeilen, die sich überdecken (auf der langen Seite von JUX lagen Fußnoten über dem Absatz): die mit
  // der Grundlinie näher an der Mitte
  {
    const R = (line, v, top, bottom) => ({ page: 1, tag: 1, line, v, top, bottom, n: 30 });
    const oldRows = [R(115, 926.9, 918.1, 929.4), R(82, 931.2, 922.6, 933.2), R(116, 942.4, 933.5, 944.9)];
    const newRows = [R(82, 780, 771.4, 782), R(115, 902.1, 893.2, 904.6), R(116, 917.5, 908.7, 920)];
    const side = (rows) => ({ sync: { rows, inputs: new Map() }, frames: [{ top: 0, scale: 1 }], files: new Map([[1, "main.tex"]]) });
    const text = Array.from({ length: 120 }, (_, i) => `Zeile ${i + 1}`).join("\n");
    const maps = new Map([["main.tex", L.lineMap(text, text)]]);
    const plan = L.planMoves([[{ id: "p", box: { x0: 700, y0: 922.9, x1: 708, y1: 926.9 } }]], side(oldRows), side(newRows), maps);
    ok(plan.length === 1 && Math.abs(plan[0].dy + 24.8) < 0.01, "überdeckte Zeilen: die mit der nächsten Grundlinie",
      JSON.stringify(plan));
  }
  const w = { ink: "pen", c: [0, 0, 0, 1], p: [[1, 2, 0, 3, 3, 1, 1, 0, 0]], pk: "x" };
  const s = L.shifted(w, 0, 10.004);
  ok(s.p[0][1] === 12 && s.dy === 10 && L.strokeID(s) !== L.strokeID(w), "verschieben mit dy und neuer ID");
}

{
  const t = new Date(2026, 11, 3, 14, 5).getTime();
  ok(L.standText(t, new Date(2026, 11, 3, 14, 4).getTime()) === "Built 3 Dec 14:05 \\ensuremath{\\cdot} source saved 14:04", "graue Zeile", L.standText(t, t));
  ok(L.standText(t, new Date(2026, 11, 2, 9, 7).getTime()).endsWith("source saved 2 Dec 09:07"), "Quelle von einem anderen Tag");
  ok(L.standText(t, 0) === "Built 3 Dec 14:05", "ohne Quelle");
}

// ---------- mit LaTeX ----------
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: nur die reinen Teile getestet`);
} else {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-latex-")));
  // Am Mac lägen sonst echte Ordner im Weg: das Schreib-Budget des Helfers (BETTERNOTES_HELFER_HOME), die iCloud-Projekte
  // (~/Documents/ClaudeCode/Notizbuch) und iCloud Drive (RC-Runde 6.12.)
  process.env.BETTERNOTES_HELFER_HOME = path.join(root, "helfer");
  fs.mkdirSync(process.env.BETTERNOTES_HELFER_HOME, { recursive: true });
  const proj = path.join(root, "Exciting Games");
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, "notizbuch.json"), JSON.stringify({ ordner: "Exciting Games", ansicht: "lang" }));
  const words = "Spiel Strategie Gleichgewicht Wahrscheinlichkeit Markov Kette optimal Transport Martingal Wert".split(" ");
  const par = (k, n = 50) => Array.from({ length: n }, (_, i) => words[(i * 7 + k) % words.length]).join(" ") + ".";
  const doc = (extra) => [
    "\\documentclass[11pt]{article}", "\\usepackage[a4paper,margin=2cm]{geometry}", "\\begin{document}",
    "\\section{Einleitung}", par(1), "", ...extra, par(2), "\\newpage", "\\section{Ziel}", "ZIELZEILE " + par(3), "",
    par(4), "", "UMSCHREIBEN " + par(5), "", par(6), "\\end{document}", ""].join("\n");
  fs.writeFileSync(path.join(proj, "antrag.tex"), doc([]));
  fs.writeFileSync(path.join(proj, "notizen.txt"), "keine .tex");

  // Server im Speicher
  const lib = new Map(), pdfs = new Map(), strokes = new Map();
  let seq = 0;
  const api = async (method, p, { json } = {}) => {
    let m;
    if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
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
  const H = L.create({ api, upload, log: (...a) => logs.push(a.join(" ")), getConfig: () => ({ latex: { wurzeln: [root], texbin,
    icloudProjekte: path.join(root, "icloud-lokal"), icloud: path.join(root, "icloud-drive") } }) });

  ok(L.findProjects([root]).length === 1, "Projekt gefunden");
  ok(JSON.stringify(L.mainFiles(L.findProjects([root])[0])) === '["antrag.tex"]', "Hauptdatei");

  const project = L.findProjects([root])[0];
  let r = await H.build(project, "antrag.tex", "Test");
  ok(r.ok && r.doc, "erstes Setzen", JSON.stringify(r) + logs.join("\n"));
  const meta = lib.get(r.doc);
  // Sprungmarke am Anfang von A4-Seite 2 (für die Seitenübersicht der App)
  for (const bin of [path.join(texbin, "pdfinfo"), "/opt/homebrew/bin/pdfinfo", "/usr/local/bin/pdfinfo", "/usr/bin/pdfinfo"].filter((b) => fs.existsSync(b)).slice(0, 1)) {
    const dests = execFileSync(bin, ["-dests", path.join(proj, ".notizbuch", "antrag", "bau", "antrag.pdf")], { encoding: "utf8" });
    ok(/\bnbS2\b/.test(dests) && !/\bnbS3\b/.test(dests), "Sprungmarke nbS2 im PDF", dests);
    ok(/^\s*1 \[ XYZ\s+0\s+\d+ null\s*\] "nbTeX"$/m.test(dests), "Kennzeichen nbTeX oben auf Seite 1", dests);
  }
  // Graue Zeile oben: gesetzt und Quelle gespeichert
  for (const bin of ["/usr/bin/pdftotext", "/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"].filter((b) => fs.existsSync(b)).slice(0, 1)) {
    const text = execFileSync(bin, [path.join(proj, ".notizbuch", "antrag", "bau", "antrag.pdf"), "-"], { encoding: "utf8" });
    ok(/Built \d+ \w{3} \d\d:\d\d · source saved \d\d:\d\d/.test(text), "graue Zeile im langen PDF", text.slice(0, 200));
    const a4 = execFileSync(bin, [path.join(proj, "antrag.pdf"), "-"], { encoding: "utf8" });
    ok(!/source saved/.test(a4), "nicht im A4-PDF");
  }
  ok(meta && meta.folder === "Exciting Games" && meta.kind === "pdf" && meta.pageCount === 1, "Dokument im Ordner, eine Seite", JSON.stringify(meta));
  const zustand = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "antrag", "zustand.json"), "utf8"));
  ok(zustand.pages[0].height > 400 && zustand.pages[0].height < 2000 && zustand.pages.length === 1, "lange Seite", JSON.stringify(zustand.pages));

  // Lage der Zielzeile (alt) aus SyncTeX
  const rowY = (side, needle) => {
    const sync = L.readSynctex(path.join(proj, ".notizbuch", "antrag", "stand", "synctex.gz"));
    const src = fs.readFileSync(path.join(proj, "antrag.tex"), "utf8").split("\n");
    const line = src.findIndex((l) => l.startsWith(needle)) + 1;
    const row = sync.rows.find((x) => x.line === line);
    const f = L.pageFrames(side)[0];
    return f.top + row.v * f.scale;
  };
  const yZiel = rowY(zustand.pages, "ZIELZEILE");
  const yUm = rowY(zustand.pages, "UMSCHREIBEN");
  // Ein Wort aus zwei Strichen neben die Zielzeile, eins neben die umzuschreibende
  const wire = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
  const put = (w) => { const id = L.strokeID(w); strokes.set(id, { doc: r.doc, data: JSON.stringify(w), seq: ++seq }); return id; };
  put(wire(700, yZiel - 3)); put(wire(715, yZiel - 1));
  put(wire(700, yUm - 3));

  // Unverändert: nichts passiert
  let r2 = await H.build(project, "antrag.tex", "Test");
  ok(r2.unchanged, "ohne Änderung nichts neu", JSON.stringify(r2));

  // Oben zwei Absätze einfügen, die umzuschreibende Zeile ändern
  fs.writeFileSync(path.join(proj, "antrag.tex"),
    doc(["NEU " + par(7, 80), "", "NEU2 " + par(8, 80), ""]).replace("UMSCHREIBEN " + par(5), "Ganz anders formuliert. " + par(9, 30)));
  r2 = await H.build(project, "antrag.tex", "Test");
  ok(r2.ok && r2.moved === 3 && r2.changed === 1, "drei Striche verschoben, einer an umgeschriebener Stelle", JSON.stringify(r2) + logs.join("\n"));
  const z2 = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "antrag", "zustand.json"), "utf8"));
  const yZiel2 = rowY(z2.pages, "ZIELZEILE");
  const ys = [...strokes.values()].map((v) => JSON.parse(v.data)).map((w) => w.p[0][1]).sort((a, b) => a - b);
  ok(ys.some((y) => Math.abs(y - (yZiel2 - 3)) < 0.6) && ys.some((y) => Math.abs(y - (yZiel2 - 1)) < 0.6),
    "Wort sitzt wieder neben der Zielzeile", `${yZiel} → ${yZiel2}: ${ys.join(", ")}`);
  ok(lib.get(r.doc).pdfVersion > meta.pdfVersion && lib.get(r.doc).pagesVersion === lib.get(r.doc).pdfVersion, "neue PDF-Version");
  ok([...strokes.values()].every((v) => { const w = JSON.parse(v.data); return w.dy !== undefined; }), "dx/dy gesetzt");

  // Nach einem Auftrag: Auftrag (in seinem Rechteck) und Korrekturen an umgeschriebenen Stellen weg, Rest bleibt
  {
    const z3 = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "antrag", "zustand.json"), "utf8"));
    const yA = rowY(z3.pages, "ZIELZEILE");
    const auftrag = [wire(100, yA - 30), wire(130, yA - 28)];
    const ids = auftrag.map(put);
    const n0 = strokes.size;
    // Korrektur auf der Zeile, die gleich umgeschrieben wird (die mit „Ganz anders“)
    put(wire(300, rowY(z3.pages, "Ganz anders") - 2));
    const top = L.pageFrames(z3.pages)[0].top;
    const anchor = { page: 0, x: 95, y: yA - 30 - top - 5, w: 70, h: 12 };
    fs.writeFileSync(path.join(proj, "antrag.tex"), fs.readFileSync(path.join(proj, "antrag.tex"), "utf8")
      .replace("Ganz anders formuliert.", "Noch einmal neu formuliert, etwas länger als vorher."));
    const r5 = await H.build(project, "antrag.tex", "Auftrag", { erase: anchor, dropChanged: true });
    // Gelöscht: der Auftrag (2), die Korrektur (1) und der frühere Strich, der schon an dieser Stelle hing (1)
    ok(r5.ok && r5.erased === 4, "Auftrag und Korrekturen gelöscht", JSON.stringify(r5));
    ok(ids.every((id) => !strokes.has(id)) && strokes.size === n0 + 1 - 4, "Wort an der Zielzeile bleibt", `${strokes.size} vs ${n0}`);
    const backups = fs.readdirSync(path.join(proj, ".notizbuch", "antrag", "geloescht"));
    ok(backups.length === 1 && JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "antrag", "geloescht", backups[0]), "utf8")).length === 4,
      "gelöschte Striche aufgehoben");
  }

  // Fehler im Dokument: nichts ausgetauscht, fehler.txt da
  const before = lib.get(r.doc).pdfVersion;
  fs.writeFileSync(path.join(proj, "antrag.tex"), doc(["\\undefinedmacro"]));
  const r3 = await H.build(project, "antrag.tex", "Test");
  ok(!r3.ok && fs.existsSync(path.join(proj, ".notizbuch", "antrag", "fehler.txt")) && lib.get(r.doc).pdfVersion === before,
    "Fehler: altes PDF bleibt", JSON.stringify(r3));
  ok(/undefinedmacro|Undefined control sequence/.test(r3.error || ""), "Fehlertext", r3.error);

  // Zuordnung Dokument → Projekt und Stelle → Quellzeilen
  fs.writeFileSync(path.join(proj, "antrag.tex"), doc([]));
  const r4 = await H.build(project, "antrag.tex", "Test");
  ok(r4.ok, "wieder setzbar", JSON.stringify(r4));
  const found = H.findDoc(r.doc.toLowerCase());
  ok(found && found.file === "antrag.tex" && found.project.dir === proj, "Dokument gehört zum Projekt");
  const z4 = JSON.parse(fs.readFileSync(path.join(proj, ".notizbuch", "antrag", "zustand.json"), "utf8"));
  const yZ = rowY(z4.pages, "ZIELZEILE");
  const spot = H.sourceSpot(project, "antrag.tex", { page: 0, x: 700, y: yZ - L.PAGE_GAP - 5, w: 40, h: 10 });
  const zline = fs.readFileSync(path.join(proj, "antrag.tex"), "utf8").split("\n").findIndex((l) => l.startsWith("ZIELZEILE")) + 1;
  ok(spot && spot.file === "antrag.tex" && spot.from <= zline && spot.to >= zline, "Stelle → Quellzeile", JSON.stringify(spot) + " " + zline);
  ok(fs.existsSync(path.join(proj, "antrag.pdf")), "A4-PDF neben der .tex");
  // git
  const s1 = H.projectStamp(project);
  const c1 = await H.commit(project, "erster Stand");
  ok(c1 && fs.existsSync(path.join(proj, ".gitignore")), "git angelegt", String(c1));
  ok(await H.commit(project, "nichts") === null, "nichts zu sichern");
  fs.appendFileSync(path.join(proj, "antrag.tex"), "% Kommentar\n");
  ok(H.projectStamp(project) !== s1, "Änderung erkannt");
  ok(typeof (await H.commit(project, "Auftrag")) === "string", "Auftrag gesichert");

  // tick: erkennt die Änderung erst nach der Ruhezeit
  fs.writeFileSync(path.join(proj, "antrag.tex"), doc([]));
  await H.tick();
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

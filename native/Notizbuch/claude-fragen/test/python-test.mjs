// Test für Python-Dateien als Dokumente (python.mjs, latex.mjs; Mathias' Wunsch 10.12.): Listing mit Zeilennummern,
// SyncTeX auf die Zeilen der .py, Striche wandern beim Neusetzen mit ihrer Codezeile, Stelle → Zeile der .py, Lücken,
// Annotate neben einer Zeile, iCloud-Projekte, git, welche .py ein Dokument werden. Braucht für den zweiten Teil latexmk
// und pdflatex (mit lmodern).
// node test/python-test.mjs [texbin]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";
import * as S from "../stapel.mjs";
import * as Py from "../python.mjs";
import * as A from "../annotate.mjs";
import * as P from "../projekte.mjs";

let pass = 0, failed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) pass++;
  else { failed++; console.log("FEHLER:", name, typeof extra === "string" ? extra : JSON.stringify(extra)); }
};

// Eine Datei wie aus einem echten Projekt: Docstring über mehrere Zeilen, Dekorator, Klasse, f-Strings, Umlaute und
// Formelzeichen in Kommentaren, ein Tab, eine lange Zeile, TeX-Sonderzeichen in Strings, ein Vorschlag
const SIM = [
  '"""Monte Carlo for optimal stopping of a random walk.',
  "",
  "Estimates E[τ] and the value V = sup_τ E[g(X_τ)] (Schätzung, grob).",
  '"""',
  "from __future__ import annotations",
  "",
  "import math",
  "import random",
  "from dataclasses import dataclass",
  "",
  "STEPS = 1_000  # number of steps",
  "THRESHOLD = 0.5e-3",
  "SPECIAL = \"%$&#_{}~^\\\\ -- --- << >> ,, `quoted' !` ?`\"",
  "",
  "",
  "@dataclass",
  "class Walk:",
  "    x: float = 0.0",
  "    p: float = 0.5  # prob. of an up-step (α in the notes)",
  "",
  "    def step(self) -> float:",
  "        u = random.random()",
  "        self.x += 1 if u < self.p else -1",
  "        return self.x",
  "",
  "    def run(self, n: int = STEPS) -> list[float]:",
  "        return [self.step() for _ in range(n)]",
  "",
  "",
  "def payoff(x: float) -> float:",
  "    # g(x) = max(x, 0) → convex, g ≥ 0 ✓",
  "    return max(x, 0.0)",
  "",
  "",
  "def estimate(n_paths: int = 2000, seed: int | None = 42) -> dict[str, float]:",
  "\tif seed is not None: random.seed(seed)",
  "    values = []",
  "    for i in range(n_paths):",
  "        w = Walk()",
  "        path = w.run()",
  "        values.append(max(payoff(x) for x in path))  # a deliberately long comment line that goes on and on past the edge of the page",
  "    mean = sum(values) / len(values)",
  "    var = sum((v - mean) ** 2 for v in values) / (len(values) - 1)",
  "    return {\"mean\": mean, \"stderr\": math.sqrt(var / len(values)), 'paths': n_paths}",
  "",
  "",
  "def report(res: dict[str, float]) -> str:",
  "    # Suggestion: use a f-string with a format spec",
  "    # return f\"{res['mean']:.4f} ± {res['stderr']:.4f}\"",
  "    return f\"V ≈ {res['mean']:.3f} (± {res['stderr']:.3f}) 😀\"",
  "",
  "",
  ...Array.from({ length: 70 }, (_, i) => `RESULT_${i} = estimate(n_paths=${10 + i}, seed=${i})  # run ${i}`),
  "",
  'if __name__ == "__main__":',
  "    print(report(estimate()))",
  "",
].join("\n");
const lineOf = (text, needle) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

// ---------- reine Teile ----------
{
  const t = (line, st) => Py.tokenize(line, st);
  const kinds = (line) => t(line).tokens.map((x) => `${x.k}:${x.t}`);
  ok(JSON.stringify(kinds("def step(self):")) === JSON.stringify(["kw:def", "plain: ", "name:step", "plain:(self):"]),
    "def: Schlüsselwort und Name", kinds("def step(self):"));
  ok(kinds("x = 'a#b'  # real").join("|") === "plain:x = |str:'a#b'|plain:  |com:# real", "# im String ist kein Kommentar",
    kinds("x = 'a#b'  # real"));
  ok(kinds("y = len(z) + 0x1F + 1.5e-3j").includes("bi:len") && kinds("y = len(z) + 0x1F + 1.5e-3j").includes("num:0x1F") &&
    kinds("y = len(z) + 0x1F + 1.5e-3j").includes("num:1.5e-3j"), "eingebaut und Zahlen", kinds("y = len(z) + 0x1F + 1.5e-3j"));
  ok(!kinds("obj.len(3)").includes("bi:len") && !kinds("x2 = a1").some((k) => k.startsWith("num")), "obj.len und a1: nicht eingebaut, keine Zahl",
    kinds("obj.len(3)"));
  ok(kinds("@functools.cache").join("|") === "deco:@functools.cache" && !kinds("a @ b").some((k) => k.startsWith("deco")),
    "Dekorator nur am Zeilenanfang", kinds("a @ b"));
  ok(kinds("s = f\"{a}\" + rb'x' + r\"\\\"\"").filter((k) => k.startsWith("str")).length === 3, "Präfixe und \\\" in r-Strings",
    kinds("s = f\"{a}\" + rb'x' + r\"\\\"\""));
  // Docstring über drei Zeilen: alles String, danach wieder Code
  let st = {};
  const doc = ['x = """first', "middle # no comment", 'end""" + y  # c'].map((l) => { const r = t(l, st); st = r.state; return r.tokens; });
  ok(doc[0].at(-1).k === "str" && doc[1].length === 1 && doc[1][0].k === "str" && doc[2][0].k === "str" &&
    doc[2].some((x) => x.k === "com"), "Docstring über Zeilen", doc);
  ok(Object.keys(st).length === 0, "danach kein offener String");
  // Ein einfacher String endet mit der Zeile (außer nach einem Backslash)
  ok(!t("a = 'open").state.q && t("a = 'open\\").state.q === "'", "einfacher String: nur mit \\ weiter");

  const lines = ["def f():", "    x = 1", "    # Suggestion: simpler", "    # return 2", "    #   indented code", "    return x",
    "# suggestion", "#  other indent", "    # back at 4"];
  ok(JSON.stringify([...Py.suggestionLines(lines)].sort()) === JSON.stringify([2, 3, 4, 6, 7]), "Vorschlag: Kommentarblock gleicher Einrückung",
    [...Py.suggestionLines(lines)]);
  ok(Py.suggestionLines(["# Suggestion: x"], [true]).size === 0, "im String kein Vorschlag");

  const tex = Py.texText("a_b {c} $d$ 50% & #1 ~x^2 \\n 'q' \"d\" `g` <a|b> -- ,, !` ?` x.");
  ok(/^[\x20-\x7e]*$/.test(tex) && !/--|,,|!`|\?`|<<|>>/.test(tex.replace(/\\[a-z]+\{\}/gi, "")), "Sonderzeichen ohne Ligaturen, nur ASCII", tex);
  ok(Py.texText("Größe ß α → ✓ 😀 Ω") === "Gr\\nbu{\\\"{o}}\\nbu{\\ss{}}e\\nbs{1}\\nbu{\\ss{}}\\nbs{1}\\nbu{\\ensuremath{\\alpha}}\\nbs{1}" +
    "\\nbu{\\ensuremath{\\to}}\\nbs{1}\\nbu{\\ensuremath{\\checkmark}}\\nbs{1}\\nbX{}\\nbs{1}\\nbu{\\ensuremath{\\Omega}}",
    "Umlaute, Griechisch, Pfeile; Emoji als Kästchen", Py.texText("Größe ß α → ✓ 😀 Ω"));
  ok(Py.cleanLine("\tab\tc\r") === "    ab  c" && Py.cleanLine("a\u200bb\u0007") === "ab\ufffd" &&
    Py.cleanLine("Gro\u0308ße") === "Größe", "Tabs, \\r, unsichtbare und Steuerzeichen, NFC", Py.cleanLine("\tab\tc\r"));

  const long = "    values.append(" + "x".repeat(50) + ", " + "y".repeat(150) + ")";
  const w = Py.wrapCells([{ k: "plain", t: long }]);
  const widths = w.rows.map((r) => r.length);
  ok(JSON.stringify(widths) === JSON.stringify([70, 72, 72, 7]) && widths[0] <= Py.COLS && widths.slice(1).every((n) => n <= Py.COLS - w.cont) && w.cont === 8 &&
    w.rows.map((r) => r.map((c) => c.ch).join("")).join("").replace(/ /g, "") === long.replace(/ /g, ""),
    "lange Zeile umgebrochen, Fortsetzung eingerückt", { widths, cont: w.cont });
  ok(Py.wrapCells([{ k: "plain", t: "x".repeat(Py.COLS) }]).rows.length === 1, "genau COLS Spalten: kein Umbruch");

  const lst = Py.listing(SIM, "sim.py");
  const texLines = lst.tex.split("\n");
  const n = SIM.split("\n").length - 1; // endet mit \n
  ok(lst.lines === n && /^[\x00-\x7f]*$/.test(lst.tex), "Listing: alle Zeilen, reines ASCII", { lines: lst.lines, n });
  ok(Array.from({ length: n }, (_, i) => texLines[lst.offset + i].startsWith(`\\nbR{${i + 1}}{`)).every(Boolean) &&
    texLines[lst.offset + n] === "\\end{document}", "Zeile k der .py = Zeile offset + k der .tex", texLines.slice(lst.offset - 1, lst.offset + 2));
  const longLine = lineOf(SIM, "deliberately long");
  ok(/\\nbW\{12\}/.test(texLines[lst.offset + longLine - 1]), "lange Zeile: Fortsetzung in derselben Zeile der .tex",
    texLines[lst.offset + longLine - 1].slice(0, 200));
  const sug = texLines[lst.offset + lineOf(SIM, "# Suggestion: use") - 1];
  ok(/\\nbGL\{/.test(sug) && /\\nbG\{/.test(texLines[lst.offset + lineOf(SIM, "# return f") - 1]), "Vorschlag grün", sug);
  ok(Py.listing("", "e.py").lines === 1 && Py.listing("a\nb", "x.py").lines === 2 && Py.listing("a\nb\n", "x.py").lines === 2,
    "leere Datei, mit und ohne letzten Zeilenumbruch");
  const big = Py.listing("x = 1\n".repeat(Py.MAX_LINES + 1), "big.py");
  ok(big.error && /big\.py is too large/.test(big.error) && !big.tex, "zu groß: Fehler", big.error);
  ok(/\\hbox to\\hsize\{\\normalfont\\sffamily\\bfseries\\fontsize\{11\}\{14\}\\selectfont my\\_sim\.\{\}py/.test(Py.listing("", "my_sim.py").tex),
    "Titel mit Sonderzeichen");

  // SyncTeX: Zeilen der erzeugten .tex → Zeilen der .py, Titel und leere Kästchen fallen weg, andere Dateien bleiben
  const sync = { inputs: new Map([[1, "/p/./.notizbuch/sim.py/python.tex"], [2, "/usr/share/texmf/lmodern.sty"]]), rows: [
    { tag: 1, line: 40, page: 1, n: 3 }, { tag: 1, line: 41, page: 1, n: 5 }, { tag: 1, line: 42, page: 1, n: 0 },
    { tag: 1, line: 43, page: 1, n: 2 }, { tag: 2, line: 7, page: 1, n: 1 }] };
  const ps = Py.pySync(sync, "/p", "/p/.notizbuch/sim.py/python.tex", "/p/sim.py", 40);
  ok(ps.inputs.get(1) === "/p/sim.py" && ps.inputs.get(2) === "/usr/share/texmf/lmodern.sty" &&
    JSON.stringify(ps.rows.map((r) => [r.tag, r.line])) === JSON.stringify([[1, 1], [1, 3], [2, 7]]), "pySync", ps.rows);
}

// ---------- welche .py ein Dokument werden (ohne LaTeX) ----------
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-py-")));
{
  const mk = (name, cfg, files) => {
    const dir = path.join(root, "mains", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "notizbuch.json"), JSON.stringify(cfg));
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      if (text === null) fs.mkdirSync(path.join(dir, f), { recursive: true });
      else fs.writeFileSync(path.join(dir, f), text);
    }
    return { name, dir, cfg, folder: name, files: Array.isArray(cfg.dateien) ? cfg.dateien : null };
  };
  const tex = "\\documentclass{article}\\begin{document}x\\end{document}\n";
  const all = { "paper.tex": tex, "part.tex": "\\section{x}\n", "sim.py": "x = 1\n", "Plot.PY": "y = 2\n", ".hidden.py": "",
    "lib/util.py": "", "dir.py/a.txt": "", "notes.md": "" };
  ok(JSON.stringify(L.mainFiles(mk("A", { ordner: "A" }, all))) === JSON.stringify(["Plot.PY", "paper.tex", "sim.py"]),
    "LaTeX-Ordner: .tex mit \\documentclass und jede .py direkt darin", L.mainFiles(mk("A", { ordner: "A" }, all)));
  ok(L.mainFiles(mk("B", { ordner: "B" }, { "run.py": "", "notes.md": "" })).length === 0, "Ordner ohne LaTeX: keine .py");
  ok(JSON.stringify(L.mainFiles(mk("C", { ordner: "C", python: true }, { "run.py": "" }))) === JSON.stringify(["run.py"]),
    "\"python\": true: auch ohne LaTeX");
  ok(JSON.stringify(L.mainFiles(mk("D", { ordner: "D", python: false }, all))) === JSON.stringify(["paper.tex"]), "\"python\": false: keine .py");
  ok(JSON.stringify(L.mainFiles(mk("E", { ordner: "E", icloudOrdner: "Claude icloud/Notizbuch/E" }, { "calc.py": "" }))) ===
    JSON.stringify(["calc.py"]), "iCloud-Projekt: .py auch ohne .tex");
  ok(L.mainFiles(mk("F", { ordner: "F", latex: false }, all)).length === 0, "\"latex\": false: nichts");
  ok(JSON.stringify(L.mainFiles(mk("G", { ordner: "G", dateien: ["paper.tex", "sim.py", "lib/util.py"] }, all))) ===
    JSON.stringify(["paper.tex", "sim.py"]), "\"dateien\": .py ja, aus Unterordnern nicht");
  ok(L.pythonOn(), "python.mjs geladen");

  // Spiegel für den Connector: .py dabei, virtuelle Umgebungen nicht, bei zu vielen Dateien zuerst .py in Unterordnern weg
  const dir = path.join(root, "spiegel");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "venv", "lib"), { recursive: true });
  fs.mkdirSync(path.join(dir, "zz"), { recursive: true });
  fs.writeFileSync(path.join(dir, "main.tex"), tex);
  fs.writeFileSync(path.join(dir, "run.py"), "x = 1\n");
  fs.writeFileSync(path.join(dir, "venv", "lib", "six.py"), "x = 1\n");
  for (let i = 0; i < 450; i++) fs.writeFileSync(path.join(dir, "scripts", `s${String(i).padStart(3, "0")}.py`), "x = 1\n");
  fs.writeFileSync(path.join(dir, "zz", "late.tex"), tex);
  const tf = P.textFiles(dir).map((f) => f.pfad);
  ok(tf.length === 400 && tf.includes("main.tex") && tf.includes("run.py") && tf.includes("zz/late.tex") &&
    !tf.some((f) => f.startsWith("venv/")), "Spiegel: .py, ohne venv, .tex vor Skripten in Unterordnern",
    { n: tf.length, last: tf.slice(-3) });
  ok(P.safePath("run.py") === "run.py", "Lieferung einer .py erlaubt");
}

// ---------- mit LaTeX ----------
const texbin = process.argv[2] || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
if (!fs.existsSync(path.join(texbin, "latexmk"))) {
  console.log(`latexmk fehlt in ${texbin}: nur die reinen Teile getestet`);
} else {
  process.env.BETTERNOTES_HELFER_HOME = path.join(root, "helfer");
  fs.mkdirSync(process.env.BETTERNOTES_HELFER_HOME, { recursive: true });
  const icloud = path.join(root, "iCloud Drive");
  const local = path.join(root, "ClaudeCode", "Notizbuch");
  fs.mkdirSync(icloud, { recursive: true });

  // Server im Speicher (wie latex-a4-test.mjs)
  const lib = new Map(), pdfs = new Map(), strokes = new Map(), asks = new Map();
  const gapOps = [], gapReports = [];
  let seq = 0;
  const api = async (method, p, { json } = {}) => {
    let m;
    if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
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

  // Ein LaTeX-Ordner mit einer .py
  const proj = path.join(root, "ClaudeCode", "Code");
  fs.mkdirSync(path.join(proj, "lib"), { recursive: true });
  fs.writeFileSync(path.join(proj, "notizbuch.json"), JSON.stringify({ ordner: "Code" }));
  fs.writeFileSync(path.join(proj, "notes.tex"), "\\documentclass{article}\\begin{document}Notes\\end{document}\n");
  fs.writeFileSync(path.join(proj, "sim.py"), SIM);
  fs.writeFileSync(path.join(proj, "lib", "util.py"), "def f():\n    return 1\n");
  const project = L.findProjects(H.cfg().roots).find((p) => p.dir === proj);
  ok(project && JSON.stringify(L.mainFiles(project)) === JSON.stringify(["notes.tex", "sim.py"]), "Projekt mit .tex und .py",
    project && L.mainFiles(project));
  const docDir = path.join(proj, ".notizbuch", "sim.py");
  const zustand = () => JSON.parse(fs.readFileSync(path.join(docDir, "zustand.json"), "utf8"));
  const standSync = () => S.syncFromJSON(fs.readFileSync(path.join(docDir, "stand", "sync.json"), "utf8"));
  const pyNow = () => fs.readFileSync(path.join(proj, "sim.py"), "utf8");
  /// Wo Zeile k der .py im Notizbuch steht (erste gesetzte Zeile; Koordinaten der App, ganzes Dokument)
  const rowY = (k) => {
    const row = standSync().rows.find((x) => x.line === k && x.n > 0);
    const f = L.pageFrames(zustand().pages)[row.page - 1];
    return { y: f.top + row.v * f.scale, top: f.top + row.top * f.scale, bottom: f.top + row.bottom * f.scale, page: row.page, a4: row.a4 };
  };
  const at = (yAll) => {
    const frames = L.pageFrames(zustand().pages);
    let page = 0;
    frames.forEach((f, i) => { if (f.top <= yAll) page = i; });
    return { page, y: yAll - frames[page].top };
  };

  const t0 = Date.now();
  let r = await H.build(project, "sim.py", "Test");
  console.log(`(sim.py gesetzt in ${Date.now() - t0} ms)`);
  ok(r.ok && r.doc, "gesetzt", JSON.stringify(r) + "\n" + logs.slice(-5).join("\n") +
    (fs.existsSync(path.join(docDir, "fehler.txt")) ? fs.readFileSync(path.join(docDir, "fehler.txt"), "utf8") : ""));
  if (!r.ok) {
    console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
    process.exit(1);
  }
  const meta = lib.get(r.doc);
  ok(meta.title === "sim.py" && meta.folder === "Code" && meta.pageCount === zustand().pages.length && meta.pageCount >= 2,
    "Dokument „sim.py“ im Ordner, mehrere Seiten", meta);
  ok(pyNow() === SIM && !fs.existsSync(path.join(proj, "sim.pdf")) && !fs.existsSync(path.join(proj, "sim.py.pdf")),
    "die .py bleibt, wie sie ist, kein PDF daneben", fs.readdirSync(proj));
  ok(fs.readFileSync(path.join(docDir, "stand", "quellen", "sim.py"), "utf8") === SIM, "Stand: die gesetzte .py");
  ok(zustand().ansicht === "a4" && zustand().stapel === "seiten" && JSON.stringify(zustand().inputs || ["sim.py"]).includes("sim.py"),
    "Ansicht A4, je Seite eine", zustand());
  const n = SIM.split("\n").length - 1;
  const rows = standSync().rows.filter((x) => x.n > 0);
  const lines = new Set(rows.map((x) => x.line));
  ok(Array.from({ length: n }, (_, i) => lines.has(i + 1)).every(Boolean) && Math.max(...lines) === n && Math.min(...lines) === 1,
    "jede Codezeile gesetzt, Zeilen der .py", { n, missing: Array.from({ length: n }, (_, i) => i + 1).filter((k) => !lines.has(k)) });
  const longLine = lineOf(SIM, "deliberately long");
  ok(rows.filter((x) => x.line === longLine).length === 2, "lange Zeile: zwei Zeilen im Notizbuch", rows.filter((x) => x.line === longLine));
  ok(rows.every((x) => Number.isFinite(x.x) && Number.isFinite(x.w)) && Math.abs(rows[0].x - 45.35) < 1 && rows[0].w > 380 && rows[0].w < 420,
    "Zeilen mit Lage und Breite (Rand rechts frei)", rows[0]);
  const out = new S.PDFReader(pdfs.get(`/api/pdf/${r.doc}`));
  const names = out.resolve(out.resolve(out.catalog().get("Names")).get("Dests"));
  const keys = out.resolve(names.get("Names")).filter((x) => x instanceof S.Str).map((x) => x.bytes.toString("latin1"));
  ok(keys.includes("nbTeX"), "Sprungmarke nbTeX (Menü wie bei LaTeX)", keys.join(" "));
  ok(/^[\x00-\x7f]*$/.test(fs.readFileSync(path.join(docDir, "python.tex"), "utf8")), "Listing reines ASCII");
  ok(H.findDoc(r.doc)?.file === "sim.py", "Dokument → sim.py");
  ok((await H.build(project, "sim.py", "Test")).unchanged, "ohne Änderung nichts neu");

  // Eine Stelle neben „def step“ → Zeile der .py
  const K = lineOf(SIM, "def step(");
  const before = rowY(K);
  const spotAt = at(before.y - 4);
  const spot = H.sourceSpot(project, "sim.py", { page: spotAt.page, x: 120, y: spotAt.y, w: 200, h: 6 });
  ok(spot && spot.file === "sim.py" && spot.from === K && spot.to === K, "Stelle → Zeile der .py", { spot, K });
  {
    const r1 = rowY(K), r3 = rowY(K + 2), loose = at(r1.top - 3);
    const s3 = H.sourceSpot(project, "sim.py", { page: at(r1.top).page, x: 120, y: at(r1.top).y + 1, w: 200, h: r3.bottom - r1.top - 2 });
    const s1 = H.sourceSpot(project, "sim.py", { page: loose.page, x: 120, y: loose.y, w: 200, h: r1.bottom - r1.top + 6 });
    const margin = H.sourceSpot(project, "sim.py", { page: loose.page, x: 640, y: at(r1.y - 2).y, w: 100, h: 2 });
    ok(s3 && s3.from === K && s3.to === K + 2, "Lasso über drei Zeilen", s3);
    ok(s1 && s1.from === K && s1.to === K, "Lasso ragt in die Nachbarzeilen: nur die Zeile", s1);
    ok(margin && margin.from === K && margin.to === K, "im Rand daneben: die Zeile", margin);
  }

  // Ein Strich rechts neben „def step“, einer neben „def estimate“ (weiter unten); oben fünf Zeilen dazu: beide wandern mit
  const wire = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
  const put = (w) => { const id = L.strokeID(w); strokes.set(id, { doc: r.doc, data: JSON.stringify(w), seq: ++seq }); return id; };
  const E = lineOf(SIM, "def estimate(");
  const beforeE = rowY(E);
  put(wire(640, before.y - 3));
  put(wire(660, beforeE.y - 3));
  clock += 60000;
  const src = SIM.split("\n");
  src.splice(lineOf(SIM, "import random"), 0, "import statistics", "import sys", "", "# helpers", "LOG = []");
  fs.writeFileSync(path.join(proj, "sim.py"), src.join("\n"));
  r = await H.build(project, "sim.py", "Test");
  const after = rowY(K + 5), afterE = rowY(E + 5);
  const ys = [...strokes.values()].map((v) => JSON.parse(v.data)).map((w) => [w.p[0][0], w.p[0][1]]);
  ok(r.ok && r.moved === 2, "zwei Striche verschoben", JSON.stringify(r) + logs.slice(-3).join("\n"));
  ok(ys.some(([x, y]) => x === 640 && Math.abs(y - (after.y - 3)) < 0.6) && ys.some(([x, y]) => x === 660 && Math.abs(y - (afterE.y - 3)) < 0.6),
    "Striche wieder neben ihrer Codezeile", { before, after, beforeE, afterE, ys });
  ok(Math.abs((after.y - before.y) - 5 * (afterE.y - beforeE.y) / 5) < 0.6 && after.y - before.y > 50, "um fünf Zeilen tiefer",
    { d: after.y - before.y });

  // Lücke unter „def step“: Zeilen und Striche darunter rücken, die Lücke hängt an der Zeile der .py
  {
    const lastPub = () => gapReports.filter((g) => Array.isArray(g.gaps)).pop();
    const Kn = K + 5, below = rowY(Kn + 2), tAt = at(rowY(Kn).y);
    gapOps.push({ id: "g1", doc: r.doc, op: "open", page: tAt.page, y: tAt.y + 4, h: 120, pv: zustand().version });
    clock += 60000;
    await H.lueckenTick();
    const g1 = lastPub()?.gaps?.find((g) => g.id === "g1");
    ok(gapOps[0].fertig === "erledigt" && g1 && Math.abs(g1.h - 120) < 0.6, "Lücke in der .py geöffnet", { op: gapOps[0], g1, logs: logs.slice(-3) });
    ok(Math.abs(rowY(Kn + 2).y - (below.y + 120)) < 0.8, "Zeilen darunter um die Lücke gerückt", { below, now: rowY(Kn + 2) });
    ok(JSON.parse(fs.readFileSync(path.join(docDir, "luecken.json"), "utf8")).gaps[0]?.line === Kn &&
      JSON.parse(fs.readFileSync(path.join(docDir, "luecken.json"), "utf8")).gaps[0]?.file === "sim.py", "Lücke hängt an der Zeile der .py");
    const lage = H.luecke(project, "sim.py", "g1");
    ok(lage && lage.gap.file === "sim.py" && lage.gap.line === Kn, "Lage der Lücke für Typeset", lage);
    ok(H.lueckeEntfernen(project, "sim.py", "g1"), "Lücke entfernt");
    clock += 60000;
    r = await H.build(project, "sim.py", "Test");
    ok(r.ok && Math.abs(rowY(Kn + 2).y - below.y) < 0.8, "ohne Lücke wieder wie vorher", { below, now: rowY(Kn + 2) });
  }

  // Annotate neben einer Zeile der .py: rechts im Rand, auf ihrer Höhe
  {
    const info = H.standInfo(project, "sim.py");
    const Kn = K + 5;
    const res = A.latexNotes([{ datei: "sim.py", zeile: Kn, text: "Why p = 0.5 here?" }, { datei: "sim.py", zeile: 9999, text: "x" }],
      { info, file: "sim.py" });
    const note = res.notes[0], row = rowY(Kn);
    ok(info && info.files.size === 1 && [...info.files.values()][0] === "sim.py" && info.a4rows === null, "Stand für Annotate", info && [...info.files]);
    const f = note && L.pageFrames(zustand().pages)[note.page];
    const ny = f ? f.top + note.y * f.height : NaN;
    ok(note && note.page === row.page - 1 && note.x > 0.74 && Math.abs(ny - (row.top - 1)) < 3, "Notiz rechts neben der Zeile", { note, ny, row });
    ok(res.notes.length === 2 && res.problems.some((p) => /9999/.test(p)), "Zeile hinter dem Ende: an die letzte, mit Hinweis", res);
  }

  // Zu groß: Fehler in fehler.txt, kein Dokument
  {
    fs.writeFileSync(path.join(proj, "big.py"), "x = 1\n".repeat(Py.MAX_LINES + 10));
    const rb = await H.build(project, "big.py", "Test");
    ok(!rb.ok && /too large/.test(fs.readFileSync(path.join(proj, ".notizbuch", "big.py", "fehler.txt"), "utf8")) &&
      ![...lib.values()].some((d) => d.title === "big.py"), "zu große .py: Fehler, kein Dokument", rb);
    fs.rmSync(path.join(proj, "big.py"));
  }

  // Eine neue .py: der Lauf setzt sie von selbst (nach der Ruhezeit)
  {
    fs.writeFileSync(path.join(proj, "plot.py"), "import matplotlib.pyplot as plt\n\nplt.plot([1, 2, 3])\nplt.show()\n");
    for (let i = 0; i < 3; i++) { clock += 61000; await H.tick(); }
    const d = [...lib.values()].find((x) => x.title === "plot.py");
    ok(d && d.folder === "Code" && fs.existsSync(path.join(proj, ".notizbuch", "plot.py", "zustand.json")), "neue .py von selbst gesetzt",
      logs.slice(-6).join("\n"));
  }

  // git: die .py im Archiv, das PDF der .tex nicht, __pycache__ nicht
  {
    fs.mkdirSync(path.join(proj, "__pycache__"), { recursive: true });
    fs.writeFileSync(path.join(proj, "__pycache__", "sim.cpython-312.pyc"), "junk");
    const h = await H.commit(project, "Test");
    const ignore = fs.readFileSync(path.join(proj, ".gitignore"), "utf8");
    let tracked = "";
    try { tracked = execFileSync("git", ["ls-files"], { cwd: proj, encoding: "utf8" }); } catch {}
    ok(h && /\/notes\.pdf/.test(ignore) && /__pycache__\//.test(ignore) && !/sim/.test(ignore), ".gitignore", ignore);
    ok(/^sim\.py$/m.test(tracked) && /^lib\/util\.py$/m.test(tracked) && !/__pycache__|\.notizbuch/.test(tracked), "im Archiv", tracked);
  }

  // iCloud-Projekt: .py aus iCloud wird ein Dokument (auch ohne .tex), geht nicht als PDF zurück
  {
    const made = H.createProject("Py Cloud");
    const remote = path.join(icloud, "Claude icloud", "Notizbuch", "Py Cloud");
    const pdir = path.join(local, "Py Cloud");
    ok(made.ok && fs.existsSync(remote), "iCloud-Projekt angelegt", made);
    const calc = "def area(r):\n    return 3.14159 * r ** 2\n";
    fs.writeFileSync(path.join(remote, "calc.py"), calc);
    fs.mkdirSync(path.join(remote, "__pycache__"));
    fs.writeFileSync(path.join(remote, "__pycache__", "calc.cpython-312.pyc"), "junk");
    const cp = L.findProjects(H.cfg().roots).find((p) => p.dir === pdir);
    H.folderSync(cp);
    ok(fs.readFileSync(path.join(pdir, "calc.py"), "utf8") === calc && !fs.existsSync(path.join(pdir, "__pycache__")),
      "aus iCloud geholt, ohne __pycache__", fs.readdirSync(pdir));
    ok(JSON.stringify(L.mainFiles(cp)) === JSON.stringify(["calc.py"]), "iCloud-Projekt: calc.py ist ein Dokument", L.mainFiles(cp));
    const rc = await H.build(cp, "calc.py", "Test");
    ok(rc.ok && lib.get(rc.doc)?.title === "calc.py" && lib.get(rc.doc)?.folder === "Py Cloud", "gesetzt", rc);
    H.folderSync(cp);
    ok(fs.readFileSync(path.join(remote, "calc.py"), "utf8") === calc && !fs.readdirSync(remote).some((f) => /\.pdf$/.test(f)),
      "in iCloud: calc.py unverändert, kein PDF", fs.readdirSync(remote));
    // Am Air geändert: kommt her, wird neu gesetzt
    clock += 60000;
    fs.writeFileSync(path.join(remote, "calc.py"), "import math\n\n" + calc.replace("3.14159", "math.pi"));
    H.folderSync(cp);
    const rc2 = await H.build(cp, "calc.py", "Test");
    ok(rc2.ok && !rc2.unchanged && /math\.pi/.test(fs.readFileSync(path.join(pdir, ".notizbuch", "calc.py", "stand", "quellen", "calc.py"), "utf8")),
      "Änderung aus iCloud neu gesetzt", rc2);
  }
}

console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

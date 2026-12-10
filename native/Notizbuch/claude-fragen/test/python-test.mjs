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
  const ps = Py.pySync(sync, "/p", "/p/.notizbuch/sim.py/python.tex", [{ from: 41, to: 43, py: "/p/sim.py" }]);
  ok(ps.inputs.get(3) === "/p/sim.py" && !ps.inputs.has(1) && ps.inputs.get(2) === "/usr/share/texmf/lmodern.sty" &&
    JSON.stringify(ps.rows.map((r) => [r.tag, r.line])) === JSON.stringify([[3, 1], [3, 3], [2, 7]]), "pySync", ps.rows);

  // Mehrere Dateien (ein Code-Ordner): jede mit ihrem Namen als Überschrift, eigene Zeilennummern, eigene Nummer in SyncTeX
  const A3 = "import numpy as np\n\nx = np.arange(3)\n", B2 = "def g(y):\n    return y + 1\n", C1 = "print(1)\n";
  const multi = Py.listingFiles([{ name: "fig_a.py", text: A3 }, { name: "fig_b.py", text: B2 }, { name: "one.py", text: C1 }],
    "code › plotting (Python)");
  const ml = multi.tex.split("\n");
  const [pa, pb, pc] = multi.parts;
  ok(multi.parts.length === 3 && pa.to - pa.from === 2 && pb.to - pb.from === 1 && pc.to === pc.from && pb.from === pa.to + 2 &&
    pc.from === pb.to + 2, "Teile: Codezeilen je Datei am Stück, dazwischen die Überschrift", multi.parts);
  ok(ml[pa.from - 2] === "\\nbH{fig\\_a.{}py}" && ml[pb.from - 2] === "\\nbH{fig\\_b.{}py}" && ml[pc.from - 2] === "\\nbH{one.{}py}",
    "Überschriften mit dem Dateinamen", [ml[pa.from - 2], ml[pb.from - 2]]);
  ok(ml[pa.from - 1].startsWith("\\nbR{1}{") && ml[pa.to - 1].startsWith("\\nbR{3}{") && ml[pb.from - 1].startsWith("\\nbR{1}{") &&
    ml[pb.to - 1].startsWith("\\nbR{2}{") && ml[pc.from - 1].startsWith("\\nbR{1}{"), "Zeilennummern je Datei ab 1",
    ml.slice(pa.from - 1, pc.to));
  ok(ml[pa.from - 1].endsWith("\\nobreak") && ml[pa.from].endsWith("\\nobreak") && !ml[pa.to - 1].endsWith("\\nobreak") &&
    ml[pb.from - 1].endsWith("\\nobreak") && !ml[pb.to - 1].endsWith("\\nobreak") && !ml[pc.from - 1].endsWith("\\nobreak"),
    "Überschrift bleibt bei den ersten Zeilen, nach der letzten Zeile einer Datei darf die Seite enden", ml.slice(pa.from - 1, pc.to));
  ok(ml.some((l) => l.includes("\\selectfont code\\nbs{1}") && l.includes("plotting\\nbs{1}(Python)\\hss}")) &&
    /^[\x00-\x7f]*$/.test(multi.tex), "Titel des Code-Ordners, reines ASCII", ml.find((l) => /selectfont code/.test(l)));
  const msync = { inputs: new Map([[1, "/p/.notizbuch/code--plotting.py-ordner/python.tex"], [5, "/usr/share/texmf/x.sty"]]),
    rows: [pa.from - 1, pa.from, pa.to, pb.from - 1, pb.from, pb.to, pc.from].map((line) => ({ tag: 1, line, page: 1, n: 2 })) };
  const mp = Py.pySync(msync, "/p", "/p/.notizbuch/code--plotting.py-ordner/python.tex", multi.parts.map((x, i) =>
    ({ ...x, py: `/p/code/plotting/${["fig_a.py", "fig_b.py", "one.py"][i]}` })));
  ok(JSON.stringify(mp.rows.map((r) => [mp.inputs.get(r.tag).split("/").pop(), r.line])) ===
    JSON.stringify([["fig_a.py", 1], ["fig_a.py", 3], ["fig_b.py", 1], ["fig_b.py", 2], ["one.py", 1]]) &&
    new Set(mp.rows.map((r) => r.tag)).size === 3 && mp.rows.every((r) => r.tag > 5), "pySync mit mehreren Dateien (Überschriften fallen weg)",
    mp.rows);
  const huge = Py.listingFiles([0, 1, 2].map((i) => ({ name: `p${i}.py`, text: "x = 1\n".repeat(4000) })), "big (Python)");
  ok(huge.error && /big \(Python\) is too large/.test(huge.error) && Py.MAX_LINES < 4000 * 3 && 4000 < Py.MAX_LINES,
    "Code-Ordner zu groß: Fehler mit seinem Titel", huge.error);
  ok(!Py.listing(A3, "a.py").tex.split("\n").some((l) => l.startsWith("\\nbH{")), "eine .py allein: keine Überschrift");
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
  ok(JSON.stringify(L.mainFiles(mk("G", { ordner: "G", dateien: ["paper.tex", "sim.py", "lib/util.py", "lib", "nope/"] }, all))) ===
    JSON.stringify(["paper.tex", "sim.py", "lib/util.py"]), "\"dateien\": genannte .py, Ordner nur mit Code darin");
  ok(L.pythonOn(), "python.mjs geladen");

  // .py in Unterordnern: je Ordner ein Dokument (Code-Ordner), ohne Pakete, Caches, Verstecktes, leere Dateien, zu Tiefes
  const nested = { "paper.tex": tex, "code/__init__.py": "", "code/run.py": "import sys\n", "code/plotting/fig1.py": "a = 1\n",
    "code/plotting/fig2.py": "b = 2\n", "code/plotting/__init__.py": "\n", "code/plotting/__pycache__/x.py": "c = 3\n",
    "code/venv/lib/site.py": "d = 4\n", "code/.hidden/h.py": "e = 5\n", "pkg/__init__.py": "  \n", "pkg/data.csv": "1,2\n",
    "a/b/c/d/deep.py": "f = 6\n", "a/b/c/d/e/deeper.py": "g = 7\n", "Scientific Background/Delayed Halftime/repro.py": "h = 8\n",
    "sim.py": "x = 1\n" };
  const H1 = mk("H", { ordner: "H" }, nested);
  L.forgetScans();
  ok(JSON.stringify(L.mainFiles(H1)) === JSON.stringify(["paper.tex", "sim.py", "Scientific Background/Delayed Halftime/", "a/b/c/d/",
    "code/", "code/plotting/"]), "Code-Ordner: je Unterordner mit Code ein Dokument", L.mainFiles(H1));
  ok(JSON.stringify(L.codeFiles(H1, "code/plotting/")) === JSON.stringify(["code/plotting/fig1.py", "code/plotting/fig2.py"]) &&
    JSON.stringify(L.codeFiles(H1, "code/")) === JSON.stringify(["code/run.py"]) && JSON.stringify(L.codeFiles(H1, "sim.py")) === '["sim.py"]' &&
    L.codeFiles(H1, "gibts/").length === 0, "die .py eines Dokuments", L.codeFiles(H1, "code/plotting/"));
  ok(L.docName("code/plotting/") === "code--plotting.py-ordner" && L.docName("sim.py") === "sim.py" && L.docName("paper.tex") === "paper" &&
    /^Scientific_Background--Delayed_Halftime\.py-ordner-[0-9a-f]{6}$/.test(L.docName("Scientific Background/Delayed Halftime/")) &&
    L.docName("Scientific Background/Delayed Halftime/") !== L.docName("Scientific_Background/Delayed_Halftime/"),
    "Ordner der Dokumente unter .notizbuch: flach, ohne Leerzeichen, eindeutig", L.docName("Scientific Background/Delayed Halftime/"));
  ok(L.codeTitle("code/plotting/") === "code › plotting (Python)" && L.codeTitle("sim.py") === "sim.py" &&
    L.codeTitle("code/run.py") === "code › run.py" && !L.codeTitle("a/b/c/d/").includes("/"), "Titel ohne „/“", L.codeTitle("code/plotting/"));
  ok(L.isCode("code/") && L.isCode("x.py") && !L.isCode("x.tex") && L.isPyDir("code/") && !L.isPyDir("x.py"), "isCode, isPyDir");
  ok(JSON.stringify(L.mainFiles({ ...H1, cfg: { ordner: "H", python: ["code/plotting", "./code/run.py", "../x", "pkg", "nope/", "/code/"] } })) ===
    JSON.stringify(["paper.tex", "code/", "code/plotting/", "code/run.py"]), "\"python\": Liste, nur Genanntes",
    L.mainFiles({ ...H1, cfg: { ordner: "H", python: ["code/plotting", "./code/run.py", "../x", "pkg", "nope/", "/code/"] } }));
  ok(JSON.stringify(L.mainFiles({ ...H1, cfg: { ordner: "H", python: false } })) === '["paper.tex"]', "\"python\": false: kein Code");
  const noTex = mk("I", { ordner: "I" }, { "code/run.py": "x = 1\n", "notes.md": "" });
  ok(L.mainFiles(noTex).length === 0, "ohne LaTeX auch kein Code-Ordner");
  // Eine neue .py in einem Ordner: nach dem Vergessen (sonst höchstens 20 s später) dabei
  L.codeFiles(H1, "code/plotting/");
  fs.writeFileSync(path.join(H1.dir, "code", "plotting", "fig3.py"), "c = 3\n");
  ok(L.codeFiles(H1, "code/plotting/").length === 2, "gemerkt (höchstens 20 s)");
  L.forgetScans();
  ok(L.codeFiles(H1, "code/plotting/").length === 3, "neu gelesen: die neue .py dabei");
  fs.writeFileSync(path.join(H1.dir, "code", "plotting", "fig10.py"), "d = 4\n");
  L.forgetScans();
  ok(L.codeFiles(H1, "code/plotting/").map((f) => path.posix.basename(f)).join(" ") === "fig1.py fig2.py fig3.py fig10.py",
    "Reihenfolge wie man sie liest (fig10 nach fig3)", L.codeFiles(H1, "code/plotting/"));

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
  ok(project && JSON.stringify(L.mainFiles(project)) === JSON.stringify(["notes.tex", "sim.py", "lib/"]),
    "Projekt mit .tex, .py und einem Code-Ordner", project && L.mainFiles(project));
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

  // Ein Code-Ordner (Wahl 10.12.: die .py liegen bei Mathias in Unterordnern wie code/plotting): alle .py darin in einem
  // Dokument, jede mit ihrem Namen als Überschrift und ihren eigenen Zeilennummern
  {
    const an = path.join(root, "ClaudeCode", "Analyse");
    const plot = path.join(an, "code", "plotting");
    fs.mkdirSync(path.join(plot, "__pycache__"), { recursive: true });
    fs.writeFileSync(path.join(an, "notizbuch.json"), JSON.stringify({ ordner: "Analyse" }));
    fs.writeFileSync(path.join(an, "paper.tex"), "\\documentclass{article}\\begin{document}Paper\\end{document}\n");
    const FA = ['"""Figure A: payoff of the stopping rule."""', "import numpy as np", "import matplotlib.pyplot as plt", "",
      ...Array.from({ length: 14 }, (_, i) => `y${i} = np.sin(${i} * np.pi / 14)  # point ${i}`), "", "plt.plot([y0, y1, y2])",
      'plt.savefig("fig_a.pdf")', ""].join("\n");
    const FB = ['"""Figure B: value function."""', "import numpy as np", "", "def value(x, r=0.05):", "    return np.exp(-r * x)", "",
      ...Array.from({ length: 50 }, (_, i) => `V${i} = value(${i})`), ""].join("\n");
    fs.writeFileSync(path.join(plot, "fig_a.py"), FA);
    fs.writeFileSync(path.join(plot, "fig_b.py"), FB);
    fs.writeFileSync(path.join(plot, "__init__.py"), "");
    fs.writeFileSync(path.join(plot, "__pycache__", "fig_a.cpython-312.pyc"), "junk");
    L.forgetScans();
    const ap = L.findProjects(H.cfg().roots).find((p) => p.dir === an);
    ok(ap && JSON.stringify(L.mainFiles(ap)) === JSON.stringify(["paper.tex", "code/plotting/"]), "Analyse: paper.tex und der Code-Ordner",
      ap && L.mainFiles(ap));
    const KEY = "code/plotting/", dd = path.join(an, ".notizbuch", "code--plotting.py-ordner");
    const RA = "code/plotting/fig_a.py", RB = "code/plotting/fig_b.py";
    const t1 = Date.now();
    let rb = await H.build(ap, KEY, "Test");
    console.log(`(Code-Ordner gesetzt in ${Date.now() - t1} ms)`);
    ok(rb.ok && rb.doc, "Code-Ordner gesetzt", JSON.stringify(rb) + "\n" + logs.slice(-3).join("\n") +
      (fs.existsSync(path.join(dd, "fehler.txt")) ? fs.readFileSync(path.join(dd, "fehler.txt"), "utf8") : ""));
    if (rb.ok) {
      const doc = rb.doc;
      const zz = () => JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8"));
      const ss = () => S.syncFromJSON(fs.readFileSync(path.join(dd, "stand", "sync.json"), "utf8"));
      const relOf = (sy, r) => { const p = sy.inputs.get(r.tag); return p ? path.relative(an, path.resolve(an, p)) : null; };
      /// Wo Zeile k der Datei rel steht (erste gesetzte Zeile; ganzes Dokument)
      const rowF = (rel, k) => {
        const sy = ss(), row = sy.rows.find((x) => x.n > 0 && x.line === k && relOf(sy, x) === rel);
        const f = L.pageFrames(zz().pages)[row.page - 1];
        return { y: f.top + row.v * f.scale, top: f.top + row.top * f.scale, bottom: f.top + row.bottom * f.scale, page: row.page };
      };
      const atF = (yAll) => {
        const frames = L.pageFrames(zz().pages);
        let page = 0;
        frames.forEach((f, i) => { if (f.top <= yAll) page = i; });
        return { page, y: yAll - frames[page].top };
      };
      const m = lib.get(doc);
      ok(m.title === "code › plotting (Python)" && m.folder === "Analyse" && m.pageCount === zz().pages.length && m.pageCount >= 2,
        "Dokument „code › plotting (Python)“ im Ordner Analyse, zwei Seiten", m);
      const q = (rel) => { try { return fs.readFileSync(path.join(dd, "stand", "quellen", rel), "utf8"); } catch { return null; } };
      ok(q(RA) === FA && q(RB) === FB && q("code/plotting/__init__.py") === null, "Stand: beide .py, ohne die leere",
        fs.readdirSync(path.join(dd, "stand", "quellen", "code", "plotting")));
      ok(!fs.readdirSync(plot).some((f) => f.endsWith(".pdf")) && !fs.readdirSync(path.join(an, "code")).some((f) => f.endsWith(".pdf")),
        "kein PDF neben dem Code", fs.readdirSync(plot));
      ok(H.findDoc(doc)?.file === KEY, "Dokument → Code-Ordner", H.findDoc(doc));
      ok((await H.build(ap, KEY, "Test")).unchanged, "ohne Änderung nichts neu");
      const sy = ss();
      const nA = FA.split("\n").length - 1, nB = FB.split("\n").length - 1;
      const linesA = new Set(sy.rows.filter((r) => r.n > 0 && relOf(sy, r) === RA).map((r) => r.line));
      const linesB = new Set(sy.rows.filter((r) => r.n > 0 && relOf(sy, r) === RB).map((r) => r.line));
      ok(linesA.size === nA && Math.max(...linesA) === nA && linesB.size === nB && Math.max(...linesB) === nB,
        "jede Zeile beider Dateien, mit ihren eigenen Nummern", { nA, nB, a: linesA.size, b: linesB.size });
      const aLast = rowF(RA, nA), b1 = rowF(RB, 1), a2 = rowF(RA, nA - 1);
      ok(b1.top > aLast.bottom && (b1.page > aLast.page || b1.y - aLast.y > 2.5 * (aLast.y - a2.y)),
        "fig_b.py unter fig_a.py, mit Platz für die Überschrift", { aLast, b1, pitch: aLast.y - a2.y });
      const ptex = fs.readFileSync(path.join(dd, "python.tex"), "utf8");
      ok(/^\\nbH\{fig\\_a\.\{\}py\}$/m.test(ptex) && /^\\nbH\{fig\\_b\.\{\}py\}$/m.test(ptex) && /^[\x00-\x7f]*$/.test(ptex),
        "Listing: Überschriften, reines ASCII");

      // Stellen → Datei und Zeile
      const K = lineOf(FB, "return np.exp"), rk = rowF(RB, K), ak = atF(rk.y - 4);
      const sp = H.sourceSpot(ap, KEY, { page: ak.page, x: 120, y: ak.y, w: 200, h: 6 });
      ok(sp && sp.file === RB && sp.from === K && sp.to === K, "Stelle in fig_b.py → ihre Zeile", { sp, K });
      const a10 = rowF(RA, 10), at10 = atF(a10.y - 4);
      const sp10 = H.sourceSpot(ap, KEY, { page: at10.page, x: 120, y: at10.y, w: 200, h: 6 });
      ok(sp10 && sp10.file === RA && sp10.from === 10 && sp10.to === 10, "Stelle in fig_a.py → ihre Zeile", sp10);
      const b3 = rowF(RB, 3);
      if (aLast.page === b3.page) {
        const top = atF(aLast.top + 1);
        const cross = H.sourceSpot(ap, KEY, { page: top.page, x: 120, y: top.y, w: 300, h: b3.bottom - aLast.top - 2 });
        ok(cross && cross.file === RB && cross.from === 1 && cross.to === 3, "Lasso über das Ende von fig_a.py in fig_b.py: die Datei mit den meisten Zeilen",
          cross);
      } else ok(false, "Test braucht das Ende von fig_a.py und den Anfang von fig_b.py auf einer Seite", { aLast, b3 });

      // Annotate: "datei" genügt als Name ohne Ordner; ohne "datei" die Datei der markierten Stelle
      const info = H.standInfo(ap, KEY);
      ok(info && JSON.stringify([...info.files.values()].sort()) === JSON.stringify([RA, RB]), "Stand für Annotate: beide Dateien",
        info && [...info.files.values()]);
      const res = A.latexNotes([{ datei: "fig_b.py", zeile: K, text: "Why r = 0.05?" }, { zeile: 3, text: "unused import?" }],
        { info, file: KEY, spot: { file: RA, from: 3, to: 3 } });
      const noteY = (nt) => { const f = L.pageFrames(zz().pages)[nt.page]; return f.top + nt.y * f.height; };
      const [n1, n2] = res.notes;
      const a3 = rowF(RA, 3);
      ok(res.notes.length === 2 && n1.page === rk.page - 1 && Math.abs(noteY(n1) - (rk.top - 1)) < 3 && n1.x > 0.74 &&
        n2.page === a3.page - 1 && Math.abs(noteY(n2) - (a3.top - 1)) < 3, "Notizen neben fig_b.py Zeile K und fig_a.py Zeile 3",
        { res, rk, a3 });

      // Striche neben fig_a.py Zeile 15 und fig_b.py Zeile 40 (Seite 2); fig_a.py bekommt oben vier Zeilen: beide rücken mit
      const wire2 = (x, y) => ({ ink: "pen", c: [0, 0, 0, 1], p: [[x, y, 0, 2, 2, 1, 1, 0, 0], [x + 20, y + 3, 0.1, 2, 2, 1, 1, 0, 0]], pk: "QQ==" });
      const putTo = (w) => { const id = L.strokeID(w); strokes.set(id, { doc, data: JSON.stringify(w), seq: ++seq }); return id; };
      const sa = rowF(RA, 15), sb = rowF(RB, 40);
      putTo(wire2(640, sa.y - 3));
      putTo(wire2(660, sb.y - 3));
      clock += 60000;
      const fa2 = FA.split("\n");
      fa2.splice(3, 0, "import math", "import sys", "", "# helpers");
      fs.writeFileSync(path.join(plot, "fig_a.py"), fa2.join("\n"));
      rb = await H.build(ap, KEY, "Test");
      const sa2 = rowF(RA, 19), sb2 = rowF(RB, 40);
      const ys = [...strokes.values()].filter((v) => v.doc === doc).map((v) => JSON.parse(v.data)).map((w) => [w.p[0][0], w.p[0][1]]);
      ok(rb.ok && rb.moved === 2, "zwei Striche verschoben", JSON.stringify(rb) + logs.slice(-3).join("\n"));
      ok(ys.some(([x, y]) => x === 640 && Math.abs(y - (sa2.y - 3)) < 0.6) && ys.some(([x, y]) => x === 660 && Math.abs(y - (sb2.y - 3)) < 0.6) &&
        sb2.y - sb.y > 40, "beide wieder neben ihrer Zeile (auch in der zweiten Datei)", { sa, sa2, sb, sb2, ys });

      // Lücke in fig_b.py: hängt an deren Zeile
      {
        const bk = rowF(RB, K), tAt = atF(bk.y);
        gapOps.push({ id: "g2", doc, op: "open", page: tAt.page, y: tAt.y + 4, h: 90, pv: zz().version });
        clock += 60000;
        await H.lueckenTick();
        const g = JSON.parse(fs.readFileSync(path.join(dd, "luecken.json"), "utf8")).gaps.find((x) => x.id === "g2");
        ok(gapOps.find((o) => o.id === "g2").fertig === "erledigt" && g && g.file === RB && g.line === K, "Lücke hängt an fig_b.py Zeile K",
          { g, op: gapOps.find((o) => o.id === "g2") });
        ok(H.lueckeEntfernen(ap, KEY, "g2"), "Lücke entfernt");
        clock += 60000;
        rb = await H.build(ap, KEY, "Test");
        ok(rb.ok, "ohne Lücke neu gesetzt", rb);
      }

      // Eine neue .py im Ordner: kommt von selbst ins selbe Dokument
      fs.writeFileSync(path.join(plot, "fig_c.py"), "import numpy as np\n\nprint(np.pi)\n");
      L.forgetScans();
      for (let i = 0; i < 3; i++) { clock += 61000; await H.tick(); }
      ok(q("code/plotting/fig_c.py") !== null && zz().doc === doc && [...lib.values()].filter((d) => d.title === "code › plotting (Python)").length === 1,
        "neue .py im Ordner: dasselbe Dokument, neu gesetzt", logs.slice(-6).join("\n"));
      // Eine weg: auch
      fs.rmSync(path.join(plot, "fig_c.py"));
      L.forgetScans();
      clock += 60000;
      rb = await H.build(ap, KEY, "Test");
      ok(rb.ok && !rb.unchanged && q("code/plotting/fig_c.py") === null && q(RB) === FB, "gelöschte .py: aus dem Dokument", rb);

      // Zu viel Code in einem Ordner: Fehler, kein Dokument
      const big = path.join(an, "code", "big");
      fs.mkdirSync(big, { recursive: true });
      for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(big, `p${i}.py`), "x = 1\n".repeat(4000));
      L.forgetScans();
      const rbig = await H.build(ap, "code/big/", "Test");
      ok(!rbig.ok && /too large/.test(fs.readFileSync(path.join(an, ".notizbuch", "code--big.py-ordner", "fehler.txt"), "utf8")) &&
        ![...lib.values()].some((d) => d.title === "code › big (Python)"), "zu viel Code: Fehler, kein Dokument", rbig);
      const fails = () => logs.filter((l) => l.includes("Analyse/code/big/ lässt sich nicht setzen")).length;
      const f0 = fails();
      for (let i = 0; i < 3; i++) { clock += 61000; await H.tick(); }
      ok(f0 === 1 && fails() === 1, "nicht immer wieder versucht, solange sich nichts ändert", { f0, now: fails() });
      fs.writeFileSync(path.join(big, "p2.py"), "x = 1\n".repeat(100));
      for (let i = 0; i < 3; i++) { clock += 61000; await H.tick(); }
      ok(fails() === 1 && [...lib.values()].some((d) => d.title === "code › big (Python)"), "nach einer Änderung wieder: jetzt klein genug",
        logs.slice(-4).join("\n"));
      fs.rmSync(big, { recursive: true });
      L.forgetScans();

      // git: der Code im Archiv, __pycache__ nicht
      const h = await H.commit(ap, "Test");
      let tracked = "";
      try { tracked = execFileSync("git", ["ls-files"], { cwd: an, encoding: "utf8" }); } catch {}
      ok(h && /^code\/plotting\/fig_a\.py$/m.test(tracked) && /^code\/plotting\/fig_b\.py$/m.test(tracked) && !/__pycache__|\.notizbuch/.test(tracked),
        "im Archiv", tracked);
    }
  }
}

console.log(`${pass} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

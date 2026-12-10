// BetterNotes – Python-Dateien als Dokumente im Notizbuch (geladen von latex.mjs).
//
// Mathias' Wunsch 10.12.: „in latex foldern im notizbuch auch python files anzeigen, notizen für mich dazu machen, mit
// ask fragen stellen, mit edit dich zu edits auffordern“. Jede .py direkt in einem LaTeX-Ordner wird darum wie eine .tex
// gesetzt: Aus ihr entsteht ein LaTeX-Listing (listing(): Zeilennummern, Farben, A4 mit breitem rechten Rand für seine
// Notizen), in dem jede Codezeile genau eine Zeile der erzeugten .tex ist. SyncTeX ordnet jede gesetzte Zeile dann einer
// Zeile dieser .tex zu, und pySync() macht daraus die Zeile in der .py (Zeile − Versatz). Alles Weitere geht wie bei
// LaTeX: Striche wandern beim Neusetzen mit ihrer Codezeile mit, Ask/Edit/Suggestion an einer Stelle nennen dem Claude
// des Ordners Datei und Zeilen, Annotate schreibt in den Rand neben die genannte Zeile, Lücken öffnen sich zwischen Zeilen.
//
// Gesetzt wird mit pdfLaTeX und Latin Modern Mono (lmodern, in jeder TeX-Installation). Die .tex ist reines ASCII: Jedes
// andere Zeichen wird hier übersetzt (Umlaute, Griechisch, Pfeile, …) und steht in einem Kästchen von genau einer Spalte,
// damit die Spalten stimmen; was es nicht gibt (Emoji), wird ein graues Kästchen. Lange Zeilen bricht listing() selbst um
// (nach COLS Spalten), die Fortsetzung beginnt eingerückt hinter einem Pfeil in der Spalte der Zeilennummern.

import path from "node:path";

/// Spalten für Code je Zeile; davor 4 Spalten Zeilennummer und 2 Spalten Abstand
export const COLS = 80;
const NUM = 4, GAP = 2;
/// Größte .py, die ein Dokument wird (größer: Fehler „zu groß“ in fehler.txt, wie eine .tex, die sich nicht setzen lässt)
export const MAX_LINES = 5000;
export const MAX_BYTES = 400000;
const TAB = 4;

// ---------- Python zerlegen (nur fürs Einfärben) ----------

const KEYWORDS = new Set(("False None True and as assert async await break class continue def del elif else except " +
  "finally for from global if import in is lambda nonlocal not or pass raise return try while with yield").split(" "));
const BUILTINS = new Set(("abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex " +
  "delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id " +
  "input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print " +
  "property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip " +
  "__import__ __name__ NotImplemented Ellipsis Exception BaseException ArithmeticError AssertionError AttributeError " +
  "EOFError ImportError ModuleNotFoundError IndexError KeyError KeyboardInterrupt LookupError MemoryError NameError " +
  "NotImplementedError OSError OverflowError RecursionError RuntimeError StopIteration SyntaxError SystemExit TypeError " +
  "UnboundLocalError UnicodeError ValueError ZeroDivisionError FileNotFoundError PermissionError TimeoutError Warning " +
  "UserWarning DeprecationWarning").split(" "));
const STRING_START = /^([rRbBuUfF]{0,2})('''|"""|'|")/;
const PREFIX_OK = /^(|r|u|b|f|br|rb|fr|rf)$/i;
const NUMBER = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/;
const IDENT = /^[\p{L}_][\p{L}\p{N}_]*/u;
const DECORATOR = /^@[\p{L}_][\p{L}\p{N}_.]*/u;

/// Wo ein String endet, der bei from weitergeht (q: sein Anführungszeichen); -1: nicht in dieser Zeile. Ein Backslash
/// schützt das nächste Zeichen, auch in r"…" (dort endet r"\"" ebenso nicht beim zweiten ")
function stringEnd(line, from, q) {
  for (let j = from; j < line.length; j++) {
    if (line[j] === "\\") { j++; continue; }
    if (line.startsWith(q, j)) return j + q.length;
  }
  return -1;
}

/// Eine Zeile in Stücke {k, t} zerlegen. k: plain, kw (Schlüsselwort), bi (eingebaut), name (nach def/class), str,
/// com (Kommentar), num, deco. state: {q} – ein String aus der Zeile davor ist noch offen. Ergebnis {tokens, state}
export function tokenize(line, state = {}) {
  const out = [];
  const push = (k, t) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.k === k) last.t += t;
    else out.push({ k, t });
  };
  let i = 0;
  if (state.q) {
    const end = stringEnd(line, 0, state.q);
    if (end < 0) {
      push("str", line);
      // Ein einfacher String geht nur mit einem Backslash am Zeilenende weiter
      return { tokens: out, state: state.q.length === 3 || line.endsWith("\\") ? { q: state.q } : {} };
    }
    push("str", line.slice(0, end));
    i = end;
  }
  const indent = /^\s*/.exec(line)[0].length;
  let after = null; // def bzw. class: das nächste Wort ist ein Name
  while (i < line.length) {
    const rest = line.slice(i);
    const c = line[i];
    if (c === "#") { push("com", rest); break; }
    const s = STRING_START.exec(rest);
    if (s && PREFIX_OK.test(s[1]) && (!s[1] || i === 0 || !/[\p{L}\p{N}_]/u.test(line[i - 1]))) {
      const q = s[2];
      const end = stringEnd(line, i + s[0].length, q);
      if (end < 0) {
        push("str", rest);
        return { tokens: out, state: q.length === 3 || line.endsWith("\\") ? { q } : {} };
      }
      push("str", line.slice(i, end));
      i = end;
      after = null;
      continue;
    }
    const prev = i > 0 ? line[i - 1] : "";
    if (/[0-9.]/.test(c) && !/[\p{L}\p{N}_]/u.test(prev)) {
      const n = NUMBER.exec(rest);
      if (n && n[0] !== ".") { push("num", n[0]); i += n[0].length; after = null; continue; }
    }
    if (c === "@" && i === indent) {
      const d = DECORATOR.exec(rest);
      if (d) { push("deco", d[0]); i += d[0].length; continue; }
    }
    const w = IDENT.exec(rest);
    if (w) {
      const word = w[0];
      let k = "plain";
      if (after) k = "name";
      else if (KEYWORDS.has(word)) k = "kw";
      else if (BUILTINS.has(word) && !/\.\s*$/.test(line.slice(0, i))) k = "bi";
      push(k, word);
      after = word === "def" || word === "class" ? word : null;
      i += word.length;
      continue;
    }
    push("plain", c);
    if (!/\s/.test(c)) after = null;
    i++;
  }
  return { tokens: out, state: {} };
}

/// Welche Zeilen zu einem Vorschlag gehören (grün): ein Kommentar „# Suggestion: …“ (so schreibt der Claude des Ordners
/// Vorschläge in eine .py) und die Kommentarzeilen gleicher Einrückung direkt darunter. lines: die Zeilen (Tabs schon
/// ersetzt), inString: je Zeile, ob sie in einem String beginnt. Ergebnis: Set der Zeilen (ab 0)
export function suggestionLines(lines, inString = []) {
  const out = new Set();
  let indent = -1;
  lines.forEach((l, i) => {
    const m = /^(\s*)#/.exec(l);
    if (!m || inString[i]) { indent = -1; return; }
    if (/^\s*#\s*suggestion\b/i.test(l)) { indent = m[1].length; out.add(i); return; }
    if (indent >= 0 && m[1].length === indent) out.add(i);
    else indent = -1;
  });
  return out;
}

// ---------- Zeichen für LaTeX ----------

const ASCII = {
  "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", "$": "\\$", "%": "\\%", "&": "\\&", "#": "\\#", "_": "\\_",
  "^": "\\textasciicircum{}", "~": "\\textasciitilde{}", "'": "\\textquotesingle{}", "`": "\\textasciigrave{}",
  "\"": "\\textquotedbl{}", "<": "\\textless{}", ">": "\\textgreater{}", "|": "\\textbar{}",
  // Ohne Ligaturen (-- und --- würden Striche, ,, und << in T1 Anführungszeichen)
  "-": "-{}", ",": ",{}", "!": "!{}", "?": "?{}", ".": ".{}",
};
const ACCENTS = {
  "̀": "\\`", "́": "\\'", "̂": "\\^", "̃": "\\~", "̄": "\\=", "̆": "\\u", "̇": "\\.",
  "̈": "\\\"", "̊": "\\r", "̋": "\\H", "̌": "\\v", "̧": "\\c", "̨": "\\k",
};
const LETTERS = {
  "ß": "\\ss{}", "æ": "\\ae{}", "Æ": "\\AE{}", "œ": "\\oe{}", "Œ": "\\OE{}", "ø": "\\o{}", "Ø": "\\O{}", "ł": "\\l{}",
  "Ł": "\\L{}", "ð": "\\dh{}", "Ð": "\\DH{}", "þ": "\\th{}", "Þ": "\\TH{}", "ı": "\\i{}", "ŋ": "\\ng{}", "Ŋ": "\\NG{}",
  "đ": "\\dj{}", "Đ": "\\DJ{}", "ẞ": "SS",
};
const TEXT_SYMBOLS = {
  "¡": "\\textexclamdown{}", "¿": "\\textquestiondown{}", "«": "\\guillemotleft{}", "»": "\\guillemotright{}",
  "‹": "\\guilsinglleft{}", "›": "\\guilsinglright{}", "„": "\\quotedblbase{}", "‚": "\\quotesinglbase{}",
  "“": "\\textquotedblleft{}", "”": "\\textquotedblright{}", "‘": "\\textquoteleft{}", "’": "\\textquoteright{}",
  "–": "\\textendash{}", "—": "\\textemdash{}", "°": "\\textdegree{}", "€": "\\texteuro{}", "£": "\\textsterling{}",
  "¥": "\\textyen{}", "¢": "\\textcent{}", "§": "\\S{}", "¶": "\\P{}", "©": "\\textcopyright{}", "®": "\\textregistered{}",
  "™": "\\texttrademark{}", "†": "\\textdagger{}", "‡": "\\textdaggerdbl{}", "•": "\\textbullet{}",
  "·": "\\textperiodcentered{}", "¬": "\\textlnot{}", "±": "\\textpm{}", "×": "\\texttimes{}", "÷": "\\textdiv{}",
  "µ": "\\textmu{}", "¹": "\\textonesuperior{}", "²": "\\texttwosuperior{}", "³": "\\textthreesuperior{}",
  "¼": "\\textonequarter{}", "½": "\\textonehalf{}", "¾": "\\textthreequarters{}", "‰": "\\textperthousand{}",
  "¦": "\\textbrokenbar{}", "¤": "\\textcurrency{}", "ª": "\\textordfeminine{}", "º": "\\textordmasculine{}",
  "…": "\\scalebox{.45}[1]{\\textellipsis}", "′": "\\textquotesingle{}", "″": "\\textquotedbl{}",
};
const MATH = {
  "α": "\\alpha", "β": "\\beta", "γ": "\\gamma", "δ": "\\delta", "ε": "\\varepsilon", "ϵ": "\\epsilon", "ζ": "\\zeta",
  "η": "\\eta", "θ": "\\theta", "ϑ": "\\vartheta", "ι": "\\iota", "κ": "\\kappa", "λ": "\\lambda", "μ": "\\mu", "ν": "\\nu",
  "ξ": "\\xi", "ο": "o", "π": "\\pi", "ϖ": "\\varpi", "ρ": "\\rho", "ϱ": "\\varrho", "σ": "\\sigma", "ς": "\\varsigma",
  "τ": "\\tau", "υ": "\\upsilon", "φ": "\\varphi", "ϕ": "\\phi", "χ": "\\chi", "ψ": "\\psi", "ω": "\\omega",
  "Γ": "\\Gamma", "Δ": "\\Delta", "Θ": "\\Theta", "Λ": "\\Lambda", "Ξ": "\\Xi", "Π": "\\Pi", "Σ": "\\Sigma",
  "Υ": "\\Upsilon", "Φ": "\\Phi", "Ψ": "\\Psi", "Ω": "\\Omega", "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H",
  "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Χ": "X",
  "→": "\\to", "←": "\\leftarrow", "↔": "\\leftrightarrow", "↑": "\\uparrow", "↓": "\\downarrow", "⇒": "\\Rightarrow",
  "⇐": "\\Leftarrow", "⇔": "\\Leftrightarrow", "↦": "\\mapsto", "↪": "\\hookrightarrow", "≤": "\\le", "≥": "\\ge",
  "≠": "\\ne", "≈": "\\approx", "≡": "\\equiv", "∼": "\\sim", "≃": "\\simeq", "≅": "\\cong", "∝": "\\propto",
  "∞": "\\infty", "∑": "\\sum", "∏": "\\prod", "∫": "\\int", "√": "\\surd", "∂": "\\partial", "∇": "\\nabla",
  "∈": "\\in", "∉": "\\notin", "∋": "\\ni", "⊂": "\\subset", "⊃": "\\supset", "⊆": "\\subseteq", "⊇": "\\supseteq",
  "∪": "\\cup", "∩": "\\cap", "∅": "\\emptyset", "∀": "\\forall", "∃": "\\exists", "∧": "\\wedge", "∨": "\\vee",
  "⊕": "\\oplus", "⊗": "\\otimes", "∘": "\\circ", "∗": "\\ast", "⋅": "\\cdot", "∓": "\\mp", "⟨": "\\langle",
  "⟩": "\\rangle", "‖": "\\|", "ℕ": "\\mathbb{N}", "ℤ": "\\mathbb{Z}", "ℚ": "\\mathbb{Q}", "ℝ": "\\mathbb{R}",
  "ℂ": "\\mathbb{C}", "ℓ": "\\ell", "✓": "\\checkmark", "✔": "\\checkmark", "✗": "\\times", "✘": "\\times",
  "□": "\\square", "■": "\\blacksquare", "★": "\\bigstar", "♠": "\\spadesuit", "♥": "\\heartsuit",
  "♦": "\\diamondsuit", "♣": "\\clubsuit", "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil",
  "−": "-",
};
/// Zeichen ohne eigene Spalte (im Editor unsichtbar): weg
const ZERO_WIDTH = /[​-‏⁠﻿̀-ͯ­]/u;

/// Ein Zeichen als LaTeX (ASCII). Alles außer druckbarem ASCII steht in \nbu{…}: einem Kästchen von einer Spalte
export function texChar(ch) {
  if (ch === " " || ch === " ") return "\\nbs{1}";
  if (ASCII[ch] !== undefined) return ASCII[ch];
  const cp = ch.codePointAt(0);
  if (cp >= 0x21 && cp <= 0x7e) return ch;
  if (LETTERS[ch]) return `\\nbu{${LETTERS[ch]}}`;
  if (TEXT_SYMBOLS[ch]) return `\\nbu{${TEXT_SYMBOLS[ch]}}`;
  if (MATH[ch]) return `\\nbu{\\ensuremath{${MATH[ch]}}}`;
  const d = ch.normalize("NFD");
  if (d.length === 2 && /[A-Za-z]/.test(d[0]) && ACCENTS[d[1]]) {
    const base = d[0] === "i" && d[1] !== "̨" ? "\\i" : d[0] === "j" ? "\\j" : d[0];
    return `\\nbu{${ACCENTS[d[1]]}{${base}}}`;
  }
  return "\\nbX{}";
}

/// Text als LaTeX: Leerzeichen als feste Abstände (\nbs{n}: n Spalten)
export function texText(s) {
  let out = "", spaces = 0;
  for (const ch of s) {
    if (ch === " " || ch === " ") { spaces++; continue; }
    if (spaces) { out += `\\nbs{${spaces}}`; spaces = 0; }
    out += texChar(ch);
  }
  if (spaces) out += `\\nbs{${spaces}}`;
  return out;
}

/// Eine Zeile vorbereiten: ohne \r am Ende, NFC, ohne unsichtbare Zeichen, Tabs auf Vielfache von TAB, Steuerzeichen als
/// Kästchen (\u0001 und Co.; ein Seitenvorschub \f fällt weg)
export function cleanLine(raw) {
  const l = raw.replace(/\r$/, "").normalize("NFC");
  let out = "", col = 0;
  for (const ch of l) {
    if (ch === "\t") { const n = TAB - (col % TAB); out += " ".repeat(n); col += n; continue; }
    if (ch === "\f" || ZERO_WIDTH.test(ch)) continue;
    const cp = ch.codePointAt(0);
    out += cp < 0x20 || (cp >= 0x7f && cp < 0xa0) ? "�" : ch;
    col++;
  }
  return out;
}

// ---------- Das Listing ----------

const KIND_MACRO = { kw: "nbK", bi: "nbB", name: "nbF", str: "nbS", com: "nbC", num: "nbN", deco: "nbD", sug: "nbG",
  sugL: "nbGL" };

/// Eine Zeile (Stücke) in Zeilen des Listings brechen: höchstens COLS Spalten, die Fortsetzung eingerückt (Einrückung
/// der Zeile + 4, höchstens 40). Gebrochen wird nach dem letzten Leerzeichen in der hinteren Hälfte, sonst hart
export function wrapCells(tokens, cols = COLS) {
  const cells = [];
  for (const t of tokens) for (const ch of t.t) cells.push({ k: t.k, ch });
  if (cells.length <= cols) return { rows: [cells], cont: 0 };
  let indent = 0;
  while (indent < cells.length && cells[indent].ch === " ") indent++;
  const cont = Math.min(indent + 4, 40);
  const rows = [];
  let start = 0, width = cols;
  while (cells.length - start > width) {
    let cut = start + width;
    for (let j = start + width; j > start + Math.floor(width * 0.5); j--) {
      if (cells[j - 1].ch === " ") { cut = j; break; }
    }
    rows.push(cells.slice(start, cut));
    start = cut;
    while (start < cells.length && cells[start].ch === " " && cells.length - start > 0) start++;
    width = cols - cont;
  }
  if (start < cells.length) rows.push(cells.slice(start));
  return { rows, cont };
}

/// Zellen einer Zeile des Listings als LaTeX (gleichartige Zellen zusammen)
function texCells(cells) {
  let out = "", run = "", kind = null;
  const flush = () => {
    if (!run) return;
    const tex = texText(run);
    out += KIND_MACRO[kind] ? `\\${KIND_MACRO[kind]}{${tex}}` : tex;
    run = "";
  };
  for (const c of cells) {
    // Leerzeichen gehören zu jeder Sorte (kein Wechsel der Farbe nur für einen Abstand)
    if (c.k !== kind && !(c.ch === " " && run)) { flush(); kind = c.k; }
    run += c.ch;
  }
  flush();
  return out;
}

/// Titel der Datei (oben auf der ersten Seite)
function texTitle(name) {
  return texText(String(name || "")).replace(/\\nbu\{/g, "\\nbt{");
}

const PREAMBLE = String.raw`\documentclass[10pt]{article}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{textcomp}
\usepackage{amssymb}
\usepackage{graphicx}
\usepackage{xcolor}
\usepackage[a4paper,left=16mm,top=15mm,bottom=15mm]{geometry}
\pagestyle{empty}
\raggedbottom
\frenchspacing
\definecolor{nbnum}{HTML}{A8A8AD}
\definecolor{nbkw}{HTML}{05468F}
\definecolor{nbstr}{HTML}{750200}
\definecolor{nbcom}{HTML}{6E6E73}
\definecolor{nbnumlit}{HTML}{9A5A00}
\definecolor{nbdeco}{HTML}{7A3E9D}
\definecolor{nbsug}{HTML}{036652}
\newdimen\nbcw
\def\nbfont{\ttfamily\fontsize{9}{11.6}\selectfont}
\setbox0\hbox{\nbfont M}\nbcw=\wd0
\edef\nbgeo{\noexpand\geometry{textwidth=\the\dimexpr ${NUM + GAP + COLS}\nbcw+1pt\relax}}\nbgeo
\def\nbs#1{\kern#1\nbcw}
\def\nbu#1{\hbox to\nbcw{\hss#1\hss}}
\def\nbt#1{#1}
\def\nbX{\hbox to\nbcw{\hss\textcolor{nbnum}{\vrule width.55\nbcw height.62em depth0pt}\hss}}
\def\nbK#1{{\color{nbkw}\bfseries#1}}
\def\nbB#1{{\color{nbkw}#1}}
\def\nbF#1{{\bfseries#1}}
\def\nbS#1{{\color{nbstr}#1}}
\def\nbC#1{{\color{nbcom}\itshape#1}}
\def\nbN#1{{\color{nbnumlit}#1}}
\def\nbD#1{{\color{nbdeco}#1}}
\def\nbG#1{{\color{nbsug}#1}}
\def\nbGL#1{{\color{nbsug}\bfseries#1}}
\def\nbR#1#2{\hbox to\hsize{\strut\hbox to${NUM}\nbcw{\hss\textcolor{nbnum}{#1}}\kern${GAP}\nbcw#2\hss}}
\def\nbW#1#2{\hbox to\hsize{\strut\hbox to${NUM}\nbcw{\hss\textcolor{nbnum}{\scriptsize$\hookrightarrow$}}\kern${GAP}\nbcw\kern#1\nbcw#2\hss}}
\def\nbH#1{\par\vskip 10pt
  \hbox to\hsize{\normalfont\sffamily\bfseries\fontsize{9.5}{12}\selectfont#1\hss}\nobreak\vskip 2pt\nobreak
  \hbox to\hsize{\textcolor{nbnum}{\leaders\hrule height .4pt\hfill}}\nobreak\vskip 3pt\nobreak}
\begin{document}
\nbfont
\hbox to\hsize{\normalfont\sffamily\bfseries\fontsize{11}{14}\selectfont TITLE\hss}
\vskip 7pt`;

/// Zeilen einer Datei (endet sie mit einem Zeilenumbruch, ist danach keine Zeile mehr)
function splitLines(text) {
  const raw = String(text).split("\n");
  if (raw.length > 1 && raw[raw.length - 1] === "") raw.pop();
  return raw;
}

/// Die Zeilen des Listings für den Code einer Datei: je Codezeile eine Zeile LaTeX (lange Zeilen samt Fortsetzungen)
function bodyOf(raw) {
  const lines = raw.map(cleanLine);
  const tokens = [], inString = [];
  let state = {};
  for (const l of lines) {
    inString.push(Boolean(state.q));
    const r = tokenize(l, state);
    tokens.push(r.tokens);
    state = r.state;
  }
  const sugg = suggestionLines(lines, inString);
  return lines.map((l, i) => {
    let toks = tokens[i];
    if (sugg.has(i)) {
      // Vorschlag: der ganze Kommentar grün, „Suggestion:“ fett
      const ind = /^\s*/.exec(l)[0];
      const m = /^(#\s*suggestion\b:?)(.*)$/i.exec(l.slice(ind.length));
      toks = [{ k: "plain", t: ind }, ...(m ? [{ k: "sugL", t: m[1] }, { k: "sug", t: m[2] }] : [{ k: "sug", t: l.slice(ind.length) }])]
        .filter((t) => t.t);
    }
    const { rows, cont } = wrapCells(toks);
    return rows.map((cells, j) => {
      const tex = texCells(cells);
      return j === 0 ? `\\nbR{${i + 1}}{${tex}}` : `\\nbW{${cont}}{${tex}}`;
    }).join("");
  });
}

const tooLarge = (name, lines, bytes, maxLines, maxBytes) =>
  `${name} is too large for the notebook (${lines} lines, ${Math.round(bytes / 1000)} KB; at most ${maxLines} lines and ` +
  `${maxBytes / 1000} KB)`;

/// Höchstens so viel Code in einem Dokument mit mehreren Dateien (einem Code-Ordner)
export const MAX_TOTAL_LINES = 10000;
export const MAX_TOTAL_BYTES = 800000;

/// Das Listing einer oder mehrerer .py als ein LaTeX-Dokument. files: [{name, text}], title: Überschrift oben, heads:
/// jede Datei mit ihrem Namen als Zwischenüberschrift (ein Code-Ordner). Ergebnis {tex, parts}: Die Codezeilen von
/// files[i] stehen in den Zeilen parts[i].from … parts[i].to der .tex, Zeile k der Datei in Zeile from + k − 1 (lange
/// Zeilen samt Fortsetzungen in einer Zeile). Zu groß: {error}
export function listingFiles(files, title, { heads = files.length > 1 } = {}) {
  const head = PREAMBLE.replace("TITLE", () => texTitle(title)).split("\n");
  const out = [...head], parts = [];
  let lines = 0, bytes = 0;
  for (const f of files) {
    const b = Buffer.byteLength(String(f.text)), raw = splitLines(f.text);
    if (b > MAX_BYTES || raw.length > MAX_LINES) return { error: tooLarge(f.name, raw.length, b, MAX_LINES, MAX_BYTES) };
    lines += raw.length;
    bytes += b;
    if (lines > MAX_TOTAL_LINES || bytes > MAX_TOTAL_BYTES) {
      return { error: tooLarge(title, lines, bytes, MAX_TOTAL_LINES, MAX_TOTAL_BYTES) };
    }
    const body = bodyOf(raw);
    if (heads) {
      out.push(`\\nbH{${texTitle(f.name)}}`);
      // Die Überschrift bleibt mit den ersten Zeilen ihrer Datei zusammen (in derselben Zeile der .tex)
      for (let k = 0; k < Math.min(2, body.length - 1); k++) body[k] += "\\nobreak";
    }
    parts.push({ from: out.length + 1, to: out.length + body.length });
    out.push(...body);
  }
  out.push("\\end{document}", "");
  return { tex: out.join("\n"), parts };
}

/// Das Listing einer .py als LaTeX. Ergebnis {tex, offset, lines}: Zeile n der .py steht in Zeile offset + n der .tex
/// (lange Zeilen dort samt Fortsetzungen in einer Zeile). Zu groß: {error}
export function listing(text, name) {
  const r = listingFiles([{ name, text }], name, { heads: false });
  if (r.error) return r;
  return { tex: r.tex, offset: r.parts[0].from - 1, lines: r.parts[0].to - r.parts[0].from + 1 };
}

/// SyncTeX des Listings → SyncTeX der .py: Zeilen der erzeugten .tex (wrapper, absolut) in parts[i].from … to gehören
/// zur .py parts[i].py (absolut), Zeile − from + 1, je Datei unter einer eigenen Nummer (tag); die übrigen Zeilen der
/// .tex (Titel, Überschriften) und leere fallen weg. base: Ordner, gegen den relative Pfade in SyncTeX gelten
export function pySync(sync, base, wrapper, parts) {
  const wrapTags = new Set();
  const inputs = new Map();
  for (const [tag, p] of sync.inputs) {
    if (path.resolve(base, p) === path.resolve(wrapper)) wrapTags.add(tag);
    else inputs.set(tag, p);
  }
  // Eigene Nummern für die .py, hinter den echten
  let next = Math.max(0, ...[...sync.inputs.keys()].map(Number).filter(Number.isFinite)) + 1;
  const tags = parts.map((p) => {
    const tag = next++;
    inputs.set(tag, p.py);
    return tag;
  });
  const rows = [];
  for (const r of sync.rows) {
    if (!wrapTags.has(r.tag)) { rows.push(r); continue; }
    // Leere Boxen (Kopf und Fuß der Seite, beim Lesen von \end{document} entstanden) gehören zu keiner Codezeile
    if (!(r.n > 0)) continue;
    const i = parts.findIndex((p) => r.line >= p.from && r.line <= p.to);
    if (i >= 0) rows.push({ ...r, tag: tags[i], line: r.line - parts[i].from + 1 });
  }
  return { inputs, rows };
}

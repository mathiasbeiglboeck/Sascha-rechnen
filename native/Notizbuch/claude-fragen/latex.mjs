// BetterNotes – LaTeX-Modus des Helfers (läuft im Helfer am Mac, geladen von helfer.mjs).
//
// Ein Projektordner am Mac (etwa ~/Documents/ClaudeCode/Exciting Games) mit einer Datei notizbuch.json gehört zu einem
// Ordner im Notizbuch. Jede Haupt-.tex darin (eine mit \documentclass) wird dort ein PDF-Dokument. Ändert sich eine
// Quelldatei, egal ob durch einen Auftrag vom iPad, einen Thread in der Claude-App oder Mathias selbst, setzt der Helfer
// das Dokument neu und tauscht das PDF im Notizbuch aus.
//
// Gesetzt wird auf EINE lange Seite (nb-lang.tex vor dem Dokument, die Präambel bleibt unverändert): Seitenumbrüche
// verschieben dann nichts. Was Mathias schon geschrieben hat, wandert mit: Jede Gruppe von Strichen hängt über SyncTeX an
// einer Zeile im Quelltext. Nach dem Neusetzen wird sie über den Unterschied alt → neu an die neue Lage dieser Zeile
// gerückt. Wurde genau ihre Zeile umgeschrieben, rückt sie an den Anfang der neuen Fassung (und zählt als „geändert“).
// Verschoben wird wie mit dem Lasso im Browser: alter Strich weg, derselbe mit dy (und neuer ID) dazu.
//
// Zustand je Dokument in <Projekt>/.notizbuch/<Name>/: zustand.json (Dokument-ID, zuletzt gesetzter Stand), bau/
// (Ausgabe von latexmk), stand/ (die Quellen und die SyncTeX-Datei des Stands, der gerade im Notizbuch liegt),
// fehler.txt (der letzte Fehler beim Setzen; fehlt, wenn alles ging).

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import * as Stapel from "./stapel.mjs";
import { forOtherAccount, isPrivateWire } from "./privat.mjs";

// Python-Dateien als Dokumente (python.mjs, Mathias' Wunsch 10.12.). Fehlt das Modul, setzt der Helfer nur .tex wie bisher
let Py = null;
try { Py = await import("./python.mjs"); } catch { Py = null; }
/// Eine .py, die als Dokument ins Notizbuch kommt (statt einer .tex)
export const isPy = (file) => /\.py$/i.test(String(file || ""));
/// Ein Code-Ordner als ein Dokument: alle .py eines Unterordners untereinander (Schlüssel „code/plotting/“, mit /)
export const isPyDir = (file) => typeof file === "string" && file.endsWith("/");
/// Ein Dokument aus Python-Code (eine .py oder ein Code-Ordner)
export const isCode = (file) => isPy(file) || isPyDir(file);
/// Ob .py-Dateien Dokumente werden (python.mjs geladen)
export const pythonOn = () => Boolean(Py);

/// Name des Ordners unter .notizbuch, in dem der Helfer ein Dokument führt: bei einer .tex ihr Name ohne .tex, bei Code
/// flach und ohne Leerzeichen (code/plotting/ → code--plotting.py-ordner), mit Kennung, wenn etwas ersetzt wurde
export function docName(file) {
  if (!isCode(file)) return String(file).replace(/\.tex$/, "");
  const flat = (isPyDir(file) ? file.slice(0, -1) : file).split("/").join("--") + (isPyDir(file) ? ".py-ordner" : "");
  const safe = flat.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_");
  return safe === flat ? flat : `${safe}-${createHash("sha1").update(file).digest("hex").slice(0, 6)}`;
}

/// Titel eines Code-Dokuments im Notizbuch: eine .py mit Endung (so sieht man, dass es Code ist), ein Code-Ordner mit
/// seinem Pfad und „(Python)“. Ohne „/“ (die App legt beim Teilen eine Datei mit dem Titel als Namen an)
export function codeTitle(file) {
  const parts = (isPyDir(file) ? file.slice(0, -1) : file).split("/");
  return parts.join(" › ") + (isPyDir(file) ? " (Python)" : "");
}

// Ordner, deren .py nie Dokumente werden: Pakete, virtuelle Umgebungen, Ausgaben, Konflikt-Kopien aus iCloud
const CODE_SKIP = new Set(["node_modules", "__pycache__", "venv", "env", "site-packages", "dist-packages", "build", "dist",
  "Conflicts"]);
/// Ob eine .py Code enthält: leere (etwa __init__.py) zählen in einem Code-Ordner nicht, ein Ordner nur mit ihnen ist keiner
function hasCode(file) {
  try {
    const size = fs.statSync(file).size;
    return size > 64 || (size > 0 && fs.readFileSync(file, "utf8").trim() !== "");
  } catch { return false; }
}
const NATURAL = new Intl.Collator("en", { numeric: true }).compare;
const scans = new Map(); // Projektordner → {at, dirs}
const SCAN_MS = 20000;
/// Vergisst die gemerkten Code-Ordner (Tests)
export function forgetScans() { scans.clear(); }
/// Die Unterordner eines Projekts mit .py (bis Tiefe 4, ohne Verstecktes und CODE_SKIP): Map „code/plotting/“ → seine
/// .py (relativ, Zahlen der Größe nach sortiert). Höchstens alle 20 s neu gelesen (der Helfer fragt alle paar Sekunden)
export function codeDirs(dir) {
  const c = scans.get(dir);
  if (c && Date.now() - c.at < SCAN_MS) return c.dirs;
  const dirs = new Map();
  let budget = 3000; // höchstens so viele Ordner lesen
  const walk = (rel, depth) => {
    if (budget-- <= 0) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    const pys = [];
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (e.name.startsWith(".")) continue;
      const sub = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth < 4 && !CODE_SKIP.has(e.name)) walk(sub, depth + 1); }
      else if (rel && e.isFile() && isPy(e.name) && hasCode(path.join(dir, sub))) pys.push(sub);
    }
    // Wie man sie liest: fig2.py vor fig10.py
    if (pys.length) dirs.set(rel + "/", pys.sort(NATURAL));
  };
  walk("", 0);
  scans.set(dir, { at: Date.now(), dirs });
  return dirs;
}
/// Die .py eines Dokuments: eine .py allein, bei einem Code-Ordner alle darin (wie codeDirs)
export function codeFiles(project, file) {
  return isPyDir(file) ? codeDirs(project.dir).get(file) || [] : [file];
}

// ---------- Die lange Seite ----------

/// Wird vor das Dokument gesetzt (latexmk -usepretex). Erste Runde: Seite 14450 pt hoch, am Ende die gebrauchte Höhe
/// in die .aux; ab der zweiten Runde ist die Seite genau so hoch. \newpage und \clearpage machen nur Abstand (bis zum
/// Ende, dann wieder wie gewohnt). Wird das Dokument länger als eine Seite fassen kann (≈ 5 m), bleiben es mehrere
/// Seiten dieser Höhe. \nb@seite hält Breite und Höhe fest, mit der gesetzt wurde (für die Lage der Striche).
export const PRETEX = String.raw`% BetterNotes: eine lange Seite (vom Helfer vor das Dokument gesetzt)
\makeatletter
\ifdefined\AddToHook\def\nb@hook{\AddToHook{begindocument/end}}\else\def\nb@hook{\AtBeginDocument}\fi
% Wo im A4-PDF eine neue Seite beginnt: kurze gestrichelte Linie links und rechts mit „p. n“ (marken.tex vom Helfer)
% Dazu eine benannte Sprungmarke „nbS<n>“: Daraus baut die App die Seitenübersicht nach A4-Seiten
\ifdefined\pdfdest\def\nb@dest#1{\pdfdest name{#1} xyz\relax}%
\else\ifdefined\pdfextension\def\nb@dest#1{\pdfextension dest name{#1} xyz\relax}%
\else\ifdefined\XeTeXrevision\def\nb@dest#1{\special{pdf:dest (#1) [@thispage /XYZ @xpos @ypos null]}}%
\else\def\nb@dest#1{}\fi\fi\fi
\def\nb@m#1#2{\put(0,-#1){\nb@dest{nbS#2}\multiput(10,0)(7,0){6}{\rule{4.5pt}{0.9pt}}\put(10,4){\fontsize{8}{9}\selectfont\bfseries p.~#2}%
  \multiput(\strip@pt\dimexpr\paperwidth-50pt\relax,0)(7,0){6}{\rule{4.5pt}{0.9pt}}%
  \put(\strip@pt\dimexpr\paperwidth-50pt\relax,4){\fontsize{8}{9}\selectfont\bfseries p.~#2}}}
\def\nb@standzeile{\put(\strip@pt\dimexpr\paperwidth-24pt\relax,-14){\makebox(0,0)[r]{\normalfont\fontsize{7}{8}\selectfont
  \ifdefined\textcolor\textcolor[gray]{0.5}{\nb@stand}\else\nb@stand\fi}}}
% Gleitumgebungen an Ort und Stelle: Auf der meterlangen Seite landete [t] sonst ganz oben, [b] ganz unten.
% Mit float.sty: [H] (eigene Namen nb@fl@…, damit ein solcher Block in der Präambel nicht doppelt greift);
% sonst eine minipage an Ort und Stelle. Nur auf der langen Seite, das A4-PDF bleibt wie gewohnt.
\def\nb@hier@H#1{\@ifundefined{#1}{}{\expandafter\let\csname nb@fl@#1\expandafter\endcsname\csname #1\endcsname
  \expandafter\def\csname #1\endcsname{\@ifnextchar[{\nb@hier@skip{#1}}{\csname nb@fl@#1\endcsname[H]}}}}
\def\nb@hier@skip#1[#2]{\csname nb@fl@#1\endcsname[H]}
\def\nb@inplace#1{\@ifundefined{#1}{}{\expandafter\def\csname #1\endcsname{\@ifnextchar[{\nb@inplace@a{#1}}{\nb@inplace@a{#1}[]}}%
  \expandafter\def\csname end#1\endcsname{\end{minipage}\par\addvspace{\intextsep}}}}
\def\nb@inplace@a#1[#2]{\par\addvspace{\intextsep}\noindent\begin{minipage}{\linewidth}\def\@captype{#1}}
\def\nb@leer#1{\@ifundefined{ps@#1}{}{\global\expandafter\let\csname ps@#1\endcsname\ps@empty}}
\def\nb@keinekopfzeilen{\@ifundefined{ps@empty}{}{\nb@leer{plain}\nb@leer{headings}\nb@leer{myheadings}\nb@leer{firstpage}%
  \nb@leer{fancy}\nb@leer{fancyplain}\nb@leer{titlepage}\nb@leer{scrheadings}\nb@leer{scrplain}\pagestyle{empty}}}
% Die wievielte lange Seite gerade ausgegeben wird (nicht \value{page}: \pagenumbering setzt den Zähler zurück)
\newcount\nb@ship
\nb@hook{%
  \ifdefined\AddToHook\AddToHook{shipout/background}{\global\advance\nb@ship\@ne}\fi
  % Keine Kopf- und Fußzeilen auf der langen Seite: Sie stünden an ihrer A4-Stelle mitten im Text (amsart: eine „1“
  % über der ersten Abbildung, die Kopfzeile oben auf der zweiten langen Seite). Das A4-PDF bleibt wie gewohnt.
  \nb@keinekopfzeilen
  \@ifpackageloaded{float}{\nb@hier@H{figure}\nb@hier@H{table}\nb@hier@H{algorithm}}{\nb@inplace{figure}\nb@inplace{table}}%
  \ifdefined\nbMarken\InputIfFileExists{\nbMarken}{}{}\fi
  % Linien je lange Seite: \nb@marken@<k> (marken.tex); eine alte marken.tex kannte nur Seite 1
  \@ifundefined{nb@allemarken}{}{\global\expandafter\let\csname nb@marken@1\endcsname\nb@allemarken}%
  \ifdefined\AddToHook\AddToHook{shipout/background}{\@ifundefined{nb@marken@\the\nb@ship}{}{\csname nb@marken@\the\nb@ship\endcsname}}\fi
  % Kennzeichen „vom Helfer aus LaTeX gesetzt“: Die App bietet dann im Lasso-Menü CL, CL+ an
  \ifdefined\AddToHook\AddToHook{shipout/background}{\ifnum\nb@ship=\@ne \put(0,0){\nb@dest{nbTeX}}\fi}\fi
  % Graue Zeile oben rechts: wann gesetzt, wann die Quelle zuletzt gespeichert wurde (stand.tex vom Helfer)
  \ifdefined\nbStand\InputIfFileExists{\nbStand}{}{}\fi
  \@ifundefined{nb@stand}{}{\ifdefined\AddToHook\AddToHook{shipout/background}{\ifnum\nb@ship=\@ne \nb@standzeile\fi}\fi}%
  \@ifundefined{nb@letztehoehe}{}{\ifdefined\AddToHook\AddToHook{shipout/background}{\ifnum\nb@ship=\nb@letzte\relax
    \@ifundefined{pdfpageheight}{}{\global\pdfpageheight=\nb@letztehoehe\relax}%
    \@ifundefined{pageheight}{}{\global\pageheight=\nb@letztehoehe\relax}\fi}\fi}%
  \@ifundefined{nb@hoehe}{\gdef\nb@hoehe{14450pt}}{}%
  \global\paperheight=\nb@hoehe\relax
  \@ifundefined{pdfpageheight}{}{\global\pdfpageheight=\paperheight}%
  \@ifundefined{pageheight}{}{\global\pageheight=\paperheight}%
  \global\textheight=14200pt\relax \global\vsize=\textheight
  \global\let\nb@newpage\newpage \global\let\nb@clearpage\clearpage \global\let\nb@cleardoublepage\cleardoublepage
  \gdef\newpage{\par\bigskip}\gdef\clearpage{\par\bigskip}\gdef\cleardoublepage{\par\bigskip}%
}
\AtEndDocument{\par\penalty\z@
  \immediate\write\@auxout{\gdef\string\nb@seite{\the\paperwidth/\the\paperheight}}%
  \ifnum\value{page}>1
    \immediate\write\@auxout{\gdef\string\nb@hoehe{14450pt}}%
    % Die letzte lange Seite nur so hoch wie ihr Inhalt (sonst meterweise leer, und die Übersicht zeigt dort ein
    % riesiges letztes Stück): Nummer und Höhe für den nächsten Lauf
    \ifnum\nb@ship>\z@\immediate\write\@auxout{\gdef\string\nb@letzte{\the\numexpr\nb@ship+1\relax}%
      \gdef\string\nb@letztehoehe{\the\dimexpr\topmargin+1in+\headheight+\headsep+\pagetotal+\pagedepth+2cm\relax}}\fi
  \else
    \immediate\write\@auxout{\gdef\string\nb@hoehe{\the\dimexpr\topmargin+1in+\headheight+\headsep+\pagetotal+\pagedepth+2cm\relax}}%
  \fi
  \global\let\newpage\nb@newpage \global\let\clearpage\nb@clearpage \global\let\cleardoublepage\nb@cleardoublepage}
\makeatother
`;

// Seitenmaße der App: Seite 768 breit, 6 Abstand oben und zwischen den Seiten (PageLayout.swift)
export const PAGE_WIDTH = 768;
export const PAGE_GAP = 6;
const PT_TO_BP = 72 / 72.27;
/// Leerer Raum am Ende jedes Dokuments in der Ansicht „a4“ (bp), zum Weiterschreiben (Mathias' Wunsch 6.12.)
export const END_SPACE = 320;
/// Kleinste Höhe einer Lücke (bp)
const MIN_GAP = 12;

// ---------- SyncTeX lesen ----------

/// Liest eine SyncTeX-Datei (Text). Ergebnis: inputs (Nummer → Pfad), rows: die gesetzten Zeilen (hbox direkt in einer
/// vbox), je {page, v (Grundlinie, bp ab Seitenoberkante), top, bottom, x (linker Rand, bp ab Papierkante), w (Breite),
/// tag, line, lo?, hi?}; tag/line ist die Quellzeile, aus der das meiste in dieser Zeile stammt, lo bis hi alle Quellzeilen
/// dieser Datei darin (nur, wenn es mehrere sind). x und w braucht Annotate für die
/// Ränder (annotate.mjs); ältere Stände (stand/sync.json bis 6.12.) haben sie nicht.
export function parseSynctex(text) {
  const inputs = new Map();
  let unit = 1, mag = 1000, xo = 0, yo = 0;
  const rows = [];
  const stack = []; // je offene Box: {kind, row|null}
  let page = 0;
  const lines = text.split("\n");
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("Input:")) {
      const m = /^Input:(\d+):(.*)$/.exec(l);
      if (m) inputs.set(Number(m[1]), m[2]);
    } else if (l.startsWith("Unit:")) unit = Number(l.slice(5)) || 1;
    else if (l.startsWith("Magnification:")) mag = Number(l.slice(14)) || 1000;
    else if (l.startsWith("X Offset:")) xo = Number(l.slice(9)) || 0;
    else if (l.startsWith("Y Offset:")) yo = Number(l.slice(9)) || 0;
    else if (l.startsWith("Content:")) { i++; break; }
  }
  const toBP = (sp) => ((sp * unit) / 65536) * PT_TO_BP * (mag / 1000) + yo * 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  void xo;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const c = l[0];
    if (c === "{") { page = Number(l.slice(1)) || page + 1; stack.length = 0; continue; }
    if (c === "}") continue;
    if (c === "]" || c === ")") {
      const box = stack.pop();
      if (box && box.row) {
        const r = box.row;
        // Quelle der Zeile: was am häufigsten vorkommt (ohne die Zeile der Box selbst, die oft der Absatzanfang ist)
        let best = null, bestN = 0, all = 0;
        for (const [k, n] of box.counts) { all += n; if (n > bestN) { best = k; bestN = n; } }
        r.n = all; // wie viel darin steht (0: leere Kopfzeile o. Ä.)
        if (best) {
          const [t, ln] = best.split(":").map(Number);
          r.tag = t;
          r.line = ln;
          // Alle Quellzeilen derselben Datei, aus denen die Zeile stammt (ein Absatz über mehrere Quellzeilen), lo bis
          // hi; nur, wenn es mehr als die eine ist (markierung.mjs sucht darin den Text unter einem Strich)
          let lo = ln, hi = ln;
          for (const k of box.counts.keys()) {
            const [kt, kl] = k.split(":").map(Number);
            if (kt === t && kl > 0) { lo = Math.min(lo, kl); hi = Math.max(hi, kl); }
          }
          if (lo !== ln || hi !== ln) { r.lo = lo; r.hi = hi; }
        }
        rows.push(r);
      }
      continue;
    }
    // Dateien, die erst nach der ersten Seite aufgemacht werden (\input mitten im Dokument), meldet SyncTeX hier, mitten im
    // Inhalt: Ohne sie fehlte jeder Zeile daraus ihre Datei, und Notizen daneben rückten nie mit (A4-Seiten, 6.12.)
    if (c === "I" && l.startsWith("Input:")) {
      const im = /^Input:(\d+):(.*)$/.exec(l);
      if (im) inputs.set(Number(im[1]), im[2]);
      continue;
    }
    const m = /^.(\d+),(\d+):(-?\d+),(-?\d+)(?::(-?\d+),(-?\d+),(-?\d+))?/.exec(l);
    if (!m) {
      if (l.startsWith("Postamble:")) break;
      continue;
    }
    const tag = Number(m[1]), line = Number(m[2]), v = Number(m[4]);
    if (c === "[" || c === "(") {
      const parent = stack[stack.length - 1];
      let row = null;
      // Eine Zeile: eine hbox direkt in einer vbox (oder auf der Seite), mit Breite
      if (c === "(" && (!parent || parent.kind === "[") && Number(m[5]) > 0) {
        const H = Number(m[6]) || 0, D = Number(m[7]) || 0;
        row = { page, v: toBP(v), top: toBP(v - H), bottom: toBP(v + D), x: r2(toBP(Number(m[3]))), w: r2(toBP(Number(m[5]))),
          tag, line };
      }
      // Liegt die Box in einer Zeile, zählt ihr Inhalt für diese Zeile
      const owner = row ? null : parent && (parent.row ? parent : parent.owner);
      stack.push({ kind: c, row, counts: new Map(), owner: owner || null });
      continue;
    }
    // Blätter: Zeichen, Kerne, Leim, Mathe, Regeln
    if ("xkg$r".includes(c)) {
      const top = stack[stack.length - 1];
      const target = top && (top.row ? top : top.owner);
      if (target) {
        const k = `${tag}:${line}`;
        target.counts.set(k, (target.counts.get(k) || 0) + 1);
      }
    }
  }
  rows.sort((a, b) => a.page - b.page || a.v - b.v);
  return { inputs, rows };
}

export function readSynctex(file) {
  const buf = fs.readFileSync(file);
  return parseSynctex((file.endsWith(".gz") ? zlib.gunzipSync(buf) : buf).toString("utf8"));
}

// ---------- Unterschied alt → neu (Zeilen) ----------

/// Für jede alte Zeile (1-basiert) ihre neue Nummer: {line, changed}. Unverändert: changed false. Umgeschrieben oder
/// gelöscht: die erste Zeile der neuen Fassung dieser Stelle (bei reinem Löschen die Zeile danach), changed true.
export function lineMap(oldText, newText) {
  const a = oldText.split("\n"), b = newText.split("\n");
  const n = a.length, m = b.length;
  let pre = 0;
  while (pre < n && pre < m && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
  // Paare gleicher Zeilen in der Mitte (LCS; bei sehr großen Mitten nur eindeutige Zeilen)
  const A = a.slice(pre, n - suf), B = b.slice(pre, m - suf);
  const pairs = A.length * B.length <= 4_000_000 ? lcsPairs(A, B) : uniquePairs(A, B);
  const map = new Array(n + 1);
  for (let k = 0; k < pre; k++) map[k + 1] = { line: k + 1, changed: false };
  for (let k = 0; k < suf; k++) map[n - k] = { line: m - k, changed: false };
  // Mitte: gepaarte Zeilen unverändert, der Rest gehört zum Abschnitt bis zum nächsten Paar
  let ia = 0, ib = 0;
  const all = [...pairs, [A.length, B.length]];
  for (const [pa, pb] of all) {
    // alte Zeilen ia..pa-1 ersetzt durch neue ib..pb-1
    const target = (ib < pb ? ib : pb) + pre + 1; // erste neue Zeile oder die danach
    for (let k = ia; k < pa; k++) map[pre + k + 1] = { line: Math.min(target, m), changed: true };
    if (pa < A.length) map[pre + pa + 1] = { line: pre + pb + 1, changed: false };
    ia = pa + 1;
    ib = pb + 1;
  }
  return map;
}

function lcsPairs(A, B) {
  const n = A.length, m = B.length;
  if (!n || !m) return [];
  const w = m + 1;
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    }
  }
  const pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { pairs.push([i, j]); i++; j++; }
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

function uniquePairs(A, B) {
  const count = (arr) => { const c = new Map(); arr.forEach((x, i) => c.set(x, c.has(x) ? -1 : i)); return c; };
  const ca = count(A), cb = count(B);
  const pairs = [];
  let lastB = -1;
  A.forEach((x, i) => {
    const ia = ca.get(x), ib = cb.get(x);
    if (ia === i && ib !== undefined && ib >= 0 && ib > lastB) { pairs.push([i, ib]); lastB = ib; }
  });
  return pairs;
}

// ---------- Striche gruppieren und verschieben ----------

/// Rahmen eines Strichs (Seitenpunkte der App) aus seinen Punkten
export function strokeBox(wire) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of wire.p || []) {
    const r = Math.max(Number(p[3]) || 0, 0) / 2;
    x0 = Math.min(x0, p[0] - r); x1 = Math.max(x1, p[0] + r);
    y0 = Math.min(y0, p[1] - r); y1 = Math.max(y1, p[1] + r);
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}

/// Striche, die sich (mit etwas Luft) berühren, bilden eine Gruppe: ein Wort, eine Formel, ein Pfeil. Eine Gruppe wird
/// immer als Ganzes verschoben, sonst risse ein Wort, dessen Unterlänge in die nächste Zeile reicht, auseinander.
export function groupStrokes(items, pad = 7) {
  const parent = items.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const order = items.map((_, i) => i).sort((p, q) => items[p].box.y0 - items[q].box.y0);
  // Durch die nach oben sortierten Striche laufen; verglichen wird nur mit denen, die noch nicht weiter oben enden
  const active = [];
  for (const i of order) {
    const b = items[i].box;
    for (let k = active.length - 1; k >= 0; k--) {
      const j = active[k];
      const c = items[j].box;
      if (c.y1 + pad < b.y0 - pad) { active.splice(k, 1); continue; }
      if (c.x0 - pad <= b.x1 + pad && b.x0 - pad <= c.x1 + pad) parent[find(i)] = find(j);
    }
    active.push(i);
  }
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it);
  });
  return [...groups.values()];
}

/// Lage der Seiten in der App: je Seite {top, scale} (Seitenpunkte der App je bp)
export function pageFrames(pages) {
  const frames = [];
  let y = PAGE_GAP;
  for (const { width, height } of pages) {
    const scale = PAGE_WIDTH / width;
    frames.push({ top: y, scale, height: height * scale });
    y += height * scale + PAGE_GAP;
  }
  return frames;
}

/// Wohin jede Gruppe rückt. old/neu: {sync (parseSynctex), frames (pageFrames), files: tag → relativer Pfad},
/// maps: relativer Pfad → lineMap. Ergebnis: [{items, dy, changed}] nur für Gruppen, die sich bewegen (|dy| ≥ 0,5)
/// oder deren Zeile umgeschrieben wurde.
export function planMoves(groups, old, neu, maps) {
  const docRows = (side) => side.sync.rows
    .filter((r) => side.files.has(r.tag) && side.frames[r.page - 1])
    .map((r) => {
      const f = side.frames[r.page - 1];
      return { ...r, file: side.files.get(r.tag), y: f.top + r.v * f.scale, y0: f.top + r.top * f.scale,
        y1: f.top + r.bottom * f.scale };
    });
  const oldRows = docRows(old), newRows = docRows(neu);
  // Zeilen je Quellzeile, in Lesereihenfolge (eine lange Quellzeile ergibt mehrere gesetzte Zeilen)
  const byLine = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const k = `${r.file}\n${r.line}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const oldBy = byLine(oldRows), newBy = byLine(newRows);
  const moves = [];
  if (!oldRows.length) return moves;
  // Die alten Zeilen liegen nach Grundlinie sortiert; eine Zeile, die y enthält, hat ihre Grundlinie höchstens so weit
  // darüber, wie die tiefste Zeile unter die Grundlinie reicht, und höchstens so weit darunter wie die höchste darüber
  let up = 0, down = 0;
  for (const r of oldRows) { up = Math.max(up, r.y - r.y0); down = Math.max(down, r.y1 - r.y); }
  const byY = oldRows.slice().sort((p, q) => p.y - q.y);
  const containing = (y) => {
    let lo = 0, hi = byY.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (byY[mid].y < y - down) lo = mid + 1; else hi = mid; }
    const out = [];
    for (let i = lo; i < byY.length && byY[i].y <= y + up; i++) {
      const r = byY[i];
      if (r.y0 <= y && y <= r.y1) out.push(r);
    }
    return out;
  };
  for (const items of groups) {
    let y0 = Infinity, y1 = -Infinity;
    for (const it of items) { y0 = Math.min(y0, it.box.y0); y1 = Math.max(y1, it.box.y1); }
    const yc = (y0 + y1) / 2;
    // Die Zeilen, in denen die Mitte der Gruppe liegt, die innerste zuerst (sie liegen ineinander bei Tabellen und
    // Abbildungen: Zelle, Tabellenzeile, ganze Tabelle); keine: die nächste darüber, sonst die erste
    const hits = containing(yc);
    if (!hits.length) {
      let above = null;
      for (const r of oldRows) {
        if (r.y0 <= yc) above = r;
        else break;
      }
      hits.push(above || oldRows[0]);
    }
    hits.sort((p, q) => (p.y1 - p.y0) - (q.y1 - q.y0) || Math.abs(p.y - yc) - Math.abs(q.y - yc));
    // Wohin eine alte Zeile im neuen Satz kommt (bei mehreren gesetzten Zeilen einer Quellzeile die k-te)
    const whereTo = (r) => {
      const map = maps.get(r.file);
      if (!map) return null; // Datei unverändert gelesen: Lage gleich, außer sie rückt durch andere Dateien
      const target = map[r.line] || { line: r.line, changed: false };
      const cands = newBy.get(`${r.file}\n${target.line}`);
      if (!cands) return { missing: true, target };
      const siblings = oldBy.get(`${r.file}\n${r.line}`) || [r];
      const k = target.changed ? 0 : Math.min(Math.max(siblings.indexOf(r), 0), cands.length - 1);
      return { dy: cands[k].y - r.y, changed: target.changed, target };
    };
    const row = hits[0], first = whereTo(row);
    let pick = null;
    if (first && !first.missing && first.changed) pick = first; // umgeschrieben: an den Anfang der neuen Fassung
    else if (!(first?.missing && first.target.changed)) {
      // Unverändert: Die enthaltenden Zeilen stimmen ab (gleich weit gerückt = bis 1 Punkt Unterschied). Eine einzelne
      // kann daneben liegen: In einer longtable gehören manche Zellzeilen zu \end{longtable} und sind auf der langen
      // Seite öfter als auf A4, die Zeile der ganzen Tabelle in einer Gleitumgebung hat auf A4 eine Zeile weniger.
      // Gleichstand: die Gruppe mit der Grundlinie am nächsten an der Mitte, dann die niedrigste Zeile
      const votes = [];
      for (const r of hits) {
        const w = whereTo(r);
        if (w && !w.missing && !w.changed) votes.push({ dy: w.dy, near: Math.abs(r.y - yc), h: r.y1 - r.y0 });
      }
      let best = null;
      for (const v of votes) {
        const same = votes.filter((e) => Math.abs(e.dy - v.dy) <= 1);
        const score = [same.length, -Math.min(...same.map((e) => e.near)), -Math.min(...same.map((e) => e.h))];
        if (best && !(score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1] ||
            (score[1] === best.score[1] && score[2] > best.score[2]))))) continue;
        // Innerhalb der Gruppe zählt die Zeile mit der Grundlinie am nächsten an der Mitte
        const ref = same.reduce((a, b) => (b.near < a.near ? b : a));
        best = { score, dy: ref.dy };
      }
      if (best) pick = { dy: best.dy, changed: false };
      if (!pick && first) {
        // Keine davon gibt es im neuen Satz (etwa \end{figure}: auf der langen Seite eine eigene Zeile, auf A4 nicht):
        // mit der nächstgelegenen alten Zeile, die es dort gibt
        let bestD = Infinity, nearest = null;
        for (const r of oldRows) {
          const d = Math.max(0, r.y0 - yc, yc - r.y1);
          if (d > bestD || (d === bestD && nearest && r.y1 - r.y0 >= nearest.y1 - nearest.y0)) continue;
          const w = whereTo(r);
          if (!w || w.missing || w.changed) continue;
          bestD = d; nearest = r; pick = { dy: w.dy, changed: false };
        }
      }
    }
    if (!pick && first?.missing) {
      // Neue Zeile fehlt im Satz (etwa eine Leerzeile, oder die umgeschriebene Stelle beginnt so): die nächste gesetzte
      const later = newRows.filter((r) => r.file === row.file && r.line >= first.target.line).sort((p, q) => p.line - q.line);
      const cands = later.length ? newBy.get(`${row.file}\n${later[0].line}`) : null;
      if (cands) {
        const siblings = oldBy.get(`${row.file}\n${row.line}`) || [row];
        const k = first.target.changed ? 0 : Math.min(Math.max(siblings.indexOf(row), 0), cands.length - 1);
        pick = { dy: cands[k].y - row.y, changed: first.target.changed };
      }
    }
    if (!pick) continue;
    const dy = pick.dy;
    if (Math.abs(dy) >= 0.5 || pick.changed) moves.push({ items, dy: Math.round(dy * 100) / 100, changed: pick.changed });
  }
  return moves;
}

// IDs wie im Browser (viewer.html: strokeID): SHA-256 über Tintenart und die ersten neun Werte je Punkt
function swiftNumber(v) {
  if (Object.is(v, -0)) return "-0.0";
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}
export function strokeID(wire) {
  const geometry = JSON.stringify([wire.ink, ...wire.p.map((p) => p.slice(0, 9).map(swiftNumber).join(","))]);
  return createHash("sha256").update(geometry).digest().subarray(0, 12).toString("hex");
}
/// Wie viewer.html (shifted): Punkte verschieben; ein Strich aus der App (pk) bekommt die Verschiebung als dx/dy dazu
export function shifted(wire, dx, dy) {
  const r = (v) => Math.round(v * 100) / 100;
  return {
    ...wire,
    ...(wire.pk ? { dx: r((wire.dx || 0) + dx), dy: r((wire.dy || 0) + dy) } : {}),
    p: wire.p.map((q) => [r(q[0] + dx), r(q[1] + dy), ...q.slice(2)]),
  };
}

// ---------- Projekte und Dokumente ----------

const SOURCE_EXT = new Set([".tex", ".bib", ".sty", ".cls", ".bst", ".png", ".jpg", ".jpeg", ".pdf", ".eps", ".tikz", ".py"]);

/// Projektordner: direkte Unterordner der Wurzeln mit einer notizbuch.json
const rootErrors = new Map(); // Wurzel → zuletzt gemeldeter Fehler (nur einmal ins Protokoll)
export function findProjects(roots, log = null) {
  const out = [];
  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
      rootErrors.delete(root);
    } catch (e) {
      // EPERM: macOS lässt den Helfer nicht in „Dokumente“ (Festplattenvollzugriff für sein node fehlt)
      if (log && rootErrors.get(root) !== e.code) log(`LaTeX: ${root} nicht lesbar (${e.code || e.message})` +
        (e.code === "EPERM" ? ": dem node des Helfers Festplattenvollzugriff geben" : ""));
      rootErrors.set(root, e.code);
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      // Aufgelöst: TeX schreibt echte Pfade in .fls und SyncTeX (macOS: /var → /private/var)
      let dir = path.join(root, e.name);
      try { dir = fs.realpathSync(dir); } catch {}
      const file = path.join(dir, "notizbuch.json");
      if (!fs.existsSync(file)) continue;
      let cfg = {};
      try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); } catch { cfg = { kaputt: true }; }
      out.push({ dir, name: e.name, folder: String(cfg.ordner || e.name).slice(0, 80), files: cfg.dateien, cfg });
    }
  }
  return out;
}

/// Haupt-.tex eines Projekts: die in notizbuch.json genannten, sonst jede .tex direkt im Ordner mit \documentclass.
/// Dazu Python (Mathias' Wunsch 10.12.) in LaTeX-Ordnern (einem iCloud-Projekt oder einem Ordner mit mindestens einer
/// solchen .tex): jede .py direkt im Ordner als eigenes Dokument, und je Unterordner mit .py ein Dokument mit allen
/// darin (Code-Ordner, Schlüssel „code/plotting/“). notizbuch.json "python": true auch ohne LaTeX, false nie, eine
/// Liste nur das Genannte ("x.py", "code/x.py" je ein Dokument, "code/plotting" ein Code-Ordner)
export function mainFiles(project) {
  // Jeder Projekt-Ordner setzt seine .tex (seit 2.12. eine Sorte Projekt-Ordner; "latex": false schaltet es ab)
  if (project.cfg?.latex === false) return [];
  const want = project.cfg?.python;
  const py = Boolean(Py) && want !== false;
  // Genannter Code: Dateien (.py) und Ordner (Schlüssel mit / am Ende; nur Ordner, in denen es .py gibt, siehe codeDirs)
  const named = (list) => {
    const out = list.filter((f) => typeof f === "string" && f.trim())
      .map((f) => f.trim().replace(/\\/g, "/").replace(/^(\.?\/)+/, "").replace(/\/+$/, ""))
      .filter((f) => f && !/(^|\/)\.\.(\/|$)/.test(f))
      .map((f) => (isPy(f) ? f : f + "/"));
    if (!out.some(isPyDir)) return [...new Set(out)];
    const dirs = codeDirs(project.dir);
    return [...new Set(out.filter((f) => isPy(f) || dirs.has(f)))];
  };
  if (Array.isArray(project.files)) {
    const tex = project.files.filter((f) => typeof f === "string" && f.endsWith(".tex"));
    const code = py ? named(project.files.filter((f) => typeof f === "string" && !f.endsWith(".tex"))) : [];
    return [...tex, ...code];
  }
  let names = [];
  try { names = fs.readdirSync(project.dir); } catch { return []; }
  const tex = names.filter((n) => n.endsWith(".tex") && !n.startsWith(".")).filter((n) => {
    try {
      const head = fs.readFileSync(path.join(project.dir, n), "utf8").slice(0, 20000);
      return /^[^%\n]*\\documentclass/m.test(head);
    } catch { return false; }
  });
  if (!py) return tex.sort();
  if (Array.isArray(want)) return [...tex.sort(), ...named(want).sort()];
  const latexFolder = tex.length > 0 || Boolean(project.cfg?.icloudOrdner) || want === true;
  if (!latexFolder) return tex.sort();
  const pys = names.filter((n) => isPy(n) && !n.startsWith(".")).filter((n) => {
    try { return fs.statSync(path.join(project.dir, n)).isFile(); } catch { return false; }
  });
  return [...tex, ...pys].sort().concat([...codeDirs(project.dir).keys()].sort());
}

/// Die Quelldateien, die ein Lauf gelesen hat und die im Projekt liegen (aus der .fls von latexmk), relativ
export function projectInputs(flsText, projectDir) {
  const out = new Set();
  let pwd = projectDir;
  for (const l of flsText.split("\n")) {
    if (l.startsWith("PWD ")) pwd = l.slice(4).trim();
    if (!l.startsWith("INPUT ")) continue;
    const p = path.resolve(pwd, l.slice(6).trim());
    const rel = path.relative(projectDir, p);
    if (rel.startsWith("..") || path.isAbsolute(rel) || rel.startsWith(".notizbuch")) continue;
    if (SOURCE_EXT.has(path.extname(rel).toLowerCase())) out.add(rel);
  }
  return [...out].sort();
}

/// Fingerabdruck der Quellen: Größe und Zeit jeder Datei (billig; geändert heißt: neu setzen und den Inhalt vergleichen)
export function stamp(dir, files) {
  return files.map((f) => {
    try { const s = fs.statSync(path.join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return `${f}:-`; }
  }).join("|");
}

/// Fingerabdruck des Ordners, solange sich eine .tex nicht setzen lässt: Name, Größe und Zeit jeder Datei, die sie
/// einbinden kann (SOURCE_EXT), ohne die PDFs neben .tex (die schreibt der Helfer selbst). Fehlt ihr eine Datei (ein PDF für
/// \includepdf, ein Bild), steht die nicht in der .fls des gescheiterten Laufs; kommt sie dazu, ändert sich dieser hier
export function folderStamp(dir) {
  const files = syncFiles(dir);
  const out = [];
  for (const [rel, st] of files) {
    const ext = path.extname(rel).toLowerCase();
    if (!SOURCE_EXT.has(ext) || (ext === ".pdf" && files.has(rel.slice(0, -ext.length) + ".tex"))) continue;
    out.push(`${rel}:${st.size}:${st.mtimeMs}`);
  }
  return out.sort().join("|");
}

function hashFiles(dir, files) {
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f + "\0");
    try { h.update(fs.readFileSync(path.join(dir, f))); } catch { h.update("-"); }
  }
  return h.digest("hex");
}

/// Maße aus der .aux (\nb@seite{Breite/Höhe} in pt) und Seitenzahl aus SyncTeX → [{width, height}] in bp
export function pagesFromAux(auxText, pageCount) {
  const m = /\\gdef\s*\\nb@seite\s*\{([\d.]+)pt\/([\d.]+)pt\}/.exec(auxText);
  if (!m) return null;
  const width = Number(m[1]) * PT_TO_BP, height = Number(m[2]) * PT_TO_BP;
  return Array.from({ length: Math.max(pageCount, 1) }, () => ({ width, height }));
}

/// Kurzfassung eines Fehlers aus der .log (die ersten Meldungen mit „!“ oder Datei:Zeile:)
export function logErrors(logText) {
  const lines = logText.split("\n");
  const out = [];
  for (let i = 0; i < lines.length && out.length < 6; i++) {
    if (/^!|^[^\s:]+\.tex:\d+:/.test(lines[i])) out.push(lines.slice(i, i + 3).join("\n").trim());
  }
  return out.join("\n\n");
}

/// Wo im A4-Satz jede Seite ab der zweiten beginnt, übertragen auf die lange Seite: [{page (A4-Seitennummer), y (pt ab
/// Oberkante der langen Seite)}]. Gleiche Satzbreite heißt gleiche Zeilenumbrüche: die k-te gesetzte Zeile einer
/// Quellzeile ist in beiden Sätzen dieselbe.
export function pageStarts(a4, long, projectDir) {
  const inProject = (sync) => {
    const files = new Map();
    for (const [tag, p] of sync.inputs) {
      const rel = path.relative(projectDir, path.resolve(projectDir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    return sync.rows.filter((r) => files.has(r.tag)).map((r) => ({ ...r, file: files.get(r.tag) }));
  };
  const ordinals = (rows) => {
    const n = new Map();
    return rows.map((r) => {
      const k = `${r.file}\n${r.line}`;
      const i = n.get(k) || 0;
      n.set(k, i + 1);
      return { ...r, key: `${k}\n${i}` };
    });
  };
  // Ohne leere Zeilen, ohne Fußzeilen (die letzte Zeile einer Seite, wenig Inhalt, mit Abstand darüber) und ohne
  // Kopfzeilen (amsart, fancyhdr: die erste Zeile einer Seite mit Abstand darunter). SyncTeX ordnet eine Kopfzeile der
  // Quellzeile zu, die TeX beim Ausgeben der Seite gerade las, also etwa dem Anfang der NÄCHSTEN Seite: Als erste Zeile
  // der Seite genommen, fehlte die Linie „p. n“ oder saß eine Seite zu tief (JUX, 4.12.)
  const body = (rows) => {
    const out = rows.filter((r) => r.n > 0);
    return out.filter((r, i) => {
      const next = out[i + 1], prev = out[i - 1];
      const last = !next || next.page !== r.page;
      const first = !prev || prev.page !== r.page;
      if (last && r.n <= 6 && prev && prev.page === r.page && r.top - prev.bottom > 15) return false;
      if (first && next && next.page === r.page && next.top - r.bottom > 8 &&
          r.tag === next.tag && r.line > next.line) return false; // nur so: eine Überschrift oben ist keine Kopfzeile
      return true;
    });
  };
  const a = ordinals(body(inProject(a4))), l = ordinals(body(inProject(long)));
  const byKey = new Map(l.map((r) => [r.key, r]));
  const out = [];
  const pages = Math.max(0, ...a.map((r) => r.page));
  for (let p = 2; p <= pages; p++) {
    const first = a.find((r) => r.page === p);
    const hit = first && byKey.get(first.key);
    // long: die lange Seite, auf der die A4-Seite beginnt (ein Dokument über 5 m hat mehrere)
    if (hit) out.push({ page: p, long: hit.page, y: Math.max(0, hit.top / PT_TO_BP - 3) });
  }
  return out;
}

export function marksTeX(starts) {
  // Wird mitten im Dokument gelesen, wo @ kein Buchstabe ist
  const byLong = new Map();
  for (const s of starts) {
    const k = s.long || 1;
    byLong.set(k, (byLong.get(k) || "") + `\\nb@m{${s.y.toFixed(2)}}{${s.page}}`);
  }
  const defs = [...byLong].map(([k, m]) => `\\expandafter\\gdef\\csname nb@marken@${k}\\endcsname{${m}}`).join("");
  return `\\makeatletter${defs}\\makeatother\n`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// Die graue Zeile oben auf der langen Seite (Englisch, auch für Koautoren): „Built 3 Dec 14:05 · source saved 14:04“.
/// Zeiten in der Zeitzone des Macs; das Datum der Quelle nur, wenn es ein anderer Tag ist
export function standText(builtMs, sourceMs, plain = false) {
  const two = (n) => String(n).padStart(2, "0");
  const day = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const time = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
  const b = new Date(builtMs);
  let text = `Built ${day(b)} ${time(b)}`;
  if (sourceMs) {
    const s = new Date(sourceMs);
    text += ` ${plain ? "\u00b7" : "\\ensuremath{\\cdot}"} source saved ${day(s) === day(b) && s.getFullYear() === b.getFullYear() ? "" : day(s) + " "}${time(s)}`;
  }
  return text;
}

export function standTeX(builtMs, sourceMs) {
  return `\\makeatletter\\gdef\\nb@stand{${standText(builtMs, sourceMs)}}\\makeatother\n`;
}

/// Jüngste Änderungszeit der Quellen (ms), 0 wenn keine da ist
export function newestSource(dir, files) {
  let t = 0;
  for (const f of files) {
    try { t = Math.max(t, fs.statSync(path.join(dir, f)).mtimeMs); } catch {}
  }
  return t;
}

// ---------- iCloud-Projekte (Ordnerart „iCloud“, Mathias' Wunsch 5.12.) ----------
//
// Ein iCloud-Projekt hat seine Dateien in iCloud Drive unter „Claude icloud/Notizbuch/<Name>“ (am Air, von Koautoren
// oder von Claude-Threads bearbeitet) und eine Kopie am Mac mit dem Helfer unter ~/Documents/ClaudeCode/Notizbuch/<Name>,
// wo git, .notizbuch und der Claude des Ordners arbeiten. Beide Seiten werden ganz abgeglichen (folderSync). Jede .tex
// mit \documentclass erscheint im Notizbuch, gesetzt als das normale A4-PDF und dort ohne obere und untere Ränder, jede
// A4-Seite eine eigene Seite (stapel.mjs; seit 6.12. die Ansicht aller Projekte, je Seite eine seit 10.12.). Anlegen: aus
// der App (Auftrag über den Server) oder einfach einen Ordner in „Claude icloud/Notizbuch“ anlegen.

export const ICLOUD_BASE = "Claude icloud/Notizbuch";

/// Ansicht der Dokumente eines Projekts: „a4“ (Standard seit 6.12., Mathias' Wunsch: das A4-PDF ohne obere und untere
/// Ränder gestapelt, stapel.mjs) oder „lang“ (eine lange Seite je Dokument, nur noch mit notizbuch.json "ansicht": "lang")
export function viewOf(cfg) {
  return /^(lang|long)$/i.test(String(cfg?.ansicht ?? "").trim()) ? "lang" : "a4";
}

/// Wie die A4-Seiten in der Ansicht „a4“ liegen: „seiten“ (seit 10.12., Mathias' Wunsch „alle LaTeX-Dokumente sollen ganz
/// normale Länge haben“: jede A4-Seite ohne oberen und unteren Rand eine eigene Seite im Notizbuch) oder „hoch“ (wie
/// 6.–10.12.: die Streifen nahtlos auf hohen Seiten bis 14 400 pt, nur noch mit notizbuch.json "ansicht": "a4-hoch")
export function stackOf(cfg) {
  return /^a4[-_ ]?(hoch|tall)$/i.test(String(cfg?.ansicht ?? "").trim()) ? "hoch" : "seiten";
}

/// Ordnername am Mac aus dem Namen im Notizbuch: ohne / \ : und führende Punkte, höchstens 80 Zeichen
export function folderFileName(name) {
  return String(name || "").normalize("NFC").replace(/[/\\:\u0000-\u001f]/g, "-").replace(/^[.\s]+/, "")
    .replace(/\s+/g, " ").trim().slice(0, 80).trim();
}

/// Dateiname einer neuen .tex aus dem eingegebenen Namen: Buchstaben, Ziffern, Leerzeichen, - _ bleiben (sonst „-“)
export function texFileName(name) {
  const base = String(name || "").normalize("NFC").trim().replace(/\.tex$/i, "")
    .replace(/[^\p{L}\p{N} _-]/gu, "-").replace(/^[-\s]+/, "").replace(/\s+/g, " ").trim().slice(0, 80).trim();
  return base ? base + ".tex" : null;
}

/// Vorlage einer neuen .tex (Englisch: Mathias' Dokumente lesen Koautoren). author: wer schreibt (Walters Projekte).
/// body: Zeilen statt des leeren Abschnitts (ein neues Dokument aus Fotos: der Hinweis, dass Claude es schreibt)
export function texTemplate(title, author = null, body = null) {
  const t = String(title || "").replace(/[\\{}$&#%^_~]/g, " ").replace(/\s+/g, " ").trim() || "Notes";
  const who = author ? String(author).replace(/[\\{}$&#%^_~]/g, " ").replace(/\s+/g, " ").trim() : null;
  return [
    "\\documentclass[11pt,a4paper]{amsart}",
    "\\usepackage{amsmath,amssymb,amsthm}",
    "\\usepackage{xcolor}",
    "\\usepackage[colorlinks=true,linkcolor=blue!60!black,citecolor=blue!60!black,urlcolor=blue!60!black]{hyperref}",
    "",
    "\\newtheorem{theorem}{Theorem}[section]",
    "\\newtheorem{lemma}[theorem]{Lemma}",
    "\\newtheorem{proposition}[theorem]{Proposition}",
    "\\newtheorem{corollary}[theorem]{Corollary}",
    "\\theoremstyle{definition}",
    "\\newtheorem{definition}[theorem]{Definition}",
    "\\newtheorem{example}[theorem]{Example}",
    "\\theoremstyle{remark}",
    "\\newtheorem{remark}[theorem]{Remark}",
    "",
    "% Suggestions written from the notebook (Suggestion); a check mark and Edit applies one, an X and Edit removes it",
    "\\providecommand{\\nbSuggestion}[1]{\\par\\smallskip\\noindent{\\color{green!45!black}\\textbf{Suggestion:} #1}\\par\\smallskip}",
    "",
    `\\title{${t}}`,
    who ? `\\author{${who}}` : "\\author{Mathias Beiglb\\\"ock}",
    "\\date{\\today}",
    "",
    "\\begin{document}",
    "",
    "\\maketitle",
    "",
    ...(Array.isArray(body) && body.length ? [...body, ""] : ["\\section{Introduction}", "", "", ""]),
    "\\end{document}",
    "",
  ].join("\n");
}

/// CLAUDE.md eines neuen iCloud-Projekts (gemeinsames Gedächtnis; liegt auch in iCloud, darum Englisch)
export function claudeTemplate(folder, icloudRel, owner = null) {
  const who = owner || "Mathias";
  return `# ${folder}

This folder belongs to the notebook folder "${folder}" in ${who}'s notebook app (BetterNotes, iPad and iPhone).

- Every .tex file directly in this folder that has a \\documentclass is typeset on the MacBook Pro and shown in the
  notebook: the normal A4 PDF, every A4 page as a page of its own with the top and bottom margins (header, footer) cut
  away; a small "p. n" at the top of each page gives its A4 page number. The A4 PDF itself lies next to the .tex.
- ${who} writes notes in the side margins; they stay attached to their lines when the document is typeset again. New
  text can be handwritten into a space opened between two lines (or at the end) and typeset into the source ("Typeset").
- The files live in iCloud Drive ("${icloudRel}") and are mirrored to a copy on the MacBook Pro
  (~/Documents/ClaudeCode/Notizbuch/${folder.split("/").map(folderFileName).join("/")}), where the notebook's Claude works and git keeps the history.
- New LaTeX documents can be created from the notebook ("New LaTeX Document"); they start from an amsart template.
- A new document (or a new version, or a variant) is simply a new .tex with \\documentclass directly in this folder; its
  title in the notebook is the file name. Files in subfolders and .tex files without \\documentclass are only inputs.
  The layout (margins, oneside/twoside, font size) is set in the .tex itself; a variant that differs only in layout (for
  example a wide right margin on every page for handwritten comments: oneside, geometry right=6.5cm) reads the main file
  with \\input instead of copying its text. The A4 PDF is typeset again after every change of the .tex or of a file it
  reads; if LaTeX fails, the error is in .notizbuch/<name>/fehler.txt and the notebook keeps the last good version.
- Python code is in the notebook too: every .py directly in this folder as a document of its own (title: the file name
  with .py), and every subfolder with .py files as one document with all of them, one after the other (title for
  example "code › plotting (Python)", each file under its name). The code is shown with line numbers and colours on A4,
  with a wide right margin for ${who}'s notes, which stay with their code lines. Suggestions there are a comment block
  "# Suggestion:" below the lines it would replace.
- Threads of a claude.ai project work here through the notebook connector: notizbuch_projekt_datei_lesen/_schreiben for
  the files, notizbuch_projekte to check that a .tex was typeset (gesetzt, latex_fehler), and
  notizbuch_projekt_dokument_entfernen to remove a document that has no handwritten notes. A PDF or Markdown put into the
  folder with notizbuch_projekt_ablegen is a static snapshot; whatever should stay editable goes in as a .tex.
- Write the documents in English (co-authors read them). Suggestions are \\nbSuggestion{...} ("Suggestion:").

## Notes

Decisions and conventions for this project go here.
`;
}

// Was der Ordnerabgleich nicht anfasst: Verstecktes, die Einstellungen, Hilfsdateien von LaTeX
const SYNC_SKIP_EXT = new Set([".aux", ".log", ".fls", ".fdb_latexmk", ".out", ".toc", ".lof", ".lot", ".blg", ".bcf",
  ".nav", ".snm", ".vrb", ".xdv", ".dvi", ".nbgeo", ".synctex", ".tmp", ".pyc"]);
function syncSkip(name) {
  if (name.startsWith(".") || name === "notizbuch.json" || name.endsWith(".nb-tmp") || name.endsWith(".synctex.gz") ||
      name.endsWith(".run.xml") || name === "Icon\r" || name === "__pycache__") return true;
  return SYNC_SKIP_EXT.has(path.extname(name).toLowerCase());
}

/// Alle Dateien unter dir, die der Abgleich kennt: Map rel → fs.Stats (Tiefe bis 8, höchstens 3000)
export function syncFiles(dir) {
  const out = new Map();
  const walk = (sub, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, sub), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.size >= 3000 || syncSkip(e.name)) continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 8 && e.name !== "node_modules") walk(rel, depth + 1);
      } else if (e.isFile()) {
        try { out.set(rel, fs.statSync(path.join(dir, rel))); } catch {}
      }
    }
  };
  walk("", 0);
  return out;
}

// ---------- Der Teil mit Zustand ----------

export function create({ api, upload, log, getConfig, now = Date.now, run = runFile }) {
  const busy = new Set(); // Dokumente, die gerade gesetzt werden (Schlüssel: Projektordner + Datei)
  const watched = new Map(); // Schlüssel → {stamp, since}
  // Fingerabdruck des Ordners (folderStamp) je Projekt für Dokumente, die sich nicht setzen ließen: höchstens alle 30 s
  // neu gelesen (tick läuft alle paar Sekunden); fresh: jetzt
  const folders = new Map();
  const folderOf = (dir, fresh = false) => {
    const c = folders.get(dir);
    if (!fresh && c && now() - c.at < 30000) return c.stamp;
    const s = folderStamp(dir);
    folders.set(dir, { at: now(), stamp: s });
    return s;
  };
  // Projektordner, in denen gerade ein Auftrag läuft: erst danach setzen (buildProject). Gezählt: Annotate hält das
  // Projekt im Helfer über den ganzen Auftrag (bis die Tinte steht), latexClaude darin noch einmal
  const held = new Map();
  // Davon die, in denen auch Lücken nicht neu gestapelt werden dürfen (hold mit fest): Annotate (seine Tinte steht an
  // Seitenstellen), Claudes Tinte entfernen, Projekt löschen, und nach Claudes Lauf das Setzen samt Wegräumen des Auftrags.
  // Sonst stapelt lueckenTick ein gehaltenes Projekt ohne LaTeX neu (Wunsch 15.12.: Platz aufziehen, während Claude
  // arbeitet; restackA4)
  const strict = new Map();
  // Projektordner, die removeProject eben gelöscht hat (beiseitegelegt oder ohne notizbuch.json): Ein Durchgang, der sie
  // noch vor dem Löschen gefunden hat, setzt darin nichts mehr (sonst käme ein eben gelöschtes Dokument wieder)
  const removed = new Set();
  const gone = (project) => removed.has(project.dir) && !fs.existsSync(path.join(project.dir, "notizbuch.json"));
  const lastBuilt = new Map(); // Schlüssel → Zeit des letzten Setzlaufs (für den Mindestabstand, siehe gapMs)
  const throttled = new Set(); // Schlüssel, deren Warten auf den Mindestabstand schon im Protokoll steht
  let timer = null;

  // Schreib-Budget: Der Gratis-Tarif des Servers erlaubt 100.000 geschriebene Zeilen am Tag (Neubeginn 00:00 UTC), und
  // ist es aufgebraucht, steht der Server für alle still. Jeder verschobene Strich kostet etwa 5 Zeilen (neuer Strich mit
  // zwei Indizes, Grabstein des alten mit einem), ein gelöschter etwa 2. Am 3.12. verschoben 43 Setzläufe (Koautoren
  // speicherten laufend in iCloud) 19.000 Striche und brauchten so das Limit allein auf. Darum zählt der Helfer mit, was
  // er heute geschrieben hat, und setzt bei Änderungen an den Quellen umso seltener neu, je mehr es schon war.
  // Aufträge (Edit, Suggestion, …) setzen weiterhin sofort.
  const budgetFile = () => path.join(process.env.BETTERNOTES_HELFER_HOME ||
    path.join(os.homedir(), "Library", "Application Support", "BetterNotes-Helfer"), "schreib-budget.json");
  const today = () => new Date(now()).toISOString().slice(0, 10);
  function budget() {
    const b = readJSON(budgetFile(), null);
    return b && b.tag === today() ? b : { tag: today(), zeilen: 0, striche: 0 };
  }
  function spend(moved, erased) {
    if (!moved && !erased) return;
    const b = budget();
    b.zeilen += moved * 5 + erased * 2 + 2;
    b.striche += moved + erased;
    try {
      fs.mkdirSync(path.dirname(budgetFile()), { recursive: true });
      writeJSON(budgetFile(), b);
    } catch (e) { log(`LaTeX: Schreib-Budget nicht gespeichert: ${e.message}`); }
    const c = cfg();
    if (b.zeilen >= c.budgetHart) log(`LaTeX: heute schon ${b.zeilen} Zeilen am Server geschrieben (${b.striche} Striche): neu gesetzt wird bei Änderungen der Quellen nur noch stündlich`);
    else if (b.zeilen >= c.budgetWeich) log(`LaTeX: heute schon ${b.zeilen} Zeilen am Server geschrieben (${b.striche} Striche): neu gesetzt wird bei Änderungen der Quellen nur noch alle 10 Minuten`);
  }
  /// Mindestabstand zwischen zwei Setzläufen desselben Dokuments nach Änderungen der Quellen
  function gapMs() {
    const c = cfg(), z = budget().zeilen;
    return 1000 * (z >= c.budgetHart ? 3600 : z >= c.budgetWeich ? 600 : c.abstand);
  }

  // Konten (konten.js am Server, etwa Walter): je eine Wurzel. Die Projekte eines Kontos liegen in deren Unterordner, in
  // iCloud („Claude icloud/Notizbuch/Walter/<Name>“, Mathias teilt „Walter“ mit ihm) und am Mac
  // (~/Documents/ClaudeCode/Notizbuch/Walter/<Name>); im Notizbuch heißt der Ordner „Walter/<Name>“
  const helferHome = () => process.env.BETTERNOTES_HELFER_HOME ||
    path.join(os.homedir(), "Library", "Application Support", "BetterNotes-Helfer");
  let konten = (() => { try { return JSON.parse(fs.readFileSync(path.join(helferHome(), "konten.json"), "utf8")); } catch { return []; } })();
  if (!Array.isArray(konten)) konten = [];
  let kontenAt = 0;
  const lower = (x) => String(x || "").normalize("NFC").toLocaleLowerCase("de");
  /// Das Konto, unter dessen Wurzel ein Ordner (im Notizbuch) liegt, oder null
  const kontoFor = (folder) => konten.find((k) => lower(folder) === lower(k.wurzel) || lower(folder).startsWith(lower(k.wurzel) + "/")) || null;
  async function kontenHolen(force = false) {
    if (!force && now() - kontenAt < 60000) return;
    kontenAt = now();
    let list;
    try { list = (await api("GET", "/api/konten")).data?.konten; } catch { return; } // älterer Server: keine Konten
    if (!Array.isArray(list)) return;
    const next = list.filter((k) => k && k.id !== "haupt" && typeof k.wurzel === "string" && k.wurzel.trim() && !k.aus)
      .map((k) => ({ id: k.id, name: String(k.name || k.id), wurzel: k.wurzel.trim() }));
    if (JSON.stringify(next) !== JSON.stringify(konten)) {
      konten = next;
      try { fs.mkdirSync(helferHome(), { recursive: true }); writeJSON(path.join(helferHome(), "konten.json"), konten); } catch {}
      log(`Konten: ${konten.map((k) => `${k.name} (${k.wurzel})`).join(", ") || "keine"}`);
    }
    // Der Ordner jedes Kontos in iCloud, damit Mathias ihn teilen kann (auch bevor es ein Projekt gibt), und seine Wurzel
    // am Mac (sonst meldete die Suche nach Projekten sie als nicht lesbar, RC-Runde 6.12.)
    const c = cfg();
    if (fs.existsSync(path.join(c.icloud, c.icloudBase))) {
      for (const k of konten) {
        try { fs.mkdirSync(path.join(c.icloud, c.icloudBase, folderFileName(k.wurzel)), { recursive: true }); } catch {}
      }
    }
    if (c.on) {
      for (const k of konten) {
        try { fs.mkdirSync(path.join(c.icloudLocal, folderFileName(k.wurzel)), { recursive: true }); } catch {}
      }
    }
  }

  const cfg = () => {
    const c = getConfig().latex || {};
    const home = os.homedir();
    // Ein Helfer mit eigenem Arbeitsordner (Tests) setzt nur, wenn seine config.json „latex“ nennt
    // (launchd setzt BETTERNOTES_HELFER_HOME auch beim echten Helfer, auf den Standardordner)
    const own = process.env.BETTERNOTES_HELFER_HOME;
    const test = !!own && path.resolve(own) !== path.join(home, "Library", "Application Support", "BetterNotes-Helfer") &&
      !getConfig().latex;
    const tilde = (r) => String(r).replace(/^~(?=$|\/)/, home);
    // iCloud-Projekte: ihre Kopien am Mac (git, .notizbuch, der Claude des Ordners) liegen hier
    const icloudLocal = tilde(c.icloudProjekte || path.join(home, "Documents", "ClaudeCode", "Notizbuch"));
    const roots = (c.wurzeln || [path.join(home, "Documents", "ClaudeCode")]).map(tilde);
    const kontoRoots = konten.map((k) => path.join(icloudLocal, folderFileName(k.wurzel)));
    return {
      on: c.an !== false && !test,
      roots: [...(roots.includes(icloudLocal) ? roots : [...roots, icloudLocal]), ...kontoRoots],
      icloudLocal,
      icloudBase: c.icloudOrdner || ICLOUD_BASE, // in iCloud Drive: je Projekt ein Unterordner
      texbin: c.texbin || "/Library/TeX/texbin",
      seconds: c.sekunden || 3,
      quiet: c.ruhe || 10,
      abstand: c.abstand || 60, // Sekunden zwischen zwei Setzläufen eines Dokuments nach Änderungen der Quellen
      budgetWeich: c.budgetWeich || 25000, // geschriebene Zeilen am Tag, ab denen nur noch alle 10 Minuten
      budgetHart: c.budgetHart || 50000, // … und ab denen nur noch stündlich neu gesetzt wird
      icloud: (c.icloud || path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs")).replace(/^~(?=$|\/)/, home),
    };
  };

  /// iCloud-Abgleich (notizbuch.json: "icloud": {"<Datei im Projekt>": "<Datei in iCloud Drive>"}): Die Quellen liegen in
  /// iCloud (bearbeitet an Pro oder Air), gesetzt wird hier. Geänderte Seite gewinnt; haben sich beide geändert, gewinnt
  /// iCloud und die Fassung von hier liegt daneben als „<Name> (notebook <Zeit>)“. git und .notizbuch bleiben hier.
  /// Die Änderungszeit wird mitkopiert (graue Zeile: „source saved“ = wann am Laptop gespeichert).
  function icloudSync(project) {
    const map = project.cfg && project.cfg.icloud;
    if (!map || typeof map !== "object") return 0;
    const home = os.homedir();
    const stateFile = path.join(project.dir, ".notizbuch", "icloud.json");
    const state = readJSON(stateFile, {});
    let copied = 0, dirty = false;
    const sha = (b) => createHash("sha256").update(b).digest("hex");
    const read = (f) => { try { return fs.readFileSync(f); } catch { return null; } };
    const copy = (from, to, buf) => {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to + ".nb-tmp", buf);
      fs.renameSync(to + ".nb-tmp", to);
      try { const st = fs.statSync(from); fs.utimesSync(to, st.atime, st.mtime); } catch {}
      copied++;
    };
    const when = () => { const d = new Date(now()); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`; };
    for (const [rel, where] of Object.entries(map)) {
      const clean = path.normalize(String(rel));
      if (clean.startsWith("..") || path.isAbsolute(clean) || clean.startsWith(".")) continue;
      const local = path.join(project.dir, clean);
      const w = String(where).replace(/^~(?=$|\/)/, home);
      const remote = path.isAbsolute(w) ? w : path.join(cfg().icloud, w);
      const r = read(remote);
      if (!r) {
        if (state["!" + rel] !== "fehlt") { log(`LaTeX: ${project.name}: ${where} nicht in iCloud (oder nicht lesbar)`); state["!" + rel] = "fehlt"; dirty = true; }
        continue;
      }
      if (state["!" + rel]) { delete state["!" + rel]; dirty = true; }
      const l = read(local);
      const hl = l && sha(l), hr = sha(r), last = state[rel];
      if (hl === hr) {
        if (last !== hr) { state[rel] = hr; dirty = true; }
        continue;
      }
      if (l && last && hr === last) {
        copy(local, remote, l); // hier geändert (Auftrag, Claude, Connector) → nach iCloud
        log(`LaTeX: ${project.name}/${rel} → iCloud`);
        state[rel] = hl;
      } else {
        if (l && last && hl !== last) {
          // Beide geändert: iCloud gewinnt, die Fassung von hier daneben in iCloud
          const ext = path.extname(remote);
          const aside = remote.slice(0, remote.length - ext.length) + ` (notebook ${when()})` + ext;
          fs.writeFileSync(aside, l);
          log(`LaTeX: ${project.name}/${rel}: hier und in iCloud geändert, iCloud gilt, Fassung von hier als ${path.basename(aside)}`);
        } else if (l && !last) {
          // Erster Abgleich mit Unterschied: iCloud gilt, die Fassung von hier aufheben
          const keep = path.join(project.dir, ".notizbuch", "icloud-alt");
          fs.mkdirSync(keep, { recursive: true });
          fs.writeFileSync(path.join(keep, `${new Date(now()).toISOString().replace(/[:.]/g, "-")}-${path.basename(rel)}`), l);
        }
        copy(remote, local, r);
        log(`LaTeX: ${project.name}/${rel} ← iCloud`);
        state[rel] = hr;
      }
      dirty = true;
    }
    if (dirty) {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      writeJSON(stateFile, state);
    }
    return copied;
  }

  // ---------- iCloud-Projekte ----------

  /// Der Ordner eines iCloud-Projekts in iCloud Drive (notizbuch.json "icloudOrdner", relativ zu iCloud Drive) oder null
  function icloudDir(project) {
    const rel = project.cfg && project.cfg.icloudOrdner;
    if (typeof rel !== "string" || !rel.trim()) return null;
    const w = rel.replace(/^~(?=$|\/)/, os.homedir());
    return path.isAbsolute(w) ? w : path.join(cfg().icloud, w);
  }

  const sha = (b) => createHash("sha256").update(b).digest("hex");
  const sig = (st) => (st ? `${st.size}:${Math.round(st.mtimeMs)}` : null);
  const missingIcloud = new Set(); // Projekte, deren iCloud-Ordner fehlt (nur einmal ins Protokoll)

  /// iCloud-Projekt: den ganzen Ordner mit seinem Ordner in iCloud Drive abgleichen. Je Datei gilt die Seite, die sich
  /// seit dem letzten Abgleich geändert hat; beide geändert (oder noch nie abgeglichen und verschieden): iCloud gilt, die
  /// Fassung von hier liegt in iCloud unter „Conflicts/<Name> (notebook <Zeit>)“. Auf einer Seite gelöscht und auf der
  /// anderen unverändert: auch dort weg (aufgehoben in .notizbuch/icloud-geloescht/). Das A4-PDF eines Dokuments (<Name>.pdf
  /// neben <Name>.tex) geht nur von hier nach iCloud. Die Änderungszeit wird mitkopiert. Ergebnis: Zahl der Kopien
  function folderSync(project) {
    const remoteDir = icloudDir(project);
    if (!remoteDir) return 0;
    if (!fs.existsSync(remoteDir)) {
      if (!missingIcloud.has(project.dir)) log(`LaTeX: ${project.name}: iCloud-Ordner ${remoteDir} fehlt (oder nicht lesbar), kein Abgleich`);
      missingIcloud.add(project.dir);
      return 0;
    }
    missingIcloud.delete(project.dir);
    const stateFile = path.join(project.dir, ".notizbuch", "icloud-ordner.json");
    const state = readJSON(stateFile, {});
    const files = state.files || {};
    const local = syncFiles(project.dir), remote = syncFiles(remoteDir);
    // Das A4-PDF einer .tex (eine .py hat keines neben sich)
    const mains = new Set(mainFiles(project).filter((f) => f.endsWith(".tex")).map((f) => f.replace(/\.tex$/, ".pdf")));
    let copied = 0, dirty = false;
    const stamp = () => new Date(now()).toISOString().replace(/[:.]/g, "-");
    const when = () => { const d = new Date(now()); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`; };
    const read = (f) => { try { return fs.readFileSync(f); } catch { return null; } };
    const put = (from, to, buf) => {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to + ".nb-tmp", buf);
      fs.renameSync(to + ".nb-tmp", to);
      try { const st = fs.statSync(from); fs.utimesSync(to, st.atime, st.mtime); } catch {}
      copied++;
    };
    const keep = (rel, buf) => {
      const to = path.join(project.dir, ".notizbuch", "icloud-geloescht", stamp(), rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, buf);
    };
    const remember = (rel, h) => {
      let l = null, r = null;
      try { l = fs.statSync(path.join(project.dir, rel)); } catch {}
      try { r = fs.statSync(path.join(remoteDir, rel)); } catch {}
      files[rel] = { h, l: sig(l), r: sig(r) };
      dirty = true;
    };
    for (const rel of new Set([...local.keys(), ...remote.keys()])) {
      const L = local.get(rel), R = remote.get(rel), S = files[rel];
      if (S && sig(L) === S.l && sig(R) === S.r) continue; // nichts geändert
      if (L && L.size > 60e6 || R && R.size > 60e6) continue; // zu groß
      const lp = path.join(project.dir, rel), rp = path.join(remoteDir, rel);
      const lb = L ? read(lp) : null, rb = R ? read(rp) : null;
      if (L && !lb || R && !rb) continue; // gerade nicht lesbar (iCloud lädt noch?)
      const hl = lb && sha(lb), hr = rb && sha(rb);
      try {
        if (lb && rb) {
          if (hl === hr) { remember(rel, hl); continue; }
          if (mains.has(rel) || (S && hr === S.h)) {
            put(lp, rp, lb); // hier geändert (Auftrag, Claude, Connector) oder das A4-PDF → nach iCloud
            log(`LaTeX: ${project.name}/${rel} → iCloud`);
            remember(rel, hl);
          } else {
            if (!S || hl !== S.h) {
              // Beide geändert (oder nie abgeglichen): iCloud gilt, die Fassung von hier daneben in iCloud
              const ext = path.extname(rel);
              const aside = path.join(remoteDir, "Conflicts", `${path.basename(rel, ext)} (notebook ${when()})${ext}`);
              fs.mkdirSync(path.dirname(aside), { recursive: true });
              fs.writeFileSync(aside, lb);
              log(`LaTeX: ${project.name}/${rel}: hier und in iCloud geändert, iCloud gilt, Fassung von hier in Conflicts/`);
            }
            put(rp, lp, rb);
            log(`LaTeX: ${project.name}/${rel} ← iCloud`);
            remember(rel, hr);
          }
        } else if (lb) {
          if (S && hl === S.h && !mains.has(rel)) {
            // In iCloud gelöscht: hier auch (aufgehoben)
            keep(rel, lb);
            fs.rmSync(lp, { force: true });
            delete files[rel];
            dirty = true;
            log(`LaTeX: ${project.name}/${rel} in iCloud gelöscht, hier auch (aufgehoben in .notizbuch/icloud-geloescht)`);
          } else {
            put(lp, rp, lb);
            log(`LaTeX: ${project.name}/${rel} → iCloud (neu)`);
            remember(rel, hl);
          }
        } else if (rb) {
          if (S && hr === S.h) {
            // Hier gelöscht: in iCloud auch (die Fassung hier aufgehoben)
            keep(rel, rb);
            fs.rmSync(rp, { force: true });
            delete files[rel];
            dirty = true;
            log(`LaTeX: ${project.name}/${rel} hier gelöscht, in iCloud auch (aufgehoben in .notizbuch/icloud-geloescht)`);
          } else {
            put(rp, lp, rb);
            log(`LaTeX: ${project.name}/${rel} ← iCloud (neu)`);
            remember(rel, hr);
          }
        }
      } catch (e) {
        log(`LaTeX: ${project.name}/${rel}: Abgleich mit iCloud: ${e.code || e.message}`);
      }
    }
    for (const rel of Object.keys(files)) {
      if (!local.has(rel) && !remote.has(rel)) { delete files[rel]; dirty = true; }
    }
    if (dirty) {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      writeJSON(stateFile, { files });
    }
    return copied;
  }

  /// Ein iCloud-Projekt anlegen (aus der App, oder ein neuer Ordner in „Claude icloud/Notizbuch“): Ordner in iCloud und
  /// am Mac, notizbuch.json, CLAUDE.md. Ergebnis {ok, dir, remote, neu} oder {ok: false, error}
  function createProject(name) {
    const c = cfg();
    const folder = String(name || "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 80).trim();
    // Ein Ordner eines Kontos („Walter/Paper“): unter dessen Wurzel, in iCloud und am Mac
    const k = kontoFor(folder);
    const sub = k ? folder.slice(k.wurzel.length + 1).trim() : folder;
    const fileName = folderFileName(sub);
    if (!folder || !fileName || folder.toLocaleLowerCase("de") === "temp") return { ok: false, error: "Name ungültig" };
    if (!k && folder.includes("/")) return { ok: false, error: "Unbekanntes Konto (Ordner mit „/“)" };
    if (!fs.existsSync(c.icloud)) return { ok: false, error: "iCloud Drive fehlt am Mac" };
    const base = k ? `${c.icloudBase}/${folderFileName(k.wurzel)}` : c.icloudBase;
    const icloudRel = `${base}/${fileName}`;
    const remote = path.join(c.icloud, icloudRel);
    const dir = k ? path.join(c.icloudLocal, folderFileName(k.wurzel), fileName) : path.join(c.icloudLocal, fileName);
    // Gibt es das Projekt schon (anderer Mac-Ordner, gleicher Notizbuch-Ordner)?
    const key = folder.toLocaleLowerCase("de");
    const known = findProjects(c.roots).find((p) => p.folder.trim().toLocaleLowerCase("de") === key);
    if (known && known.dir !== dir) return { ok: true, dir: known.dir, remote: icloudDir(known), neu: false };
    try {
      fs.mkdirSync(remote, { recursive: true });
      fs.mkdirSync(dir, { recursive: true });
      const cfgFile = path.join(dir, "notizbuch.json");
      let neu = false;
      if (!fs.existsSync(cfgFile)) {
        writeJSON(cfgFile, { ordner: folder, icloudOrdner: icloudRel, ansicht: "a4", ...(k ? { konto: k.id, besitzer: k.name } : {}) });
        neu = true;
      }
      if (!fs.existsSync(path.join(dir, "CLAUDE.md")) && !fs.existsSync(path.join(remote, "CLAUDE.md"))) {
        fs.writeFileSync(path.join(dir, "CLAUDE.md"), claudeTemplate(folder, icloudRel, k?.name));
      }
      if (neu) log(`LaTeX: iCloud-Projekt „${folder}“ angelegt (${dir} ↔ iCloud Drive/${icloudRel})`);
      return { ok: true, dir, remote, neu };
    } catch (e) {
      log(`LaTeX: iCloud-Projekt „${folder}“ nicht angelegt: ${e.code || e.message}`);
      return { ok: false, error: e.code === "EPERM" ? "Kein Zugriff (Festplattenvollzugriff für den Helfer?)" : (e.code || e.message) };
    }
  }

  /// Neue Ordner in „Claude icloud/Notizbuch“ (etwa am Air im Finder angelegt) werden iCloud-Projekte (höchstens alle 30 s)
  let adoptedAt = 0;
  function adoptIcloudFolders() {
    if (now() - adoptedAt < 30000) return;
    adoptedAt = now();
    const c = cfg();
    const base = path.join(c.icloud, c.icloudBase);
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return; }
    const known = new Set(findProjects(c.roots).map((p) => icloudDir(p)).filter(Boolean).map((d) => path.resolve(d)));
    const kontoDirs = new Set(konten.map((k) => lower(folderFileName(k.wurzel))));
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      if (kontoDirs.has(lower(e.name))) continue; // der Ordner eines Kontos: seine Unterordner sind die Projekte
      if (known.has(path.resolve(base, e.name))) continue;
      if (fs.existsSync(path.join(c.icloudLocal, folderFileName(e.name), "notizbuch.json"))) continue;
      createProject(e.name.normalize("NFC"));
    }
    for (const k of konten) {
      const kb = path.join(base, folderFileName(k.wurzel));
      let sub = [];
      try { sub = fs.readdirSync(kb, { withFileTypes: true }); } catch { continue; }
      for (const e of sub) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        if (known.has(path.resolve(kb, e.name))) continue;
        if (fs.existsSync(path.join(c.icloudLocal, folderFileName(k.wurzel), folderFileName(e.name), "notizbuch.json"))) continue;
        createProject(`${k.wurzel}/${e.name.normalize("NFC")}`);
      }
    }
  }

  /// Eine neue .tex aus der Vorlage im Projekt (aus der App: „New LaTeX Document“). Ergebnis {ok, file} oder {ok: false, error}.
  /// konto: wer sie anlegt (Server seit 6.12.). Autor (Wunsch 6.12.: in Walters Papers er): ein Konto mit seinem Namen
  /// (Walter Schachermayer, auch in einem mit ihm geteilten Ordner), das Hauptkonto die Vorlage (Mathias); ohne Angabe
  /// (älterer Server) wem der Ordner gehört
  function newTex(project, name, konto = null, body = null) {
    const file = texFileName(name);
    if (!file) return { ok: false, error: "Name ungültig" };
    const target = path.join(project.dir, file);
    if (fs.existsSync(target)) return { ok: false, error: `${file} gibt es schon` };
    const title = file.replace(/\.tex$/, "");
    const creator = konto && konto !== "haupt" ? konten.find((k) => k.id === konto) : null;
    const author = creator ? creator.name : konto === "haupt" ? null : project.cfg?.besitzer || null;
    fs.writeFileSync(target + ".nb-tmp", texTemplate(title, author, body));
    fs.renameSync(target + ".nb-tmp", target);
    log(`LaTeX: ${project.name}/${file} aus der Vorlage angelegt`);
    return { ok: true, file };
  }

  /// Ein Projekt löschen (aus der App: Mathias' Wunsch 10.12., Ordner löschen, auch Projekt-Ordner, „Dateien
  /// beiseitelegen“). Am Mac geht dabei nichts verloren:
  /// 1. Jedes Dokument des Notizbuch-Ordners wird gesichert, in .notizbuch/geloescht-<Zeit>/ des Projekts: „<Titel>
  ///    (<ID>).json“ mit dem Eintrag und allen Strichen (id und Daten je Strich, wie geloescht/), dazu das PDF, wenn es
  ///    nicht aus einer .tex des Projekts kommt (die setzt der Mac jederzeit neu).
  /// 2. Ein Ordner, der dem Notizbuch gehört, kommt beiseite: der Ordner eines iCloud-Projekts in iCloud Drive nach
  ///    „Claude icloud/Notizbuch gelöscht/<Name> (<Zeit>)“ (zuerst: sonst machte adoptIcloudFolders aus ihm gleich wieder
  ///    ein Projekt), seine Kopie am Mac (git, .notizbuch samt Sicherung, der Chat seines Claude) nach
  ///    „~/Documents/ClaudeCode/Notizbuch gelöscht/<Name> (<Zeit>)“. Jeder andere Projekt-Ordner (etwa
  ///    ~/Documents/ClaudeCode/SKR, ein Arbeitsordner, auf den sich anderes bezieht) bleibt, wo er ist: Nur seine
  ///    notizbuch.json heißt danach „notizbuch (gelöscht <Zeit>).json“, und der Helfer kennt ihn nicht mehr.
  /// 3. Erst dann werden die gesicherten Dokumente im Notizbuch gelöscht (Grabsteine mit der Zeit der Sicherung: Wer
  ///    danach noch hineingeschrieben hat, behält das Dokument, es liegt dann in einem gewöhnlichen Ordner).
  /// Läuft im Projekt gerade ein Setzlauf oder ein Auftrag: {later: true}. when: Zeitpunkt des Auftrags (ms), gibt der
  /// Sicherung und den Ordnern ihren Namen (ein zweiter Versuch schreibt dieselbe Sicherung).
  /// Ergebnis {ok, wohin, dokumente, geloescht} oder {ok: false, error}
  async function removeProject(project, { when = now() } = {}) {
    if (held.has(project.dir) || [...busy].some((k) => k.startsWith(project.dir + path.sep))) return { later: true };
    const c = cfg();
    const d = new Date(when);
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
    const fk = (x) => lower(String(x ?? "").trim());
    const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
    const inside = (child, parent) => {
      const r = path.relative(real(parent), real(child));
      return !!r && !r.startsWith("..") && !path.isAbsolute(r);
    };
    // Gibt es das Ziel schon (zweimal in derselben Minute gelöscht): „… 2“, „… 3“
    const free = (p) => {
      let out = p;
      for (let n = 2; fs.existsSync(out); n++) out = `${p} ${n}`;
      return out;
    };
    hold(project.dir, true, true);
    try {
      // 1. Sichern
      const lib = (await api("GET", "/api/library")).data.docs || [];
      const docs = lib.filter((x) => !x.deleted && fk(x.folder) === fk(project.folder));
      const fromTex = new Set(mainFiles(project)
        .map((f) => readJSON(path.join(docDir(project, f), "zustand.json"), null)?.doc)
        .filter((x) => typeof x === "string").map((x) => x.toUpperCase()));
      const backup = path.join(project.dir, ".notizbuch", `geloescht-${stamp.replace(" ", "-")}`);
      if (docs.length) fs.mkdirSync(backup, { recursive: true });
      const savedAt = new Map(); // Dokument → Zeit seiner Sicherung (s): Grabstein mit dieser Zeit
      // Ein Fehler des Servers bei genau diesem Dokument (4xx): Es bleibt ungesichert und wird nicht gelöscht
      const refused = (e) => e?.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
      const optional = async (p) => {
        try { return (await api("GET", p, { timeout: 300000 })).data; } catch (e) { if (refused(e)) return null; throw e; }
      };
      for (const doc of docs) {
        const base = `${folderFileName(doc.title) || "Dokument"} (${String(doc.id).slice(0, 8)})`;
        const at = now() / 1000;
        let all;
        try {
          all = await strokes(doc.id);
        } catch (e) {
          if (!refused(e)) throw e;
          log(`LaTeX: Projekt ${project.name}: ${doc.title} nicht gesichert (${e.message}), bleibt im Notizbuch`);
          continue;
        }
        // Claudes Antworten (Ask) gehen mit dem Dokument verloren: mit sichern
        const asks = await optional(`/api/doc/${doc.id}/asks`);
        fs.writeFileSync(path.join(backup, base + ".json"), JSON.stringify({ eintrag: doc,
          striche: [...all.strokes].map(([id, data]) => ({ id, data })), ...(asks ? { fragen: asks } : {}) }));
        if (doc.kind === "pdf" && !fromTex.has(String(doc.id).toUpperCase())) {
          const pdf = doc.hasPDF ? await optional(`/api/pdf/${doc.id}`) : null;
          if (Buffer.isBuffer(pdf)) fs.writeFileSync(path.join(backup, base + ".pdf"), pdf);
          // Markdown (vom Connector): auch die Quelle
          const md = await optional(`/api/md/${doc.id}`);
          if (Buffer.isBuffer(md) || typeof md === "string") fs.writeFileSync(path.join(backup, base + ".md"), md);
        }
        savedAt.set(doc.id, at);
      }
      // 2. Beiseitelegen, beide Ordner ohne Pause dazwischen (kein Durchgang des LaTeX-Modus kommt dazwischen)
      const icloudBase = path.join(c.icloud, c.icloudBase);
      const remote = icloudDir(project);
      let remoteTo = null;
      if (remote && fs.existsSync(remote) && inside(remote, icloudBase)) {
        const rel = path.relative(real(icloudBase), real(remote));
        remoteTo = free(path.join(c.icloud, `${c.icloudBase} gelöscht`, path.dirname(rel), `${path.basename(rel)} (${stamp})`));
        fs.mkdirSync(path.dirname(remoteTo), { recursive: true });
        fs.renameSync(remote, remoteTo);
      }
      let wohin;
      try {
        if (inside(project.dir, c.icloudLocal)) {
          const rel = path.relative(real(c.icloudLocal), real(project.dir));
          const parent = path.dirname(c.icloudLocal);
          wohin = free(path.join(parent, `${path.basename(c.icloudLocal)} gelöscht`, path.dirname(rel), `${path.basename(rel)} (${stamp})`));
          fs.mkdirSync(path.dirname(wohin), { recursive: true });
          fs.renameSync(project.dir, wohin);
        } else {
          fs.renameSync(path.join(project.dir, "notizbuch.json"), free(path.join(project.dir, `notizbuch (gelöscht ${stamp}).json`)));
          wohin = project.dir;
        }
      } catch (e) {
        // Der Ordner am Mac blieb: der in iCloud zurück, dann ist alles wie vorher
        if (remoteTo) try { fs.renameSync(remoteTo, remote); } catch {}
        throw e;
      }
      log(`LaTeX: Projekt ${project.name} gelöscht (aus der App): ${savedAt.size} von ${docs.length} Dokumenten gesichert, Ordner beiseite: ${wohin}` +
        (remoteTo ? `, iCloud: ${path.relative(c.icloud, remoteTo)}` : ""));
      removed.add(project.dir);
      // 3. Die gesicherten Dokumente im Notizbuch löschen. Der Grabstein trägt die Zeit der Sicherung: Hat danach noch
      //    jemand hineingeschrieben (neuerer Eintrag), nimmt der Server ihn nicht an, und das Dokument bleibt
      let geloescht = 0;
      for (const doc of docs) {
        const t = savedAt.get(doc.id);
        if (t === undefined) continue; // nicht gesichert
        try {
          const r = await api("PUT", `/api/library/${doc.id}`, { json: { id: doc.id, title: "", kind: "notebook", deleted: true,
            created: t, modified: t, pageCount: 0 } });
          if (r.data?.deleted === true) geloescht++;
          else log(`LaTeX: Projekt ${project.name}: ${doc.title} blieb (danach noch geändert)`);
        } catch (e) {
          log(`LaTeX: Projekt ${project.name}: ${doc.title} nicht gelöscht: ${e.message}`);
        }
      }
      return { ok: true, wohin, icloud: remoteTo, dokumente: savedAt.size, geloescht };
    } catch (e) {
      // Server nicht erreichbar oder Fehler beim Sichern: Noch ist nichts beiseite und nichts gelöscht, beim nächsten
      // Durchgang wieder. Ein Fehler der Ordner am Mac (fs, mit syscall) bleibt einer: der Auftrag scheitert, der Ordner
      // erscheint in den Apps wieder
      log(`LaTeX: Projekt ${project.name} nicht gelöscht: ${e.code || e.message}${e.syscall ? "" : " (nächster Versuch gleich)"}`);
      if (!e.syscall) return { later: true, error: e.message };
      return { ok: false, error: e.code === "EPERM" || e.code === "EACCES" ? "Kein Zugriff (Festplattenvollzugriff für den Helfer?)"
        : `${e.code || e.message}` };
    } finally {
      hold(project.dir, false, true);
    }
  }

  function docDir(project, file) {
    return path.join(project.dir, ".notizbuch", docName(file));
  }
  /// Ansicht „a4“ (Standard): das A4-PDF ohne obere und untere Ränder gestapelt; „lang“: eine lange Seite (viewOf)
  const isA4 = (project) => viewOf(project.cfg) === "a4";
  /// Ansicht eines Dokuments: Code immer „a4“ (sein Listing hat keine lange Seite)
  const a4For = (project, file) => isCode(file) || isA4(project);
  /// SyncTeX des Stands, der gerade im Notizbuch liegt (sync.json: Ansicht „a4“, synctex.gz: lange Seite), oder null
  function standSync(dir) {
    try {
      const json = path.join(dir, "stand", "sync.json");
      if (fs.existsSync(json)) return Stapel.syncFromJSON(fs.readFileSync(json, "utf8"));
      const gz = path.join(dir, "stand", "synctex.gz");
      return fs.existsSync(gz) ? readSynctex(gz) : null;
    } catch {
      return null;
    }
  }
  function readJSON(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
  }
  function writeJSON(file, value) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2));
    fs.renameSync(file + ".tmp", file);
  }

  // ---------- Lücken (Mathias' Wunsch 6.12.) ----------
  // Je Dokument in .notizbuch/<Name>/luecken.json: {gaps: [{id, file, line, k, h}], done: [Auftrag]}. Eine Lücke hängt an
  // einer gesetzten Zeile (Quelldatei, Quellzeile, die k-te gesetzte Zeile dazu) und liegt direkt darunter, h hoch (bp).
  // Beim Setzen teilt stack() den Streifen dort (gapCuts); die Striche darunter rücken wie sonst über SyncTeX mit.

  /// Quelldateien des Projekts aus SyncTeX: tag → relativer Pfad (ohne .notizbuch und Fremdes)
  function relFiles(project, inputs) {
    const files = new Map();
    for (const [tag, p] of inputs) {
      const rel = path.relative(project.dir, path.resolve(project.dir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    return files;
  }
  const lueckenFile = (dir) => path.join(dir, "luecken.json");
  function lueckenLaden(dir) {
    const d = readJSON(lueckenFile(dir), null);
    return { gaps: Array.isArray(d?.gaps) ? d.gaps : [], done: Array.isArray(d?.done) ? d.done : [] };
  }
  function lueckenSpeichern(dir, state) {
    fs.mkdirSync(dir, { recursive: true });
    writeJSON(lueckenFile(dir), { gaps: state.gaps, done: state.done.slice(-100) });
  }

  /// Wo stack() die Streifen für die Lücken teilt: je Lücke {id, a4, at, h}. Die Zeile der Lücke im A4-Lauf (fehlt sie,
  /// die letzte Zeile davor aus derselben Datei, sonst die letzte überhaupt); geschnitten wird zwischen ihr und der
  /// nächsten Zeile auf derselben A4-Seite
  function gapCuts(project, sync, gaps) {
    if (!gaps.length) return [];
    const files = relFiles(project, sync.inputs);
    const rows = sync.rows.filter((r) => files.has(r.tag) && r.n > 0).map((r) => ({ ...r, file: files.get(r.tag) }))
      .sort((a, b) => a.page - b.page || a.v - b.v);
    if (!rows.length) return [];
    return gaps.map((g) => {
      let cands = rows.filter((r) => r.file === g.file && r.line === g.line);
      if (!cands.length) {
        const before = rows.filter((r) => r.file === g.file && r.line < g.line);
        cands = before.length ? [before[before.length - 1]] : [rows[rows.length - 1]];
      }
      const row = cands[Math.min(Math.max(Number(g.k) || 0, 0), cands.length - 1)];
      const next = rows.find((r) => r.page === row.page && r.v > row.v + 0.5);
      const at = next && next.top > row.bottom ? (row.bottom + next.top) / 2 : row.bottom + 3;
      return { id: g.id, a4: row.page - 1, at, h: Math.max(MIN_GAP, Number(g.h) || 0) };
    });
  }

  /// Nach Änderungen der Quellen: die Zeilen der Lücken nachführen (wie die Striche, lineMap gegen stand/quellen)
  function gapsRemapped(project, dir, gaps) {
    const maps = new Map();
    return gaps.map((g) => {
      if (!maps.has(g.file)) {
        let before = null, after = null;
        try { before = fs.readFileSync(path.join(dir, "stand", "quellen", g.file), "utf8"); } catch {}
        try { after = fs.readFileSync(path.join(project.dir, g.file), "utf8"); } catch {}
        maps.set(g.file, before !== null && after !== null && before !== after ? lineMap(before, after) : null);
      }
      const m = maps.get(g.file);
      const t = m && m[g.line];
      return t && t.line !== g.line ? { ...g, line: t.line } : g;
    });
  }

  /// Die Zeile über einer Stelle der App (Seite ab 0, y in Seitenpunkten), aus dem Stand im Notizbuch: {file, line, k}
  function gapAnchor(project, dir, z, page, y) {
    const sync = standSync(dir);
    const pg = z?.pages?.[page];
    if (!sync || !pg) return null;
    const yb = y / (PAGE_WIDTH / pg.width);
    const files = relFiles(project, sync.inputs);
    const rows = sync.rows.filter((r) => files.has(r.tag) && r.n > 0).sort((a, b) => a.page - b.page || a.v - b.v);
    if (!rows.length) return null;
    // Die Zeile, in der die Linie beginnt, sonst die letzte darüber (auch auf einer Seite davor), sonst die erste
    let row = null;
    for (const r of rows) {
      if (r.page < page + 1 || (r.page === page + 1 && r.top < yb)) row = r;
      else break;
    }
    row = row || rows[0];
    const same = rows.filter((r) => r.tag === row.tag && r.line === row.line);
    return { file: files.get(row.tag), line: row.line, k: Math.max(0, same.indexOf(row)) };
  }

  /// Lage der Lücken in der App (Seite ab 0, y und h in Seitenpunkten) aus dem Ergebnis von stack()
  const gapsForApp = (gapsOut, pages) => (gapsOut || []).map((g) => {
    const pg = pages[g.tall - 1];
    const scale = pg ? PAGE_WIDTH / pg.width : 1;
    return { id: g.id, page: g.tall - 1, y: Math.round(g.y * scale * 100) / 100, h: Math.round(g.h * scale * 100) / 100 };
  });

  /// Eine Lücke eines Dokuments: {gap, rect (wie anchor: Seite, x, y, w, h)} oder null
  function luecke(project, file, id) {
    const dir = docDir(project, file);
    const g = lueckenLaden(dir).gaps.find((x) => x.id === id);
    if (!g) return null;
    const z = readJSON(path.join(dir, "zustand.json"), {});
    const lage = (z.luecken || []).find((x) => x.id === id);
    return { gap: g, rect: lage ? { page: lage.page, x: 0, y: lage.y, w: PAGE_WIDTH, h: lage.h } : null };
  }
  /// Eine Lücke entfernen (nach Typeset). Das Dokument setzt der nächste Lauf ohne sie
  function lueckeEntfernen(project, file, id) {
    const dir = docDir(project, file);
    const st = lueckenLaden(dir);
    const before = st.gaps.length;
    st.gaps = st.gaps.filter((x) => x.id !== id);
    if (st.gaps.length !== before) lueckenSpeichern(dir, st);
    return st.gaps.length !== before;
  }

  /// Aufträge aus der App (/api/luecken/offen): Lücke öffnen, verkleinern, schließen. Je Dokument einmal setzen, danach
  /// erledigt bzw. gescheitert melden (die Lagen meldet build). Ein Auftrag, der schon umgesetzt ist (done), nicht noch
  /// einmal; ein Dokument, das gerade gesetzt wird, kommt beim nächsten Mal dran
  let lueckenRunning = false, lueckenAgain = false;
  async function lueckenTick() {
    if (lueckenRunning) { lueckenAgain = true; return; }
    lueckenRunning = true;
    let retry = false;
    try {
      let ops = [];
      try { ops = (await api("GET", "/api/luecken/offen")).data?.ops || []; } catch { return; }
      const byDoc = new Map();
      for (const op of ops) {
        if (!byDoc.has(op.doc)) byDoc.set(op.doc, []);
        byDoc.get(op.doc).push(op);
      }
      for (const [doc, list] of byDoc) {
        const report = async (body) => {
          try { await api("PUT", `/api/luecken/${doc}`, { json: body }); } catch (e) { log(`Lücken: Meldung an den Server: ${e.message}`); }
        };
        const found = findDoc(doc);
        if (!found) {
          await report({ fehler: list.map((op) => ({ id: op.id, note: "This document is not typeset on the Mac." })) });
          continue;
        }
        const { project, file } = found;
        const key = path.join(project.dir, file);
        // Hält ein Auftrag das Projekt, nur neu stapeln (unten); hält er es fest, später
        if (busy.has(key) || strict.has(project.dir)) { retry = true; continue; }
        if (!a4For(project, file)) {
          await report({ fehler: list.map((op) => ({ id: op.id, note: "Spaces only work in the A4 view." })) });
          continue;
        }
        const dir = docDir(project, file);
        const z = readJSON(path.join(dir, "zustand.json"), {});
        const st = lueckenLaden(dir);
        const erledigt = [], fehler = [];
        let all = null;
        const inkIn = async (lage) => {
          // Striche, die (mit ihrer Mitte) in der Lücke liegen; die unterste Unterkante (Seitenpunkte der Seite)
          all = all || await strokes(doc);
          const frames = pageFrames(z.pages || []), f = frames[lage.page];
          if (!f) return { count: 0, bottom: 0 };
          let count = 0, bottom = 0;
          for (const it of wiresOf(all)) {
            const yc = (it.box.y0 + it.box.y1) / 2 - f.top;
            if (yc >= lage.y && yc <= lage.y + lage.h) { count++; bottom = Math.max(bottom, it.box.y1 - f.top - lage.y); }
          }
          return { count, bottom };
        };
        for (const op of list) {
          if (st.done.includes(op.id)) { erledigt.push(op.id); continue; }
          const pg = z.pages?.[op.page ?? 0];
          const scale = pg ? PAGE_WIDTH / pg.width : 1;
          if (op.op === "open") {
            if (Number(op.pv) !== Number(z.version)) {
              fehler.push({ id: op.id, note: "The document changed in the meantime. Please draw the line again." });
              continue;
            }
            const a = gapAnchor(project, dir, z, op.page, op.y);
            if (!a) { fehler.push({ id: op.id, note: "No line found at this place." }); continue; }
            st.gaps.push({ id: op.id, ...a, h: Math.max(MIN_GAP, op.h / scale), t: new Date(now()).toISOString() });
          } else {
            const g = st.gaps.find((x) => x.id === op.gap);
            const lage = (z.luecken || []).find((x) => x.id === op.gap);
            if (!g) { fehler.push({ id: op.id, note: "This space is gone." }); continue; }
            const s2 = lage && z.pages?.[lage.page] ? PAGE_WIDTH / z.pages[lage.page].width : scale;
            if (op.op === "close") {
              if (lage && (await inkIn(lage)).count) {
                fehler.push({ id: op.id, note: "There is writing in this space. Erase it first, or use Typeset." });
                continue;
              }
              st.gaps = st.gaps.filter((x) => x !== g);
            } else if (op.op === "resize") {
              // Nie unter die Tinte darin
              const ink = lage ? (await inkIn(lage)).bottom : 0;
              g.h = Math.max(MIN_GAP, op.h / s2, ink ? (ink + 6) / s2 : 0);
            }
          }
          st.done.push(op.id);
          erledigt.push(op.id);
        }
        if (erledigt.length) {
          // Inzwischen (beim Holen der Striche) angefangen zu setzen: nichts gespeichert, beim nächsten Mal
          if (busy.has(key) || strict.has(project.dir)) { retry = true; continue; }
          lueckenSpeichern(dir, st);
          // Arbeitet Claude gerade in diesem Projekt (eine Frage, ein Edit, Typeset): ohne LaTeX neu stapeln, damit der
          // Platz gleich da ist und er hineinschreiben kann (Wunsch 15.12.). Was Claude ändert, setzt der Lauf danach,
          // samt dieser Lücke an ihrer Zeile
          const restack = held.has(project.dir);
          const res = await build(project, file, restack ? "Lücke während eines Auftrags" : "Lücke", restack ? { restack: true } : {});
          if (res.skipped) { retry = true; continue; } // wird gerade gesetzt: Die Aufträge bleiben offen, beim nächsten Mal (done) gleich erledigt
          if (!res.ok) {
            log(`Lücken: ${project.name}/${file}: Setzen ging nicht (${res.error || "?"})`);
            await report({ erledigt: [], fehler: [...fehler, ...erledigt.map((id) => ({ id,
              note: "LaTeX error: the space appears once the document typesets again." }))] });
            continue;
          }
          log(`Lücken: ${project.name}/${file}: ${erledigt.length} Auftrag/Aufträge umgesetzt` + (fehler.length ? `, ${fehler.length} abgelehnt` : ""));
        }
        await report({ erledigt, fehler });
      }
    } finally {
      lueckenRunning = false;
      // Ein Dokument wurde gerade gesetzt (oder ein Auftrag kam währenddessen): gleich noch einmal
      if (retry || lueckenAgain) {
        lueckenAgain = false;
        setTimeout(() => lueckenTick().catch((e) => log(`Lücken: ${e.message}`)), retry ? 5000 : 200);
      }
    }
  }

  /// latexmk im Projektordner (Ausgabe nach outdir, mit SyncTeX; pretex: vor das Dokument). file: die .tex relativ zum
  /// Projekt (bei einer .py ihr Listing unter .notizbuch), job: Name der Ausgabe
  function latexmk(project, file, outdir, pretex, force = false, job = file.replace(/\.tex$/, "")) {
    const c = cfg();
    const src = fs.readFileSync(path.join(project.dir, file), "utf8").slice(0, 3000);
    const engine = /%\s*!TEX\s+(?:TS-)?program\s*=\s*xelatex/i.test(src) ? "-xelatex"
      : /%\s*!TEX\s+(?:TS-)?program\s*=\s*lualatex/i.test(src) ? "-lualatex" : "-pdf";
    const env = { HOME: os.homedir(), PATH: `${c.texbin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
      LANG: "en_US.UTF-8" };
    return run(path.join(c.texbin, "latexmk"), [engine, ...(force ? ["-g"] : []),
      "-synctex=1", "-interaction=nonstopmode",
      "-file-line-error", "-recorder", `-outdir=${path.relative(project.dir, outdir)}`, `-jobname=${job}`,
      ...(pretex ? [`-usepretex=${pretex}`] : []), file], { cwd: project.dir, env, timeout: 180000 });
  }

  /// Lücken ohne LaTeX neu legen (Wunsch 15.12.: Platz aufziehen und weiterschreiben, während Claude an einer Frage oder
  /// einem Edit arbeitet). Hält ein Auftrag das Projekt, darf nichts aus den Quellen gesetzt werden (Claude ändert sie
  /// vielleicht gerade). Für die Lücken reicht es aber, den A4-Lauf des Stands, der im Notizbuch liegt, neu zu stapeln:
  /// Er liegt noch in a4/, solange seither kein Lauf scheiterte (fehler.txt) und er zum Stand passt (zustand.a4 seit
  /// 15.12., davor: nicht neuer als das Setzen). Zeilen, Quellen und graue Zeile bleiben die des Stands, die Lücken hängen
  /// an dessen Zeilen. Den Rest (Striche, Sprechblasen, Lagen der Lücken) macht build wie nach einem Setzen.
  /// Ergebnis wie compileA4, oder null: geht so nicht
  function restackA4(project, file, zustand) {
    if (isCode(file) || !a4For(project, file) || zustand.ansicht !== "a4" || !zustand.doc) return null;
    const stackNow = stackOf(project.cfg);
    if (zustand.stapel !== stackNow) return null;
    const dir = docDir(project, file);
    const job = file.replace(/\.tex$/, "");
    const a4dir = path.join(dir, "a4");
    const need = { pdf: path.join(a4dir, job + ".pdf"), sync: path.join(a4dir, job + ".synctex.gz"),
      geo: path.join(a4dir, job + ".nbgeo"), stand: path.join(dir, "stand.txt"), quellen: path.join(dir, "stand", "quellen") };
    if (fs.existsSync(path.join(dir, "fehler.txt")) || !Object.values(need).every((f) => fs.existsSync(f))) return null;
    try {
      const bytes = fs.readFileSync(need.pdf);
      const a4hash = createHash("sha256").update(bytes).digest("hex");
      if (zustand.a4 ? zustand.a4 !== a4hash
        : !(fs.statSync(need.pdf).mtimeMs <= Date.parse(zustand.gesetzt || "") + 1000)) return null;
      const sync = readSynctex(need.sync);
      const geo = Stapel.parseGeo(fs.readFileSync(need.geo, "utf8"));
      const st = Stapel.stack(bytes, { stand: fs.readFileSync(need.stand, "utf8").trim(),
        crops: (heights) => Stapel.cropsFrom(geo, sync.rows, heights), gaps: gapCuts(project, sync, lueckenLaden(dir).gaps),
        endSpace: END_SPACE, perPage: stackNow === "seiten" });
      const out = path.join(dir, "gestapelt.pdf");
      fs.writeFileSync(out + ".tmp", st.pdf);
      fs.renameSync(out + ".tmp", out);
      return { ok: true, pdf: out, sync: Stapel.stackRows(sync, st.place, st.segments), pages: st.pages, a4pages: st.a4,
        stacked: true, gapsOut: st.gaps, inputs: Array.isArray(zustand.inputs) && zustand.inputs.length ? zustand.inputs : [file],
        a4hash, restack: true, error: "" };
    } catch (e) {
      log(`LaTeX: ${project.name}/${file}: ohne LaTeX neu stapeln ging nicht (${e.message}), später`);
      return null;
    }
  }

  /// Ansicht „a4“ (Standard): nur der gewohnte A4-Lauf (dazu je Seite der Satzspiegel in <job>.nbgeo), danach
  /// die Seiten ohne oberen und unteren Rand gestapelt (stapel.mjs). stand: Text der grauen Zeile. Ergebnis wie compile,
  /// dazu sync (SyncTeX-Zeilen, schon auf den hohen Seiten) und pages. Geht das Stapeln nicht, das A4-PDF wie es ist
  async function compileA4(project, file, stand, gaps = [], force = false) {
    const dir = docDir(project, file);
    const a4dir = path.join(dir, "a4");
    fs.mkdirSync(a4dir, { recursive: true });
    fs.writeFileSync(path.join(project.dir, ".notizbuch", "nb-geo.tex"), Stapel.GEO_PRETEX);
    // Code (eine .py oder ein Code-Ordner): das Listing (python.mjs) als python.tex daneben setzen; SyncTeX danach auf
    // die Zeilen der .py umrechnen
    let main = file, job = file.replace(/\.tex$/, ""), py = null;
    if (isCode(file)) {
      const list = codeFiles(project, file);
      const fail = (error) => ({ ok: false, fls: "", log: "", inputs: list, error });
      if (!Py) return fail("python.mjs fehlt im Helfer");
      const many = isPyDir(file), files = [];
      for (const rel of list) {
        let text;
        try { text = fs.readFileSync(path.join(project.dir, rel), "utf8"); } catch (e) {
          if (!many) return fail(`${rel} not readable (${e.code || e.message})`);
          continue;
        }
        // In einem Code-Ordner zählen leere Dateien (etwa __init__.py) nicht
        if (many && !text.trim()) continue;
        files.push({ rel, name: path.posix.basename(rel), text });
      }
      if (!files.length) return fail(`${file}: no Python code`);
      const lst = Py.listingFiles(files, codeTitle(file), { heads: many });
      if (lst.error) return fail(lst.error);
      const wrapper = path.join(dir, "python.tex");
      let had = null;
      try { had = fs.readFileSync(wrapper, "utf8"); } catch {}
      if (had !== lst.tex) fs.writeFileSync(wrapper, lst.tex);
      main = path.relative(project.dir, wrapper);
      job = "python";
      py = { wrapper, inputs: list, quellen: Object.fromEntries(files.map((f) => [f.rel, f.text])),
        parts: lst.parts.map((pt, i) => ({ ...pt, py: path.join(project.dir, files[i].rel) })) };
    }
    // Ohne Satzspiegel (<job>.nbgeo) neu setzen lassen: Lag die lange Seite davor, steht in a4/ ihr A4-Lauf ohne ihn, und
    // latexmk hielte ihn für aktuell (ein anderes -usepretex merkt es nicht). Dann käme jede Seite samt Rändern ins Notizbuch
    const geoMissing = !fs.existsSync(path.join(a4dir, job + ".nbgeo"));
    const res = await latexmk(project, main, a4dir, "\\input{.notizbuch/nb-geo.tex}", geoMissing || force, job);
    const read = (ext) => { try { return fs.readFileSync(path.join(a4dir, job + ext), "utf8"); } catch { return ""; } };
    const a4pdf = path.join(a4dir, job + ".pdf"), a4sync = path.join(a4dir, job + ".synctex.gz");
    const logText = read(".log");
    const ok = res.ok && fs.existsSync(a4pdf) && fs.existsSync(a4sync);
    // Die .py liest TeX nicht selbst (das Listing enthält ihren Text): Quellen sind sie allein
    const pyOut = py ? { inputs: py.inputs, quellen: py.quellen } : {};
    if (!ok) return { ok: false, fls: read(".fls"), log: logText, ...pyOut, error: logErrors(logText) || res.output.slice(-1500) };
    let sync = readSynctex(a4sync);
    if (py) sync = Py.pySync(sync, project.dir, py.wrapper, py.parts);
    const bytes = fs.readFileSync(a4pdf);
    const a4pages = Math.max(1, ...sync.rows.map((x) => x.page));
    const out = path.join(dir, "gestapelt.pdf");
    try {
      const geo = Stapel.parseGeo(read(".nbgeo"));
      const st = Stapel.stack(bytes, { stand, crops: (heights) => Stapel.cropsFrom(geo, sync.rows, heights),
        gaps: gapCuts(project, sync, gaps), endSpace: END_SPACE, perPage: stackOf(project.cfg) === "seiten" });
      fs.writeFileSync(out + ".tmp", st.pdf);
      fs.renameSync(out + ".tmp", out);
      return { ok: true, pdf: out, sync: Stapel.stackRows(sync, st.place, st.segments), pages: st.pages, fls: read(".fls"),
        log: logText, a4pdf, a4pages: st.a4, stacked: true, gapsOut: st.gaps, ...pyOut, error: "" };
    } catch (e) {
      log(`LaTeX: ${project.name}/${file}: Stapeln ging nicht (${e.message}), das A4-PDF kommt so ins Notizbuch`);
      let pages = null;
      try {
        const r = new Stapel.PDFReader(bytes);
        pages = r.pages().map((p) => {
          const b = (r.resolve(p.MediaBox) || [0, 0, 595.276, 841.89]).map((x) => Number(r.resolve(x)) || 0);
          return { width: Math.abs(b[2] - b[0]), height: Math.abs(b[3] - b[1]) };
        });
      } catch {}
      if (!pages || pages.length < a4pages) pages = Array.from({ length: a4pages }, () => ({ width: 595.276, height: 841.89 }));
      return { ok: true, pdf: a4pdf, sync, pages, fls: read(".fls"), log: logText, a4pdf, a4pages, stacked: false, ...pyOut, error: "" };
    }
  }

  /// latexmk im Projektordner. Ergebnis: {ok, pdf, synctex, aux, fls, log}
  async function compile(project, file, retry = false) {
    const dir = docDir(project, file);
    const out = path.join(dir, "bau");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(project.dir, ".notizbuch", "nb-lang.tex"), PRETEX);
    const job = file.replace(/\.tex$/, "");
    // retry: Der letzte Lauf scheiterte. latexmk setzte dann nur nach einer Änderung einer Datei neu, die es kennt (siehe build)
    const latexmkHere = (outdir, pretex, force = false) => latexmk(project, file, outdir, pretex, force || retry);
    const read = (d, ext) => { try { return fs.readFileSync(path.join(d, job + ext), "utf8"); } catch { return ""; } };
    // Zuerst wie gewohnt auf A4 (das PDF zum Einreichen, und wo dort die Seiten beginnen), dann die lange Seite
    const a4dir = path.join(dir, "a4");
    fs.mkdirSync(a4dir, { recursive: true });
    const a4 = await latexmkHere(a4dir, null);
    // Dieser A4-Lauf schreibt keinen Satzspiegel: einen alten (Ansicht „a4“ davor) weg, sonst passte er vielleicht nicht
    try { fs.rmSync(path.join(a4dir, job + ".nbgeo")); } catch {}
    const a4pdf = path.join(a4dir, job + ".pdf"), a4sync = path.join(a4dir, job + ".synctex.gz");
    const a4ok = a4.ok && fs.existsSync(a4pdf) && fs.existsSync(a4sync);
    const marks = path.relative(project.dir, path.join(dir, "marken.tex"));
    const stand = path.relative(project.dir, path.join(dir, "stand.tex"));
    const pretex = `\\def\\nbMarken{${marks}}\\def\\nbStand{${stand}}\\input{.notizbuch/nb-lang.tex}`;
    let res = await latexmkHere(out, pretex);
    const pdf = path.join(out, job + ".pdf"), synctex = path.join(out, job + ".synctex.gz");
    // Die Linien: Lage aus diesem Satz; ändern sie sich, noch ein Lauf (sie verschieben nichts, sie liegen im Hintergrund)
    if (res.ok && a4ok && fs.existsSync(synctex)) {
      const text = marksTeX(pageStarts(readSynctex(a4sync), readSynctex(synctex), project.dir));
      let before = null;
      try { before = fs.readFileSync(path.join(dir, "marken.tex"), "utf8"); } catch {}
      if (before !== text) {
        fs.writeFileSync(path.join(dir, "marken.tex"), text);
        res = await latexmkHere(out, pretex, true); // latexmk kennt marken.tex beim ersten Mal noch nicht als Quelle
      }
    }
    const logText = read(out, ".log");
    const ok = res.ok && fs.existsSync(pdf) && fs.existsSync(synctex);
    return { ok, pdf, synctex, aux: read(out, ".aux"), fls: read(out, ".fls"), log: logText, a4pdf: a4ok ? a4pdf : null,
      a4pages: a4ok ? Math.max(1, ...readSynctex(a4sync).rows.map((x) => x.page)) : 0,
      error: ok ? "" : (logErrors(logText) || res.output.slice(-1500)) };
  }

  /// Alle Striche eines Dokuments (mit PencilKit-Original), in Server-Reihenfolge
  async function strokes(doc) {
    const out = new Map();
    let since = 0, top = 0;
    for (let guard = 0; guard < 400; guard++) {
      const r = (await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`)).data;
      top = Math.max(top, r.top || 0);
      for (const ch of r.changes || []) {
        if (ch.data) out.set(ch.id, ch.data);
        else out.delete(ch.id);
      }
      since = r.last;
      if (!r.more) break;
    }
    return { strokes: out, top };
  }

  /// Striche löschen und zur Sicherheit aufheben (.notizbuch/<Name>/geloescht/<Zeit>.json: id und Daten je Strich)
  async function eraseStrokes(dir, docId, list, top) {
    if (!list.length) return 0;
    const backup = path.join(dir, "geloescht");
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, `${new Date(now()).toISOString().replace(/[:.]/g, "-")}.json`),
      JSON.stringify(list.map((it) => ({ id: it.id, data: JSON.stringify(it.wire) }))));
    for (let k = 0; k < list.length; k += 300) {
      await api("POST", `/api/doc/${docId}/sync`, { json: { since: top, add: [], remove: list.slice(k, k + 300).map((it) => it.id) } });
    }
    return list.length;
  }

  // ---------- Edit rückgängig (Wunsch 18.12.) ----------
  //
  // Räumt build nach einem Auftrag Striche weg (opts.auftrag: seine Kennung), hebt es sie für „Undo Edit“ auf, in
  // .notizbuch/<Name>/auftraege/<Auftrag>/: striche.json (id und Daten je Strich, wie geloescht/) und stand/ (der Stand,
  // auf dem sie lagen: SyncTeX und Quellen wie stand/, dazu seiten.json mit den Seiten). undo nimmt die Änderungen des
  // Auftrags an den Quellen zurück und setzt neu; build (opts.restore) holt dabei die Striche zurück, über ihre Zeilen auf
  // den neuen Stand gerückt wie beim Neusetzen

  /// So viele Aufträge je Dokument bleiben aufgehoben (die ältesten gehen zuerst)
  const JOBS_KEPT = 40;
  const jobDir = (dir, ask) => (/^[0-9A-Fa-f-]{8,64}$/.test(String(ask || ""))
    ? path.join(dir, "auftraege", String(ask).toUpperCase()) : null);

  function keepJob(dir, ask, list, zustand) {
    const to = jobDir(dir, ask);
    if (!to || !list.length) return;
    try {
      fs.rmSync(to, { recursive: true, force: true });
      fs.mkdirSync(to, { recursive: true });
      fs.writeFileSync(path.join(to, "striche.json"),
        JSON.stringify(list.map((it) => ({ id: it.id, data: JSON.stringify(it.wire) }))));
      const stand = path.join(dir, "stand");
      if (fs.existsSync(stand) && zustand?.pages) {
        fs.cpSync(stand, path.join(to, "stand"), { recursive: true });
        writeJSON(path.join(to, "stand", "seiten.json"), { pages: zustand.pages });
      }
      const all = fs.readdirSync(path.join(dir, "auftraege"), { withFileTypes: true }).filter((e) => e.isDirectory())
        .map((e) => ({ p: path.join(dir, "auftraege", e.name), t: fs.statSync(path.join(dir, "auftraege", e.name)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const old of all.slice(JOBS_KEPT)) fs.rmSync(old.p, { recursive: true, force: true });
    } catch (e) {
      log(`LaTeX: Striche des Auftrags nicht aufgehoben (${e.message})`);
    }
  }

  /// SyncTeX-Kennungen → Datei relativ zum Projekt (nur Dateien im Projekt)
  function filesOfSync(project, sync) {
    const files = new Map();
    for (const [tag, p] of sync.inputs) {
      const rel = path.relative(project.dir, path.resolve(project.dir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    return files;
  }

  /// Die Striche eines zurückgenommenen Auftrags wieder ins Dokument (opts.restore {auftrag, strokesFile, exact}): von
  /// ihrem aufgehobenen Stand über die Zeilen auf `neu` gerückt (textNow(rel): die Quelle, wie sie jetzt gesetzt ist).
  /// Ältere Aufträge haben keinen Stand, nur ihre Sicherung in geloescht/ (strokesFile): Die Striche kommen nur zurück,
  /// wenn die Quellen jetzt genau wie vor dem Auftrag sind (exact), dann liegen die Zeilen wie damals. Einmal je Auftrag
  /// (zurueck.json). Ergebnis: Zahl der Striche
  async function restoreStrokes(project, dir, docId, restore, neu, textNow) {
    const from = jobDir(dir, restore.auftrag);
    if (from && fs.existsSync(path.join(from, "zurueck.json"))) return 0;
    let list = null, old = null;
    const maps = new Map();
    if (from && fs.existsSync(path.join(from, "striche.json"))) {
      list = readJSON(path.join(from, "striche.json"), []);
      const sync = standSync(from), seiten = readJSON(path.join(from, "stand", "seiten.json"), null);
      if (sync && Array.isArray(seiten?.pages)) {
        const files = filesOfSync(project, sync);
        old = { sync, frames: pageFrames(seiten.pages), files };
        for (const rel of new Set(files.values())) {
          let before = null;
          try { before = fs.readFileSync(path.join(from, "stand", "quellen", rel), "utf8"); } catch {}
          if (before !== null) maps.set(rel, lineMap(before, textNow(rel)));
        }
      }
    } else if (restore.strokesFile && restore.exact) {
      list = readJSON(restore.strokesFile, []);
    }
    if (!Array.isArray(list) || !list.length || (!old && !restore.exact)) return 0;
    const items = [];
    for (const s of list) {
      let wire = null;
      try { wire = JSON.parse(s.data); } catch {}
      const box = wire && wire.p ? strokeBox(wire) : null;
      if (box) items.push({ id: s.id, wire, box });
    }
    const dy = new Map();
    if (old) for (const mv of planMoves(groupStrokes(items), old, neu, maps)) for (const it of mv.items) dy.set(it, mv.dy);
    const all = await strokes(docId);
    const taken = new Set(all.strokes.keys());
    const add = [];
    for (const it of items) {
      const wire = Math.abs(dy.get(it) || 0) >= 0.5 ? shifted(it.wire, 0, dy.get(it)) : it.wire;
      let id = strokeID(wire);
      while (taken.has(id)) id += "#2";
      taken.add(id);
      add.push({ id, data: JSON.stringify(wire) });
    }
    for (let k = 0; k < add.length; k += 300) {
      await api("POST", `/api/doc/${docId}/sync`, { json: { since: all.top, add: add.slice(k, k + 300), remove: [] } });
    }
    if (from) {
      try {
        fs.mkdirSync(from, { recursive: true });
        writeJSON(path.join(from, "zurueck.json"), { t: new Date(now()).toISOString(), striche: add.length });
      } catch {}
    }
    spend(add.length, 0);
    return add.length;
  }

  /// Rechteck einer Frage (anchor: Seite ab 0, x/y/w/h auf der Seite) in Koordinaten des Dokuments
  const anchorRect = (anchor, pages) => {
    const f = pages && anchor && anchor.page >= 0 ? pageFrames(pages)[anchor.page] : null;
    return f ? { x0: anchor.x - 4, y0: f.top + anchor.y - 4, x1: anchor.x + anchor.w + 4, y1: f.top + anchor.y + anchor.h + 4 } : null;
  };
  const inside = (b, r) => r && b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;

  /// Neue Stellen der Fragen eines Dokuments (Claudes Sprechblasen) nach dem Neusetzen: wie die Striche über die
  /// SyncTeX-Zeile verschoben, dann auf die neuen Seiten umgerechnet. Ergebnis {askId: anchor} für PATCH
  /// /api/doc/<doc>/asks, nur was sich ändert; geht die Liste nicht zu holen, bleibt alles stehen (wie bis 6.12.)
  async function askAnchorMoves(docId, old, neu, maps) {
    let asks;
    try { asks = (await api("GET", `/api/doc/${docId}/asks`)).data?.asks; } catch { return {}; }
    if (!Array.isArray(asks) || !neu.frames.length) return {};
    const items = [];
    for (const a of asks) {
      // Fragen mit Notizen („Claude schreiben lassen“ alter Art) bleiben bei ihren Notizen: Deren Lage auf der Seite
      // kann nur die App ändern
      if (Array.isArray(a?.notes) && a.notes.length) continue;
      const an = a?.anchor, f = an && an.page >= 0 ? old.frames[an.page] : null;
      if (!f || ![an.x, an.y, an.w, an.h].every(Number.isFinite)) continue;
      items.push({ ask: a, box: { x0: an.x, y0: f.top + an.y, x1: an.x + an.w, y1: f.top + an.y + an.h } });
    }
    const dy = new Map();
    for (const mv of planMoves(items.map((it) => [it]), old, neu, maps)) dy.set(mv.items[0], mv.dy);
    const out = {};
    for (const it of items) {
      const y = it.box.y0 + (dy.get(it) || 0);
      // Die Seite, auf der die Stelle jetzt beginnt (sonst die letzte davor)
      let page = 0;
      neu.frames.forEach((f, i) => { if (f.top <= y + 0.01) page = i; });
      const an = it.ask.anchor;
      const next = { page, x: an.x, y: Math.round((y - neu.frames[page].top) * 100) / 100, w: an.w, h: an.h };
      if (next.page !== an.page || Math.abs(next.y - an.y) >= 0.5) out[it.ask.id] = next;
    }
    return out;
  }

  function wiresOf(all) {
    const items = [];
    for (const [id, data] of all.strokes) {
      let wire;
      try { wire = JSON.parse(data); } catch { continue; }
      const box = wire && wire.p ? strokeBox(wire) : null;
      if (box) items.push({ id, wire, box });
    }
    return items;
  }

  /// Setzt ein Dokument neu und tauscht es im Notizbuch aus. Grund: für das Protokoll. opts (nach einem umgesetzten
  /// Auftrag): erase = Stelle des Auftrags (anchor), dessen Striche weg; dropChanged = Striche an umgeschriebenen Stellen weg;
  /// konto = für wen der Auftrag war (job.konto): Für ein anderes Konto bleibt Mathias' privates Grau (privat.mjs) beim
  /// Wegräumen stehen und rückt mit seiner Zeile (das Konto sieht es nicht, sein Auftrag galt ihm also nicht)
  async function build(project, file, why, opts = {}) {
    const key = path.join(project.dir, file);
    const keepPrivate = forOtherAccount(opts.konto);
    if (busy.has(key) || gone(project)) return { skipped: true };
    // opts.restack (lueckenTick): Hält ein Auftrag das Projekt, nur ohne LaTeX neu stapeln (restackA4), und nie, wenn er
    // es fest hält. Hält es niemand mehr, ganz setzen (die Quellen sind dann fertig)
    if (opts.restack && strict.has(project.dir)) return { skipped: true };
    const restack = Boolean(opts.restack) && held.has(project.dir);
    busy.add(key);
    try {
      const dir = docDir(project, file);
      fs.mkdirSync(dir, { recursive: true });
      const zustandFile = path.join(dir, "zustand.json");
      const zustand = readJSON(zustandFile, {});
      const t0 = now();
      // Graue Zeile: nur neu, wenn sich die Quellen geändert haben (sonst setzt latexmk nicht neu und das PDF bleibt gleich)
      const before = (watched.get(key) || {}).inputs || zustand.inputs || (isPyDir(file) ? codeFiles(project, file) : [file]);
      const a4mode = a4For(project, file);
      const view = a4mode ? "a4" : "lang";
      // Ansicht, in der das Dokument gerade im Notizbuch liegt (ältere zustand.json kennen sie nicht: am Stand ablesen)
      const prevView = zustand.ansicht || (fs.existsSync(path.join(dir, "stand", "sync.json")) ? "a4"
        : fs.existsSync(path.join(dir, "stand", "synctex.gz")) ? "lang" : null);
      // Wie die A4-Seiten bisher lagen (zustand.stapel seit 10.12.; ein älterer A4-Stand: nahtlos auf hohen Seiten)
      const prevStack = prevView === "a4" ? (zustand.stapel || "hoch") : null;
      const standFile = path.join(dir, a4mode ? "stand.txt" : "stand.tex");
      if (!restack && (!fs.existsSync(standFile) || String(zustand.hash || "").split(":")[0] !== hashFiles(project.dir, before))) {
        fs.writeFileSync(standFile, a4mode ? standText(t0, newestSource(project.dir, before), true)
          : standTeX(t0, newestSource(project.dir, before)));
      }
      // Lücken (nur „a4“): ihre Zeilen den geänderten Quellen nachführen; gespeichert erst, wenn das Setzen gelingt
      // Beim Neustapeln hängen sie an den Zeilen des Stands (restackA4 liest sie selbst, ohne nachzuführen)
      const gapState = a4mode && !restack ? lueckenLaden(dir) : null;
      const gaps = gapState && gapState.gaps.length ? gapsRemapped(project, dir, gapState.gaps) : [];
      let r;
      if (restack) {
        r = restackA4(project, file, zustand);
        // Geht nicht ohne LaTeX (Code, kein passender A4-Lauf): wie bisher, bis der Auftrag fertig ist
        if (!r) return { skipped: true, later: true };
      } else {
        // Scheiterte der letzte Lauf (fehler.txt), latexmk erzwingen (-g): Ohne Änderung einer Datei, die es kennt, meldet es
        // sonst nur den alten Fehler („Nothing to do“), auch wenn die fehlende Datei inzwischen da ist (RC 15.12.)
        const retry = fs.existsSync(path.join(dir, "fehler.txt"));
        r = a4mode ? await compileA4(project, file, fs.readFileSync(standFile, "utf8").trim(), gaps, retry)
          : await compile(project, file, retry);
      }
      const inputs = r.inputs || (r.fls ? projectInputs(r.fls, project.dir) : [file]);
      // failed: ließ sich nicht setzen (Code: zu groß, keiner da; eine .tex: Fehler im Dokument, eine Datei fehlt): erst
      // nach einer Änderung wieder versuchen. Bei einer .tex zählt dann auch der Ordner (folder), damit eine fehlende Datei,
      // die dazukommt, das Setzen wieder anstößt (RC 15.12.: Walters OT_Lecture_Notes(1).tex band per \includepdf eine
      // Mitschrift ein, die nicht im Ordner lag, und wurde seit 10.12. jede Minute vergeblich gesetzt, rund 7000-mal).
      // Nicht nach dem Neustapeln: Die Quellen sind dann noch nicht gesetzt
      if (!restack) {
        const folder = !r.ok && !isCode(file);
        watched.set(key, { stamp: stamp(project.dir, inputs) + (folder ? "#" + folderOf(project.dir, true) : ""), inputs,
          failed: !r.ok, ...(folder ? { folder: true } : {}) });
      }
      if (!r.ok) {
        fs.writeFileSync(path.join(dir, "fehler.txt"), r.error || "Setzen fehlgeschlagen");
        log(`LaTeX: ${project.name}/${file} lässt sich nicht setzen (${why})`);
        return { ok: false, error: r.error };
      }
      try { fs.rmSync(path.join(dir, "fehler.txt")); } catch {}
      // Wie die A4-Seiten jetzt liegen (nur Ansicht „a4“): „seiten“, „hoch“, oder „ohne“, wenn das Stapeln nicht ging
      const stackNow = a4mode ? (r.stacked ? stackOf(project.cfg) : "ohne") : null;
      // Das A4-PDF zum Einreichen neben die .tex (gleicher Name); Code bekommt keines (es ersetzte sonst die .py selbst)
      if (r.a4pdf && !isCode(file)) {
        try { fs.copyFileSync(r.a4pdf, path.join(project.dir, file.replace(/\.tex$/, ".pdf"))); } catch {}
      }
      // Neu gestapelt: Die Quellen sind die des Stands (sein Teil des Hashs bleibt)
      const hash = (restack ? String(zustand.hash || "").split(":")[0] : hashFiles(project.dir, inputs)) + ":" +
        createHash("sha256").update(fs.readFileSync(r.pdf)).digest("hex");
      // Welcher A4-Lauf zu diesem Stand gehört (restackA4 stapelt ihn neu, solange er in a4/ liegt)
      const a4hash = restack ? r.a4hash
        : r.stacked && r.a4pdf ? createHash("sha256").update(fs.readFileSync(r.a4pdf)).digest("hex") : null;
      if (zustand.hash === hash && zustand.doc) {
        // Gleich gesetzt, aber der A4-Lauf ist neu geschrieben (eine Zeitangabe im PDF): ihn als den des Stands vermerken
        if (a4hash && zustand.a4 !== a4hash) writeJSON(zustandFile, { ...zustand, a4: a4hash });
        // Der Auftrag stand hier, geändert wurde ein anderes Dokument: nur den Auftrag wegräumen
        let erased = 0, restored = 0;
        const rect = opts.erase && anchorRect(opts.erase, zustand.pages);
        if (rect) {
          const all = await strokes(zustand.doc);
          const list = wiresOf(all).filter((it) => inside(it.box, rect) && !(keepPrivate && isPrivateWire(it.wire)));
          // Für „Undo Edit“ aufheben, samt dem Stand, auf dem sie liegen (keepJob)
          if (opts.auftrag) keepJob(dir, opts.auftrag, list, zustand);
          erased = await eraseStrokes(dir, zustand.doc, list, all.top);
          if (erased) log(`LaTeX: ${project.name}/${file}: ${erased} Striche des Auftrags gelöscht`);
          spend(0, erased);
        }
        // Rückgängig, ohne dass sich das Dokument dabei änderte (etwa schon neu gesetzt): die Striche auf den Stand von jetzt
        if (opts.restore && zustand.pages) {
          const sync = standSync(dir);
          if (sync) {
            restored = await restoreStrokes(project, dir, zustand.doc, opts.restore,
              { sync, frames: pageFrames(zustand.pages), files: filesOfSync(project, sync) },
              (rel) => { try { return fs.readFileSync(path.join(dir, "stand", "quellen", rel), "utf8"); } catch { return ""; } });
          }
        }
        return { ok: true, unchanged: true, erased, restored };
      }
      const sync = r.sync || readSynctex(r.synctex);
      const pageCount = r.pages ? r.pages.length : Math.max(1, ...sync.rows.map((x) => x.page));
      const pages = r.pages || pagesFromAux(r.aux, pageCount);
      if (!pages) throw new Error("Seitenmaße fehlen in der .aux (nb-lang.tex nicht geladen?)");
      const files = new Map();
      for (const [tag, p] of sync.inputs) {
        const rel = path.relative(project.dir, path.resolve(project.dir, p));
        if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
      }
      const neu = { sync, frames: pageFrames(pages), files };

      // Dokument im Notizbuch: anlegen oder finden
      const lib = (await api("GET", "/api/library")).data.docs || [];
      let meta = zustand.doc && lib.find((d) => d.id === zustand.doc);
      if (meta && meta.deleted) meta = null; // in der App gelöscht: neu anlegen
      if (restack && !meta) return { ok: false, error: "Das Dokument ist nicht mehr im Notizbuch" };
      // Titel: der Dateiname ohne .tex; Code siehe codeTitle
      const title = isCode(file) ? codeTitle(file) : file.replace(/\.tex$/, "");
      const nowS = now() / 1000;
      const version = Math.max(now(), (meta?.pagesVersion || 0) + 1, (meta?.pdfVersion || 0) + 1);
      let moved = 0, changed = 0, erased = 0, asksMoved = 0, restored = 0;
      if (!meta) {
        const id = randomUUID().toUpperCase();
        await upload(`/api/pdf/${id}`, fs.readFileSync(r.pdf));
        meta = { id, title, kind: "pdf", created: nowS, modified: nowS, pageCount, layoutVersion: 2,
          folder: project.folder, pdfVersion: version, pagesVersion: version };
        await api("PUT", `/api/library/${id}`, { json: meta });
        log(`LaTeX: ${project.name}/${file} neu im Notizbuch (${pageCount} S., ${Math.round((now() - t0) / 1000)} s, ${why})`);
      } else {
        // Striche verschieben: alter Stand (stand/) gegen neuen
        const oldSync = standSync(dir);
        let plan = [];
        let all = null;
        // Andere Ansicht als bisher (etwa lange Seite → A4, seit 6.12. Standard): Alles rückt weit, darum vorher jeden
        // Strich mit seinen Daten sichern (.notizbuch/<Name>/vor-ansicht/<Zeit>-<alte Ansicht>.json, Format wie geloescht/)
        // Ebenso, wenn die A4-Seiten anders liegen als bisher (hohe Seiten → je A4-Seite eine, seit 10.12.)
        if (prevView && (prevView !== view || prevStack !== stackNow)) {
          all = await strokes(meta.id);
          const backup = path.join(dir, "vor-ansicht");
          fs.mkdirSync(backup, { recursive: true });
          const was = prevView === "a4" && prevStack !== "seiten" ? `a4-${prevStack}` : prevView;
          fs.writeFileSync(path.join(backup, `${new Date(now()).toISOString().replace(/[:.]/g, "-")}-${was}.json`),
            JSON.stringify([...all.strokes].map(([id, data]) => ({ id, data }))));
          const name = (v, s) => (v !== "a4" ? "lange Seite" : s === "seiten" ? "A4, je Seite eine"
            : s === "hoch" ? "A4 auf hohen Seiten" : "A4-PDF ungestapelt");
          log(`LaTeX: ${project.name}/${file}: Ansicht ${name(prevView, prevStack)} → ${name(view, stackNow)}, ` +
            `${all.strokes.size} Striche vorher gesichert`);
        }
        const gone = []; // Striche, die nach einem Auftrag wegkommen
        let askMoves = {}; // neue Stellen der Fragen (askAnchorMoves)
        if (oldSync && zustand.pages) {
          const oldFiles = new Map();
          for (const [tag, p] of oldSync.inputs) {
            const rel = path.relative(project.dir, path.resolve(project.dir, p));
            if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) oldFiles.set(tag, rel);
          }
          const maps = new Map();
          for (const rel of new Set([...oldFiles.values()])) {
            let before = null, after = "";
            try { before = fs.readFileSync(path.join(dir, "stand", "quellen", rel), "utf8"); } catch {}
            // Neu gestapelt: gleiche Quellen, jede Zeile bleibt die ihre (rückt nur um die Lücken)
            try { after = restack ? before ?? "" : r.quellen?.[rel] ?? fs.readFileSync(path.join(project.dir, rel), "utf8"); } catch {}
            if (before !== null) maps.set(rel, lineMap(before, after));
          }
          all = all || await strokes(meta.id);
          let items = wiresOf(all);
          // Der umgesetzte Auftrag selbst: weg statt verschieben
          const rect = opts.erase && anchorRect(opts.erase, zustand.pages);
          if (rect) {
            const erasable = (it) => inside(it.box, rect) && !(keepPrivate && isPrivateWire(it.wire));
            gone.push(...items.filter(erasable));
            items = items.filter((it) => !erasable(it));
          }
          const old = { sync: oldSync, frames: pageFrames(zustand.pages), files: oldFiles };
          plan = planMoves(groupStrokes(items), old, neu, maps);
          // Claudes Sprechblasen rücken mit (seit 6.12.; vorher blieben sie stehen, nach dem Umstellen auf A4 oft weit
          // weg von ihrer Stelle)
          askMoves = await askAnchorMoves(meta.id, old, neu, maps);
        }
        // Erst das PDF, dann der Seitenstand: Geräte holen bei der neuen pdfVersion das neue PDF
        await upload(`/api/pdf/${meta.id}`, fs.readFileSync(r.pdf));
        const next = { ...meta, modified: Math.max(nowS, (meta.modified || 0) + 0.01), pageCount, pdfVersion: version,
          pagesVersion: version };
        delete next.strokeSeq;
        delete next.hasPDF;
        await api("PUT", `/api/library/${meta.id}`, { json: next });
        if (plan.length) {
          const add = [], remove = [];
          const taken = new Set(all.strokes.keys());
          for (const mv of plan) {
            if (mv.changed) changed += mv.items.length;
            let keep = mv.items;
            // Korrekturen an Stellen, die der Auftrag umgeschrieben hat (etwa Durchgestrichenes): weg (Mathias' privates
            // Grau nach dem Auftrag eines anderen Kontos nicht, siehe opts.konto)
            if (mv.changed && opts.dropChanged) {
              keep = keepPrivate ? mv.items.filter((it) => isPrivateWire(it.wire)) : [];
              gone.push(...mv.items.filter((it) => !keep.includes(it)));
              if (!keep.length) continue;
            }
            if (Math.abs(mv.dy) < 0.5) continue;
            for (const it of keep) {
              const wire = shifted(it.wire, 0, mv.dy);
              let id = strokeID(wire);
              while (taken.has(id)) id += "#2";
              taken.add(id);
              remove.push(it.id);
              add.push({ id, data: JSON.stringify(wire) });
              moved++;
            }
          }
          for (let k = 0; k < add.length; k += 300) {
            await api("POST", `/api/doc/${meta.id}/sync`, {
              json: { since: all.top, add: add.slice(k, k + 300), remove: remove.slice(k, k + 300) } });
          }
        }
        // Für „Undo Edit“ aufheben, samt dem Stand, auf dem sie liegen (keepJob; stand/ ist hier noch der alte)
        if (gone.length && opts.auftrag) keepJob(dir, opts.auftrag, gone, zustand);
        if (gone.length) erased = await eraseStrokes(dir, meta.id, gone, all.top);
        // Rückgängig: die Striche des zurückgenommenen Auftrags wieder dazu, über ihre Zeilen auf den neuen Stand gerückt
        if (opts.restore) {
          restored = await restoreStrokes(project, dir, meta.id, opts.restore, neu,
            (rel) => { try { return r.quellen?.[rel] ?? fs.readFileSync(path.join(project.dir, rel), "utf8"); } catch { return ""; } });
        }
        if (Object.keys(askMoves).length) {
          try {
            await api("PATCH", `/api/doc/${meta.id}/asks`, { json: { pv: version, anchors: askMoves } });
            asksMoved = Object.keys(askMoves).length;
          } catch (e) {
            log(`LaTeX: ${project.name}/${file}: Sprechblasen nicht verschoben (${e.message})`);
          }
        }
        spend(moved + asksMoved, erased);
        log(`LaTeX: ${project.name}/${file} neu ${restack ? "gestapelt, ohne LaTeX" : "gesetzt"} (${pageCount} S., ` +
          `${moved} Striche verschoben, ${changed} an ` +
          `umgeschriebenen Stellen, ${erased} gelöscht` + (restored ? `, ${restored} zurückgeholt` : "") +
          (asksMoved ? `, ${asksMoved} Sprechblasen gerückt` : "") +
          `, ${Math.round((now() - t0) / 1000)} s, ${why})`);
      }
      // Stand festhalten: Quellen und SyncTeX dieses PDFs
      const stand = path.join(dir, "stand");
      fs.rmSync(stand + ".neu", { recursive: true, force: true });
      fs.mkdirSync(path.join(stand + ".neu", "quellen"), { recursive: true });
      if (restack) {
        // Die Quellen bleiben die des Stands: Was Claude gerade schreibt, setzt erst der Lauf nach dem Auftrag, und der
        // führt Striche und Lücken von diesen Quellen aus nach
        fs.cpSync(path.join(stand, "quellen"), path.join(stand + ".neu", "quellen"), { recursive: true });
      } else {
        for (const rel of new Set([...files.values(), ...inputs.filter((f) => f.endsWith(".tex"))])) {
          const to = path.join(stand + ".neu", "quellen", rel);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          try { fs.copyFileSync(path.join(project.dir, rel), to); } catch {}
        }
        // Eine .py genau so, wie sie gesetzt wurde (sie kann sich seither geändert haben; dann rückt der nächste Lauf nach)
        for (const [rel, text] of Object.entries(r.quellen || {})) {
          const to = path.join(stand + ".neu", "quellen", rel);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.writeFileSync(to, text);
        }
      }
      if (r.sync) fs.writeFileSync(path.join(stand + ".neu", "sync.json"), Stapel.syncToJSON(sync));
      else fs.copyFileSync(r.synctex, path.join(stand + ".neu", "synctex.gz"));
      fs.rmSync(stand, { recursive: true, force: true });
      fs.renameSync(stand + ".neu", stand);
      const lage = r.stacked ? gapsForApp(r.gapsOut, pages) : [];
      // gesetzt: wann LaTeX zuletzt lief (neu gestapelt: wann, eigens)
      writeJSON(zustandFile, { doc: meta.id, hash, inputs, pages, version, ansicht: view, ...(stackNow ? { stapel: stackNow } : {}),
        gesetzt: restack && zustand.gesetzt ? zustand.gesetzt : new Date(now()).toISOString(),
        ...(restack ? { gestapelt: new Date(now()).toISOString() } : {}), ...(a4hash ? { a4: a4hash } : {}),
        ...(lage.length ? { luecken: lage } : {}) });
      if (gapState && gaps.length) {
        // Nachgeführte Zeilen speichern; was inzwischen dazukam oder wegfiel (Auftrag, Typeset), bleibt so
        const cur = lueckenLaden(dir), byId = new Map(gaps.map((g) => [g.id, g]));
        cur.gaps = cur.gaps.map((g) => (byId.has(g.id) ? { ...g, line: byId.get(g.id).line } : g));
        lueckenSpeichern(dir, cur);
      }
      // Wo die Lücken jetzt liegen (die App zeigt dort ×, Typeset; ohne Lücken: leere Liste, die alten sind weg)
      if (r.stacked && (lage.length || (zustand.luecken || []).length)) {
        try {
          await api("PUT", `/api/luecken/${meta.id}`, { json: { pv: version, dv: version, gaps: lage } });
        } catch (e) {
          log(`LaTeX: ${project.name}/${file}: Lagen der Lücken nicht gemeldet (${e.message})`);
        }
      }
      return { ok: true, doc: meta.id, moved, changed, erased, asksMoved, restored };
    } finally {
      busy.delete(key);
    }
  }

  /// Ein Durchgang: Projekte suchen, geänderte Dokumente (Quellen ruhig seit `quiet` s) neu setzen
  let lueckenAt = 0;
  async function tick() {
    const c = cfg();
    if (!c.on) return;
    await kontenHolen();
    // Aufträge für Lücken: sofort über den WebSocket des Helfers, zur Sicherheit auch jede Minute
    if (now() - lueckenAt > 60000) {
      lueckenAt = now();
      lueckenTick().catch((e) => log(`Lücken: ${e.message}`));
    }
    try { adoptIcloudFolders(); } catch (e) { log(`LaTeX: iCloud-Ordner: ${e.message}`); }
    for (const project of findProjects(c.roots, log)) {
      if (held.has(project.dir) || gone(project)) continue;
      try { icloudSync(project); } catch (e) { log(`LaTeX: ${project.name}: iCloud-Abgleich: ${e.message}`); }
      try { folderSync(project); } catch (e) { log(`LaTeX: ${project.name}: iCloud-Ordner: ${e.message}`); }
      for (const file of mainFiles(project)) {
        const key = path.join(project.dir, file);
        if (busy.has(key)) continue;
        const w = watched.get(key);
        const zustand = readJSON(path.join(docDir(project, file), "zustand.json"), null);
        // Ein Code-Ordner: welche .py er gerade hat (eine neue darin setzt ihn neu)
        const inputs = isPyDir(file) ? codeFiles(project, file) : w ? w.inputs : [file];
        // Ließ sich eine .tex nicht setzen, zählt auch der Ordner (eine fehlende Datei kommt dazu, siehe build)
        const s = stamp(project.dir, inputs) + (w && w.folder ? "#" + folderOf(project.dir) : "");
        if (w && w.stamp === s && (zustand || w.failed)) continue;
        // Erst wenn sich eine Weile nichts mehr ändert (Claude schreibt oft mehrere Dateien nacheinander)
        const pending = w && w.pending;
        if (!pending || pending.stamp !== s) {
          watched.set(key, { ...(w || { inputs }), pending: { stamp: s, since: now() } });
          if (w || zustand) continue;
        } else if (now() - pending.since < c.quiet * 1000) continue;
        // Mindestabstand zum letzten Setzlauf (wächst mit dem heute schon Geschriebenen, siehe gapMs)
        const gap = gapMs(), wait = (lastBuilt.get(key) || 0) + gap - now();
        if (wait > 0) {
          if (gap > c.abstand * 1000 && !throttled.has(key)) {
            throttled.add(key);
            log(`LaTeX: ${project.name}/${file} geändert, neu gesetzt wird wegen des Server-Limits in ${Math.ceil(wait / 60000)} min`);
          }
          continue;
        }
        throttled.delete(key);
        lastBuilt.set(key, now());
        try {
          await build(project, file, w ? "geändert" : "Start");
        } catch (e) {
          log(`LaTeX: ${project.name}/${file}: ${e.message}`);
          watched.set(key, { inputs, stamp: s });
        }
      }
    }
  }

  function start() {
    if (timer) return;
    const c = cfg();
    log(c.on ? `LaTeX-Modus an (${c.roots.join(", ")})` : "LaTeX-Modus aus");
    const loop = async () => {
      try { await tick(); } catch (e) { log("LaTeX:", e.message); }
      timer = setTimeout(loop, cfg().seconds * 1000);
    };
    timer = setTimeout(loop, 1000);
  }

  /// Zu welchem Projekt ein Dokument im Notizbuch gehört: {project, file} oder null
  function findDoc(docId) {
    const id = String(docId).toUpperCase();
    for (const project of findProjects(cfg().roots)) {
      for (const file of mainFiles(project)) {
        const z = readJSON(path.join(docDir(project, file), "zustand.json"), null);
        if (z && String(z.doc).toUpperCase() === id) return { project, file };
      }
    }
    return null;
  }

  /// Welche Quellzeilen unter einer Stelle der App liegen (anchor: Seite ab 0, x/y/w/h in Seitenpunkten der App). Aus
  /// dem Stand, der gerade im Notizbuch liegt. Ergebnis {file, from, to} oder null
  function sourceSpot(project, file, anchor) {
    const dir = docDir(project, file);
    const z = readJSON(path.join(dir, "zustand.json"), null);
    if (!z || !z.pages || !anchor || anchor.page < 0) return null;
    const sync = standSync(dir);
    if (!sync) return null;
    const page = z.pages[anchor.page];
    if (!page) return null;
    const scale = PAGE_WIDTH / page.width;
    const y0 = anchor.y / scale, y1 = (anchor.y + anchor.h) / scale;
    const files = new Map();
    for (const [tag, p] of sync.inputs) {
      const rel = path.relative(project.dir, path.resolve(project.dir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    const rows = sync.rows.filter((r) => r.page === anchor.page + 1 && files.has(r.tag) && r.n > 0);
    let hit = rows.filter((r) => r.bottom >= y0 - 4 && r.top <= y1 + 4);
    // Code (eine .py): genau die Zeilen, deren Mitte in der Stelle liegt (die Zeilen liegen dicht, 4 pt Spielraum nähmen
    // die Nachbarzeile mit); liegt keine Mitte darin, die Zeile, die die Stelle am meisten überdeckt
    if (isCode(file) && hit.length > 1) {
      const centered = hit.filter((r) => (r.top + r.bottom) / 2 >= y0 - 1 && (r.top + r.bottom) / 2 <= y1 + 1);
      const cover = (r) => Math.min(r.bottom, y1) - Math.max(r.top, y0);
      const best = hit.reduce((a, b) => (cover(b) > cover(a) ? b : a));
      hit = centered.length ? centered : [best];
    }
    if (!hit.length) {
      // Daneben geschrieben (am Rand, zwischen Absätzen): die nächste Zeile darüber, sonst darunter
      const above = rows.filter((r) => r.top <= y0).pop();
      hit = above ? [above] : rows.filter((r) => r.top > y0).slice(0, 1);
    }
    if (!hit.length) return null;
    let main = files.get(hit[0].tag);
    // Ein Code-Ordner: Reicht die Stelle über das Ende einer Datei in die nächste, die Datei mit den meisten Zeilen darin
    if (isPyDir(file)) {
      const count = new Map();
      for (const r of hit) count.set(files.get(r.tag), (count.get(files.get(r.tag)) || 0) + 1);
      main = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    }
    // Ein Absatz über mehrere Quellzeilen: Eine gedruckte Zeile stammt aus mehreren (lo bis hi, parseSynctex), SyncTeX
    // nennt nur die häufigste; die Stelle umfasst alle (nicht bei Code: dort ist jede gedruckte Zeile genau eine)
    const lines = hit.filter((r) => files.get(r.tag) === main)
      .flatMap((r) => (isCode(file) ? [r.line] : [r.lo ?? r.line, r.hi ?? r.line]));
    return { file: main, from: Math.min(...lines), to: Math.max(...lines) };
  }

  /// Was markierung.mjs zu einer Stelle braucht (Mathias' Wunsch 17.12.: Claude soll klar treffen, welche Zeile er
  /// durchstreicht). Aus dem Stand, der gerade im Notizbuch liegt: die Seite (index ab 0, width/height in bp), ihr Rahmen
  /// in der App (pageFrames), ihre SyncTeX-Zeilen mit file (relativ zum Projekt, sonst null), die Stelle in bp der Seite
  /// (anchor), die Striche auf der Seite (vom Server: {id, data (wire), inLasso}; inLasso: ganz in der Stelle, wie beim
  /// Wegräumen nach dem Auftrag) und source(Datei): ihr Text, wie er gesetzt wurde. null: kein Stand, keine solche Seite,
  /// oder der Stand gehört zu einem anderen Dokument. konto: für wen die Frage ist (job.konto); für ein anderes Konto ohne
  /// Mathias' privates Grau (privat.mjs): Das Konto sieht es nicht, gemeint hat es also nur seine Striche
  async function markInputs(project, file, anchor, docId = null, konto = null) {
    const dir = docDir(project, file);
    const z = readJSON(path.join(dir, "zustand.json"), null);
    if (!z || !z.doc || !Array.isArray(z.pages) || !anchor || !(anchor.page >= 0) || !z.pages[anchor.page]) return null;
    if (docId && String(z.doc).toUpperCase() !== String(docId).toUpperCase()) return null;
    const sync = standSync(dir);
    if (!sync) return null;
    const files = new Map();
    for (const [tag, p] of sync.inputs) {
      const rel = path.relative(project.dir, path.resolve(project.dir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    const page = z.pages[anchor.page];
    const frame = pageFrames(z.pages)[anchor.page];
    const rows = sync.rows.filter((r) => r.page === anchor.page + 1).map((r) => ({ ...r, file: files.get(r.tag) || null }));
    const rect = anchorRect(anchor, z.pages);
    const all = await strokes(z.doc);
    const items = [];
    const hidePrivate = forOtherAccount(konto);
    for (const it of wiresOf(all)) {
      if (it.box.y1 < frame.top || it.box.y0 > frame.top + frame.height) continue;
      if (hidePrivate && isPrivateWire(it.wire)) continue;
      items.push({ id: it.id, data: it.wire, inLasso: inside(it.box, rect) });
    }
    const quellen = path.join(dir, "stand", "quellen");
    const source = (rel) => {
      const p = path.resolve(quellen, rel);
      if (!p.startsWith(quellen + path.sep)) return null;
      try { return fs.readFileSync(p, "utf8"); } catch { return null; }
    };
    const s = frame.scale;
    return {
      page: { index: anchor.page, width: page.width, height: page.height }, frame, rows,
      anchor: { x: anchor.x / s, y: anchor.y / s, w: anchor.w / s, h: anchor.h / s }, items, source,
    };
  }

  /// Fingerabdruck aller Quellen eines Projekts (ohne .notizbuch und .git): ändert er sich, hat jemand geschrieben
  function projectStamp(project) {
    const out = [];
    const walk = (d, depth) => {
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory() && depth < 4) walk(p, depth + 1);
        else if (e.isFile() && [".tex", ".bib", ".sty", ".cls", ".md", ".py"].includes(path.extname(e.name).toLowerCase())) {
          try { const st = fs.statSync(p); out.push(`${path.relative(project.dir, p)}:${st.size}:${st.mtimeMs}`); } catch {}
        }
      }
    };
    walk(project.dir, 0);
    return out.sort().join("|");
  }

  /// Gleich alle Dokumente des Projekts neu setzen (nach einem Auftrag), ohne die Ruhezeit. Ergebnis je Datei
  /// opts gilt nur für die Datei opts.file (das Dokument des Auftrags)
  async function buildProject(project, why, opts = {}) {
    const results = [];
    for (const file of mainFiles(project)) {
      try { results.push({ file, ...(await build(project, file, why, file === opts.file ? opts : {})) }); }
      catch (e) { results.push({ file, ok: false, error: e.message }); }
    }
    return results;
  }

  /// Stand im Projekt festhalten (git; legt das Archiv beim ersten Mal an). Ergebnis: Kurzname des Commits oder null
  async function commit(project, message) {
    const git = (args) => run("/usr/bin/git", ["-c", "user.name=BetterNotes-Helfer", "-c", "user.email=helfer@localhost",
      ...args], { cwd: project.dir, env: { HOME: os.homedir(), PATH: "/usr/bin:/bin" }, timeout: 30000 });
    if (!fs.existsSync(path.join(project.dir, ".git"))) {
      const init = await git(["init", "-q"]);
      if (!init.ok) return null;
      const ignore = path.join(project.dir, ".gitignore");
      if (!fs.existsSync(ignore)) {
        fs.writeFileSync(ignore, ".notizbuch/\n*.aux\n*.log\n*.synctex.gz\n*.fls\n*.fdb_latexmk\n" +
          mainFiles(project).filter((f) => f.endsWith(".tex")).map((f) => "/" + f.replace(/\.tex$/, ".pdf")).join("\n") +
          "\n__pycache__/\n");
      }
    }
    await git(["add", "-A", "."]);
    const c = await git(["commit", "-q", "-m", message]);
    if (!c.ok) return null; // nichts zu sichern
    const h = await git(["rev-parse", "--short", "HEAD"]);
    return h.ok ? h.output.trim() : null;
  }

  /// git im Projekt: Ausgabe als Buffer (Dateiinhalte, genau wie gespeichert), null bei einem Fehler (oder Konflikten bei
  /// merge-file)
  function gitBuf(project, args) {
    return new Promise((resolve) => {
      execFile("/usr/bin/git", args, { cwd: project.dir, env: { HOME: os.homedir(), PATH: "/usr/bin:/bin" }, timeout: 30000,
        maxBuffer: 64 * 1024 * 1024, encoding: "buffer" }, (err, stdout) => resolve(err ? null : stdout));
    });
  }
  const gitText = async (project, args) => {
    const b = await gitBuf(project, args);
    return b === null ? null : b.toString("utf8");
  };

  /// Kennung des Stands jetzt (voller Hash) oder null
  async function head(project) {
    if (!fs.existsSync(path.join(project.dir, ".git"))) return null;
    const h = await gitText(project, ["rev-parse", "HEAD"]);
    return h ? h.trim() : null;
  }

  /// Der Commit eines Auftrags vom iPad: {commit, before, at} (at: Zeit des Commits, s). Seit 18.12. mit dem Vermerk
  /// „Notizbuch-Auftrag: <id>“ und „Notizbuch-Vorher: <Stand davor>“; ältere an ihrer Betreffzeile „… vom iPad (<Titel>):
  /// <erste Zeile der Antwort>“, nicht älter als die Frage (created, s), davor dann der Stand vor ihm (^)
  async function findJobCommit(project, ask, answer, created = 0) {
    const out = await gitText(project, ["log", "-n", "1", "--format=%H%x1f%ct%x1f%B", "--fixed-strings",
      `--grep=Notizbuch-Auftrag: ${ask}`]);
    if (out && out.includes("\x1f")) {
      const [h, ct, body] = out.split("\x1f");
      const before = /^Notizbuch-Vorher: ([0-9a-f]{7,64})\s*$/m.exec(body || "")?.[1];
      return { commit: h.trim(), before: before || `${h.trim()}^`, at: Number(ct) || 0 };
    }
    const first = String(answer || "").split("\n")[0].slice(0, 120).trim();
    if (!first) return null;
    const list = await gitText(project, ["log", "-n", "500", "--format=%H%x1f%ct%x1f%s%x1e"]);
    for (const rec of String(list || "").split("\x1e")) {
      const [h, ct, subject] = rec.trim().split("\x1f");
      if (!h || !subject) continue;
      if (!/^(?:Auftrag|Typeset|Vorschlag|Vortrag \(Fotos\)|Text aus Fotos) vom iPad \(/.test(subject)) continue;
      if (!subject.trim().endsWith(`): ${first}`)) continue;
      if (created && Number(ct) < created - 120) break;
      return { commit: h, before: `${h}^`, at: Number(ct) || 0, legacy: true };
    }
    return null;
  }

  /// Diese Dateien nimmt ein Rückgängig nicht zurück: die Protokolle des Projekts und was beim Setzen entsteht
  const keepOnUndo = (rel) => /^(?:AUFTRAEGE|CLAUDE|NOTIZBUCH)\.md$/.test(rel) || rel === ".gitignore" ||
    rel.startsWith(".notizbuch/") || /\.pdf$/i.test(rel);
  const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

  /// Edit rückgängig (Wunsch 18.12.: „Kann man im Menü auch eine Edit rückgängig machen?“): die Änderungen des Auftrags
  /// `ask` an den Quellen zurücknehmen, festhalten (git), neu setzen und die weggeräumten Striche zurückholen. Je Datei
  /// ein Dreiwegeabgleich (git merge-file): Was danach an anderen Stellen geändert wurde, bleibt. Hat sich eine Stelle des
  /// Auftrags seither selbst geändert, nimmt es gar nichts zurück (Konflikt). Ist schon alles zurückgenommen, setzt es nur
  /// neu und holt die Striche. Ergebnis {ok: true, files, already, strokes, commit, from, legacy, built} oder
  /// {ok: false, code, error}. Der Aufrufer hält das Projekt an (hold), solange es läuft
  async function undo(project, file, { ask, answer = "", title = "", created = 0 } = {}) {
    if (!fs.existsSync(path.join(project.dir, ".git"))) {
      return { ok: false, code: "no-git", error: "The Mac keeps no history for this project yet, so there is nothing to undo." };
    }
    // Wie vor jedem Auftrag: Was inzwischen anders ist (Threads, iCloud), als eigener Stand
    await commit(project, "Stand vor einem Rückgängig vom iPad");
    const found = await findJobCommit(project, ask, answer, created);
    if (!found) {
      return { ok: false, code: "not-found", error: "I can't find this edit in the project's history on the Mac." };
    }
    const { commit: c, before } = found;
    const status = await gitText(project, ["diff", "--no-renames", "--name-status", "-z", before, c]);
    if (status === null) return { ok: false, code: "git", error: "git couldn't compare the versions on the Mac." };
    const parts = status.split("\0").filter((x) => x !== "");
    const changes = [];
    for (let i = 0; i + 1 < parts.length; i += 2) changes.push({ kind: parts[i][0], rel: parts[i + 1] });
    const todo = changes.filter((ch) => !keepOnUndo(ch.rel));
    if (!todo.length) return { ok: false, code: "nothing", error: "This edit didn't change any source file." };
    const results = new Map(), conflicts = [];
    let already = 0;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bn-undo-"));
    try {
      for (const { kind, rel } of todo) {
        const abs = path.resolve(project.dir, rel);
        if (!abs.startsWith(project.dir + path.sep)) continue;
        // base: nach dem Auftrag, other: davor, ours: jetzt
        const base = kind === "D" ? null : await gitBuf(project, ["show", `${c}:${rel}`]);
        const other = kind === "A" ? null : await gitBuf(project, ["show", `${before}:${rel}`]);
        if ((kind !== "D" && !base) || (kind !== "A" && !other)) {
          return { ok: false, code: "git", error: `git couldn't read ${rel} on the Mac.` };
        }
        const ours = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
        const same = (a, b) => (a === null ? b === null : b !== null && a.equals(b));
        if (same(ours, other)) { already++; continue; }
        if (same(ours, base)) { results.set(rel, other); continue; }
        if (!ours || !base || !other || isBinary(ours) || isBinary(base) || isBinary(other)) { conflicts.push(rel); continue; }
        const [fo, fb, ft] = ["ours", "base", "other"].map((n) => path.join(tmp, n));
        fs.writeFileSync(fo, ours);
        fs.writeFileSync(fb, base);
        fs.writeFileSync(ft, other);
        const merged = await gitBuf(project, ["merge-file", "-q", "-p", fo, fb, ft]);
        if (merged === null) conflicts.push(rel);
        else results.set(rel, merged);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    if (conflicts.length) {
      return { ok: false, code: "conflict", files: conflicts,
        error: `Later changes touched the same lines (${conflicts.join(", ")}), so I didn't undo anything. ` +
          "To take it back anyway, lasso the place and say with Edit what should go back." };
    }
    for (const [rel, data] of results) {
      const abs = path.resolve(project.dir, rel);
      if (data === null) { fs.rmSync(abs, { force: true }); continue; }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs + ".bn-undo.tmp", data);
      fs.renameSync(abs + ".bn-undo.tmp", abs);
    }
    const first = String(answer || "").split("\n")[0].slice(0, 120).trim();
    const short = c.slice(0, 7);
    if (results.size) {
      const log1 = path.join(project.dir, "AUFTRAEGE.md");
      if (fs.existsSync(log1)) {
        const when = new Date(now()).toLocaleString("sv-SE", { timeZone: "Europe/Vienna" }).slice(0, 16);
        const text = fs.readFileSync(log1, "utf8");
        fs.appendFileSync(log1, `${text && !text.endsWith("\n") ? "\n" : ""}- ${when} ${title || file}: rückgängig gemacht ` +
          `(„Undo Edit“ in der App), der Auftrag „${first || "?"}“ (git ${short}); zurück: ${[...results.keys()].join(", ")}\n`);
      }
    }
    const hash = results.size ? await commit(project, `Rückgängig vom iPad (${title || file}): ${first || short}\n\n` +
      `Notizbuch-Rueckgaengig: ${ask}\nNotizbuch-Zurueckgenommen: ${c}`) : null;
    // Ältere Aufträge (ohne aufgehobenen Stand): ihre Sicherung in geloescht/ aus der Zeit des Auftrags; zurück nur, wenn die
    // Quellen des Dokuments jetzt genau die von vor dem Auftrag sind
    let strokesFile = null, exact = false;
    const dir = docDir(project, file);
    if (!fs.existsSync(path.join(jobDir(dir, ask) || "", "striche.json"))) {
      // Weggeräumt wird beim Neusetzen nach dem Auftrag, vor seinem Commit (found.at): die letzte Sicherung bis dahin
      const from = (created || found.at - 3600) - 120, to = found.at + 5;
      let best = null;
      try {
        for (const f of fs.readdirSync(path.join(dir, "geloescht"))) {
          const m = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.json$/.exec(f);
          const t = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) / 1000 : NaN;
          if (t >= from && t <= to && (!best || t > best.t)) best = { f, t };
        }
      } catch {}
      if (best) {
        strokesFile = path.join(dir, "geloescht", best.f);
        const inputs = readJSON(path.join(dir, "zustand.json"), {}).inputs || [file];
        exact = true;
        for (const rel of inputs) {
          const now1 = (() => { try { return fs.readFileSync(path.join(project.dir, rel)); } catch { return null; } })();
          const then = await gitBuf(project, ["show", `${before}:${rel}`]);
          if (!(now1 && then && now1.equals(then))) { exact = false; break; }
        }
      }
    }
    const built = await buildProject(project, "Rückgängig", { file, restore: { auftrag: ask, strokesFile, exact } });
    const mine = built.find((b) => b.file === file) || {};
    return { ok: true, files: [...results.keys()], already: results.size === 0 && already > 0, strokes: mine.restored || 0,
      commit: hash, from: short, legacy: Boolean(found.legacy), built: mine.ok !== false,
      buildError: mine.ok === false ? String(mine.error || "") : null, oldStrokes: Boolean(strokesFile) && !exact };
  }

  /// fest: auch kein Neustapeln für Lücken (strict), solange es gilt. Lösen mit demselben fest
  const hold = (dir, on, fest = false) => {
    const count = (m) => {
      const n = (m.get(dir) || 0) + (on ? 1 : -1);
      if (n > 0) m.set(dir, n);
      else m.delete(dir);
    };
    count(held);
    if (fest) count(strict);
  };

  /// Warten, bis im Projekt nichts mehr gesetzt oder gestapelt wird (höchstens `ms`). Nach hold(…, true, true): Danach
  /// beginnt dort kein Neustapeln mehr, Stellen und Lücken bleiben, wie sie sind. true: ruhig
  async function settle(project, ms = 120000) {
    const t0 = Date.now();
    const busyHere = () => [...busy].some((k) => k.startsWith(project.dir + path.sep));
    while (busyHere()) {
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
    return true;
  }

  /// Seitenstand (zustand.version) eines Dokuments, wie er im Notizbuch liegt, oder null. Ändert er sich, während ein
  /// Auftrag läuft, hat lueckenTick neu gestapelt: Die Stelle des Auftrags liegt dann woanders (siehe helfer.mjs)
  function docVersion(project, file) {
    return readJSON(path.join(docDir(project, file), "zustand.json"), {})?.version ?? null;
  }

  /// Was Annotate in einem LaTeX-Dokument braucht (annotate.mjs, latexNotes): die Seiten im Notizbuch (bp), die
  /// SyncTeX-Zeilen des Stands dort, je tag die Datei relativ zum Projekt, wenn diese Zeilen ihre waagrechte Lage nicht
  /// kennen (Stand von vor 6.12.) die Zeilen des A4-Laufs dafür (gleicher Satzspiegel), und source(Datei): ihr Text in
  /// diesem Stand. null: noch nie gesetzt
  function standInfo(project, file) {
    const dir = docDir(project, file);
    const z = readJSON(path.join(dir, "zustand.json"), null);
    const sync = z?.pages?.length ? standSync(dir) : null;
    if (!sync) return null;
    const files = new Map();
    for (const [tag, p] of sync.inputs) {
      const rel = path.relative(project.dir, path.resolve(project.dir, p));
      if (!rel.startsWith("..") && !path.isAbsolute(rel) && !rel.startsWith(".notizbuch")) files.set(tag, rel);
    }
    let a4rows = null;
    if (!isCode(file) && !sync.rows.some((r) => Number.isFinite(r.x) && Number.isFinite(r.w))) {
      try { a4rows = readSynctex(path.join(dir, "a4", file.replace(/\.tex$/, "") + ".synctex.gz")).rows; } catch {}
    }
    // Die Quellen dieses Stands (stand/quellen/): Formeln stehen in SyncTeX bei der Zeile ihres Endes (annotate.mjs
    // mathSpan)
    const quellen = path.join(dir, "stand", "quellen");
    const source = (rel) => {
      const p = path.resolve(quellen, rel);
      if (!p.startsWith(quellen + path.sep)) return null;
      try { return fs.readFileSync(p, "utf8"); } catch { return null; }
    };
    return { pages: z.pages, rows: sync.rows, files, a4rows, view: z.ansicht || null, source };
  }

  return { start, tick, build, compile, compileA4, hold, settle, docVersion, restackA4, icloudSync, folderSync, createProject, adoptIcloudFolders, newTex, removeProject,
    isA4, findDoc, sourceSpot, markInputs, standInfo, strokes, projectStamp, buildProject, commit, head, undo, budget, spend, gapMs, cfg,
    lueckenTick, luecke, lueckeEntfernen, gapAnchor, kontenHolen, kontoFor };
}

function runFile(bin, args, { cwd, env, timeout }) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, env, timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, output: `${stdout || ""}${stderr || ""}` });
    });
  });
}

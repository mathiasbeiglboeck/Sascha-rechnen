// BetterNotes – Claudes Notizen als Tinte (Annotate, Annotate+; früher „Claude schreiben lassen“, CS, CS+).
//
// Wunsch Mathias 6.12.: Was Claude ins Dokument schreibt, ist echte Tinte wie seine eigene Schrift: radierbar, mit dem
// Lasso verschiebbar, auf allen Geräten und in der Web-Ansicht gleich. Text erscheint in einer kleinen einstrichigen
// Handschrift (schrift/*.svg, EMS-Schriften, SIL Open Font License), Formeln gesetzt: MathJax (tinte/mathjax.mjs) legt
// jedes Zeichen an seine Stelle, gezeichnet wird es mit Linien aus den Hershey-Schriften (tinte/hershey.json) oder mit
// eigenen Linien (Pfeile, Relationen, große Klammern, Wurzelzeichen); Bruchstriche und Überstriche sind Linien.
//
// Ergebnis: Striche im Format des Browsers (je Punkt neun Werte, siehe StrokeCodec.swift) in Seitenpunkten (Seite 768
// breit). Keine Abhängigkeiten außer Node; MathJax liegt gebündelt bei (ohne die Umrisse seiner Schrift, nur Maße).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parsePath } from "./schrift.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FONT_DIR = path.join(HERE, "schrift");
export const DATA_DIR = path.join(HERE, "tinte");

/// Handschriften für Text: Datei, dazu wahlweise eine zweite Schrift für die Ziffern. tech: Druckschrift wie von Hand
/// (EMS Tech, nach „Architects Daughter“), gut lesbar auch klein; felix: Schreibschrift (wie die Listen und das Werkzeug T)
export const TEXT_FONTS = {
  tech: { file: "EMSTech.svg" },
  felix: { file: "EMSFelix.svg" },
};
export const DEFAULT_TEXT_FONT = "tech";

// ---------- kleine Geometrie ----------

const r2 = (v) => Math.round(v * 100) / 100;
const box0 = () => [Infinity, Infinity, -Infinity, -Infinity];
function grow(b, x, y) {
  if (x < b[0]) b[0] = x;
  if (y < b[1]) b[1] = y;
  if (x > b[2]) b[2] = x;
  if (y > b[3]) b[3] = y;
}
function pathsBox(paths) {
  const b = box0();
  for (const p of paths) for (const [x, y] of p) grow(b, x, y);
  return b[0] <= b[2] ? b : null;
}
const line = (x0, y0, x1, y1) => [[x0, y0], [x1, y1]];
function arc(cx, cy, rx, ry, a0, a1, n = 0) {
  const steps = n || Math.max(6, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 12)));
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * (i / steps);
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}
const circle = (cx, cy, r) => arc(cx, cy, r, r, 0, 2 * Math.PI, 24);
/// Ein Punkt als kleiner Kreis (PencilKit zeichnet einen Strich der Länge null nicht)
const dot = (cx, cy, r = 0.035) => arc(cx, cy, r, r, 0, 2 * Math.PI, 8);
function tilde(x0, x1, y, amp = 0.055) {
  const out = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    out.push([x0 + (x1 - x0) * t, y + amp * Math.sin(2 * Math.PI * t)]); // links Berg, rechts Tal (y nach oben)
  }
  return out;
}
/// Form verschieben/strecken/neigen: jeder Punkt [x, y] → [x·sx + y·slant + dx, y·sy + dy]
function xform(paths, { sx = 1, sy = 1, dx = 0, dy = 0, slant = 0 } = {}) {
  return paths.map((p) => p.map(([x, y]) => [x * sx + y * slant + dx, y * sy + dy]));
}

// ---------- Schriften ----------

const ENTITY = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">" };
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&(amp|apos|quot|lt|gt);/g, (_, n) => ENTITY[n]);

const svgFonts = new Map();
/// Eine SVG-Schrift aus Linienzügen: Map Zeichen → {adv, paths} in em (y nach oben, Ursprung links auf der Grundlinie)
function loadSvgFont(file) {
  if (svgFonts.has(file)) return svgFonts.get(file);
  const svg = fs.readFileSync(path.join(FONT_DIR, path.basename(file)), "utf8");
  const upm = Number(svg.match(/units-per-em="([\d.]+)"/)?.[1] || 1000);
  const def = Number(svg.match(/<font\b[^>]*horiz-adv-x="([\d.]+)"/)?.[1] || 400);
  const glyphs = new Map();
  for (const m of svg.matchAll(/<glyph\s([^>]*?)\/?>/g)) {
    const a = m[1];
    const u = a.match(/unicode="([^"]*)"/);
    if (!u) continue;
    const adv = Number(a.match(/horiz-adv-x="([\d.-]+)"/)?.[1] ?? def) / upm;
    const paths = parsePath(a.match(/\sd="([^"]*)"/)?.[1]).map((p) => p.map(([x, y]) => [x / upm, y / upm]));
    glyphs.set(decode(u[1]), { adv, paths });
  }
  const font = { glyphs, adv: def / upm };
  svgFonts.set(file, font);
  return font;
}

/// Höhe der Großbuchstaben (Oberkante von H, E, T) einer Schrift in em
function capHeight(font) {
  const tops = ["H", "E", "T"].map((c) => font.glyphs.get(c)).filter(Boolean)
    .map((g) => Math.max(...g.paths.flat().map((p) => p[1])));
  return tops.length ? tops.reduce((a, b) => a + b) / tops.length : 0.7;
}

const textFonts = new Map();
/// Die Handschrift für Text (siehe TEXT_FONTS): {get(Zeichen) → Glyphe | null, space, cap}
export function loadTextFont(name = DEFAULT_TEXT_FONT) {
  const key = TEXT_FONTS[name] ? name : DEFAULT_TEXT_FONT;
  if (textFonts.has(key)) return textFonts.get(key);
  const spec = TEXT_FONTS[key];
  const main = loadSvgFont(spec.file);
  const cap = capHeight(main);
  let digits = null;
  if (spec.digits) {
    const other = loadSvgFont(spec.digits);
    const k = cap / capHeight(other);
    digits = new Map();
    for (const d of "0123456789") {
      const g = other.glyphs.get(d);
      if (g) digits.set(d, { adv: g.adv * k, paths: xform(g.paths, { sx: k, sy: k }) });
    }
  }
  const font = {
    name: key, cap,
    space: main.glyphs.get(" ")?.adv || main.adv * 0.6,
    get: (ch) => digits?.get(ch) || main.glyphs.get(ch) || null,
  };
  textFonts.set(key, font);
  return font;
}

// Hershey: je Schrift die Zeichen 33…127 als [Pfad, halbe Breite]; Koordinaten in Hershey-Einheiten, y nach unten,
// Grundlinie bei 22, Großbuchstaben 21 hoch (1…22), Kleinbuchstaben 14 (8…22), Unterlängen bis 29
const HU = 21 / 0.683; // Hershey-Einheiten je em: Großbuchstaben so hoch wie in TeX (0,683 em)
let hersheyData = null;
const hersheyCache = new Map();
function hershey(font, ch) {
  const key = `${font}:${ch}`;
  if (hersheyCache.has(key)) return hersheyCache.get(key);
  if (!hersheyData) hersheyData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "hershey.json"), "utf8"));
  const entry = hersheyData[font]?.[ch.charCodeAt(0) - 33];
  let g = null;
  if (entry) {
    const [d, o] = entry;
    const paths = [];
    for (const seg of d.split("M").slice(1)) {
      const nums = seg.match(/-?\d+(?:\.\d+)?/g) || [];
      const p = [];
      for (let i = 0; i + 1 < nums.length; i += 2) p.push([Number(nums[i]) / HU, (22 - Number(nums[i + 1])) / HU]);
      if (p.length > 1) paths.push(p);
    }
    g = { adv: (2 * o) / HU, paths };
  }
  hersheyCache.set(key, g);
  return g;
}

// ---------- Zeichen der Formeln ----------

const AX = 0.25; // Mathe-Achse (Mitte von +, =, Bruchstrich) in em

/// Eigene Form: Breite und Linienzüge in em
const P = (adv, ...paths) => ({ adv, paths });
/// Zusammengesetzt aus mehreren Formen (übereinander)
const C = (...shapes) => ({ adv: Math.max(...shapes.map((s) => s.adv)), paths: shapes.flatMap((s) => s.paths) });
const T = (s, o) => ({ adv: (s.adv || 0) * (o.sx || 1) + (o.adv || 0), paths: xform(s.paths, o) });
/// Hershey-Zeichen, ggf. ohne Anpassung
const Hs = (font, ch) => hershey(font, ch);

function arrowHead(x, y, dir = 1, size = 0.2) {
  return [[x - dir * size, y + size * 0.8], [x, y], [x - dir * size, y - size * 0.8]];
}
function dblArrowHead(x, y, dir = 1, size = 0.24) {
  return [[x - dir * size, y + size * 1.05], [x, y], [x - dir * size, y - size * 1.05]];
}
const rightArrow = (w) => P(w, line(0.06, AX, w - 0.06, AX), arrowHead(w - 0.06, AX, 1));
const leftArrow = (w) => P(w, line(0.06, AX, w - 0.06, AX), arrowHead(0.06, AX, -1));
const bothArrow = (w) => P(w, line(0.06, AX, w - 0.06, AX), arrowHead(w - 0.06, AX, 1), arrowHead(0.06, AX, -1));
const dbl = (x0, x1, g = 0.085) => [line(x0, AX + g, x1, AX + g), line(x0, AX - g, x1, AX - g)];
const rightDbl = (w) => P(w, ...dbl(0.06, w - 0.12), dblArrowHead(w - 0.06, AX, 1));
const leftDbl = (w) => P(w, ...dbl(0.12, w - 0.06), dblArrowHead(0.06, AX, -1));
const bothDbl = (w) => P(w, ...dbl(0.12, w - 0.12), dblArrowHead(w - 0.06, AX, 1), dblArrowHead(0.06, AX, -1));
const mapsTo = (w) => C(rightArrow(w), P(w, line(0.06, AX + 0.17, 0.06, AX - 0.17)));
const lessThan = (y0 = 0.02, y1 = 0.48, x0 = 0.12, x1 = 0.66) => [[x1, y1], [x0, (y0 + y1) / 2], [x1, y0]];
const subsetArc = (x0 = 0.13, x1 = 0.66, y0 = 0.02, y1 = 0.48) => {
  const r = (y1 - y0) / 2, cy = (y0 + y1) / 2, cx = x0 + r;
  return [[x1, y1], [cx, y1], ...arc(cx, cy, r, r, Math.PI / 2, 1.5 * Math.PI, 12).slice(1, -1), [cx, y0], [x1, y0]];
};
const mirror = (s, w = s.adv) => ({ adv: s.adv, paths: s.paths.map((p) => p.map(([x, y]) => [w - x, y])) });
const flipV = (s, c = AX) => ({ adv: s.adv, paths: s.paths.map((p) => p.map(([x, y]) => [x, 2 * c - y])) });
const slash = (adv, x0 = 0.22, x1 = 0.56) => P(adv, line(x0, -0.1, x1, 0.62));

/// Zeichen ohne Buchstaben und Ziffern, nach Unicode. Formen werden beim ersten Gebrauch gebaut
const SYMBOLS = {
  // Grundrechenarten und Relationen
  0x2B: () => Hs("mathlow", "+"), 0x2212: () => Hs("mathlow", "-"), 0x2D: () => Hs("mathlow", "-"),
  0x3D: () => Hs("mathlow", "="), 0x3C: () => Hs("mathlow", "<"), 0x3E: () => Hs("mathlow", ">"),
  0xD7: () => Hs("mathlow", "#"), 0xF7: () => Hs("mathlow", "x"), 0xB1: () => Hs("mathlow", "!"),
  0x2213: () => Hs("mathlow", '"'), 0x2260: () => Hs("mathlow", "?"), 0x2261: () => Hs("mathlow", "@"),
  0x221D: () => Hs("mathlow", "^"), 0x221E: () => Hs("mathlow", "_"), 0xB0: () => Hs("mathlow", "`"),
  0x2217: () => Hs("mathlow", "*"), 0x2A: () => Hs("mathlow", "*"),
  0x22C5: () => P(0.278, dot(0.139, AX, 0.04)), 0xB7: () => P(0.278, dot(0.139, AX, 0.04)),
  0x2219: () => P(0.5, dot(0.25, AX, 0.09), dot(0.25, AX, 0.05)), 0x2022: () => P(0.5, dot(0.25, AX, 0.1), dot(0.25, AX, 0.05)),
  0x2218: () => P(0.5, circle(0.25, AX, 0.12)),
  0x2264: () => P(0.778, lessThan(0.17, 0.62, 0.12, 0.66), line(0.12, 0.02, 0.66, -0.13)),
  0x2265: () => P(0.778, lessThan(0.17, 0.62, 0.66, 0.12), line(0.66, 0.02, 0.12, -0.13)),
  0x2A7D: () => P(0.778, lessThan(0.17, 0.62, 0.12, 0.66), line(0.12, 0.02, 0.66, -0.13)),
  0x2A7E: () => P(0.778, lessThan(0.17, 0.62, 0.66, 0.12), line(0.66, 0.02, 0.12, -0.13)),
  0x2266: () => Hs("mathlow", "&"), 0x2267: () => Hs("mathlow", "'"),
  0x226A: () => P(1.0, lessThan(0.02, 0.48, 0.12, 0.52), lessThan(0.02, 0.48, 0.42, 0.82)),
  0x226B: () => P(1.0, lessThan(0.02, 0.48, 0.52, 0.12), lessThan(0.02, 0.48, 0.82, 0.42)),
  0x223C: () => P(0.778, tilde(0.08, 0.7, AX)), 0x7E: () => P(0.5, tilde(0.06, 0.44, AX, 0.05)),
  0x2248: () => P(0.778, tilde(0.08, 0.7, AX + 0.1), tilde(0.08, 0.7, AX - 0.1)),
  0x2243: () => P(0.778, tilde(0.08, 0.7, AX + 0.1), line(0.08, AX - 0.12, 0.7, AX - 0.12)),
  0x2245: () => P(0.778, tilde(0.08, 0.7, AX + 0.19), line(0.08, AX + 0.0, 0.7, AX), line(0.08, AX - 0.16, 0.7, AX - 0.16)),
  0x2254: () => P(0.9, dot(0.1, AX + 0.11), dot(0.1, AX - 0.11), line(0.25, AX + 0.11, 0.84, AX + 0.11),
    line(0.25, AX - 0.11, 0.84, AX - 0.11)),
  0x225C: () => P(0.778, line(0.08, AX + 0.02, 0.7, AX + 0.02), line(0.08, AX - 0.16, 0.7, AX - 0.16),
    [[0.27, AX + 0.13], [0.39, AX + 0.42], [0.51, AX + 0.13], [0.27, AX + 0.13]]),
  0x2250: () => P(0.778, line(0.08, AX + 0.09, 0.7, AX + 0.09), line(0.08, AX - 0.09, 0.7, AX - 0.09), dot(0.39, AX + 0.3)),
  0x227A: () => P(0.778, [[0.66, 0.5], [0.4, 0.4], [0.12, AX], [0.4, 0.1], [0.66, 0.0]]),
  0x227B: () => P(0.778, [[0.12, 0.5], [0.38, 0.4], [0.66, AX], [0.38, 0.1], [0.12, 0.0]]),
  0x2AAF: () => P(0.778, [[0.66, 0.62], [0.4, 0.52], [0.12, 0.37], [0.4, 0.22], [0.66, 0.12]], line(0.12, 0.0, 0.66, -0.12)),
  0x2AB0: () => P(0.778, [[0.12, 0.62], [0.38, 0.52], [0.66, 0.37], [0.38, 0.22], [0.12, 0.12]], line(0.66, 0.0, 0.12, -0.12)),
  // Pfeile
  0x2192: () => rightArrow(1.0), 0x2190: () => leftArrow(1.0), 0x2194: () => bothArrow(1.0),
  0x27F6: () => rightArrow(1.638), 0x27F5: () => leftArrow(1.638), 0x27F7: () => bothArrow(1.638),
  0x21D2: () => rightDbl(1.0), 0x21D0: () => leftDbl(1.0), 0x21D4: () => bothDbl(1.0),
  0x27F9: () => rightDbl(1.638), 0x27F8: () => leftDbl(1.638), 0x27FA: () => bothDbl(1.638),
  0x21A6: () => mapsTo(1.0), 0x27FC: () => mapsTo(1.638),
  0x21AA: () => C(rightArrow(1.0), P(1.0, arc(0.12, AX + 0.11, 0.11, 0.11, -Math.PI / 2, Math.PI / 2, 8))),
  0x21A9: () => C(leftArrow(1.0), P(1.0, arc(0.88, AX + 0.11, 0.11, 0.11, Math.PI / 2, 1.5 * Math.PI, 8))),
  0x2191: () => P(0.5, line(0.25, -0.18, 0.25, 0.68), [[0.08, 0.5], [0.25, 0.68], [0.42, 0.5]]),
  0x2193: () => P(0.5, line(0.25, 0.68, 0.25, -0.18), [[0.08, 0.0], [0.25, -0.18], [0.42, 0.0]]),
  0x2195: () => P(0.5, line(0.25, -0.18, 0.25, 0.68), [[0.08, 0.5], [0.25, 0.68], [0.42, 0.5]], [[0.08, 0.0], [0.25, -0.18], [0.42, 0.0]]),
  0x21D1: () => P(0.6, line(0.22, -0.18, 0.22, 0.5), line(0.38, -0.18, 0.38, 0.5), [[0.06, 0.45], [0.3, 0.7], [0.54, 0.45]]),
  0x21D3: () => P(0.6, line(0.22, 0.7, 0.22, 0.02), line(0.38, 0.7, 0.38, 0.02), [[0.06, 0.07], [0.3, -0.18], [0.54, 0.07]]),
  0x2197: () => P(1.0, line(0.1, -0.1, 0.85, 0.6), [[0.6, 0.62], [0.85, 0.6], [0.82, 0.36]]),
  0x2198: () => P(1.0, line(0.1, 0.6, 0.85, -0.1), [[0.6, -0.12], [0.85, -0.1], [0.82, 0.14]]),
  0x21C0: () => P(1.0, line(0.06, AX, 0.94, AX), [[0.74, AX + 0.17], [0.94, AX]]),
  0x21BC: () => P(1.0, line(0.06, AX, 0.94, AX), [[0.26, AX + 0.17], [0.06, AX]]),
  // Mengen und Logik
  0x2282: () => P(0.778, subsetArc()), 0x2283: () => mirror(P(0.778, subsetArc())),
  0x2286: () => P(0.778, subsetArc(0.13, 0.66, 0.14, 0.6), line(0.13, -0.02, 0.66, -0.02)),
  0x2287: () => mirror(P(0.778, subsetArc(0.13, 0.66, 0.14, 0.6), line(0.13, -0.02, 0.66, -0.02))),
  0x228A: () => P(0.778, subsetArc(0.13, 0.66, 0.14, 0.6), line(0.13, -0.02, 0.66, -0.02), line(0.33, -0.12, 0.45, 0.08)),
  0x228B: () => mirror(P(0.778, subsetArc(0.13, 0.66, 0.14, 0.6), line(0.13, -0.02, 0.66, -0.02), line(0.33, -0.12, 0.45, 0.08))),
  0x2284: () => C(P(0.778, subsetArc()), slash(0.778, 0.3, 0.5)),
  0x2208: () => P(0.667, subsetArc(0.1, 0.56, 0.0, 0.5), line(0.1, AX, 0.56, AX)),
  0x220B: () => mirror(P(0.667, subsetArc(0.1, 0.56, 0.0, 0.5), line(0.1, AX, 0.56, AX))),
  0x2209: () => P(0.667, subsetArc(0.1, 0.56, 0.0, 0.5), line(0.1, AX, 0.56, AX), line(0.2, -0.12, 0.46, 0.62)),
  0x222A: () => P(0.667, [[0.1, 0.55], [0.1, 0.18], ...arc(0.333, 0.18, 0.233, 0.2, Math.PI, 2 * Math.PI, 10).slice(1, -1), [0.566, 0.18], [0.566, 0.55]]),
  0x2229: () => flipV(P(0.667, [[0.1, 0.55], [0.1, 0.18], ...arc(0.333, 0.18, 0.233, 0.2, Math.PI, 2 * Math.PI, 10).slice(1, -1), [0.566, 0.18], [0.566, 0.55]]), 0.275),
  0x2216: () => P(0.5, line(0.08, 0.72, 0.42, -0.22)), 0x5C: () => P(0.5, line(0.08, 0.72, 0.42, -0.22)),
  0x2205: () => P(0.5, circle(0.25, 0.3, 0.2), line(0.08, -0.06, 0.42, 0.68)),
  0x2200: () => P(0.556, [[0.04, 0.68], [0.28, 0.0], [0.52, 0.68]], line(0.14, 0.4, 0.42, 0.4)),
  0x2203: () => P(0.556, [[0.1, 0.68], [0.46, 0.68], [0.46, 0.0], [0.1, 0.0]], line(0.16, 0.34, 0.46, 0.34)),
  0x2204: () => P(0.556, [[0.1, 0.68], [0.46, 0.68], [0.46, 0.0], [0.1, 0.0]], line(0.16, 0.34, 0.46, 0.34), line(0.12, -0.12, 0.42, 0.8)),
  0x2227: () => P(0.667, [[0.1, 0.0], [0.333, 0.55], [0.566, 0.0]]),
  0x2228: () => P(0.667, [[0.1, 0.55], [0.333, 0.0], [0.566, 0.55]]),
  0xAC: () => P(0.667, [[0.08, AX + 0.08], [0.58, AX + 0.08], [0.58, AX - 0.12]]),
  0x22A5: () => P(0.778, line(0.1, 0.0, 0.68, 0.0), line(0.39, 0.0, 0.39, 0.66)),
  0x22A4: () => P(0.778, line(0.1, 0.66, 0.68, 0.66), line(0.39, 0.0, 0.39, 0.66)),
  0x22A2: () => P(0.611, line(0.1, -0.05, 0.1, 0.62), line(0.1, AX + 0.03, 0.52, AX + 0.03)),
  0x22A8: () => P(0.611, line(0.1, -0.05, 0.1, 0.62), line(0.1, AX + 0.12, 0.52, AX + 0.12), line(0.1, AX - 0.06, 0.52, AX - 0.06)),
  0x2234: () => Hs("mathlow", "~"), 0x2235: () => flipV(Hs("mathlow", "~"), 0.2),
  0x2220: () => Hs("mathlow", "|"),
  0x2135: () => Hs("mathlow", "w"),
  0x2202: () => Hs("mathlow", "m"), 0x1D715: () => Hs("mathlow", "m"),
  0x2207: () => Hs("mathlow", "n"), 0x1D6FB: () => Hs("mathlow", "n"),
  0x2295: () => P(0.778, circle(0.39, AX, 0.3), line(0.09, AX, 0.69, AX), line(0.39, AX - 0.3, 0.39, AX + 0.3)),
  0x2296: () => P(0.778, circle(0.39, AX, 0.3), line(0.09, AX, 0.69, AX)),
  0x2297: () => P(0.778, circle(0.39, AX, 0.3), line(0.18, AX - 0.21, 0.6, AX + 0.21), line(0.18, AX + 0.21, 0.6, AX - 0.21)),
  0x2299: () => P(0.778, circle(0.39, AX, 0.3), dot(0.39, AX, 0.05)),
  0x2298: () => P(0.778, circle(0.39, AX, 0.3), line(0.18, AX - 0.21, 0.6, AX + 0.21)),
  0x25B3: () => P(0.889, [[0.1, -0.02], [0.445, 0.68], [0.79, -0.02], [0.1, -0.02]]),
  0x25FB: () => P(0.778, [[0.1, 0], [0.68, 0], [0.68, 0.58], [0.1, 0.58], [0.1, 0]]),
  0x25A1: () => P(0.778, [[0.1, 0], [0.68, 0], [0.68, 0.58], [0.1, 0.58], [0.1, 0]]),
  0x210F: () => { const h = Hs("timesi", "h"); return h && C(h, P(h.adv, line(0.1, 0.5, 0.42, 0.6))); }, // ℏ
  0x2118: () => Hs("scripts", "p"), // ℘
  0x25BD: () => P(0.889, [[0.1, 0.66], [0.445, -0.04], [0.79, 0.66], [0.1, 0.66]]),
  0x22B2: () => P(0.778, [[0.66, 0.54], [0.12, AX], [0.66, -0.04], [0.66, 0.54]]),
  0x22B3: () => P(0.778, [[0.12, 0.54], [0.66, AX], [0.12, -0.04], [0.12, 0.54]]),
  0x25C1: () => P(0.778, [[0.66, 0.54], [0.12, AX], [0.66, -0.04], [0.66, 0.54]]),
  0x25B7: () => P(0.778, [[0.12, 0.54], [0.66, AX], [0.12, -0.04], [0.12, 0.54]]),
  0x22C6: () => P(0.5, ...star(0.25, AX, 0.2)), 0x2605: () => P(0.889, ...star(0.445, 0.3, 0.38)),
  0x2020: () => Hs("symbolic", "j"), 0x2021: () => Hs("symbolic", "k"), 0xA7: () => Hs("symbolic", "i"),
  0x2032: () => P(0.275, line(0.08, 0.1, 0.2, 0.58)), 0x2033: () => P(0.45, line(0.08, 0.1, 0.2, 0.58), line(0.24, 0.1, 0.36, 0.58)),
  0x27: () => P(0.278, line(0.14, 0.45, 0.14, 0.69)),
  0x2026: () => P(1.172, dot(0.2, 0.04), dot(0.586, 0.04), dot(0.972, 0.04)),
  0x22EF: () => P(1.172, dot(0.2, AX), dot(0.586, AX), dot(0.972, AX)),
  0x22EE: () => P(0.278, dot(0.139, 0.0), dot(0.139, 0.34), dot(0.139, 0.68)),
  0x22F1: () => P(1.172, dot(0.2, 0.68), dot(0.586, 0.36), dot(0.972, 0.04)),
  0x2E: () => P(0.278, dot(0.139, 0.04)), 0x2C: () => P(0.278, [[0.15, 0.08], [0.15, 0.03], [0.1, -0.14]]),
  0x3A: () => P(0.278, dot(0.139, 0.04), dot(0.139, 0.4)), 0x3B: () => P(0.278, dot(0.139, 0.4), [[0.15, 0.08], [0.15, 0.03], [0.1, -0.14]]),
  0x21: () => P(0.278, line(0.139, 0.68, 0.139, 0.2), dot(0.139, 0.04)),
  0x3F: () => Hs("timesr", "?"), 0x25: () => Hs("timesr", "%"), 0x26: () => Hs("timesr", "&"),
  0x23: () => Hs("timesr", "#"), 0x24: () => Hs("timesr", "$"), 0x40: () => Hs("timesr", "@"),
  0x2F: () => P(0.5, line(0.42, 0.72, 0.08, -0.22)), 0x2215: () => P(0.5, line(0.42, 0.72, 0.08, -0.22)),
  0x5F: () => P(0.5, line(0.0, -0.1, 0.5, -0.1)),
  // Klammern in normaler Größe
  0x28: () => paren(0.389, -0.25, 0.75, false), 0x29: () => paren(0.389, -0.25, 0.75, true),
  0x5B: () => bracket(0.278, -0.25, 0.75, false), 0x5D: () => bracket(0.278, -0.25, 0.75, true),
  0x7B: () => brace(0.5, -0.25, 0.75, false), 0x7D: () => brace(0.5, -0.25, 0.75, true),
  0x7C: () => P(0.278, line(0.139, -0.25, 0.139, 0.75)), 0x2223: () => P(0.278, line(0.139, -0.25, 0.139, 0.75)),
  0x2225: () => P(0.5, line(0.17, -0.25, 0.17, 0.75), line(0.33, -0.25, 0.33, 0.75)),
  0x2016: () => P(0.5, line(0.17, -0.25, 0.17, 0.75), line(0.33, -0.25, 0.33, 0.75)),
  0x2224: () => P(0.278, line(0.139, -0.25, 0.139, 0.75), line(0.04, 0.1, 0.24, 0.42)),
  0x27E8: () => angle(0.389, -0.25, 0.75, false), 0x27E9: () => angle(0.389, -0.25, 0.75, true),
  0x2329: () => angle(0.389, -0.25, 0.75, false), 0x232A: () => angle(0.389, -0.25, 0.75, true),
  0x230A: () => floorBr(0.444, -0.25, 0.75, false, false), 0x230B: () => floorBr(0.444, -0.25, 0.75, true, false),
  0x2308: () => floorBr(0.444, -0.25, 0.75, false, true), 0x2309: () => floorBr(0.444, -0.25, 0.75, true, true),
  0x221A: () => surd(0.833, -0.2, 0.8),
  // Große Operatoren (in normaler Größe; groß werden sie in ihren Rahmen gestreckt)
  0x2211: () => Hs("mathlow", ";"), 0x220F: () => Hs("mathlow", ":"), 0x2210: () => flipV(Hs("mathlow", ":"), 0.3),
  0x222B: () => Hs("mathlow", "q"), 0x222C: () => C(Hs("mathlow", "q"), T(Hs("mathlow", "q"), { dx: 0.3 })),
  0x222D: () => C(Hs("mathlow", "q"), T(Hs("mathlow", "q"), { dx: 0.3 }), T(Hs("mathlow", "q"), { dx: 0.6 })),
  0x222E: () => C(Hs("mathlow", "q"), P(0.5, circle(0.5, 0.25, 0.17))),
  0x22C3: () => P(0.833, [[0.1, 0.75], [0.1, 0.2], ...arc(0.417, 0.2, 0.317, 0.35, Math.PI, 2 * Math.PI, 12).slice(1, -1), [0.734, 0.2], [0.734, 0.75]]),
  0x22C2: () => flipV(P(0.833, [[0.1, 0.75], [0.1, 0.2], ...arc(0.417, 0.2, 0.317, 0.35, Math.PI, 2 * Math.PI, 12).slice(1, -1), [0.734, 0.2], [0.734, 0.75]]), 0.3),
  0x2A01: () => P(1.1, circle(0.55, 0.25, 0.45), line(0.1, 0.25, 1.0, 0.25), line(0.55, -0.2, 0.55, 0.7)),
  0x2A02: () => P(1.1, circle(0.55, 0.25, 0.45), line(0.23, -0.07, 0.87, 0.57), line(0.23, 0.57, 0.87, -0.07)),
  0x22C0: () => P(0.833, [[0.1, -0.1], [0.417, 0.75], [0.734, -0.1]]),
  0x22C1: () => P(0.833, [[0.1, 0.75], [0.417, -0.1], [0.734, 0.75]]),
  // Akzente (über einem Zeichen; MathJax setzt sie an ihre Stelle)
  0x5E: () => P(0.5, [[0.12, 0.56], [0.25, 0.69], [0.38, 0.56]]), 0x2C6: () => P(0.5, [[0.12, 0.56], [0.25, 0.69], [0.38, 0.56]]),
  0x302: () => P(0.5, [[0.12, 0.56], [0.25, 0.69], [0.38, 0.56]]),
  0x2C7: () => P(0.5, [[0.12, 0.67], [0.25, 0.56], [0.38, 0.67]]), 0x30C: () => P(0.5, [[0.12, 0.67], [0.25, 0.56], [0.38, 0.67]]),
  0x2DC: () => P(0.5, tilde(0.08, 0.42, 0.62, 0.04)), 0x303: () => P(0.5, tilde(0.08, 0.42, 0.62, 0.04)),
  0xAF: () => P(0.5, line(0.07, 0.6, 0.43, 0.6)), 0x2C9: () => P(0.5, line(0.07, 0.6, 0.43, 0.6)),
  0x304: () => P(0.5, line(0.07, 0.6, 0.43, 0.6)), 0x305: () => P(0.5, line(0.0, 0.6, 0.5, 0.6)),
  0x2013: () => P(0.5, line(0.0, 0.28, 0.5, 0.28)), 0x2014: () => P(1.0, line(0.0, 0.28, 1.0, 0.28)),
  0x2015: () => P(1.0, line(0.0, 0.28, 1.0, 0.28)), 0x203E: () => P(0.5, line(0.0, 0.6, 0.5, 0.6)),
  0x2D9: () => P(0.5, dot(0.25, 0.62)), 0x307: () => P(0.5, dot(0.25, 0.62)),
  0xA8: () => P(0.5, dot(0.15, 0.62), dot(0.35, 0.62)), 0x308: () => P(0.5, dot(0.15, 0.62), dot(0.35, 0.62)),
  0x2DA: () => P(0.5, circle(0.25, 0.63, 0.07)), 0x30A: () => P(0.5, circle(0.25, 0.63, 0.07)),
  0x2D8: () => P(0.5, arc(0.25, 0.66, 0.13, 0.09, Math.PI, 2 * Math.PI, 8)), 0x306: () => P(0.5, arc(0.25, 0.66, 0.13, 0.09, Math.PI, 2 * Math.PI, 8)),
  0xB4: () => P(0.5, line(0.2, 0.56, 0.34, 0.69)), 0x2CA: () => P(0.5, line(0.2, 0.56, 0.34, 0.69)), 0x301: () => P(0.5, line(0.2, 0.56, 0.34, 0.69)),
  0x60: () => P(0.5, line(0.3, 0.56, 0.16, 0.69)), 0x2CB: () => P(0.5, line(0.3, 0.56, 0.16, 0.69)), 0x300: () => P(0.5, line(0.3, 0.56, 0.16, 0.69)),
  0x2035: () => P(0.5, line(0.3, 0.56, 0.16, 0.69)), // \grave in MathJax
  0x20D7: () => P(0.5, line(0.02, 0.62, 0.48, 0.62), [[0.36, 0.7], [0.48, 0.62], [0.36, 0.54]]),
  0xA0: () => P(0.25), 0x20: () => P(0.25), 0x2009: () => P(0.167), 0x2002: () => P(0.5), 0x2003: () => P(1.0),
};

function star(cx, cy, r) {
  const pts = [];
  for (let i = 0; i <= 5; i++) {
    const a = Math.PI / 2 + (i * 4 * Math.PI) / 5;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return [pts];
}

// Klammern, die sich jeder Höhe anpassen: y0 Unterkante, y1 Oberkante (em), Breite w; `right`: die schließende
function paren(w, y0, y1, right) {
  const h = y1 - y0, inset = Math.min(0.12, w * 0.3);
  const xo = right ? inset : w - inset; // Enden
  const bulge = Math.min(w - 2 * inset + 0.06, 0.08 + h * 0.07);
  const xm = right ? xo + bulge : xo - bulge;
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    // Bei hohen Klammern ein gerader Mittelteil (wie in TeX)
    const s = Math.sin(Math.PI * t);
    const k = h > 1.6 ? Math.min(1, s * 1.6) : s;
    pts.push([xo + (xm - xo) * k, y1 - h * t]);
  }
  return P(w, pts);
}
function bracket(w, y0, y1, right) {
  const a = right ? w - 0.08 : 0.08, b = right ? 0.06 : w - 0.06;
  return P(w, [[b, y1], [a, y1], [a, y0], [b, y0]]);
}
function brace(w, y0, y1, right) {
  const h = y1 - y0, ym = (y0 + y1) / 2;
  const xs = right ? 0.08 : w - 0.08, xm = right ? w - 0.08 : 0.08, xc = (xs + xm) / 2;
  const r = Math.min(0.12, h / 8);
  const pts = [[xs, y1], [xc, y1 - r], [xc, ym + r], [xm, ym], [xc, ym - r], [xc, y0 + r], [xs, y0]];
  return P(w, smooth(pts));
}
function angle(w, y0, y1, right) {
  const a = right ? 0.08 : w - 0.08, b = right ? w - 0.08 : 0.08;
  return P(w, [[a, y1], [b, (y0 + y1) / 2], [a, y0]]);
}
function floorBr(w, y0, y1, right, ceil) {
  const a = right ? w - 0.1 : 0.1, b = right ? 0.08 : w - 0.08;
  return ceil ? P(w, [[b, y1], [a, y1], [a, y0]]) : P(w, [[a, y1], [a, y0], [b, y0]]);
}
/// Wurzelzeichen im Rahmen [0, w] × [y0, y1]: kurzer Haken links, dann steil hinauf bis rechts oben (dort setzt der
/// Überstrich an)
function surd(w, y0, y1) {
  const h = y1 - y0;
  const hook = Math.min(0.45, h * 0.45);
  const xb = Math.min(w * 0.45, 0.42);
  return P(w, [[0.06, y0 + hook * 0.78], [0.16, y0 + hook], [xb, y0], [w, y1]]);
}
/// Ecken eines Linienzugs etwas runden (Klammern)
function smooth(pts, n = 4) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], q = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    for (let k = 0; k <= n; k++) {
      const t = k / n, u = 1 - t;
      out.push([u * u * p[0] + 2 * u * t * b[0] + t * t * q[0], u * u * p[1] + 2 * u * t * b[1] + t * t * q[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const symbolCache = new Map();
function symbolShape(code) {
  if (symbolCache.has(code)) return symbolCache.get(code);
  const f = SYMBOLS[code];
  const s = typeof f === "function" ? f() : null;
  symbolCache.set(code, s);
  return s;
}

// Griechisch: timesg legt die Buchstaben auf A–Z, a–z
const GREEK = {
  0x391: "A", 0x392: "B", 0x3A7: "C", 0x394: "D", 0x395: "E", 0x3A6: "F", 0x393: "G", 0x397: "H", 0x399: "I",
  0x39A: "K", 0x39B: "L", 0x39C: "M", 0x39D: "N", 0x39F: "O", 0x3A0: "P", 0x398: "Q", 0x3A1: "R", 0x3A3: "S",
  0x3A4: "T", 0x3A5: "U", 0x3A9: "W", 0x39E: "X", 0x3A8: "Y", 0x396: "Z",
  0x3B1: "a", 0x3B2: "b", 0x3C7: "c", 0x3B4: "d", 0x3B5: "e", 0x3C6: "f", 0x3B3: "g", 0x3B7: "h", 0x3B9: "i",
  0x3BA: "k", 0x3BB: "l", 0x3BC: "m", 0x3BD: "n", 0x3BF: "o", 0x3C0: "p", 0x3D1: "q", 0x3C1: "r", 0x3C3: "s",
  0x3C4: "t", 0x3C5: "u", 0x3C9: "w", 0x3BE: "x", 0x3C8: "y", 0x3B6: "z",
  0x3F0: "k", 0x3F1: "r", 0x3C2: "s", 0x3D6: "p",
};
const GREEK_ITALIC_CAPS = 0x1D6E2, GREEK_ITALIC = 0x1D6FC; // 𝛢 … 𝛺, 𝛼 … 𝜔 (dazwischen ∇)
const GREEK_ORDER = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡϴΣΤΥΦΧΨΩ"; // Reihenfolge des Blocks (𝛳 = ϴ an Stelle 17, wo U+03A2 fehlt)
const GREEK_LOWER_ORDER = "αβγδεζηθικλμνξοπρςστυφχψω";
const GREEK_TAIL = { 0: 0x2202, 1: 0x3F5, 2: 0x3D1, 3: 0x3F0, 4: 0x3D5, 5: 0x3F1, 6: 0x3D6 }; // ∂ ϵ ϑ ϰ ϕ ϱ ϖ

/// Griechisch ohne eigene Glyphe in timesg: θ, ϕ (\phi), ϵ (\epsilon)
function greekExtra(code) {
  const sl = 0.18;
  if (code === 0x3B8) {
    return T(P(0.47, arc(0.25, 0.355, 0.17, 0.35, 0, 2 * Math.PI, 24), line(0.1, 0.355, 0.4, 0.355)), { slant: sl });
  }
  if (code === 0x3D5) return T(P(0.6, circle(0.3, 0.22, 0.19), line(0.33, 0.7, 0.27, -0.2)), { slant: sl * 0.5 });
  if (code === 0x3F5) {
    return T(P(0.41, arc(0.26, 0.21, 0.19, 0.21, 0.35 * Math.PI, 1.65 * Math.PI, 14), line(0.08, 0.21, 0.33, 0.21)), { slant: sl });
  }
  return null;
}

/// Mathematische Buchstaben (Unicode 1D400 …) → Grundbuchstabe und Stil
const ALNUM = [
  [0x1D400, "bf"], [0x1D434, "it"], [0x1D468, "bfit"], [0x1D49C, "cal"], [0x1D4D0, "cal"], [0x1D504, "frak"],
  [0x1D538, "bb"], [0x1D56C, "frak"], [0x1D5A0, "sf"], [0x1D5D4, "sf"], [0x1D608, "sfit"], [0x1D63C, "sfit"],
  [0x1D670, "tt"],
];
const LETTERLIKE = {
  0x210E: ["h", "it"], 0x212C: ["B", "cal"], 0x2130: ["E", "cal"], 0x2131: ["F", "cal"], 0x210B: ["H", "cal"],
  0x2110: ["I", "cal"], 0x2112: ["L", "cal"], 0x2133: ["M", "cal"], 0x211B: ["R", "cal"], 0x212F: ["e", "cal"],
  0x210A: ["g", "cal"], 0x2134: ["o", "cal"], 0x2102: ["C", "bb"], 0x210D: ["H", "bb"], 0x2115: ["N", "bb"],
  0x2119: ["P", "bb"], 0x211A: ["Q", "bb"], 0x211D: ["R", "bb"], 0x2124: ["Z", "bb"], 0x212D: ["C", "frak"],
  0x210C: ["H", "frak"], 0x2111: ["I", "frak"], 0x211C: ["R", "frak"], 0x2128: ["Z", "frak"], 0x2113: ["l", "cal"],
};
const DIGIT_RANGES = [[0x1D7CE, "bf"], [0x1D7D8, "bb"], [0x1D7E2, "sf"], [0x1D7EC, "sf"], [0x1D7F6, "tt"]];
/// Stil aus der Kennung von MathJax (Variante), wenn das Zeichen selbst keinen trägt
const VARIANT_STYLE = {
  N: "rm", B: "bf", I: "it", BI: "bfit", D: "bb", F: "frak", BF: "frak", S: "cal", BS: "cal", SS: "sf", BSS: "sf",
  SSI: "sfit", SSBI: "sfit", M: "tt", C: "cal", BC: "cal", MI: "it", OS: "rm", BOS: "bf", V: "rm",
  SO: "rm", LO: "rm", S3: "rm", S4: "rm",
};

/// Grundbuchstabe/Ziffer und Stil eines Zeichens; null, wenn es kein lateinischer Buchstabe und keine Ziffer ist
function latinOf(code, style) {
  if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A) || (code >= 0x30 && code <= 0x39)) {
    return { ch: String.fromCharCode(code), style };
  }
  if (LETTERLIKE[code]) return { ch: LETTERLIKE[code][0], style: LETTERLIKE[code][1] };
  for (const [start, st] of ALNUM) {
    if (code >= start && code < start + 52) {
      const i = code - start;
      return { ch: String.fromCharCode(i < 26 ? 0x41 + i : 0x61 + i - 26), style: st };
    }
  }
  for (const [start, st] of DIGIT_RANGES) if (code >= start && code < start + 10) return { ch: String(code - start), style: st };
  return null;
}

/// Lateinischer Buchstabe oder Ziffer in einem Stil
function latinShape(ch, style) {
  const digit = /[0-9]/.test(ch);
  switch (style) {
    case "it": return digit ? Hs("timesr", ch) : Hs("timesi", ch);
    case "bf": return Hs("timesrb", ch);
    case "bfit": return digit ? Hs("timesrb", ch) : Hs("timesib", ch);
    case "cal": return /[A-Za-z]/.test(ch) ? Hs("scripts", ch) : Hs("timesr", ch);
    case "bb": return doubleStruck(ch);
    case "frak": return Hs("timesrb", ch);
    case "sf": case "tt": return Hs("futural", ch);
    case "sfit": return T(Hs("futural", ch), { slant: 0.2 });
    default: return Hs("timesr", ch);
  }
}

/// Doppelt gestrichen (ℝ, ℕ, …): die serifenlose Form, dazu eine zweite Linie neben dem linken Stamm bzw. der Schräge
function doubleStruck(ch) {
  const g = Hs("futural", ch);
  if (!g) return null;
  const extra = [];
  let stem = null, diag = null;
  for (const p of g.paths) {
    for (let i = 0; i + 1 < p.length; i++) {
      const [a, b] = [p[i], p[i + 1]];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      if (Math.abs(dx) < 0.12 * Math.abs(dy) && Math.abs(dy) > 0.3) {
        if (!stem || Math.min(a[0], b[0]) < Math.min(stem[0][0], stem[1][0]) - 0.01) stem = [a, b];
      } else if (Math.abs(dy) > 0.3 && Math.abs(dx) > 0.15 && (!diag || len > diag.len)) {
        diag = { a, b, len };
      }
    }
  }
  const d = 0.085;
  if (stem) extra.push([[stem[0][0] + d, stem[0][1]], [stem[1][0] + d, stem[1][1]]]);
  if (diag && /[NZRKVWXAMY1]/.test(ch)) extra.push([[diag.a[0] + d, diag.a[1]], [diag.b[0] + d, diag.b[1]]]);
  if (!stem && !diag) {
    const b = pathsBox(g.paths);
    if (b) extra.push(line(b[0] + d, b[1] + (b[3] - b[1]) * 0.22, b[0] + d, b[3] - (b[3] - b[1]) * 0.22));
  }
  return { adv: g.adv, paths: [...g.paths, ...extra] };
}

/// Form eines Zeichens der Formel: {shape, kind}; kind "letter" (an der Grundlinie, Mitte der Breite) oder "symbol"
/// (mitten in seinem Rahmen). null: unbekannt
export function mathGlyph(variant, code) {
  const style = VARIANT_STYLE[variant] || "rm";
  const lat = latinOf(code, style);
  if (lat) {
    const s = latinShape(lat.ch, lat.style);
    return s ? { shape: s, kind: "letter" } : null;
  }
  // Griechisch: gerade Großbuchstaben (Γ), kursive (\varGamma), Kleinbuchstaben (in timesg schon geneigt)
  let g = code, slant = 0;
  if (code >= GREEK_ITALIC_CAPS && code < GREEK_ITALIC_CAPS + 25) {
    g = [...GREEK_ORDER][code - GREEK_ITALIC_CAPS]?.codePointAt(0) || code;
    slant = 0.18;
  } else if (code >= GREEK_ITALIC && code < GREEK_ITALIC + 25) {
    g = [...GREEK_LOWER_ORDER][code - GREEK_ITALIC]?.codePointAt(0) || code;
  } else if (code >= GREEK_ITALIC + 25 && code <= GREEK_ITALIC + 31) {
    g = GREEK_TAIL[code - GREEK_ITALIC - 25] || code;
  } else if (code >= 0x1D6A8 && code < 0x1D6A8 + 25) {
    g = [...GREEK_ORDER][code - 0x1D6A8]?.codePointAt(0) || code; // fett
  } else if (code >= 0x1D6C2 && code < 0x1D6C2 + 25) {
    g = [...GREEK_LOWER_ORDER][code - 0x1D6C2]?.codePointAt(0) || code;
  }
  if (g === 0x3F4) g = 0x398;
  const extra = greekExtra(g);
  if (extra) return { shape: extra, kind: "letter" };
  if (GREEK[g]) {
    const s = Hs("timesg", GREEK[g]);
    return s ? { shape: slant ? T(s, { slant }) : s, kind: "letter" } : null;
  }
  const sym = symbolShape(g);
  return sym ? { shape: sym, kind: "symbol" } : null;
}

// ---------- Formeln mit MathJax ----------

let mathLoading = null;
/// MathJax laden (einmal); null, wenn es fehlt oder nicht geht (dann bleiben Formeln als ihr TeX-Text stehen)
export async function loadMath(file = path.join(DATA_DIR, "mathjax.mjs")) {
  if (!mathLoading) {
    mathLoading = (async () => {
      try {
        const M = await import(pathToFileURL(file).href);
        return M.createMath();
      } catch (e) {
        return { error: e };
      }
    })();
  }
  const m = await mathLoading;
  return m && !m.error ? m : null;
}

function parseTransform(s) {
  // [a, b, c, d, e, f] wie in SVG
  let m = [1, 0, 0, 1, 0, 0];
  if (!s) return m;
  for (const t of s.matchAll(/(translate|scale|matrix|rotate)\(([^)]*)\)/g)) {
    const v = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n;
    if (t[1] === "translate") n = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
    else if (t[1] === "scale") n = [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0];
    else if (t[1] === "matrix") n = v.length === 6 ? v : [1, 0, 0, 1, 0, 0];
    else {
      const a = ((v[0] || 0) * Math.PI) / 180;
      n = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
    }
    m = mul(m, n);
  }
  return m;
}
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
/// Rahmen im SVG von MathJax (1/1000 em, y nach unten) → em mit y nach oben
const upBox = (b) => [b[0] / 1000, -b[3] / 1000, b[2] / 1000, -b[1] / 1000];
const upPt = ([X, Y]) => [X / 1000, -Y / 1000];

/// Teile eines zusammengesetzten Begrenzers (große Klammer aus Stücken) → das Zeichen, das sie bilden
const PIECES = {
  0x239B: 0x28, 0x239C: 0x28, 0x239D: 0x28, 0x239E: 0x29, 0x239F: 0x29, 0x23A0: 0x29,
  0x23A1: 0x5B, 0x23A2: 0x5B, 0x23A3: 0x5B, 0x23A4: 0x5D, 0x23A5: 0x5D, 0x23A6: 0x5D,
  0x23A7: 0x7B, 0x23A8: 0x7B, 0x23A9: 0x7B, 0x23AB: 0x7D, 0x23AC: 0x7D, 0x23AD: 0x7D,
  0x23AA: 0x7B, 0x23B7: 0x221A, 0xE001: 0x221A, 0xE000: 0x221A, 0x23D0: 0x7C, 0x2223: 0x7C, 0x2225: 0x2016, 0x2016: 0x2016,
  0x23A8: 0x7B, 0x2308: 0x2308, 0x2309: 0x2309, 0x230A: 0x230A, 0x230B: 0x230B,
};
/// Stücke der Klammern über/unter einer Formel (Schrift von MathJax, privater Bereich): ⏞ ⏟ ⏜ ⏝
function assemblyBase(codes) {
  if (codes.includes(0xE155)) return 0x23DE;
  if (codes.includes(0xE156)) return 0x23DF;
  if (codes.some((c) => c === 0xE150 || c === 0xE151)) return 0x23DC;
  if (codes.some((c) => c === 0xE152 || c === 0xE153)) return 0x23DD;
  return codes.map((c) => PIECES[c]).find(Boolean) || codes.find((c) => HORIZONTAL.has(c)) || codes[0];
}
const isPiece = (c) => Boolean(PIECES[c]) || HORIZONTAL.has(c) || STRETCHY.has(c) || (c >= 0xE000 && c <= 0xF8FF);
const HORIZONTAL = new Set([0x23DC, 0x23DD, 0x2192, 0x2190, 0x2194, 0x21D2, 0x21D0, 0x21D4, 0x27F6, 0x27F5, 0x27F7, 0x23DE, 0x23DF,
  0x23E0, 0x23E1, 0x2C6, 0x2DC, 0x5E, 0x7E, 0x2013, 0x2015, 0xAF, 0x203E, 0x2212, 0x5F, 0x2C9, 0x21A6, 0x302, 0x303,
  0x305, 0x332, 0x2014, 0x21BC, 0x21C0]);

/// Formel → Zeichen und Linien in em (x nach rechts, y nach oben, Grundlinie 0): {items, width, height, depth}.
/// items: {kind: "glyph", variant, code, m (Matrix in 1/1000 em), h, d, w} | {kind: "rule", x0, y0, x1, y1} |
/// {kind: "delim", code, box: [x0, y0, x1, y1]} | {kind: "text", text, m, size}
export function layoutMath(math, tex, display) {
  const tree = math.convert(tex, display);
  const svg = tree.c?.find((c) => c.t === "svg");
  if (!svg) throw new Error("MathJax lieferte kein SVG");
  const vb = String(svg.a.viewBox || "0 0 0 0").split(/\s+/).map(Number);
  const items = [];
  const metrics = (variant, code) => math.metrics(variant, code) || [0.7, 0, 0.6];

  const partBox = (node, m, b) => {
    if (node.t === "use") {
      const [, variant, hex] = String(node.a["xlink:href"] || "").match(/-([A-Z0-9]+)-([0-9A-F]+)$/) || [];
      const code = parseInt(node.a["data-c"] || hex || "0", 16);
      const [h, d, w] = metrics(variant, code);
      const mm = mul(m, parseTransform(node.a.transform));
      for (const [x, y] of [[0, -d * 1000], [w * 1000, -d * 1000], [0, h * 1000], [w * 1000, h * 1000]]) grow(b, ...apply(mm, x, y));
      return code;
    }
    if (node.t === "svg") {
      const x = Number(node.a.x || 0), y = Number(node.a.y || 0), w = Number(node.a.width || 0), h = Number(node.a.height || 0);
      for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) grow(b, ...apply(m, px, py));
      let code = null;
      for (const c of node.c || []) if (c.t === "use") code = code ?? parseInt(c.a["data-c"] || "0", 16);
      return code;
    }
    if (node.t === "rect") {
      const x = Number(node.a.x || 0), y = Number(node.a.y || 0), w = Number(node.a.width || 0), h = Number(node.a.height || 0);
      for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) grow(b, ...apply(m, px, py));
      return null;
    }
    let code = null;
    const mm = mul(m, parseTransform(node.a?.transform));
    for (const c of node.c || []) code = code ?? partBox(c, mm, b);
    return code;
  };

  const walk = (node, m) => {
    if (!node || node.v !== undefined) return;
    const mm = node.t === "g" || node.t === "use" || node.t === "text" ? mul(m, parseTransform(node.a?.transform)) : m;
    if (node.t === "g" && node.a?.["data-mml-node"] === "mo") {
      const kids = (node.c || []).filter((c) => c.t !== undefined);
      const useCodes = kids.filter((c) => c.t === "use").map((c) => parseInt(c.a["data-c"] || "0", 16));
      // Mehrere Zeichen sind nur dann eine zusammengesetzte Form, wenn Stücke dabei sind (sonst etwa \lim, \max)
      if (kids.some((c) => c.t === "svg") || useCodes.length > 1 && useCodes.some(isPiece)) {
        // Zusammengesetzt (große Klammer, langer Pfeil, Klammer über/unter einer Formel)
        const b = box0();
        const codes = [];
        for (const c of kids) {
          const code = partBox(c, mm, b);
          if (code !== null) codes.push(code);
        }
        const base = assemblyBase(codes);
        if (b[0] <= b[2] && base) items.push({ kind: "delim", code: base, box: upBox(b), parts: codes });
        return;
      }
    }
    if (node.t === "use") {
      const [, variant, hex] = String(node.a["xlink:href"] || "").match(/-([A-Z0-9]+)-([0-9A-F]+)$/) || [];
      const code = parseInt(node.a["data-c"] || hex || "0", 16);
      const [h, d, w] = metrics(variant, code);
      items.push({ kind: "glyph", variant: variant || "N", code, m: mm, h, d, w });
      return;
    }
    if (node.t === "rect") {
      const x = Number(node.a.x || 0), y = Number(node.a.y || 0), w = Number(node.a.width || 0), h = Number(node.a.height || 0);
      const b = box0();
      for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) grow(b, ...apply(m, px, py));
      items.push({ kind: "rule", box: upBox(b) });
      return;
    }
    if (node.t === "text") {
      const text = (node.c || []).map((c) => c.v || "").join("");
      const size = parseFloat(node.a["font-size"] || "1000") / 1000;
      items.push({ kind: "text", text, m: mm, size, variant: node.a["data-variant"] || "normal" });
      return;
    }
    if (node.t === "svg") {
      // Ein Ausschnitt (gestrecktes Stück) außerhalb eines Operators: als Rahmen nehmen
      const b = box0();
      const code = partBox(node, m, b);
      if (b[0] <= b[2] && code) items.push({ kind: "delim", code: PIECES[code] || code, box: upBox(b), parts: [code] });
      return;
    }
    for (const c of node.c || []) walk(c, mm);
  };
  for (const c of svg.c || []) walk(c, [1, 0, 0, 1, 0, 0]);
  // viewBox: x0, y0 (oben, nach unten gezählt), Breite, Höhe; die Formel steht mit y nach oben (scale(1,-1))
  return { items, width: vb[2] / 1000, height: -vb[1] / 1000, depth: (vb[3] + vb[1]) / 1000, x0: vb[0] / 1000 };
}

/// Linienzüge einer Formel in em (y nach oben): aus layoutMath
export function mathPaths(layout) {
  const out = [];
  let unknown = 0;
  const missing = [];
  const place = (shape, m, kind, h, d, w) => {
    if (!shape) return false;
    const b = pathsBox(shape.paths);
    if (!b) return true;
    const s = scaleOf(m) / 1000; // 1 em in diesem Teil der Formel
    let dx, dy;
    if (kind === "letter") {
      // Grundlinie wie gesetzt, waagrecht in die Mitte der Breite
      dx = (w - (b[0] + b[2])) / 2;
      dy = 0;
    } else {
      dx = (w - (b[0] + b[2])) / 2;
      dy = (h - d - (b[1] + b[3])) / 2;
    }
    for (const p of shape.paths) {
      out.push(p.map(([x, y]) => {
        return upPt(apply(m, (x + dx) * 1000, (y + dy) * 1000));
      }));
    }
    return s > 0;
  };
  for (const it of layout.items) {
    if (it.kind === "glyph") {
      const sized = ["SO", "LO", "S3", "S4"].includes(it.variant);
      const g = mathGlyph(it.variant, it.code);
      if (!g) {
        if (!INVISIBLE.has(it.code)) {
          unknown++;
          missing.push(it.code);
        }
        continue;
      }
      if (sized || isStretchy(it.code) && it.h + it.d > 1.2) {
        // Große Form: in ihren Rahmen gestreckt
        const b = box0();
        for (const [x, y] of [[0, -it.d], [it.w, -it.d], [0, it.h], [it.w, it.h]]) grow(b, ...apply(it.m, x * 1000, y * 1000));
        out.push(...fitShape(it.code, g.shape, upBox(b)));
      } else {
        place(g.shape, it.m, g.kind, it.h, it.d, it.w);
      }
    } else if (it.kind === "delim") {
      const g = mathGlyph("N", it.code);
      out.push(...fitShape(it.code, g?.shape || null, it.box));
    } else if (it.kind === "rule") {
      const [x0, y0, x1, y1] = it.box;
      if (x1 - x0 >= y1 - y0) out.push(line(x0, (y0 + y1) / 2, x1, (y0 + y1) / 2));
      else out.push(line((x0 + x1) / 2, y0, (x0 + x1) / 2, y1));
    } else if (it.kind === "text") {
      // Zeichen, die die Schrift von MathJax nicht hat (etwa ü in \text{}): gerade gesetzt, Umlaute zerlegt
      let x = 0;
      for (const ch of it.text) {
        const shape = plainChar(ch, "rm");
        if (shape) {
          const mm = mul(it.m, [it.size, 0, 0, -it.size, x * 1000, 0]);
          for (const p of shape.paths) out.push(p.map(([px, py]) => upPt(apply(mm, px * 1000, py * 1000))));
          x += shape.adv;
        } else {
          x += 0.5;
          unknown++;
          missing.push(ch.codePointAt(0));
        }
      }
    }
  }
  return { paths: out, unknown, missing };
}

/// Zeichen ohne Tinte (Leerzeichen, unsichtbare Operatoren wie die Funktionsanwendung nach \sin)
const INVISIBLE = new Set([0x20, 0xA0, 0x2061, 0x2062, 0x2063, 0x2064, 0x200B, 0x200C, 0x200D, 0x2060, 0x2009, 0x200A,
  0x2002, 0x2003, 0x2005, 0x2006]);
const STRETCHY = new Set([0x28, 0x29, 0x5B, 0x5D, 0x7B, 0x7D, 0x7C, 0x2016, 0x2225, 0x2223, 0x27E8, 0x27E9, 0x2329, 0x232A,
  0x230A, 0x230B, 0x2308, 0x2309, 0x221A, 0x2F, 0x5C, 0x2191, 0x2193, 0x21D1, 0x21D3, 0x2195]);
const isStretchy = (code) => STRETCHY.has(code);

/// Eine Form in einen Rahmen [x0, y0, x1, y1] (em, y nach oben) strecken. Klammern werden für ihre Höhe neu gebaut,
/// damit sie nicht dicker wirken; waagrechte Formen (Pfeile, Klammern über einer Formel) für ihre Breite
function fitShape(code, shape, box) {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0, h = y1 - y0;
  const at = (s) => s.paths.map((p) => p.map(([x, y]) => [x + x0, y]));
  switch (code) {
    case 0x28: return at(paren(w, y0, y1, false));
    case 0x29: return at(paren(w, y0, y1, true));
    case 0x5B: return at(bracket(w, y0, y1, false));
    case 0x5D: return at(bracket(w, y0, y1, true));
    case 0x7B: return at(brace(w, y0, y1, false));
    case 0x7D: return at(brace(w, y0, y1, true));
    case 0x27E8: case 0x2329: return at(angle(w, y0, y1, false));
    case 0x27E9: case 0x232A: return at(angle(w, y0, y1, true));
    case 0x230A: return at(floorBr(w, y0, y1, false, false));
    case 0x230B: return at(floorBr(w, y0, y1, true, false));
    case 0x2308: return at(floorBr(w, y0, y1, false, true));
    case 0x2309: return at(floorBr(w, y0, y1, true, true));
    case 0x7C: case 0x2223: case 0x23D0: return [line(x0 + w / 2, y0, x0 + w / 2, y1)];
    case 0x2016: case 0x2225: return [line(x0 + w * 0.35, y0, x0 + w * 0.35, y1), line(x0 + w * 0.65, y0, x0 + w * 0.65, y1)];
    case 0x221A: return at(surd(w, y0, y1));
    case 0x2F: return [line(x1 - w * 0.15, y1, x0 + w * 0.15, y0)];
    case 0x5C: return [line(x0 + w * 0.15, y1, x1 - w * 0.15, y0)];
    default: break;
  }
  if (HORIZONTAL.has(code)) return horizontal(code, box);
  if (!shape) return [];
  // Sonst die Form selbst (große Operatoren): ihre Tinte auf den Rahmen, mit etwas Rand
  const b = pathsBox(shape.paths);
  if (!b) return [];
  const pad = Math.min(w, h) * 0.06;
  const sx = (w - 2 * pad) / Math.max(b[2] - b[0], 1e-6), sy = (h - 2 * pad) / Math.max(b[3] - b[1], 1e-6);
  return shape.paths.map((p) => p.map(([x, y]) => [x0 + pad + (x - b[0]) * sx, y0 + pad + (y - b[1]) * sy]));
}

/// Waagrecht gestreckte Formen: Pfeile, Überstriche, geschweifte Klammern über/unter einer Formel, breite Akzente
function horizontal(code, [x0, y0, x1, y1]) {
  const w = x1 - x0, h = y1 - y0, ym = (y0 + y1) / 2;
  const head = Math.min(0.2, h * 0.5 + 0.08);
  switch (code) {
    case 0x2192: case 0x27F6: case 0x21C0:
      return [line(x0, ym, x1, ym), [[x1 - head, ym + head * 0.8], [x1, ym], [x1 - head, ym - head * 0.8]]];
    case 0x2190: case 0x27F5: case 0x21BC:
      return [line(x0, ym, x1, ym), [[x0 + head, ym + head * 0.8], [x0, ym], [x0 + head, ym - head * 0.8]]];
    case 0x2194: case 0x27F7:
      return [line(x0, ym, x1, ym), [[x1 - head, ym + head * 0.8], [x1, ym], [x1 - head, ym - head * 0.8]],
        [[x0 + head, ym + head * 0.8], [x0, ym], [x0 + head, ym - head * 0.8]]];
    case 0x21D2: return [line(x0, ym + 0.085, x1 - 0.1, ym + 0.085), line(x0, ym - 0.085, x1 - 0.1, ym - 0.085), dblArrowHead(x1, ym, 1)];
    case 0x21D0: return [line(x0 + 0.1, ym + 0.085, x1, ym + 0.085), line(x0 + 0.1, ym - 0.085, x1, ym - 0.085), dblArrowHead(x0, ym, -1)];
    case 0x21D4: return [line(x0 + 0.1, ym + 0.085, x1 - 0.1, ym + 0.085), line(x0 + 0.1, ym - 0.085, x1 - 0.1, ym - 0.085),
      dblArrowHead(x1, ym, 1), dblArrowHead(x0, ym, -1)];
    case 0x21A6: return [line(x0, ym, x1, ym), [[x1 - head, ym + head * 0.8], [x1, ym], [x1 - head, ym - head * 0.8]],
      line(x0, ym - head * 0.8, x0, ym + head * 0.8)];
    case 0x23DE: case 0x23E0: { // Klammer über einer Formel: Spitze nach oben
      const r = Math.min(0.12, w / 8), yb = y0 + h * 0.15, yt = y1 - h * 0.1, xm = (x0 + x1) / 2, yc = (yb + yt) / 2;
      return [smooth([[x0, yb], [x0 + r, yc], [xm - r, yc], [xm, yt], [xm + r, yc], [x1 - r, yc], [x1, yb]])];
    }
    case 0x23DF: case 0x23E1: { // darunter: Spitze nach unten
      const r = Math.min(0.12, w / 8), yt = y1 - h * 0.15, yb = y0 + h * 0.1, xm = (x0 + x1) / 2, yc = (yb + yt) / 2;
      return [smooth([[x0, yt], [x0 + r, yc], [xm - r, yc], [xm, yb], [xm + r, yc], [x1 - r, yc], [x1, yt]])];
    }
    case 0x23DC: { // Bogen über einer Formel ⏜
      const yb = y0 + h * 0.15, yt = y1 - h * 0.1;
      return [arc((x0 + x1) / 2, yb, w / 2, yt - yb, 0, Math.PI, 16).reverse()];
    }
    case 0x23DD: { // darunter ⏝
      const yt = y1 - h * 0.15, yb = y0 + h * 0.1;
      return [arc((x0 + x1) / 2, yt, w / 2, yt - yb, Math.PI, 2 * Math.PI, 16)];
    }
    case 0x2C6: case 0x5E: case 0x302:
      return [[[x0, y0 + h * 0.15], [(x0 + x1) / 2, y1 - h * 0.1], [x1, y0 + h * 0.15]]];
    case 0x2DC: case 0x7E: case 0x303:
      return [tilde(x0, x1, ym, Math.min(0.06, h * 0.35))];
    default:
      return [line(x0, ym, x1, ym)];
  }
}

// ---------- Zeichen im Text ----------

/// Ein Zeichen, das in keiner Handschrift steht (Griechisch, Mathe-Zeichen, Akzente): als Form in em
function plainChar(ch, style = "rm") {
  const code = ch.codePointAt(0);
  const lat = latinOf(code, style);
  if (lat) return latinShape(lat.ch, lat.style);
  const g = mathGlyph("N", code);
  if (g) return g.shape;
  // Buchstabe mit Akzent: zerlegen (ü → u + ¨)
  const nfd = ch.normalize("NFD");
  if (nfd.length > 1) {
    const base = plainChar(nfd[0], style);
    if (!base) return null;
    const b = pathsBox(base.paths) || [0, 0, base.adv, 0.45];
    const lift = b[3] > 0.55 ? 0.2 : 0;
    const marks = [...nfd.slice(1)].map((c) => SYMBOLS[c.codePointAt(0)]?.()).filter(Boolean);
    return {
      adv: base.adv,
      paths: [...base.paths, ...marks.flatMap((m) => xform(m.paths, { dx: (base.adv - m.adv) / 2, dy: lift - 0.08 }))],
    };
  }
  return null;
}

/// Ein Zeichen in der Handschrift: Glyphe der Schrift, sonst eine gesetzte Form in Höhe der Handschrift
/// Zeichen, die den Handschriften fehlen, aus ihren eigenen Zeichen (Anführungszeichen, Auslassung, Aufzählungspunkt)
const HAND_SUBST = { "‘": "'", "’": "'", "‚": ",", "„": ",,", "‹": "<", "›": ">", "…": "...", "•": "·", "‐": "-",
  "‑": "-", "−": "-", "\u00A0": " ", "\u2009": " ", "\u202F": " " };
function textGlyph(font, ch, mode = "hand") {
  if (mode === "hand") {
    const g = font.get(ch);
    if (g) return g;
    const sub = HAND_SUBST[ch];
    if (sub && [...sub].every((c) => font.get(c))) {
      if (sub.length === 1) return font.get(sub);
      // mehrere Zeichen zu einem (… aus drei Punkten, „ aus zwei Kommas)
      let x = 0;
      const paths = [];
      for (const c of sub) {
        const gg = font.get(c);
        paths.push(...xform(gg.paths, { dx: x }));
        x += gg.adv * (c === "," || c === "." ? 0.75 : 1);
      }
      return { adv: x, paths };
    }
    // Akzente: Grundbuchstabe der Handschrift mit gesetztem Akzent
    const nfd = ch.normalize("NFD");
    if (nfd.length > 1 && font.get(nfd[0])) {
      const base = font.get(nfd[0]);
      const b = pathsBox(base.paths) || [0, 0, base.adv, font.cap * 0.65];
      const marks = [...nfd.slice(1)].map((c) => SYMBOLS[c.codePointAt(0)]?.()).filter(Boolean);
      const k = font.cap / 0.683;
      return {
        adv: base.adv,
        paths: [...base.paths, ...marks.flatMap((m) => xform(m.paths, { sx: k, sy: k, dx: (base.adv - m.adv * k) / 2,
          dy: b[3] + 0.06 * k - 0.56 * k }))],
      };
    }
  }
  // Gesetzt (Code, Zeichen ohne Handschrift): in der Höhe der Handschrift
  const k = font.cap / 0.683;
  const s = mode === "code" ? (/[A-Za-z0-9]/.test(ch) ? Hs("futural", ch) : plainChar(ch, "rm")) : plainChar(ch, "rm");
  if (!s) return null;
  return { adv: s.adv * k, paths: xform(s.paths, { sx: k, sy: k }) };
}

// ---------- Markdown ----------

/// Blöcke einer Notiz: {type: "p"|"h"|"li"|"quote"|"code"|"math"|"hr"|"table", …}
export function parseBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let para = null;
  const flush = () => {
    if (para) blocks.push(para);
    para = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const ln = raw.trimEnd();
    const t = ln.trim();
    if (!t) { flush(); continue; }
    if (/^(```|~~~)/.test(t)) {
      flush();
      const fence = t.slice(0, 3);
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i]);
      blocks.push({ type: "code", lines: body });
      continue;
    }
    if (/^\$\$/.test(t) || /^\\\[/.test(t)) {
      flush();
      const close = t.startsWith("$$") ? "$$" : "\\]";
      let body = t.slice(2);
      let rest = "";
      const end = body.indexOf(close);
      if (end >= 0) {
        rest = body.slice(end + 2).trim();
        body = body.slice(0, end);
      } else {
        for (i++; i < lines.length; i++) {
          const k = lines[i].indexOf(close);
          if (k >= 0) {
            body += "\n" + lines[i].slice(0, k);
            rest = lines[i].slice(k + 2).trim();
            break;
          }
          body += "\n" + lines[i];
        }
      }
      blocks.push({ type: "math", tex: body.trim() });
      if (rest) para = { type: "p", text: rest };
      continue;
    }
    if (/^#{1,6}\s/.test(t)) {
      flush();
      const level = t.match(/^#+/)[0].length;
      blocks.push({ type: "h", level, text: t.replace(/^#+\s*/, "").replace(/\s*#+$/, "") });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t.replace(/\s/g, ""))) { flush(); blocks.push({ type: "hr" }); continue; }
    const li = ln.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      const indent = Math.min(3, Math.floor(li[1].replace(/\t/g, "    ").length / 2));
      para = { type: "li", indent, marker: /\d/.test(li[2]) ? li[2] : "•", text: li[3] };
      continue;
    }
    if (/^>/.test(t)) {
      const q = t.replace(/^>\s?/, "");
      if (para && para.type === "quote") para.text += " " + q;
      else { flush(); para = { type: "quote", text: q }; }
      continue;
    }
    if (/^\|.*\|$/.test(t)) {
      flush();
      const rows = [];
      for (; i < lines.length && /^\|.*\|$/.test(lines[i].trim()); i++) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
      }
      i--;
      blocks.push({ type: "table", rows });
      continue;
    }
    if (para && (para.type === "p" || para.type === "li" || para.type === "quote")) para.text += " " + t;
    else { flush(); para = { type: "p", text: t }; }
  }
  flush();
  return blocks;
}

/// Inline: [{t: "text", s, b (fett), i (kursiv), code}, {t: "math", tex}, {t: "br"}]
export function parseInline(s) {
  const out = [];
  let b = false, it = false, buf = "";
  const push = (extra = {}) => {
    if (buf) out.push({ t: "text", s: buf, b, i: it, ...extra });
    buf = "";
  };
  for (let k = 0; k < s.length;) {
    const rest = s.slice(k);
    let m;
    if (rest.startsWith("\\$")) { buf += "$"; k += 2; continue; }
    if ((m = rest.match(/^\$\$([\s\S]+?)\$\$/)) || (m = rest.match(/^\\\[([\s\S]+?)\\\]/))) {
      push(); out.push({ t: "math", tex: m[1].trim(), display: true }); k += m[0].length; continue;
    }
    if ((m = rest.match(/^\$(?!\s)((?:\\\$|[^$])+?)\$(?!\d)/)) || (m = rest.match(/^\\\(([\s\S]+?)\\\)/))) {
      push(); out.push({ t: "math", tex: m[1].trim() }); k += m[0].length; continue;
    }
    if ((m = rest.match(/^`([^`]+)`/))) { push(); out.push({ t: "text", s: m[1], b, i: it, code: true }); k += m[0].length; continue; }
    if ((m = rest.match(/^\[([^\]]+)\]\(([^)]*)\)/))) { buf += m[1]; k += m[0].length; continue; }
    if ((m = rest.match(/^<br\s*\/?>/i))) { push(); out.push({ t: "br" }); k += m[0].length; continue; }
    if ((m = rest.match(/^<\/?[a-z][^>]*>/i))) { k += m[0].length; continue; }
    if (rest.startsWith("**") || rest.startsWith("__")) { push(); b = !b; k += 2; continue; }
    if ((rest[0] === "*" || (rest[0] === "_" && !/\w/.test(s[k - 1] || ""))) && rest.length > 1 && rest[1] !== " ") {
      push(); it = !it; k += 1; continue;
    }
    if (rest[0] === "*" && it) { push(); it = false; k += 1; continue; }
    if (rest[0] === "_" && it && !/\w/.test(rest[1] || "")) { push(); it = false; k += 1; continue; }
    buf += s[k];
    k += 1;
  }
  push();
  return out;
}

// ---------- Satz einer Notiz ----------

/// Notiz setzen: Linienzüge in Seitenpunkten relativ zur linken oberen Ecke der Notiz (y nach unten), je mit ihrer
/// Strichstärke (Faktor). opts: {width (Seitenpunkte), em (Seitenpunkte), font, math (loadMath) oder null}.
/// Gibt {strokes: [{pts, bold}], height, width, problems} zurück
export function layoutNote(text, { width, em, font = loadTextFont(), math = null }) {
  const blocks = parseBlocks(text);
  const strokes = [];
  const problems = [];
  const k = (0.683 / font.cap) * em; // Handschrift: Großbuchstaben so hoch wie in den Formeln
  const lineGap = 1.42 * em; // Grundlinie zu Grundlinie
  const ascent = 0.78 * em, descent = 0.3 * em;
  let y = 0; // Oberkante der nächsten Zeile
  let widest = 0;
  const mathCache = new Map();

  const formula = (tex, display, size) => {
    const key = `${display ? "D" : "I"}${size}|${tex}`;
    if (mathCache.has(key)) return mathCache.get(key);
    let res = null;
    if (math) {
      try {
        const lay = layoutMath(math, prepTeX(tex), display);
        const { paths, unknown } = mathPaths(lay);
        if (unknown) problems.push(`${unknown} Zeichen ohne Form in $${tex.slice(0, 40)}$`);
        // em der Formel = size; Seitenpunkte, y nach unten
        res = {
          w: lay.width * size, h: lay.height * size, d: lay.depth * size,
          paths: paths.map((p) => p.map(([x, yy]) => [(x - lay.x0) * size, -yy * size])),
        };
      } catch (e) {
        problems.push(`Formel nicht gesetzt (${String(e.message || e).slice(0, 60)}): ${tex.slice(0, 40)}`);
      }
    } else {
      problems.push("MathJax fehlt: Formel als Text");
    }
    if (!res) {
      // Ohne MathJax oder bei Fehlern: der TeX-Text gerade gesetzt
      const run = textRun(tex, { code: true }, size);
      res = { w: run.w, h: 0.75 * size, d: 0.25 * size, paths: run.paths };
    }
    mathCache.set(key, res);
    return res;
  };

  /// Text in Handschrift (oder gesetzt für Code): {w, paths} ab x = 0 auf der Grundlinie 0 (y nach unten)
  function textRun(s, style, size = em) {
    const kk = (0.683 / font.cap) * size;
    const paths = [];
    let x = 0;
    const slant = style.i ? 0.18 : 0;
    for (const ch of s) {
      if (ch === " ") { x += font.space * kk; continue; }
      const g = textGlyph(font, ch, style.code ? "code" : "hand");
      if (!g) { x += font.space * kk; problems.push(`Zeichen ohne Form: ${ch}`); continue; }
      for (const p of g.paths) paths.push(p.map(([gx, gy]) => [x + (gx + gy * slant) * kk, -gy * kk]));
      x += g.adv * kk;
    }
    return { w: x, paths };
  }

  /// Ein Absatz: Wörter und Formeln umbrechen, Zeile für Zeile setzen. indent: linker Einzug, hang: erste Zeile
  /// beginnt mit dieser Marke (Aufzählung)
  function paragraph(inl, { indent = 0, size = em, bold = false, marker = null, center = false }) {
    const avail = Math.max(width - indent, 4 * size);
    const kk = (0.683 / font.cap) * size;
    const space = font.space * kk;
    // Stücke: Wort (mit oder ohne Leerzeichen davor) oder Formel
    const pieces = [];
    for (const r of inl) {
      if (r.t === "br") { pieces.push({ br: true }); continue; }
      if (r.t === "math") {
        if (r.display) { pieces.push({ br: true }); }
        const f = formula(r.tex, Boolean(r.display), size);
        pieces.push({ ...f, sp: true, bold: bold || r.b, center: r.display });
        if (r.display) pieces.push({ br: true });
        continue;
      }
      const words = r.s.split(/(\s+)/);
      let sp = /^\s/.test(r.s);
      for (const w of words) {
        if (!w) continue;
        if (/^\s+$/.test(w)) { sp = true; continue; }
        const run = textRun(w, r, size);
        pieces.push({ w: run.w, h: ascent * size / em, d: descent * size / em, paths: run.paths, sp, bold: bold || r.b });
        sp = false;
      }
    }
    // Zeilen
    const lines = [];
    let cur = [], cw = 0;
    for (const p of pieces) {
      if (p.br) {
        if (cur.length) lines.push(cur);
        cur = []; cw = 0;
        continue;
      }
      const gap = cur.length && p.sp ? space : cur.length && !p.sp ? 0 : 0;
      if (cur.length && cw + gap + p.w > avail) {
        lines.push(cur);
        cur = []; cw = 0;
      }
      cur.push({ ...p, gapBefore: cur.length ? (p.sp ? space : 0) : 0 });
      cw += (cur.length > 1 ? cur[cur.length - 1].gapBefore : 0) + p.w;
    }
    if (cur.length) lines.push(cur);
    lines.forEach((ln, li) => {
      const asc = Math.max(ascent * size / em, ...ln.map((p) => p.h));
      const desc = Math.max(descent * size / em, ...ln.map((p) => p.d));
      const lw = ln.reduce((a, p) => a + p.gapBefore + p.w, 0);
      // Grundlinie: mindestens lineGap unter der vorigen
      const base = y + Math.max(asc, lineGap * size / em - descent * size / em);
      let scale = 1;
      if (lw > avail && ln.length === 1) scale = Math.max(0.6, avail / lw); // eine zu breite Formel verkleinern
      let x = indent + (center || ln.every((p) => p.center) ? Math.max(0, (avail - lw * scale) / 2) : 0);
      if (marker && li === 0) {
        const m = textRun(marker, {}, size);
        for (const p of m.paths) strokes.push({ pts: p.map(([px, py]) => [indent - m.w - 0.5 * size + px, base + py]), bold });
      }
      for (const p of ln) {
        x += p.gapBefore * scale;
        for (const path of p.paths) strokes.push({ pts: path.map(([px, py]) => [x + px * scale, base + py * scale]), bold: p.bold });
        x += p.w * scale;
      }
      widest = Math.max(widest, x);
      y = base + desc * scale;
    });
  }

  blocks.forEach((b, bi) => {
    if (bi > 0) y += (b.type === "li" && blocks[bi - 1].type === "li" ? 0.12 : 0.45) * em;
    if (b.type === "p") paragraph(parseInline(b.text), {});
    else if (b.type === "h") paragraph(parseInline(b.text), { size: em * (b.level <= 2 ? 1.18 : 1.06), bold: true });
    else if (b.type === "li") {
      const ind = (1.3 + b.indent * 1.2) * em;
      paragraph(parseInline(b.text), { indent: ind, marker: b.marker === "•" ? "–" : b.marker });
    } else if (b.type === "quote") {
      const top = y;
      paragraph(parseInline(b.text), { indent: 1.0 * em });
      strokes.push({ pts: [[0.3 * em, top + 0.2 * em], [0.3 * em, y]], bold: false });
    } else if (b.type === "math") {
      paragraph([{ t: "math", tex: b.tex, display: true }], { center: true });
    } else if (b.type === "code") {
      for (const l of b.lines) paragraph([{ t: "text", s: l.replace(/\t/g, "  ") || " ", code: true }], { size: em * 0.92 });
    } else if (b.type === "hr") {
      y += 0.5 * em;
      strokes.push({ pts: [[0, y], [Math.min(width, 12 * em), y]], bold: false });
      y += 0.5 * em;
    } else if (b.type === "table") {
      // Einfach: jede Zeile als Text, Zellen mit Abstand (schmale Tabellen), sonst mit „ | “
      for (const row of b.rows) paragraph(parseInline(row.join("   |   ")), {});
    }
  });
  return { strokes, height: y, width: widest, problems };
}

/// Kleinigkeiten, die MathJax anders will als KaTeX (die App setzte Notizen bisher mit KaTeX)
function prepTeX(tex) {
  return String(tex)
    .replace(/\\(?:dfrac)\b/g, "\\frac")
    .replace(/\\text\{([^{}]*)\}/g, (m, t) => `\\text{${t.normalize("NFC")}}`)
    .replace(/\\R\b/g, "\\mathbb{R}").replace(/\\N\b/g, "\\mathbb{N}").replace(/\\Z\b/g, "\\mathbb{Z}");
}

// ---------- Striche ----------

/// Die sechs Farben der Leiste (Palette.swift, seit 6.12. die einzigen Farben der App) in sRGB, wie COLORS in viewer.html
/// und wie StrokeCodec sie in die Striche schreibt. Claude schreibt blau (Vorgabe); lila gibt es nicht mehr (→ blau)
export const INK_COLORS = {
  black: [0.1, 0.1, 0.11], gray: [0.66, 0.66, 0.68], blue: [0.021, 0.275, 0.56], red: [0.46, 0.008, 0],
  green: [0.012, 0.398, 0.322], orange: [0.96, 0.607, 0.145],
};
export function inkColor(name) {
  const key = { lila: "blue", purple: "blue", grau: "gray", grey: "gray", schwarz: "black", rot: "red", blau: "blue",
    "grün": "green", gruen: "green" }[name] || name;
  return [...(INK_COLORS[key] || INK_COLORS.blue), 1];
}

/// Schriftgröße (em) einer Notiz in Seitenpunkten, wie die gesetzten Notizen der App (NoteTypesetter.fontSize)
export const NOTE_EM = { small: 10, normal: 13, large: 16 };

/// Linienzüge (Seitenpunkte) → Striche im Format des Browsers. pen: gezeichnete Breite
export function toWires(polylines, { color = inkColor("blue"), pen = 0.9, ink = "com.apple.ink.pen", t0 = 0 } = {}) {
  const wires = [];
  let t = t0;
  for (const pl of polylines) {
    const w = pl.bold ? pen * 1.7 : pen;
    const pts = [];
    for (const [x, y] of pl.pts) {
      const q = [r2(x), r2(y), r2(t), r2(w), r2(w), 1, 1, 0, 1.571];
      t += 0.01;
      if (pts.length && pts[pts.length - 1][0] === q[0] && pts[pts.length - 1][1] === q[1]) continue;
      pts.push(q);
    }
    if (pts.length === 1) pts.push([r2(pts[0][0] + 0.2), pts[0][1], r2(t), r2(w), r2(w), 1, 1, 0, 1.571]);
    if (!pts.length) continue;
    wires.push({ c: color, ink, p: pts });
    t += 0.04;
  }
  return wires;
}

/// Ein Kasten um eine Stelle, wie mit der Hand gezogen: ein Strich rundherum, an den Ecken gerundet, mit etwas
/// Überlappung am Ende. b: [x0, y0, x1, y1] in Seitenpunkten
export function boxPolyline([x0, y0, x1, y1], seed = 1) {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296 - 0.5;
  };
  const r = Math.min(6, (x1 - x0) / 4, (y1 - y0) / 4);
  const corners = [[x1, y0, -Math.PI / 2, 0], [x1, y1, 0, Math.PI / 2], [x0, y1, Math.PI / 2, Math.PI], [x0, y0, Math.PI, 1.5 * Math.PI]];
  const pts = [];
  for (const [cx, cy, a0, a1] of corners) {
    const ox = cx === x1 ? cx - r : cx + r, oy = cy === y1 ? cy - r : cy + r;
    for (let i = 0; i <= 4; i++) {
      const a = a0 + ((a1 - a0) * i) / 4;
      pts.push([ox + r * Math.cos(a) + rand() * 0.6, oy + r * Math.sin(a) + rand() * 0.6]);
    }
  }
  // Anfang oben links nach rechts, rundherum, ein Stück über den Anfang hinaus
  const start = [[x0 + r, y0 + rand() * 0.6]];
  return [...start, ...pts, [x0 + r + Math.min(10, (x1 - x0) * 0.25), y0 + 0.8 + rand() * 0.6]];
}

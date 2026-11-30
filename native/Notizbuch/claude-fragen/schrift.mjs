// BetterNotes – Text als Stiftstriche in einer einstrichigen Schreibschrift (für die Listen: Einträge, die nicht er selbst
// geschrieben hat, sollen wie Tinte aussehen und sich radieren und verschieben lassen wie seine eigene).
//
// Die Schrift ist eine SVG-Schrift aus Linienzügen (schrift/EMSFelix.svg, SIL Open Font License, siehe
// schrift/LIZENZ.txt): je Buchstabe ein paar Linien, keine Flächen. Daraus werden Striche im Format der App aus dem
// Browser (je Punkt neun Werte: x, y, Zeit, Breite, Höhe, Deckkraft, Druck, Azimut, Neigung; siehe StrokeCodec.swift),
// in Seitenpunkten wie alle Striche am Server.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FONT_FILE = path.join(HERE, "schrift", "EMSFelix.svg");

const ENTITY = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">" };
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&(amp|apos|quot|lt|gt);/g, (_, n) => ENTITY[n]);

/// Pfad einer Glyphe (M, L, C, Z; absolute Koordinaten, y nach oben) als Linienzüge
export function parsePath(d) {
  const toks = String(d || "").match(/[MLCZ]|-?[\d.]+(?:e-?\d+)?/gi) || [];
  const out = [];
  let cur = null, i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0;
  const num = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/^[MLCZ]$/i.test(toks[i])) cmd = toks[i++].toUpperCase();
    if (cmd === "M") {
      x = num(); y = num(); sx = x; sy = y;
      cur = [[x, y]];
      out.push(cur);
      cmd = "L";
    } else if (cmd === "L" && cur) {
      x = num(); y = num();
      cur.push([x, y]);
    } else if (cmd === "C" && cur) {
      const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num();
      for (let k = 1; k <= 8; k++) {
        const t = k / 8, u = 1 - t;
        cur.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
      }
      x = x3; y = y3;
    } else if (cmd === "Z" && cur) {
      cur.push([sx, sy]);
      cmd = null;
    } else {
      i++;
    }
  }
  return out.filter((p) => p.length > 1 && p.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b)));
}

let cached = null;
/// Die Schrift: { glyphs: Map(Zeichen → {adv, paths}), def (Vorschub ohne Angabe), xHeight, ascent } in Schrift-Einheiten
export function loadFont(file = FONT_FILE) {
  if (cached && cached.file === file) return cached.font;
  const svg = fs.readFileSync(file, "utf8");
  const def = Number(svg.match(/<font\b[^>]*horiz-adv-x="([\d.]+)"/)?.[1] || 400);
  const xHeight = Number(svg.match(/x-height="([\d.]+)"/)?.[1] || 300);
  const ascent = Number(svg.match(/ascent="([\d.]+)"/)?.[1] || 800);
  const glyphs = new Map();
  for (const m of svg.matchAll(/<glyph\s([^>]*?)\/?>/g)) {
    const a = m[1];
    const u = a.match(/unicode="([^"]*)"/);
    if (!u) continue;
    const adv = Number(a.match(/horiz-adv-x="([\d.-]+)"/)?.[1] ?? def);
    glyphs.set(decode(u[1]), { adv, paths: parsePath(a.match(/\sd="([^"]*)"/)?.[1]) });
  }
  const font = { glyphs, def, xHeight, ascent };
  cached = { file, font };
  return font;
}

/// Ersatz für Zeichen, die die Schrift nicht hat
const FALLBACK = { "„": '"', "“": '"', "”": '"', "‚": "'", "‘": "'", "’": "'", "–": "-", "—": "-", "…": "...", "€": "EUR",
  " ": " ", "•": "·", "×": "x" };
function glyphFor(font, ch) {
  return font.glyphs.get(ch) || font.glyphs.get(ch.normalize("NFC")) ||
    (FALLBACK[ch] && FALLBACK[ch].length === 1 ? font.glyphs.get(FALLBACK[ch]) : null) || null;
}
function expand(text) {
  let out = "";
  for (const ch of String(text)) out += FALLBACK[ch] && FALLBACK[ch].length > 1 ? FALLBACK[ch] : ch;
  return out;
}

/// Breite eines Texts in Seitenpunkten bei Schriftgröße `size` (Punkte je Geviert)
export function textWidth(font, text, size) {
  let w = 0;
  for (const ch of expand(text)) w += (glyphFor(font, ch)?.adv ?? font.def) * size / 1000;
  return w;
}

/// Zerlegt Text in Zeilen von höchstens `width` Punkten (an Leerzeichen; ein zu langes Wort bleibt ganz)
export function wrap(font, text, size, width) {
  const words = expand(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidth(font, next, size) > width) {
      lines.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const r2 = (v) => Math.round(v * 100) / 100;

/// Kleiner Zufall je Aufruf (wie ein Mensch: nie zweimal genau gleich), mit Startwert für Tests
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/// Text als Striche: eine Zeile ab (x, baseline), Schriftgröße `size` Punkte. Je Linienzug der Schrift ein Strich.
/// Gibt { strokes: [wire], width, box: [x0, y0, x1, y1] } zurück. `jitter` (0…1): wie stark Lage und Größe der
/// Buchstaben schwanken. `color` [r, g, b, a] (0…1), `pen` die gezeichnete Breite in Punkten
export function lineStrokes(font, text, { x, baseline, size, pen = 1.6, color = [0, 0, 0, 1], ink = "com.apple.ink.pen",
  jitter = 0.5, seed = Date.now(), slant = 0 } = {}) {
  const rand = rng(seed);
  const s = size / 1000;
  const strokes = [];
  let cx = x, t = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let drift = 0;
  for (const ch of expand(text)) {
    const g = glyphFor(font, ch);
    if (!g) {
      cx += font.def * s;
      continue;
    }
    // Je Buchstabe: Grundlinie wandert ein wenig, Größe schwankt um ein paar Prozent
    drift = drift * 0.6 + (rand() - 0.5) * 0.7 * jitter;
    const k = 1 + (rand() - 0.5) * 0.06 * jitter;
    const dx = (rand() - 0.5) * 0.5 * jitter;
    for (const p of g.paths) {
      const pts = [];
      for (const [gx, gy] of p) {
        const px = cx + dx + (gx * k + gy * k * slant) * s, py = baseline + drift - gy * k * s;
        t += 0.012;
        pts.push([r2(px), r2(py), r2(t), pen, pen, 1, 1, 0, 1.571]);
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      // Doppelte Punkte (nach dem Runden) weg: PencilKit mag keine Strecken der Länge null
      const clean = pts.filter((q, i) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
      if (clean.length < 2) clean.push([r2(clean[0][0] + 0.3), clean[0][1], r2(t + 0.01), pen, pen, 1, 1, 0, 1.571]);
      strokes.push({ c: color.map((v) => Math.round(v * 1000) / 1000), ink, p: clean });
      t += 0.05;
    }
    cx += g.adv * k * s;
  }
  if (!strokes.length) return { strokes, width: cx - x, box: null };
  return { strokes, width: cx - x, box: [r2(x0), r2(y0), r2(x1), r2(y1)] };
}

/// Ein Strich, der eine Stelle durchstreicht: leicht gewellt von x0 bis x1 auf Höhe y (wie mit der Hand)
export function strikeStroke({ x0, x1, y, pen = 1.6, color = [0, 0, 0, 1], seed = Date.now() }) {
  const rand = rng(seed);
  const n = Math.max(4, Math.round((x1 - x0) / 12));
  const p = [];
  const tilt = (rand() - 0.5) * 2;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    p.push([r2(x0 + (x1 - x0) * f), r2(y + tilt * (f - 0.5) + (rand() - 0.5) * 0.8), r2(i * 0.02), pen, pen, 1, 1, 0, 1.571]);
  }
  return { c: color.map((v) => Math.round(v * 1000) / 1000), ink: "com.apple.ink.pen", p };
}

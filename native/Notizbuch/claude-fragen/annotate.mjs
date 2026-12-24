// Annotate (Wunsch Mathias 6.12.): Claudes Notizen von „Claude schreiben lassen“ als echte Tinte ins Dokument, in
// kleiner Handschrift, Formeln gesetzt, aber ebenfalls als Striche. Sie kommen wie Striche aus dem Browser in die App
// (POST /api/doc/<id>/sync) und lassen sich dort radieren und mit dem Lasso verschieben wie seine eigenen.
//
// Ablauf im Helfer (helfer.mjs, answer): splitNotes liefert die Notizen (Seite ab 0, Lage als Anteil der Seite). prepare
// rechnet sie hier vorab in Striche um. Klappt das, geht die Antwort mit ink: true an den Server: Sind die Seiten seit
// dem Übernehmen der Frage unverändert, speichert er keine gedruckten Notizen und antwortet ink: true, dann zeichnet
// draw die Striche. Sonst (Seiten geändert, älterer Server) bleiben es gedruckte Notizen wie bisher.
//
// Lage wie in der App (PageLayout.swift): alle Seiten 768 Seitenpunkte breit untereinander, 6 Abstand, die erste
// beginnt bei 6. Notizbuch: A4-Seiten; PDF: Seitenhöhe nach CropBox und Drehung des PDFs (bei voller Breite).

import fs from "node:fs";
import path from "node:path";
import { PDFReader } from "./stapel.mjs";
import { strokeID } from "./latex.mjs";
import {
  boxPolyline, DEFAULT_TEXT_FONT, inkColor, layoutNote, loadMath, loadTextFont, NOTE_EM, TEXT_FONTS, toWires,
} from "./tinte.mjs";

export const PAGE_W = 768;
export const GAP = 6;
export const A4_H = (PAGE_W * 297) / 210;
/// Kennzeichen von Claudes Tinte im JSON jedes Strichs ("by"), Wunsch 9.12. („dass ich dir am Ende sagen kann, bitte
/// lösch deine Kommentare wieder raus“). Die ID hängt nicht daran (strokeID: Tinte und Punkte). Die App behält es für
/// Striche, die sie verschoben wieder hochlädt (ClaudeInk in StrokeCodec.swift), der Browser und latex.mjs (shifted)
/// ohnehin. Entfernen: in der App lang auf den Radierer drücken, oder Claude darum bitten (takeRemoval, removeInk)
export const CLAUDE_BY = "claude";
/// Striche je Anfrage an den Server (wie latex.mjs)
const BATCH = 300;
/// Oben und unten auf einer Notizbuchseite frei, wenn eine Notiz auf der nächsten Seite weitergeht (Anteil der Höhe)
const MARGIN = 0.04;

/// Seitenrahmen aus Seitenhöhen: [{top, h}]
export function frames(heights) {
  let y = GAP;
  return heights.map((h) => {
    const f = { top: y, h };
    y += h + GAP;
    return f;
  });
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/// Seitenhöhen eines PDFs bei voller Breite (wie PageLayout.height: CropBox, mit der MediaBox geschnitten, Drehung)
export function pdfHeights(bytes) {
  const r = new PDFReader(bytes);
  return r.pages().map((pg) => {
    const box4 = (v) => {
      const b = r.resolve(v);
      return Array.isArray(b) && b.length >= 4 ? b.slice(0, 4).map((x) => num(r.resolve(x))) : null;
    };
    const media = box4(pg.MediaBox) || [0, 0, 595.276, 841.89];
    const crop = box4(pg.CropBox) || media;
    const norm = (b) => [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
    const m = norm(media), c = norm(crop);
    // Wie CGPDFPage: die CropBox innerhalb der MediaBox
    let b = [Math.max(m[0], c[0]), Math.max(m[1], c[1]), Math.min(m[2], c[2]), Math.min(m[3], c[3])];
    if (b[2] <= b[0] || b[3] <= b[1]) b = m;
    const rot = ((Math.round(num(r.resolve(pg.Rotate)) / 90) * 90) % 360 + 360) % 360;
    const turned = rot === 90 || rot === 270;
    const w = turned ? b[3] - b[1] : b[2] - b[0], h = turned ? b[2] - b[0] : b[3] - b[1];
    return w > 0 ? (PAGE_W * h) / w : A4_H;
  });
}

/// Strichbreite für eine Schriftgröße (em, Seitenpunkte): im Verhältnis wie beim Werkzeug T und den Listen
export function penFor(em, factor = 1) {
  return Math.round(Math.max(0.8, (em * 1.6) / 26) * factor * 100) / 100;
}

/// Notizen → Striche (Seitenpunkte des Dokuments). notes wie von splitNotes; heights: Höhen der vorhandenen Seiten;
/// grow: Das Dokument darf unten Seiten bekommen (Notizbuch; A4 wie die anderen). Gibt {wires, pages (Seitenzahl, die
/// gebraucht wird), drawn (Notizen), skipped, problems} zurück
export function notesToWires(notes, { heights, grow = false, font = loadTextFont(), math = null, pen = 1, seed = 1 }) {
  const hs = heights.slice();
  const problems = [];
  const wires = [];
  let drawn = 0, skipped = 0;
  // Neue Seiten (nur Notizbuch): eine Notiz beginnt höchstens auf der leeren Seite nach der letzten (wie splitNotes),
  // geht sie unten weiter, kommen Seiten dazu, insgesamt höchstens 20
  const ensure = (page, start = false) => {
    if (page < hs.length) return true;
    if (!grow || (start && page > heights.length) || page > hs.length || hs.length >= heights.length + 20) return false;
    hs.push(A4_H);
    return true;
  };
  notes.forEach((note, ni) => {
    if (!ensure(note.page, true)) {
      skipped++;
      problems.push(`Notiz ${ni + 1}: Seite ${note.page + 1} gibt es nicht`);
      return;
    }
    const color = inkColor(note.color || "blue");
    // em: eigene Größe (Randnotizen in LaTeX-Dokumenten, latexNotes), sonst nach size wie die App
    const em = Number(note.em) > 0 ? Number(note.em) : NOTE_EM[note.size] || NOTE_EM.normal;
    const p = penFor(em, pen);
    const polylines = [];
    let fr = frames(hs)[note.page];
    if (note.box) {
      const [bx0, by0, bx1, by1] = note.box;
      const pts = boxPolyline([bx0 * PAGE_W, fr.top + by0 * fr.h, bx1 * PAGE_W, fr.top + by1 * fr.h], seed + ni);
      polylines.push({ pts, bold: false });
    }
    if (note.text) {
      const width = Math.max(20, Math.round(note.w * PAGE_W));
      const left = Math.min(Math.max(note.x * PAGE_W, 0), PAGE_W - 8);
      let top = fr.top + Math.min(Math.max(note.y, 0), 1) * fr.h;
      const lay = layoutNote(note.text, { width, em, font, math });
      for (const pr of lay.problems) problems.push(`Notiz ${ni + 1}: ${pr}`);
      // Zeilen, die unten über die Seite hinausgehen: im Notizbuch auf der nächsten Seite weiter (oben mit Rand),
      // sonst (PDF) stehen lassen, wie die App die gedruckten Notizen stehen ließ
      const lines = groupLines(lay.strokes);
      let page = note.page, shift = 0;
      for (const ln of lines) {
        const bottom = fr.top + fr.h * (1 - MARGIN / 2);
        if (grow && top + ln.y1 + shift > bottom && ln.y0 + shift > 0 && ensure(page + 1)) {
          page++;
          const next = frames(hs)[page];
          // Die Zeile beginnt oben auf der nächsten Seite
          shift = next.top + next.h * MARGIN - top - ln.y0;
          fr = next;
        }
        for (const s of ln.strokes) polylines.push({ pts: s.pts.map(([x, y]) => [left + x, top + y + shift]), bold: s.bold });
      }
    }
    wires.push(...toWires(polylines, { color, pen: p }).map((w) => ({ ...w, by: CLAUDE_BY })));
    drawn++;
  });
  return { wires, pages: hs.length, drawn, skipped, problems };
}

// ---------- Notiz vom Connector in ein Notizbuch (Wunsch 24.12., Sati in der Claude-App) ----------
//
// Sati spricht mit Mathias in der Claude-App und sieht seine Seiten nicht. Darum sagt sie nur, in welches Dokument (und
// wahlweise auf welche Seite) die Notiz soll, und der Helfer sucht den Platz: unter dem zuletzt Geschriebenen, nie
// darüber. Die Notiz wird Tinte wie bei Annotate (notesToWires, gekennzeichnet als Claudes).

/// Karos der App (PageView.gridStep): Ränder und Abstände der Notizen in Notizbüchern
const NB_GRID = PAGE_W / 30;

/// Wohin eine Notiz in ein Notizbuch kommt. boxes: Rahmen aller Striche (boxesOf, Seitenpunkte des Dokuments);
/// pageCount: Seiten laut Server; page: Seite ab 0 oder null (dann die letzte beschriebene); fresh: oben auf die Seite
/// nach der letzten beschriebenen; height(width) → Höhe der gesetzten Notiz; line: ihr Zeilenabstand. Ergebnis {page, x,
/// y (Oberkante, Seitenpunkte des Dokuments), width, flow (darf auf die folgenden Seiten weiterlaufen: danach ist nichts
/// mehr beschrieben), pages (Seiten, die es schon gibt), below (unter Geschriebenem; sonst oben auf einer leeren Seite)}
/// oder {error} (Text für Claude)
export function placeInNotebook({ boxes, pageCount = 1, page = null, fresh = false, height, line = 18 }) {
  const top = (i) => GAP + i * (A4_H + GAP);
  // Unten so viel frei wie in notesToWires, wenn eine Notiz auf der nächsten Seite weitergeht
  const limit = (i) => top(i) + A4_H * (1 - MARGIN / 2);
  const at = (y) => Math.max(0, Math.floor((y - GAP / 2) / (A4_H + GAP)));
  const bottom = new Map(), left = new Map();
  for (const b of boxes || []) {
    if (![b?.x0, b?.y0, b?.x1, b?.y1].every(Number.isFinite)) continue;
    // Ein Strich über eine Seitengrenze zählt auf beiden Seiten
    for (let i = at(b.y0), z = Math.min(at(b.y1), at(b.y0) + 50); i <= z; i++) {
      if (b.y1 < top(i)) continue;
      bottom.set(i, Math.max(bottom.get(i) ?? -Infinity, Math.min(b.y1, top(i) + A4_H)));
      left.set(i, Math.min(left.get(i) ?? Infinity, b.x0));
    }
  }
  const last = bottom.size ? Math.max(...bottom.keys()) : -1;
  const total = Math.max(1, Math.floor(Number(pageCount)) || 1, last + 1);
  let p;
  if (fresh) p = last + 1;
  else if (page === null || page === undefined) p = Math.max(last, 0);
  else {
    if (!Number.isInteger(page) || page < 0) return { error: "seite: eine ganze Zahl ab 1" };
    if (page > total) {
      return { error: `Das Dokument hat ${total} Seite${total === 1 ? "" : "n"}: seite höchstens ${total + 1} (die leere danach).` };
    }
    p = page;
  }
  // Nach dieser Seite ist nichts mehr beschrieben: Die Notiz darf auf der nächsten weitergehen (dort steht nichts)
  const flow = p >= last;
  const place = (i) => {
    const used = bottom.has(i);
    // Links bündig mit seiner Schrift auf der Seite (höchstens drei Karos eingerückt), auf einer leeren zwei Karos
    const x = used ? Math.min(Math.max(left.get(i), NB_GRID), 3 * NB_GRID) : 2 * NB_GRID;
    const y = used ? bottom.get(i) + 0.6 * NB_GRID : top(i) + 2 * NB_GRID;
    return { x, y, width: PAGE_W - x - NB_GRID, below: used };
  };
  let spot = place(p);
  const h = height(spot.width);
  const room = limit(p) - spot.y;
  if (h > room) {
    if (!flow) {
      const free = Math.max(0, Math.floor(room / line)), need = Math.max(1, Math.ceil(h / line));
      const lines = (n) => `${n} Zeile${n === 1 ? "" : "n"}`;
      return { error: `Auf Seite ${p + 1} ist unter dem Geschriebenen ${free ? `nur noch Platz für etwa ${lines(free)}` : "kein Platz mehr"}, ` +
        `die Notiz braucht etwa ${lines(need)}, und danach kommen beschriebene Seiten. Kürzer fassen, ans Ende des Dokuments ` +
        "(ohne seite) oder auf eine neue Seite (neue_seite)." };
    }
    // Unten nur ein Rest frei: gleich oben auf der nächsten (leeren) Seite beginnen statt mit ein, zwei Zeilen
    if (room < Math.min(h, 3 * line)) {
      p += 1;
      spot = place(p);
    }
  }
  return { page: p, ...spot, flow, pages: total };
}

/// Was Claude über eine geschriebene Notiz erfährt. plan: {title, first, last (Seiten ab 1), below, grow, pages,
/// problems}; n: Zahl der Striche
export function noteReport(plan, n) {
  const span = plan.first === plan.last ? `${plan.first}` : plan.last === plan.first + 1 ? `${plan.first} und ${plan.last}`
    : `${plan.first} bis ${plan.last}`;
  const where = plan.first === plan.last
    ? (plan.below ? `auf Seite ${span}, unter dem Geschriebenen` : `oben auf Seite ${span} (die war leer)`)
    : `auf Seite ${span} (beginnt ${plan.below ? "unter dem Geschriebenen" : "oben"} auf Seite ${plan.first})`;
  const grown = plan.grow ? ` Das Dokument hat jetzt ${plan.pages} Seiten.` : "";
  const hint = plan.problems?.length ? ` Hinweis: ${plan.problems.slice(0, 2).join("; ").replace(/Notiz 1: /g, "")}.` : "";
  return `Steht in „${plan.title}“ ${where}, als Claudes Tinte (${n} Striche).${grown}${hint}`;
}

/// Striche einer Notiz nach Zeilen: zusammenhängende Höhenbereiche (eine Zeile mit Formel ist eine Zeile)
function groupLines(strokes) {
  const items = strokes.map((s) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const [, y] of s.pts) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { s, y0, y1, mid: (y0 + y1) / 2 };
  }).sort((a, b) => a.y0 - b.y0);
  const out = [];
  for (const it of items) {
    const last = out.at(-1);
    // Gehört zur Zeile, wenn die Mitte des Strichs in ihren Bereich fällt (Unterlängen, Akzente, Brüche)
    if (last && it.mid <= last.y1) {
      last.strokes.push(it.s);
      last.y1 = Math.max(last.y1, it.y1);
    } else out.push({ y0: it.y0, y1: it.y1, strokes: [it.s] });
  }
  return out;
}

// ---------- Claudes Tinte entfernen (Wunsch 9.12.) ----------
//
// Bittet er Claude, seine Notizen wieder zu entfernen („lösch deine Kommentare“), schreibt Claude ans Ende der Antwort
// einen Block ```entfernen mit {"alle": true} oder {"seiten": [3, 4]} (Seiten ab 1, wie in der Nachricht an Claude).
// Der Helfer nimmt den Block aus der Antwort (takeRemoval) und entfernt die Striche mit "by":"claude" (removeInk).

/// Seitennummern (ab 1) aus Zahlen oder Text („3“, „3, 4“, „3-5“), sortiert und ohne Doppelte
function pageNumbers(v) {
  const out = new Set();
  for (const x of Array.isArray(v) ? v : [v]) {
    if (typeof x === "number") {
      if (Number.isInteger(x)) out.add(x);
    } else if (typeof x === "string") {
      for (const m of x.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)) {
        const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
        if (b >= a && b - a <= 1000) for (let n = a; n <= b; n++) out.add(n);
        else out.add(a);
      }
    }
  }
  return [...out].filter((n) => n >= 1 && n <= 100000).sort((a, b) => a - b);
}

/// Der Block ```entfernen aus Claudes Antwort: {text (ohne die Blöcke), request: {all, pages} | null}. Mehrere Blöcke:
/// der letzte gilt. Das JSON darf auch in der Zeile des Blockanfangs stehen. Kein JSON darin: Seitenzahlen im Text,
/// sonst alles. Nennt der Block Seiten, die keine sind, wird nichts entfernt (pages leer); {"alle": false} ohne Seiten
/// heißt nichts
export function takeRemoval(text) {
  const src = String(text ?? "");
  let body = null;
  const rest = src.replace(/```[ \t]*entfernen\b([^\n`]*)(?:```|\n([\s\S]*?)(?:```|$)|$)/gi, (_, line, b) => {
    body = (b ?? "").trim() ? b : line ?? "";
    return "";
  });
  if (body === null) return { text: src, request: null };
  const cleaned = rest.replace(/\n{3,}/g, "\n\n").trim();
  let v;
  try { v = JSON.parse(body.trim()); } catch { v = undefined; }
  if (Array.isArray(v)) return { text: cleaned, request: { all: false, pages: pageNumbers(v) } };
  if (v && typeof v === "object") {
    const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toLowerCase(), x]));
    const pages = n.seiten ?? n.pages ?? n.seite ?? n.page;
    if (n.alle === true || n.all === true) return { text: cleaned, request: { all: true, pages: [] } };
    if (pages !== undefined && pages !== null) return { text: cleaned, request: { all: false, pages: pageNumbers(pages) } };
    if (n.alle === false || n.all === false) return { text: cleaned, request: null };
    return { text: cleaned, request: { all: true, pages: [] } };
  }
  const nums = pageNumbers([...body.matchAll(/\d+/g)].map((m) => m[0]));
  return { text: cleaned, request: nums.length ? { all: false, pages: nums } : { all: true, pages: [] } };
}

/// Seite (ab 1) eines Strichs nach der Mitte seiner Höhe. heights: Seitenhöhen des Dokuments (PDF); null: Notizbuch,
/// A4-Seiten ohne Ende
export function strokePage(wire, heights = null) {
  const ys = (wire?.p || []).map((q) => Number(q?.[1])).filter(Number.isFinite);
  if (!ys.length) return 0;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  if (!heights) return Math.max(1, Math.floor((y - GAP / 2) / (A4_H + GAP)) + 1);
  const fr = frames(heights);
  for (let i = 0; i < fr.length; i++) if (y < fr[i].top + fr[i].h + GAP / 2) return i + 1;
  return fr.length + 1;
}

/// Für die Sprechblase: was removeInk getan hat (r), auf Deutsch, kursiv in Klammern
export function removalNote(r, request) {
  const where = !request || request.all ? ""
    : request.pages.length === 1 ? ` auf Seite ${request.pages[0]}`
    : request.pages.length ? ` auf den Seiten ${request.pages.slice(0, -1).join(", ")} und ${request.pages.at(-1)}` : "";
  if (r.error) return `_(Claudes Notizen ließen sich nicht entfernen: ${r.error})_`;
  if (request && !request.all && !request.pages.length) return "_(Welche Seiten gemeint sind, war nicht klar: nichts entfernt.)_";
  if (r.pagesUnknown) return "_(Die Seiten dieses PDFs kennt der Mac gerade nicht: nichts entfernt. Ohne Seitenangabe geht es.)_";
  if (!r.total) {
    return "_(Im Dokument steht keine gekennzeichnete Tinte von Claude. Notizen von vor dem 9.12. sind nicht " +
      "gekennzeichnet, die lassen sich nur radieren.)_";
  }
  if (!r.removed) return `_(${where ? `${where.trim().replace(/^auf/, "Auf")} steht` : "Es steht"} keine Tinte von Claude: nichts entfernt.)_`;
  return `_(Claudes Notizen${where} entfernt: ${r.removed} ${r.removed === 1 ? "Strich" : "Striche"}. In der App holt Rückgängig ` +
    "sie nicht zurück; eine Sicherung liegt am Mac.)_";
}

// ---------- LaTeX-Dokumente ----------
//
// Dort nennt Claude statt einer Lage auf der Seite die Quellzeile ({datei, zeile, bis}); die Notiz kommt in den Rand
// daneben (rechts; bei der linken Spalte eines zweispaltigen Satzes links). Wo die Zeile steht, sagt SyncTeX (latex.mjs
// standInfo): die Zeilen des Stands, der gerade im Notizbuch liegt, in bp ab der Oberkante ihrer (hohen) Seite, mit
// linkem Rand x und Breite w. Vorhandener Tinte (seine Schrift im Rand, frühere Notizen) weicht die Notiz aus, lieber
// nach unten als nach oben. Als Tinte hängt sie danach wie seine Striche an ihrer Zeile und rückt beim Neusetzen mit.

/// Farben, wie Claude sie nennt (wie NOTE_COLORS im Helfer)
const COLOR_NAMES = { blau: "blue", rot: "red", grün: "green", gruen: "green", schwarz: "black", grau: "gray",
  orange: "orange", lila: "blue", blue: "blue", red: "red", green: "green", black: "black", gray: "gray", grey: "gray",
  purple: "blue" };
const SIZE_NAMES = { klein: "small", small: "small", normal: "normal", groß: "large", gross: "large", large: "large" };
/// Abstand der Randnotizen vom Text und von der Papierkante (bp)
const SIDE_GAP = 7;

/// Der Satzspiegel in bp: L linke, R rechte Kante des Texts, aus den Zeilen (10 % bzw. 90 %, damit eingerückte Listen
/// und überstehende Zeilen nicht zählen). Ohne waagrechte Lage (ältere Stände) geschätzt
export function textBlock(rows, width) {
  const xs = [], rs = [];
  for (const r of rows || []) {
    if (!(r.n > 0) || !Number.isFinite(r.x) || !Number.isFinite(r.w) || r.w < 30) continue;
    xs.push(r.x);
    rs.push(r.x + r.w);
  }
  if (xs.length < 3) return { L: width * 0.12, R: width * 0.88, guessed: true };
  xs.sort((a, b) => a - b);
  rs.sort((a, b) => a - b);
  const q = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))];
  return { L: q(xs, 0.1), R: q(rs, 0.9), guessed: false };
}

/// Grobe Höhe einer Notiz ohne Schrift (Tests, oder wenn die Schrift fehlt): {height, width}
export function estimateSize(text, width, em) {
  const perLine = Math.max(4, Math.floor(width / (em * 0.5)));
  const lines = String(text || "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return { height: lines * em * 1.4, width: Math.min(width, String(text || "").length * em * 0.5) };
}

/// Rahmen vorhandener Striche (Seitenpunkte des Dokuments), etwa aus latex.mjs strokes: Map id → Daten (JSON)
export function boxesOf(strokes) {
  const out = [];
  for (const data of strokes.values ? strokes.values() : strokes) {
    let w;
    try { w = typeof data === "string" ? JSON.parse(data) : data; } catch { continue; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of w?.p || []) {
      const r = Math.max(Number(p[3]) || 0, 0) / 2;
      x0 = Math.min(x0, p[0] - r); x1 = Math.max(x1, p[0] + r);
      y0 = Math.min(y0, p[1] - r); y1 = Math.max(y1, p[1] + r);
    }
    if (x0 <= x1) out.push({ x0, y0, x1, y1 });
  }
  return out;
}

/// Freie Höhe für eine Notiz (h hoch, waagrecht x0…x1) zwischen lo und hi, möglichst nah an want, lieber darunter:
/// y oder null
export function freeSpot(want, h, x0, x1, lo, hi, boxes, pad = 3, reach = 800) {
  const near = boxes.filter((b) => b.x1 + pad > x0 && b.x0 - pad < x1 && b.y1 + pad > want - reach - h && b.y0 - pad < want + reach + h);
  const fits = (y) => y >= lo - 0.01 && y + h <= hi + 0.01 && !near.some((b) => b.y1 + pad > y && b.y0 - pad < y + h);
  const cands = [Math.min(Math.max(want, lo), hi - h)];
  for (const b of near) cands.push(b.y1 + pad, b.y0 - pad - h);
  let best = null, cost = Infinity;
  for (const y of cands) {
    const c = y >= want ? y - want : (want - y) * 1.5;
    if (c < cost && c <= reach && fits(y)) { best = y; cost = c; }
  }
  return best;
}

/// Abgesetzte Formeln (equation, align, … und \[ … \], $$ … $$) stehen in SyncTeX bei der Zeile, in der sie enden
/// (TeX setzt sie erst dort). Nennt Claude eine Zeile darin (die Formel selbst, \begin{equation}), gilt deshalb die ganze
/// Umgebung. lines: die Quelle in Zeilen; Ergebnis [from, to], erweitert um jede Formel, die from…to berührt
const MATH_ENVS = /^(equation|align|gather|multline|eqnarray|flalign|alignat|displaymath|math|dmath|dgroup|subequations)\*?$/;
export function mathSpan(lines, from, to) {
  const blocks = [];
  let open = null, dollars = null;
  lines.forEach((raw, i) => {
    const l = raw.replace(/(^|[^\\])%.*$/, "$1"); // ohne Kommentar
    const n = i + 1;
    if (open) {
      if (open.end.test(l)) { blocks.push([open.a, n]); open = null; }
      return;
    }
    const m = /\\begin\s*\{([A-Za-z]+\*?)\}/.exec(l);
    if (m && MATH_ENVS.test(m[1])) {
      const end = new RegExp(`\\\\end\\s*\\{${m[1].replace("*", "\\*")}\\}`);
      if (!end.test(l.slice(m.index + m[0].length))) open = { a: n, end };
      return;
    }
    const b = l.lastIndexOf("\\["), e = l.lastIndexOf("\\]");
    if (b >= 0 && e < b) { open = { a: n, end: /\\\]/ }; return; }
    // $$ … $$ über mehrere Zeilen: je Zeile eine ungerade Zahl von $$ öffnet bzw. schließt
    const dd = (l.match(/\$\$/g) || []).length;
    if (dd % 2) {
      if (dollars === null) dollars = n;
      else { blocks.push([dollars, n]); dollars = null; }
    }
  });
  for (const [a, b] of blocks) {
    if (from <= b && to >= a) { from = Math.min(from, a); to = Math.max(to, b); }
  }
  return [from, to];
}

/// Claudes Notizen mit Quellzeilen → Notizen wie von splitNotes (Seite ab 0, Lage als Anteil der Seite, dazu em für die
/// Tinte), im Rand neben ihren Zeilen. items: das JSON-Array ({datei, zeile, bis, text, farbe, größe, kasten, rand} oder
/// {stelle: "markiert", …}); info: latex.mjs standInfo; file: die Haupt-.tex des Dokuments (wenn datei fehlt); anchor:
/// die Stelle der Frage (Seite ab 0, Lage in Seitenpunkten der App); spot: die Quellzeilen darunter (sourceSpot);
/// occupied: Rahmen vorhandener Striche (boxesOf); measure(text, width, em) → {height, width}.
/// Ergebnis {notes, problems (fürs Protokoll), missing: [{item, why}] (Notizen ohne Platz: Die Sprechblase nennt sie)}
export function latexNotes(items, { info, file = null, anchor = null, spot = null, occupied = [], measure = estimateSize,
  maxNotes = 100, maxChars = 8000 } = {}) {
  const fr = [];
  let top = GAP;
  for (const p of info.pages) {
    const scale = PAGE_W / p.width;
    fr.push({ top, h: p.height * scale, scale, W: p.width, H: p.height });
    top += p.height * scale + GAP;
  }
  const files = info.files;
  const docRows = info.rows.filter((r) => files.has(r.tag) && r.n > 0 && fr[r.page - 1]);
  const block = textBlock(docRows.some((r) => Number.isFinite(r.x)) ? docRows : info.a4rows || [],
    info.pages[0]?.width || 595.276);
  const byFile = new Map();
  for (const r of docRows) {
    const f = files.get(r.tag);
    if (!byFile.has(f)) byFile.set(f, []);
    byFile.get(f).push(r);
  }
  for (const list of byFile.values()) list.sort((a, b) => a.page - b.page || a.v - b.v);
  const names = [...new Set(files.values())];
  const findFile = (name) => {
    const n = String(name ?? "").trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (!n) return null;
    if (names.includes(n)) return n;
    if (!/\.\w+$/.test(n) && names.includes(n + ".tex")) return n + ".tex";
    // Absoluter Pfad, oder ohne den Unterordner
    const tail = names.filter((f) => n.endsWith("/" + f) || f.endsWith("/" + n) || f.endsWith("/" + n + ".tex"));
    if (tail.length === 1) return tail[0];
    const base = path.posix.basename(n);
    const same = names.filter((f) => path.posix.basename(f) === base || path.posix.basename(f) === base + ".tex");
    return same.length === 1 ? same[0] : null;
  };
  /// Die gesetzten Zeilen zu Quellzeilen from…to; keine eigene (Kommentar, Leerzeile, nur ein Teil einer Zeile): die
  /// davor, sonst die danach. Nur der erste zusammenhängende Block (eine Fußnote derselben Zeile unten gehört nicht dazu)
  const sources = new Map();
  const sourceLines = (f) => {
    if (!sources.has(f)) {
      let t = null;
      try { t = info.source ? info.source(f) : null; } catch {}
      sources.set(f, typeof t === "string" ? t.split("\n") : null);
    }
    return sources.get(f);
  };
  const rowsFor = (f, from, to) => {
    const list = byFile.get(f) || [];
    const src = sourceLines(f);
    // Formeln gibt es nur in LaTeX (eine .py als Dokument, Wunsch 10.12.: jede Zeile steht für sich)
    if (src && !/\.py$/i.test(f)) [from, to] = mathSpan(src, from, to);
    let hit = list.filter((r) => r.line >= from && r.line <= to), near = 0;
    if (!hit.length) {
      // Die nächste gesetzte Zeile; gleich weit: davor, außer die genannte Zeile beginnt eine Umgebung (\begin{lemma})
      const before = list.filter((r) => r.line < from);
      const after = list.filter((r) => r.line > to);
      const b = before.length ? Math.max(...before.map((r) => r.line)) : null;
      const a = after.length ? Math.min(...after.map((r) => r.line)) : null;
      const db = b === null ? Infinity : from - b, da = a === null ? Infinity : a - to;
      const opens = /^\s*\\begin\s*\{/.test(src?.[from - 1] || "");
      if (b !== null && (db < da || (db === da && !opens))) {
        hit = [before.filter((r) => r.line === b).at(-1)];
        near = db;
      } else if (a !== null) {
        hit = [after.find((r) => r.line === a)];
        near = da;
      }
    }
    if (!hit.length) return null;
    const out = [hit[0]];
    for (const r of hit.slice(1)) {
      const last = out.at(-1);
      if (r.page !== last.page || r.top > last.bottom + 24) break;
      out.push(r);
    }
    return { rows: out, near };
  };
  const marked = () => {
    if (spot && byFile.has(spot.file)) return rowsFor(spot.file, spot.from, spot.to);
    const f = anchor && anchor.page >= 0 ? fr[anchor.page] : null;
    if (!f || ![anchor.x, anchor.y, anchor.w, anchor.h].every(Number.isFinite)) return null;
    return { rows: [{ page: anchor.page + 1, top: anchor.y / f.scale, bottom: (anchor.y + anchor.h) / f.scale,
      x: anchor.x / f.scale, w: anchor.w / f.scale }], near: 0 };
  };
  const num = (v) => (typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN);

  const notes = [], problems = [], missing = [];
  const taken = occupied.slice();
  items.forEach((raw, i) => {
    const label = `Notiz ${i + 1}`;
    if (!raw || typeof raw !== "object") { missing.push({ item: raw, why: "unvollständig" }); return; }
    const n = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]));
    const t0 = n.text ?? n.markdown;
    const text = typeof t0 === "string" ? t0.trim().slice(0, maxChars) : "";
    const k = n.kasten ?? n.box;
    const boxed = k === true || /^(ja|yes|true)$/i.test(String(k ?? ""));
    if (!text && !boxed) { missing.push({ item: raw, why: "ohne Text" }); return; }
    if (notes.length >= maxNotes) { missing.push({ item: raw, why: "zu viele Notizen" }); return; }
    const where = String(n.stelle ?? n.spot ?? "").trim().toLowerCase();
    const src = n.datei ?? n.file ?? n.quelle ?? n.source;
    const from = Math.round(num(n.zeile ?? n.line ?? n.von ?? n.from));
    let target;
    if (/^(markiert|marked|hier|here)$/.test(where) || (src == null && !Number.isFinite(from))) {
      target = marked();
      if (!target) { missing.push({ item: raw, why: "markierte Stelle nicht gefunden" }); return; }
    } else {
      // Ohne Datei: die des Dokuments; ein Code-Ordner („code/plotting/“) hat keine eine, dann die der markierten Stelle
      const f = src == null ? (file && !String(file).endsWith("/") ? file : spot?.file ?? null) : findFile(src);
      if (!f || !byFile.has(f)) { missing.push({ item: raw, why: `Datei ${src ?? file ?? "?"} nicht im Dokument` }); return; }
      if (!(from >= 1)) { missing.push({ item: raw, why: "ohne Zeile" }); return; }
      const to0 = Math.round(num(n.bis ?? n.to ?? n.until));
      const to = to0 >= from ? Math.min(to0, from + 2000) : from;
      target = rowsFor(f, from, to);
      if (!target) { missing.push({ item: raw, why: `${f}, Zeile ${from}: nicht gesetzt` }); return; }
      if (target.near > 30) problems.push(`${label}: ${f}, Zeile ${from} nicht gesetzt, ${target.near} Zeilen daneben`);
    }
    const rows = target.rows, pg = rows[0].page, f = fr[pg - 1];
    const rTop = Math.min(...rows.map((r) => r.top)), rBottom = Math.max(...rows.map((r) => r.bottom));
    const withX = rows.filter((r) => Number.isFinite(r.x) && Number.isFinite(r.w));
    const rx0 = withX.length ? Math.min(...withX.map((r) => r.x)) : block.L;
    const rx1 = withX.length ? Math.max(...withX.map((r) => r.x + r.w)) : block.R;
    // Seite: wie gewünscht, sonst rechts; die linke Spalte eines zweispaltigen Satzes links
    const side0 = String(n.rand ?? n.side ?? n.margin ?? "").trim().toLowerCase();
    let side = /^(links|left|l)$/.test(side0) ? "left" : /^(rechts|right|r)$/.test(side0) ? "right"
      : rx1 < f.W * 0.55 ? "left" : "right";
    const span = (s) => (s === "right" ? [block.R + SIDE_GAP, f.W - SIDE_GAP] : [SIDE_GAP, block.L - SIDE_GAP]);
    const avail = (s) => (span(s)[1] - span(s)[0]) * f.scale;
    const other = side === "right" ? "left" : "right";
    if (avail(side) < 40 && avail(other) > avail(side)) side = other;
    const width = Math.max(24, avail(side));
    const size = SIZE_NAMES[String(n.größe ?? n.groesse ?? n.size ?? "").trim().toLowerCase()] || "small";
    let em = NOTE_EM[size];
    if (width < 70) em = Math.min(em, 8);
    const color = COLOR_NAMES[String(n.farbe ?? n.color ?? "").trim().toLowerCase()] || "blue";
    let box = null;
    if (boxed) {
      box = [(rx0 - 3) / f.W, (rTop - 2) / f.H, (rx1 + 3) / f.W, (rBottom + 2) / f.H]
        .map((v) => Math.min(Math.max(v, 0), 1));
    }
    let x = span(side)[0] * f.scale, y = f.top + rTop * f.scale - 1, w = width;
    if (text) {
      const m = measure(text, width, em);
      const lo = f.top + 2, hi = f.top + f.h - 2;
      const spotY = freeSpot(y, m.height, x, x + Math.max(m.width, em), lo, hi, taken);
      if (spotY === null) {
        problems.push(`${label}: kein freier Platz im Rand, liegt über anderer Schrift`);
        y = Math.min(Math.max(y, lo), Math.max(lo, hi - m.height));
      } else y = spotY;
      taken.push({ x0: x, y0: y, x1: x + Math.max(m.width, em), y1: y + m.height });
    } else {
      // Nur ein Kasten: x, y an seine Ecke (die App braucht beide auch dann)
      x = box[0] * PAGE_W;
      y = f.top + box[1] * f.h;
      w = Math.max(0.01 * PAGE_W, (box[2] - box[0]) * PAGE_W);
    }
    const note = { page: pg - 1, x: x / PAGE_W, y: (y - f.top) / f.h, w: Math.min(1.2, Math.max(0.01, w / PAGE_W)), text,
      color, size, em };
    if (box) note.box = box;
    notes.push(note);
  });
  return { notes, problems, missing };
}

export function create({ api, log, getConfig }) {
  const cfg = () => {
    const t = getConfig()?.tinte;
    return t === false ? { an: false } : { an: true, schrift: DEFAULT_TEXT_FONT, stift: 1, ...(t && typeof t === "object" ? t : {}) };
  };

  /// Ob Notizen dieser Frage als Tinte kommen (Einstellung "tinte" in config.json, Vorgabe an)
  const wanted = () => cfg().an !== false;

  /// Die Striche vorbereiten: {doc, wires: [{id, data}], pages, grow, drawn, problems} oder null (dann gedruckte Notizen
  /// wie bisher; why sagt, warum). dir: Ordner des Dokuments (dokument.pdf), files von fetchFiles
  async function prepare(job, files, notes, dir) {
    const c = cfg();
    if (c.an === false || !notes?.length) return null;
    const doc = job.doc || {};
    let heights, grow = false;
    if (doc.hasPDF) {
      // Das PDF am Server ist noch vor der letzten Seitenänderung: Seitenhöhen unbekannt
      if (!files?.pdf || files.pdfOld) return null;
      heights = pdfHeights(fs.readFileSync(path.join(dir, files.pdf)));
      if (!heights.length) return null;
    } else {
      // Notizbuch: so viele A4-Seiten, wie der Server kennt (die App hat unten oft eine leere mehr; Notizen dorthin
      // bekommen eine Seite dazu)
      heights = Array(Math.max(1, Number(doc.pageCount) || 1)).fill(A4_H);
      grow = true;
    }
    const font = loadTextFont(TEXT_FONTS[c.schrift] ? c.schrift : DEFAULT_TEXT_FONT);
    const math = await loadMath();
    const seed = parseInt(String(job.id || "1").replace(/[^0-9a-f]/gi, "").slice(0, 6) || "1", 16) || 1;
    const r = notesToWires(notes, { heights, grow, font, math, pen: Number(c.stift) || 1, seed });
    if (!r.wires.length) return null;
    const wires = r.wires.map((w) => ({ id: strokeID(w), data: JSON.stringify(w) }));
    return { doc: doc.id, wires, pages: r.pages, grow: grow && r.pages > heights.length, drawn: r.drawn, skipped: r.skipped,
      problems: r.problems, math: Boolean(math) };
  }

  /// Die vorbereiteten Striche ins Dokument; Notizbuch vorher mit genug Seiten. Gibt die Zahl der Striche zurück
  async function draw(plan) {
    if (plan.grow) {
      // Eine Seite mehr (wie listen.mjs: gleicher Seitenstand, die App lässt die Seitenzahl nur wachsen)
      const m = (await api("GET", "/api/library")).data.docs?.find((d) => d.id === plan.doc);
      if (m && (Number(m.pageCount) || 1) < plan.pages) {
        const { strokeSeq, hasPDF, ...rest } = m;
        await api("PUT", `/api/library/${plan.doc}`, { json: { ...rest, pageCount: plan.pages, modified: Date.now() / 1000 } });
      }
    }
    let sent = 0;
    for (let k = 0; k < plan.wires.length; k += BATCH) {
      const add = plan.wires.slice(k, k + BATCH);
      for (let attempt = 0; ; attempt++) {
        try {
          await api("POST", `/api/doc/${plan.doc}/sync`, { json: { since: 9e15, add, remove: [] } });
          break;
        } catch (e) {
          if (attempt >= 2 || (e.status && e.status < 500)) throw e;
          await new Promise((res) => setTimeout(res, attempt ? 10000 : 2000));
        }
      }
      sent += add.length;
    }
    return sent;
  }

  /// LaTeX-Dokumente: Notizen mit Quellzeilen in den Rand (latexNotes); ihre Höhe mit der Schrift der Tinte gemessen
  async function latexPlace(items, opts) {
    const c = cfg();
    const font = loadTextFont(TEXT_FONTS[c.schrift] ? c.schrift : DEFAULT_TEXT_FONT);
    const math = await loadMath();
    const measure = (text, width, em) => {
      const lay = layoutNote(text, { width, em, font, math });
      return { height: lay.height, width: lay.width };
    };
    return latexNotes(items, { ...opts, measure });
  }

  /// Alle lebenden Striche eines Dokuments: Map id → Daten (JSON, ohne das PencilKit-Original pk)
  async function allStrokes(doc) {
    const strokes = new Map();
    for (let since = 0, guard = 0; guard < 400; guard++) {
      const r = (await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000&lite=1`)).data;
      for (const ch of r.changes || []) {
        if (ch.data) strokes.set(ch.id, ch.data);
        else strokes.delete(ch.id);
      }
      if (!r.more) break;
      since = r.last;
    }
    return strokes;
  }

  // Vorbereitete Notizen vom Connector je Auftrag: Scheitert der Server beim Zeichnen mittendrin, zeichnet der nächste
  // Versuch dieselben Striche an dieselbe Stelle (gleiche Kennungen, nichts doppelt), statt unter die halbe Notiz
  const planned = new Map();

  /// Eine Notiz vom Connector (Wunsch 24.12., Sati in der Claude-App, „so wie Annotate“) als Claudes Tinte in ein
  /// Notizbuch, unter das zuletzt Geschriebene (placeInNotebook). op: {id, doc, inhalt (Markdown), seite (ab 1),
  /// neue_seite, farbe, groesse}. Ergebnis {ok, meldung} (die Meldung liest Claude)
  async function writeNote(op) {
    const c = cfg();
    if (c.an === false) return { ok: false, meldung: "Am Mac ist die Tinte ausgeschaltet (config.json: \"tinte\": false)." };
    for (const [id, p] of planned) if (Date.now() - p.at > 3600000) planned.delete(id);
    let plan = planned.get(op.id);
    if (!plan) {
      const meta = (await api("GET", "/api/library")).data.docs?.find((d) => d.id === op.doc);
      if (!meta || meta.deleted) return { ok: false, meldung: "Dieses Dokument gibt es nicht mehr." };
      if ((meta.kind || "notebook") !== "notebook" || meta.hasPDF) {
        return { ok: false, meldung: `„${meta.title}“ ist ein PDF: Notizen als Tinte gehen nur in handschriftliche Dokumente.` };
      }
      const text = String(op.inhalt ?? "").trim();
      if (!text) return { ok: false, meldung: "Die Notiz ist leer." };
      const size = ["small", "normal", "large"].includes(op.groesse) ? op.groesse : "normal";
      const em = NOTE_EM[size];
      const font = loadTextFont(TEXT_FONTS[c.schrift] ? c.schrift : DEFAULT_TEXT_FONT);
      const math = await loadMath();
      const pageCount = Math.max(1, Number(meta.pageCount) || 1);
      const spot = placeInNotebook({
        boxes: boxesOf(await allStrokes(op.doc)), pageCount, fresh: op.neue_seite === true,
        page: Number.isInteger(op.seite) && op.seite >= 1 ? op.seite - 1 : null,
        height: (width) => layoutNote(text, { width, em, font, math }).height, line: 1.42 * em,
      });
      if (spot.error) return { ok: false, meldung: spot.error };
      const fr = frames(Array(spot.page + 1).fill(A4_H))[spot.page];
      const note = { page: spot.page, x: spot.x / PAGE_W, y: (spot.y - fr.top) / fr.h, w: spot.width / PAGE_W, text,
        color: op.farbe || "blue", size, em };
      const seed = parseInt(String(op.id || "1").replace(/[^0-9a-f]/gi, "").slice(0, 6) || "1", 16) || 1;
      const r = notesToWires([note], { heights: Array(spot.pages).fill(A4_H), grow: spot.flow, font, math,
        pen: Number(c.stift) || 1, seed });
      if (!r.wires.length) return { ok: false, meldung: "Nichts zu schreiben (die Notiz ergab keine Striche)." };
      const used = r.wires.map((w) => strokePage(w));
      plan = { doc: op.doc, wires: r.wires.map((w) => ({ id: strokeID(w), data: JSON.stringify(w) })), pages: r.pages,
        grow: r.pages > pageCount, first: Math.min(...used), last: Math.max(...used), below: spot.below && spot.page === Math.min(...used) - 1,
        title: meta.title, problems: r.problems, at: Date.now() };
      planned.set(op.id, plan);
    }
    const n = await draw(plan);
    planned.delete(op.id);
    return { ok: true, meldung: noteReport(plan, n) };
  }

  /// Claudes Tinte aus dem Dokument der Frage entfernen (Wunsch 9.12.): alle Striche mit "by":"claude", oder nur die
  /// auf den Seiten in request.pages (ab 1). Vorher kommen sie nach <dir>/claude-tinte-entfernt/<Zeit>.json (id und
  /// Daten je Strich, zum Zurückholen). Ergebnis {removed, total (Claudes Striche im Dokument), pagesUnknown}
  async function removeInk(job, files, request, dir) {
    const doc = job.doc || {};
    if (!request.all && !request.pages.length) return { removed: 0, total: 0 };
    const strokes = new Map();
    for (let since = 0, guard = 0; guard < 400; guard++) {
      const r = (await api("GET", `/api/doc/${doc.id}/strokes?since=${since}&limit=1000`)).data;
      for (const ch of r.changes || []) {
        if (ch.data) strokes.set(ch.id, ch.data);
        else strokes.delete(ch.id);
      }
      if (!r.more) break;
      since = r.last;
    }
    const marked = [];
    for (const [id, data] of strokes) {
      let w;
      try { w = JSON.parse(data); } catch { continue; }
      if (w?.by === CLAUDE_BY) marked.push({ id, data, w });
    }
    let chosen = marked;
    if (!request.all) {
      let heights = null;
      if (doc.hasPDF) {
        // Seitenhöhen aus dem PDF; ist es noch vom Stand vor der letzten Seitenänderung, passen sie nicht
        if (!files?.pdf || files.pdfOld) return { removed: 0, total: marked.length, pagesUnknown: true };
        heights = pdfHeights(fs.readFileSync(path.join(dir, files.pdf)));
      }
      const want = new Set(request.pages);
      chosen = marked.filter((m) => want.has(strokePage(m.w, heights)));
    }
    if (!chosen.length) return { removed: 0, total: marked.length };
    const backup = path.join(dir, "claude-tinte-entfernt");
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`),
      JSON.stringify(chosen.map(({ id, data }) => ({ id, data }))));
    for (let k = 0; k < chosen.length; k += BATCH) {
      await api("POST", `/api/doc/${doc.id}/sync`, { json: { since: 9e15, add: [], remove: chosen.slice(k, k + BATCH).map((m) => m.id) } });
    }
    return { removed: chosen.length, total: marked.length };
  }

  return { wanted, prepare, draw, latexPlace, boxesOf, takeRemoval, removeInk, removalNote, writeNote };
}

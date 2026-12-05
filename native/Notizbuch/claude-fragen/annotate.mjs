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
    const em = NOTE_EM[note.size] || NOTE_EM.normal;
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
    wires.push(...toWires(polylines, { color, pen: p }));
    drawn++;
  });
  return { wires, pages: hs.length, drawn, skipped, problems };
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

  return { wanted, prepare, draw };
}

// BetterNotes – Was seine Striche in einer Markierung treffen (helfer.mjs lädt es mit import(); fehlt es oder geht es
// nicht, geht die Nachricht an Claude wie bisher).
//
// Mathias' Wunsch 17.12.: „Im Notizbuch ist oft ein Problem, dass ich eine Zeile durchstreiche, aber [Claude] weiß
// nicht, welche ich meine … oft geht bei Edits dann was schief.“ Bis dahin bekam Claude zu einem Auftrag seine Striche
// nur auf Weiß (frage.png, ohne den gedruckten Text darunter), die ganze Seite verkleinert und alle Quellzeilen, die das
// Rechteck der Markierung berührt. Welche gedruckte Zeile ein Querstrich trifft, musste es aus dem kleinen Bild raten.
//
// Jetzt rechnet der Helfer selbst nach: Er legt die Striche der Markierung (vom Server) über die SyncTeX-Zeilen der
// Seite und erkennt Durchgestrichenes, Unterstrichenes, Umkreistes, Querstriche über mehrere Zeilen, Striche am Rand
// neben Zeilen und Pfeile, die in den Text zeigen. Den gedruckten Text darunter liest er mit PDFKit aus dem PDF
// (STELLE_SCRIPT, macOS: JavaScript for Automation), und er zeichnet die Stelle groß, mit dem gedruckten Text und seinen
// Strichen darüber (stelle.png). Beides kommt zur Nachricht. Maßgeblich bleibt für Claude, was es im Bild sieht.
//
// Alle Lagen hier in bp der PDF-Seite, wie sie im Notizbuch liegt, oben links (0, 0), y nach unten (wie die SyncTeX-
// Zeilen des Stands: v Grundlinie, top/bottom, x/w). Keine Abhängigkeiten außer Node.

// ---------- Striche ----------

/// Ein Strich vom Server (wire-JSON wie StrokeCodec.wire) auf Seite `frame` (pageFrames: top, scale): {pts: [[x, y], …],
/// w (Breite, bp), c: [r, g, b, a], marker, claude} oder null. Die Punkte stehen in Seitenpunkten der App für das
/// ganze Dokument (768 breit, Seiten untereinander); die gezeichnete Breite wie in weitere-seiten.mjs (compactStroke)
export function strokeOnPage(data, frame) {
  let w;
  try {
    w = typeof data === "string" ? JSON.parse(data) : data;
  } catch {
    return null;
  }
  const raw = w?.p;
  if (!Array.isArray(raw) || !raw.length || raw.length > 20000 || !frame || !(frame.scale > 0)) return null;
  const pts = [], widths = [];
  for (const q of raw) {
    if (!Array.isArray(q) || q.length < 4 || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) return null;
    pts.push([(q[0] - 0) / frame.scale, (q[1] - frame.top) / frame.scale]);
    // Punkte aus der App: 10. Wert die Zweitskala von PencilKit; 9 Werte aus dem Browser: die Breite selbst
    const browser = q[5] === 1 && q[6] === 1 && q[7] === 0 && q[8] === 1.571;
    const wd = q.length > 9 && Number.isFinite(q[9]) ? q[3] * q[9] * 2 : browser ? q[3] : Math.min(q[3], 0.69 + 0.22 * q[3]);
    if (Number.isFinite(wd) && wd >= 0) widths.push(wd / frame.scale);
  }
  widths.sort((a, b) => a - b);
  const col = Array.isArray(w.c) ? w.c : [];
  const unit = (v, d) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
  return {
    pts,
    w: widths.length ? widths[widths.length >> 1] : 1,
    c: [unit(col[0], 0), unit(col[1], 0), unit(col[2], 0), unit(col[3], 1)],
    marker: typeof w.ink === "string" && w.ink.includes("marker"),
    claude: w.by === "claude",
  };
}

/// Rahmen, Länge, Sehne (erster → letzter Punkt), größte Abweichung von der Sehne und Neigung (0 waagrecht, 90 senkrecht)
export function geometry(pts) {
  if (!Array.isArray(pts) || !pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (i) len += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
  }
  const a = pts[0], b = pts[pts.length - 1];
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let dev = 0;
  if (chord > 0.5) {
    for (const [x, y] of pts) dev = Math.max(dev, Math.abs((b[0] - a[0]) * (a[1] - y) - (a[0] - x) * (b[1] - a[1])) / chord);
  }
  const angle = chord > 0.5 ? Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) : 90;
  return { x0, y0, x1, y1, len, chord, dev, tilt: Math.min(angle, 180 - angle), a, b };
}

/// Punkte im Abstand `step` entlang des Strichs (der erste und der letzte immer dabei)
export function resample(pts, step = 1.5) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const d = Math.hypot(bx - ax, by - ay);
    let t = step - carry;
    while (t <= d) {
      out.push([ax + (bx - ax) * t / d, ay + (by - ay) * t / d]);
      t += step;
    }
    carry = d - (t - step);
  }
  const last = pts[pts.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

// ---------- Gedruckte Zeilen ----------

/// Die gedruckten Zeilen einer Seite, die keine andere enthalten (in Tabellen liegen Zeilen ineinander: die ganze
/// tabular, eine Tabellenzeile, die Zellzeilen), nur mit Inhalt. Fehlt die waagrechte Lage (Stand von vor 6.12.), gilt
/// die ganze Seitenbreite. Sortiert nach Grundlinie, dann x
export function leafRows(rows, pageWidth = 595) {
  const list = (rows || []).filter((r) => r && r.n > 0 && r.bottom > r.top).map((r) => (
    Number.isFinite(r.x) && Number.isFinite(r.w) && r.w > 0 ? r : { ...r, x: 0, w: pageWidth }));
  const inside = (o, r) => o.top >= r.top - 0.01 && o.bottom <= r.bottom + 0.01 && o.x >= r.x - 0.01 &&
    o.x + o.w <= r.x + r.w + 0.01 && (o.bottom - o.top < r.bottom - r.top - 0.01 || o.w < r.w - 0.01);
  return list.filter((r) => !list.some((o) => o !== r && inside(o, r)))
    .sort((a, b) => a.v - b.v || a.x - b.x);
}

/// Höhe über und unter der Grundlinie (mindestens ein wenig, auch bei leeren Boxen)
const above = (r) => Math.max(r.v - r.top, 2);
const below = (r) => Math.max(r.bottom - r.v, 0.5);
/// Bis wohin ein Strich als durchgestrichen gilt (darunter: unterstrichen), und wie weit unter die Zeile ein Unterstrich
/// reichen darf (bp)
const strikeBottom = (r) => r.v + 0.45 * below(r);
const UNDER = 3.5;

/// Die Zeile, in der ein Punkt liegt, und wie: "durch" (im Text der Zeile) oder "unter" (knapp darunter). Liegt er im
/// Text einer Zeile und unter einer anderen, gilt der Text
export function rowAt(rows, x, y) {
  let best = null, bestD = Infinity;
  for (const r of rows) {
    if (x < r.x - 3 || x > r.x + r.w + 3) continue;
    if (y >= r.top - 0.5 && y <= strikeBottom(r)) {
      const d = Math.abs(y - (r.v - 0.4 * above(r)));
      if (!best || best.zone !== "durch" || d < bestD) { best = { row: r, zone: "durch" }; bestD = d; }
    } else if (y > strikeBottom(r) && y <= r.bottom + UNDER && (!best || best.zone === "unter")) {
      const d = Math.abs(y - r.v);
      if (!best || d < bestD) { best = { row: r, zone: "unter" }; bestD = d; }
    }
  }
  return best;
}

/// Liegt ein Punkt in einer Zeile (mit etwas Luft)? Die Zeile oder null
function rowNear(rows, [x, y], pad = 2) {
  let best = null, bestD = Infinity;
  for (const r of rows) {
    if (x < r.x - pad || x > r.x + r.w + pad || y < r.top - pad || y > r.bottom + pad) continue;
    const d = Math.abs(y - r.v);
    if (d < bestD) { best = r; bestD = d; }
  }
  return best;
}

// ---------- Erkennen ----------

/// Was die Striche einer Markierung auf den gedruckten Zeilen der Seite bedeuten. strokes: [{pts}] (bp, wie
/// strokeOnPage), rows: SyncTeX-Zeilen der Seite (mit file). Ergebnis: [{kind, rows: [{row, x0, x1}], strokes: [Index],
/// side?, at?}] nach Lage sortiert; kind:
/// - "durch": durchgestrichen (ein fast gerader, fast waagrechter Strich durch den Text einer Zeile)
/// - "unter": unterstrichen (knapp unter der Grundlinie)
/// - "kreis": umkreist (ein geschlossener Weg um Text)
/// - "quer": ein gerader Strich schräg über mehrere Zeilen (etwa ein ganzer Absatz gestrichen)
/// - "rand": ein senkrechter Strich am Rand neben Zeilen (side "links"/"rechts")
/// - "pfeil": ein Strich vom Rand in den Text; at: {row, x} wo er im Text endet
/// Handschrift und alles andere: nichts (Claude liest es im Bild)
export function classify(strokes, rows, { pageWidth = 595 } = {}) {
  const leaf = leafRows(rows, pageWidth);
  if (!leaf.length) return [];
  const block = { x0: Math.min(...leaf.map((r) => r.x)), x1: Math.max(...leaf.map((r) => r.x + r.w)) };
  const marks = [];
  const span = (r, x0, x1) => ({ row: r, x0: Math.max(x0, r.x), x1: Math.min(x1, r.x + r.w) });
  strokes.forEach((s, index) => {
    if (!s || s.claude || !Array.isArray(s.pts) || !s.pts.length) return;
    const g = geometry(s.pts);
    if (!g) return;
    const W = g.x1 - g.x0, H = g.y1 - g.y0;
    const straight = g.chord >= 6 && g.len <= 1.25 * g.chord && g.dev <= Math.max(2.5, 0.1 * g.chord);
    const gap = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]);
    const closed = W >= 5 && H >= 4 && gap <= Math.max(6, 0.35 * Math.max(W, H)) && g.len >= 1.2 * (W + H);
    const samples = resample(s.pts, 1.5);
    if (straight && g.tilt <= 20 && W >= 8) {
      // Waagrecht: in welcher Zeile die meisten Punkte liegen, und ob im Text (durch) oder darunter (unter)
      const count = new Map();
      for (const [x, y] of samples) {
        const hit = rowAt(leaf, x, y);
        if (!hit) continue;
        const key = leaf.indexOf(hit.row) + ":" + hit.zone;
        count.set(key, (count.get(key) || 0) + 1);
      }
      const ranked = [...count].sort((a, b) => b[1] - a[1]);
      if (ranked.length && ranked[0][1] >= 0.5 * samples.length) {
        const [ri, zone] = ranked[0][0].split(":");
        const r = leaf[Number(ri)];
        marks.push({ kind: zone, rows: [span(r, g.x0, g.x1)], strokes: [index] });
        return;
      }
      // Vom Rand flach in den Text (ein Pfeil)
      const end = arrowEnd(leaf, block, g);
      if (end) {
        marks.push({ kind: "pfeil", rows: [span(end.row, end.p[0], end.p[0])], at: { row: end.row, x: end.p[0] }, strokes: [index] });
        return;
      }
      // Flach über mehrere Zeilen
      const crossed = rowsHit(leaf, samples, 0.08);
      if (crossed.length >= 2) marks.push({ kind: "quer", rows: crossed.map((r) => span(r, g.x0, g.x1)), strokes: [index] });
      return;
    }
    if (closed) {
      // Umkreist: Zeilen, deren Mitte (zwischen Grundlinie und Oberkante der kleinen Buchstaben) im Kreis liegt
      const inside = leaf.filter((r) => {
        const mid = r.v - 0.35 * above(r);
        return mid >= g.y0 - 1 && mid <= g.y1 + 1 && Math.min(g.x1, r.x + r.w) - Math.max(g.x0, r.x) >= 3;
      });
      if (inside.length) marks.push({ kind: "kreis", rows: inside.map((r) => span(r, g.x0, g.x1)), strokes: [index] });
      return;
    }
    if (straight && g.tilt >= 60 && H >= 8) {
      // Senkrecht am Rand: die Zeilen daneben
      const mid = (g.x0 + g.x1) / 2;
      if (mid < block.x0 - 1 || mid > block.x1 + 1) {
        const beside = leaf.filter((r) => r.bottom >= g.y0 - 1 && r.top <= g.y1 + 1);
        if (beside.length) {
          marks.push({ kind: "rand", side: mid < block.x0 ? "links" : "rechts", rows: beside.map((r) => span(r, r.x, r.x + r.w)),
            strokes: [index] });
        }
      }
      return;
    }
    if (g.chord >= 15 && g.len <= 1.8 * g.chord) {
      const ra = rowNear(leaf, g.a), rb = rowNear(leaf, g.b);
      if (straight && ra && rb) {
        // Gerade quer durch den Text (beide Enden darin): die Zeilen, die er kreuzt
        const crossed = rowsHit(leaf, samples, 0.08);
        if (crossed.length >= 2) {
          marks.push({ kind: "quer", rows: crossed.map((r) => span(r, r.x, r.x + r.w)), strokes: [index] });
        }
        return;
      }
      // Vom Rand in den Text: wohin er zeigt (das Ende im Text)
      const end = arrowEnd(leaf, block, g);
      if (end) {
        marks.push({ kind: "pfeil", rows: [span(end.row, end.p[0], end.p[0])], at: { row: end.row, x: end.p[0] },
          strokes: [index] });
      }
    }
  });
  return merge(marks);
}

/// Ein Strich, der außerhalb des Textes beginnt (am Rand, oder weit weg von jeder Zeile) und in einer Zeile endet (oder
/// umgekehrt): das Ende im Text {row, p}, sonst null
function arrowEnd(leaf, block, g) {
  const ra = rowNear(leaf, g.a), rb = rowNear(leaf, g.b);
  const away = (p) => p[0] < block.x0 - 3 || p[0] > block.x1 + 3 || !leaf.some((r) => p[1] >= r.top - 6 && p[1] <= r.bottom + 6);
  if (ra && !rb && away(g.b)) return { row: ra, p: g.a };
  if (rb && !ra && away(g.a)) return { row: rb, p: g.b };
  return null;
}

/// Zeilen, in deren Text mindestens `share` der Punkte liegen, von oben nach unten
function rowsHit(leaf, samples, share) {
  const count = new Map();
  for (const [x, y] of samples) {
    const hit = rowAt(leaf, x, y);
    if (hit && hit.zone === "durch") count.set(hit.row, (count.get(hit.row) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= Math.max(2, share * samples.length)).map(([r]) => r)
    .sort((a, b) => a.v - b.v || a.x - b.x);
}

/// Gleiche Art auf derselben Zeile, die sich überlappen (etwa zweimal durchgestrichen): eine Markierung
function merge(marks) {
  const out = [];
  for (const m of marks) {
    const single = m.rows.length === 1 && (m.kind === "durch" || m.kind === "unter" || m.kind === "kreis");
    const same = single && out.find((o) => o.kind === m.kind && o.rows.length === 1 && o.rows[0].row === m.rows[0].row &&
      o.rows[0].x0 <= m.rows[0].x1 + 2 && m.rows[0].x0 <= o.rows[0].x1 + 2);
    if (same) {
      same.rows[0] = { ...same.rows[0], x0: Math.min(same.rows[0].x0, m.rows[0].x0), x1: Math.max(same.rows[0].x1, m.rows[0].x1) };
      same.strokes.push(...m.strokes);
    } else {
      out.push({ ...m, rows: m.rows.map((r) => ({ ...r })), strokes: [...m.strokes] });
    }
  }
  const top = (m) => m.rows[0]?.row.v ?? 0;
  return out.sort((a, b) => top(a) - top(b) || (a.rows[0]?.x0 ?? 0) - (b.rows[0]?.x0 ?? 0));
}

// ---------- Text unter den Strichen (aus PDFKit) ----------

/// Bänder der Seite, deren Zeichen STELLE_SCRIPT liefern soll: je Zeile einer Markierung die ganze Zeile
export function bandsFor(marks) {
  const seen = new Set(), out = [];
  for (const m of marks) {
    for (const { row } of m.rows) {
      if (seen.has(row)) continue;
      seen.add(row);
      out.push({ x: row.x - 2, y: row.top, w: row.w + 4, h: row.bottom - row.top });
    }
  }
  return out;
}

/// Die Zeichen (von STELLE_SCRIPT: {i, c, x, y, w, h}, Seite oben links) einer gedruckten Zeile, in Lesereihenfolge
export function lineChars(chars, row) {
  return (chars || []).filter((ch) => {
    if (!ch || typeof ch.c !== "string" || !(ch.w >= 0) || !(ch.h >= 0)) return false;
    const cx = ch.x + ch.w / 2, cy = ch.y + ch.h / 2;
    return cy >= row.top - 0.5 && cy <= row.bottom + 0.5 && cx >= row.x - 2 && cx <= row.x + row.w + 2;
  }).sort((a, b) => a.i - b.i);
}

/// Zeichen zu Text: Leerraum als ein Leerzeichen, eine Lücke in den Nummern (PDFKit hat dort nichts) auch
function joinChars(chars) {
  let s = "", last = null;
  for (const ch of chars) {
    if (last !== null && ch.i > last + 1) s += " ";
    s += /\s/.test(ch.c) ? " " : ch.c;
    last = ch.i;
  }
  return s.replace(/\s+/g, " ").trim();
}

/// Wörter einer Zeile: Läufe von Zeichen ohne Leerraum mit fortlaufenden Nummern
function wordsOf(chars) {
  const words = [];
  let cur = null;
  for (const ch of chars) {
    if (/\s/.test(ch.c)) { cur = null; continue; }
    if (cur && ch.i === cur.last + 1) { cur.chars.push(ch); cur.last = ch.i; }
    else { cur = { chars: [ch], last: ch.i }; words.push(cur); }
  }
  return words;
}

/// Was in einer Zeile zwischen x0 und x1 steht: die Wörter, von denen mindestens die Hälfte der Zeichen darin liegt
/// (ein Strich fängt selten genau am ersten Buchstaben an). {text, line, cut} oder null ohne Zeichen; cut: Ein Wort am
/// Rand ist nur zum Teil getroffen
export function textBetween(chars, row, x0, x1) {
  const line = lineChars(chars, row);
  if (!line.length) return null;
  const words = wordsOf(line);
  const share = (w) => w.chars.filter((ch) => ch.x + ch.w / 2 >= x0 - 0.5 && ch.x + ch.w / 2 <= x1 + 0.5).length / w.chars.length;
  const hit = words.map(share);
  const first = hit.findIndex((f) => f >= 0.5);
  if (first < 0) return { text: "", line: joinChars(line), cut: hit.some((f) => f > 0) };
  let last = first;
  for (let k = first; k < hit.length; k++) if (hit[k] >= 0.5) last = k;
  const picked = words.slice(first, last + 1).flatMap((w) => w.chars);
  const cut = (first > 0 && hit[first - 1] > 0) || (last + 1 < hit.length && hit[last + 1] > 0);
  return { text: joinChars(picked), line: joinChars(line), cut };
}

/// Die Zeile mit der Stelle x darin (für Pfeile): Text mit „⟨hier⟩“ an der Stelle, höchstens `around` Zeichen davor und
/// danach
export function textAt(chars, row, x, around = 40) {
  const line = lineChars(chars, row);
  if (!line.length) return null;
  let k = line.findIndex((ch) => ch.x + ch.w / 2 > x);
  if (k < 0) k = line.length;
  const before = joinChars(line.slice(0, k)), after = joinChars(line.slice(k));
  const b = before.length > around ? "…" + before.slice(-around) : before;
  const a = after.length > around ? after.slice(0, around) + "…" : after;
  return { text: `${b} ⟨hier⟩ ${a}`.trim(), line: joinChars(line) };
}

// ---------- In der Quelle ----------

/// Wörter (Buchstaben und Ziffern, klein, Ligaturen aufgelöst)
const wordsIn = (s) => String(s || "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/// Eine Zeile LaTeX ohne Kommentar und ohne Befehlsnamen (was in ihren Klammern steht, bleibt)
function plainTeX(line) {
  return String(line).replace(/(^|[^\\])%.*$/, "$1").replace(/\\[a-zA-Z@]+\*?/g, " ").replace(/\\./g, " ");
}

/// Wo ein gedruckter Text in der Quelle steht: die Zeile(n) zwischen from − pad und to + pad, in denen seine Wörter in
/// dieser Reihenfolge vorkommen (SyncTeX nennt je gedruckter Zeile nur die Quellzeile, aus der das meiste stammt; ein
/// Absatz über mehrere Quellzeilen hat aber mehrere). Mehrere Funde: der nächste an from…to. {from, to, unique} oder null
export function locate(source, from, to, text, pad = 3) {
  if (typeof source !== "string" || !text || !(from > 0)) return null;
  const want = wordsIn(text);
  if (!want.length) return null;
  const lines = source.split("\n");
  const a = Math.max(1, Math.min(from, to) - pad), b = Math.min(lines.length, Math.max(from, to) + pad);
  const seq = [];
  for (let n = a; n <= b; n++) for (const w of wordsIn(plainTeX(lines[n - 1]))) seq.push({ w, n });
  const found = [];
  for (let i = 0; i + want.length <= seq.length; i++) {
    let k = 0;
    while (k < want.length && seq[i + k].w === want[k]) k++;
    if (k === want.length) found.push([seq[i].n, seq[i + want.length - 1].n]);
  }
  if (!found.length) return null;
  const mid = (from + to) / 2;
  found.sort((p, q) => Math.abs(p[0] - mid) - Math.abs(q[0] - mid));
  return { from: found[0][0], to: found[0][1], unique: found.length === 1 };
}

// ---------- Für Claude ----------

const quote = (s, max = 160) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return `„${t.length > max ? t.slice(0, max - 1) + "…" : t}“`;
};

/// Zeilenangabe: „main.tex, Zeile 57“, „…, Zeilen 57 und 58“, „…, Zeilen 57 bis 60“
function linesText(file, list) {
  const lines = [...new Set(list)].sort((a, b) => a - b);
  return lines.length === 1 ? `${file}, Zeile ${lines[0]}`
    : lines.length === 2 && lines[1] === lines[0] + 1 ? `${file}, Zeilen ${lines[0]} und ${lines[1]}`
    : `${file}, Zeilen ${lines[0]} bis ${lines[lines.length - 1]}`;
}

/// Quelle von Zeilen einer Markierung: „main.tex, Zeile 57“ (oder ohne Datei: „ohne Quellzeile“). found: je Zeile, wo
/// ihr Text in der Quelle steht (locate), sonst gilt die Zeile von SyncTeX
function where(rows, found = []) {
  const withFile = rows.map((r, i) => ({ r, f: found[i] })).filter(({ r }) => r.row.file && r.row.line > 0);
  if (!withFile.length) return "ohne Quellzeile";
  const files = [...new Set(withFile.map(({ r }) => r.row.file))];
  return files.map((file) => linesText(file, withFile.filter(({ r }) => r.row.file === file)
    .flatMap(({ r, f }) => (f ? [f.from, f.to] : [r.row.line])))).join("; ");
}

/// Die Zeilen für die Nachricht an Claude (ohne Überschrift), je Markierung eine. chars: Zeichen der Seite aus
/// STELLE_SCRIPT oder null (dann ohne gedruckten Text); source(Datei): ihr Text, wie er gesetzt wurde (genauere
/// Quellzeile, locate), oder null
export function describe(marks, chars, source = () => null) {
  const out = [];
  const have = Array.isArray(chars) && chars.length > 0;
  const find = (r, text) => {
    if (!r.row.file || !text) return null;
    let src = null;
    try { src = source(r.row.file); } catch {}
    return locate(src, r.row.lo ?? r.row.line, r.row.hi ?? r.row.line, text);
  };
  for (const m of marks) {
    const r0 = m.rows[0];
    if (!r0) continue;
    if (m.kind === "durch" || m.kind === "unter" || m.kind === "kreis") {
      const verb = { durch: "durchgestrichen", unter: "unterstrichen", kreis: "umkreist" }[m.kind];
      const parts = m.rows.map((r) => (have ? textBetween(chars, r.row, r.x0, r.x1) : null));
      const text = parts.filter((p) => p && p.text).map((p) => p.text).join(" … ");
      const lines = parts.filter((p) => p && p.line).map((p) => p.line);
      const found = m.rows.map((r, i) => find(r, parts[i]?.text));
      if (text) {
        out.push(`- ${verb} (${where(m.rows, found)}): ${quote(text)}` + (parts.some((p) => p?.cut) ? " (ein Wort am Rand nur zum Teil)" : "") +
          (lines.length ? `; die gedruckte Zeile: ${lines.map((l) => quote(l, 220)).join(" / ")}` : ""));
      } else {
        out.push(`- ${verb} (${where(m.rows)})` + (lines.length ? `, in der gedruckten Zeile ${lines.map((l) => quote(l, 220)).join(" / ")}` : "") +
          " (den Text genau unter dem Strich siehe stelle.png)");
      }
    } else if (m.kind === "quer") {
      const lines = have ? m.rows.map((r) => textBetween(chars, r.row, r.row.x, r.row.x + r.row.w)?.line).filter(Boolean) : [];
      out.push(`- ein Querstrich über ${m.rows.length} gedruckte Zeilen (${where(m.rows)})` +
        (lines.length ? `: von ${quote(lines[0], 120)} bis ${quote(lines[lines.length - 1], 120)}` : "") +
        " (wohl alle diese Zeilen gestrichen)");
    } else if (m.kind === "rand") {
      const lines = have ? m.rows.map((r) => textBetween(chars, r.row, r.row.x, r.row.x + r.row.w)?.line).filter(Boolean) : [];
      out.push(`- ein senkrechter Strich am ${m.side === "links" ? "linken" : "rechten"} Rand neben ${m.rows.length} ` +
        `gedruckte${m.rows.length === 1 ? "r Zeile" : "n Zeilen"} (${where(m.rows)})` +
        (lines.length ? `: von ${quote(lines[0], 120)} bis ${quote(lines[lines.length - 1], 120)}` : ""));
    } else if (m.kind === "pfeil" && m.at) {
      const t = have ? textAt(chars, m.at.row, m.at.x) : null;
      out.push(`- ein Strich vom Rand (wohl ein Pfeil) endet im Text (${where(m.rows)})` + (t ? ` bei ${quote(t.text, 200)}` : ""));
    }
  }
  return out;
}

// ---------- Bild der Stelle ----------

/// Ausschnitt für stelle.png (bp der Seite): die Markierung und die getroffenen Zeilen, dazu der gedruckte Text links und
/// rechts davon (ganze Breite des Satzspiegels) und oben und unten eine Zeile mehr
export function cropRect(anchor, marks, rows, page) {
  let x0 = anchor.x, y0 = anchor.y, x1 = anchor.x + anchor.w, y1 = anchor.y + anchor.h;
  for (const m of marks) {
    for (const { row } of m.rows) {
      x0 = Math.min(x0, row.x); x1 = Math.max(x1, row.x + row.w);
      y0 = Math.min(y0, row.top); y1 = Math.max(y1, row.bottom);
    }
  }
  for (const r of leafRows(rows, page.width)) {
    if (r.bottom >= y0 - 14 && r.top <= y1 + 14) { x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.w); }
  }
  x0 = Math.max(0, x0 - 10); y0 = Math.max(0, y0 - 18);
  x1 = Math.min(page.width, x1 + 10); y1 = Math.min(page.height, y1 + 18);
  if (!(x1 - x0 >= 4 && y1 - y0 >= 4)) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/// Pixel je bp für stelle.png: so groß, dass Claude das Bild unverkleinert sieht (lange Kante bis 1560, höchstens
/// 1,15 Megapixel), höchstens 4
export function scaleFor(rect) {
  return Math.max(1, Math.min(4, 1560 / Math.max(rect.w, rect.h), Math.sqrt(1.15e6 / Math.max(rect.w * rect.h, 1))));
}

/// Was STELLE_SCRIPT für das Bild braucht: die Striche in Bildpixeln (y nach oben, wie AppKit), Punkte ausgedünnt; die
/// der Markierung in ihrer Farbe, andere Notizen und Claudes Tinte blass. frame: die Markierung (pink umrandet)
export function imageJob(rect, k, strokes, anchor) {
  const X = (x) => Math.round(k * (x - rect.x) * 10) / 10;
  const Y = (y) => Math.round(k * (rect.y + rect.h - y) * 10) / 10;
  const out = [];
  for (const s of strokes) {
    if (!s || !Array.isArray(s.pts) || !s.pts.length) continue;
    const g = geometry(s.pts);
    if (!g || g.x1 < rect.x || g.x0 > rect.x + rect.w || g.y1 < rect.y || g.y0 > rect.y + rect.h) continue;
    const pts = [];
    let lx = null, ly = null;
    for (const [x, y] of s.pts) {
      const px = X(x), py = Y(y);
      if (lx !== null && Math.hypot(px - lx, py - ly) < 0.8) continue;
      pts.push(px, py);
      lx = px; ly = py;
    }
    const last = s.pts[s.pts.length - 1];
    if (pts.length < 4) pts.push(X(last[0]) + 0.01, Y(last[1]));
    const faint = !s.inLasso || s.claude;
    const alpha = (s.marker ? 0.4 : 1) * (faint ? 0.3 : 1) * s.c[3];
    out.push({ c: [s.c[0], s.c[1], s.c[2], Math.round(alpha * 1000) / 1000], w: Math.max(1.2, Math.round(s.w * k * 10) / 10), pts });
  }
  // Der Rahmen 4 bp außerhalb der Markierung: Liegt sie eng um einen einzigen Strich, säße er sonst auf dem Strich
  const P = 4;
  const frame = anchor ? { x: X(anchor.x - P), y: Y(anchor.y + anchor.h + P), w: Math.round((anchor.w + 2 * P) * k * 10) / 10,
    h: Math.round((anchor.h + 2 * P) * k * 10) / 10 } : null;
  return { rect, k, w: Math.round(rect.w * k), h: Math.round(rect.h * k), strokes: out, frame };
}

// ---------- macOS: PDFKit und AppKit über JavaScript for Automation ----------

// Skript für osascript, liegt als HOME/stelle.js. Aufruf: osascript -l JavaScript stelle.js <pdf> <auftrag.json>
// <bild.png>. auftrag.json: {page (ab 0), bands: [{x, y, w, h}] (bp, Seite oben links), bild: {rect: {x, y, w, h}, k, w,
// h, strokes: [{c: [r, g, b, a], w, pts: [x, y, …] (Bildpixel, y nach oben)}], frame: {x, y, w, h} (Bildpixel)} oder
// null}. Gibt aus: {zeichen: [{i, c, x, y, w, h}] (Nummer im Text der Seite, Zeichen, Rahmen oben links), bild: true,
// wenn bild.png geschrieben ist, zeichenFehler/bildFehler: was schiefging}
export const STELLE_SCRIPT = `// BetterNotes stelle v1
ObjC.import("Foundation");
ObjC.import("AppKit");
ObjC.import("PDFKit");
function run(argv) {
  const CROP = 1; // kPDFDisplayBoxCropBox
  const PNG = 4; // NSBitmapImageFileTypePNG
  const raw = $.NSString.stringWithContentsOfFileEncodingError(argv[1], $.NSUTF8StringEncoding, null);
  if (!raw || raw.isNil()) return JSON.stringify({ error: "Auftrag fehlt" });
  const job = JSON.parse(ObjC.unwrap(raw));
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!doc || doc.isNil()) return JSON.stringify({ error: "PDF lässt sich nicht öffnen" });
  // Zahlen aus PDFKit immer mit Number(): JXA gibt manche als Text zurück
  const n = Number(doc.pageCount), i = Number(job.page);
  if (!(i >= 0 && i < n)) return JSON.stringify({ error: "Seite fehlt" });
  const page = doc.pageAtIndex(i);
  const box = page.boundsForBox(CROP);
  const bx = Number(box.origin.x), by = Number(box.origin.y), bh = Number(box.size.height);
  const out = { zeichen: [], bild: false };
  try {
    const s = page.string;
    const text = s && !s.isNil() ? ObjC.unwrap(s) : "";
    const seen = {};
    for (const b of job.bands || []) {
      const sel = page.selectionForRect($.NSMakeRect(bx + b.x, by + bh - b.y - b.h, b.w, b.h));
      if (!sel || sel.isNil()) continue;
      const k = Number(sel.numberOfTextRangesOnPage(page));
      for (let r = 0; r < k; r++) {
        const range = sel.rangeAtIndexOnPage(r, page);
        const loc = Number(range.location), len = Number(range.length);
        for (let j = loc; j < loc + len && j < text.length && out.zeichen.length < 4000; j++) {
          if (seen[j]) continue;
          seen[j] = true;
          // Die Lage aus einer Auswahl genau dieses Zeichens, nicht characterBoundsAtIndex: Das zählt (macOS 27.2, PDFs
          // aus TeX) die Zeilenenden von page.string nicht mit und gab so das Kästchen eines späteren Zeichens, umso
          // weiter daneben, je tiefer die Zeile auf der Seite (RC-Runde 18.12.). Zeichen ohne Lage (Zeilenende) fallen weg
          const one = page.selectionForRange($.NSMakeRange(j, 1));
          if (!one || one.isNil()) continue;
          const cb = one.boundsForPage(page);
          const x = Number(cb.origin.x), y = Number(cb.origin.y), w = Number(cb.size.width), h = Number(cb.size.height);
          if (!(w > 0 || h > 0) || ![x, y, w, h].every(isFinite)) continue;
          out.zeichen.push({ i: j, c: text[j], x: x - bx, y: by + bh - y - h, w: w, h: h });
        }
      }
    }
  } catch (e) {
    out.zeichenFehler = String(e);
  }
  const B = job.bild;
  if (B) {
    try {
      const pw = Number(B.w), ph = Number(B.h), k = Number(B.k), R = B.rect;
      if (!(pw >= 1 && ph >= 1 && pw <= 6000 && ph <= 6000 && k > 0)) throw new Error("Größe");
      const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
        null, pw, ph, 8, 4, true, false, "NSDeviceRGBColorSpace", 0, 0);
      if (!rep || rep.isNil()) throw new Error("keine Bitmap");
      rep.setSize($.NSMakeSize(pw, ph));
      const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
      if (!ctx || ctx.isNil()) throw new Error("kein Grafikkontext");
      $.NSGraphicsContext.saveGraphicsState;
      $.NSGraphicsContext.setCurrentContext(ctx);
      try {
        $.NSColor.whiteColor.setFill;
        $.NSBezierPath.fillRect($.NSMakeRect(0, 0, pw, ph));
        // Die Seite: drawWithBox legt die CropBox nach (0, 0), y nach oben. Ein Punkt (u, v) darin liegt oben links bei
        // (u, bh - v), im Bild bei (k (u - R.x), k (R.y + R.h - bh + v))
        ctx.saveGraphicsState;
        const t = $.NSAffineTransform.transform;
        t.translateXByYBy(-k * R.x, k * (R.y + R.h - bh));
        t.scaleBy(k);
        t.concat;
        page.setDisplaysAnnotations(false);
        page.drawWithBoxToContext(CROP, ctx.CGContext);
        ctx.restoreGraphicsState;
        // Seine Striche, schon in Bildpixeln
        for (const st of B.strokes || []) {
          const p = st.pts;
          if (!p || p.length < 4) continue;
          const path = $.NSBezierPath.bezierPath;
          path.moveToPoint($.NSMakePoint(p[0], p[1]));
          for (let j = 2; j + 1 < p.length; j += 2) path.lineToPoint($.NSMakePoint(p[j], p[j + 1]));
          path.setLineWidth(Number(st.w));
          path.setLineCapStyle(1);
          path.setLineJoinStyle(1);
          $.NSColor.colorWithSRGBRedGreenBlueAlpha(st.c[0], st.c[1], st.c[2], st.c[3]).setStroke;
          path.stroke;
        }
        // Die Markierung pink umrandet (wie im Bild der Seite)
        if (B.frame) {
          const f = $.NSBezierPath.bezierPathWithRect($.NSMakeRect(B.frame.x, B.frame.y, B.frame.w, B.frame.h));
          f.setLineWidth(2);
          $.NSColor.colorWithSRGBRedGreenBlueAlpha(1, 0.12, 0.56, 0.9).setStroke;
          f.stroke;
        }
        ctx.flushGraphics;
      } finally {
        $.NSGraphicsContext.restoreGraphicsState;
      }
      const data = rep.representationUsingTypeProperties(PNG, $.NSDictionary.dictionary);
      if (!data || data.isNil() || !data.writeToFileAtomically(argv[2], true)) throw new Error("nicht geschrieben");
      out.bild = true;
    } catch (e) {
      out.bildFehler = String(e);
    }
  }
  return JSON.stringify(out);
}
`;

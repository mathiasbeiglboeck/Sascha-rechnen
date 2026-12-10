// BetterNotes – A4-Seiten ohne Rand untereinander (LaTeX-Ansicht „a4“, geladen von latex.mjs).
//
// Mathias' Wunsch (5.12.): Statt das Dokument eigens auf eine lange Seite zu setzen, wird das ganz normale A4-PDF
// gesetzt. Von jeder Seite bleibt nur der Satzspiegel (oberer und unterer Rand samt Kopf- und Fußzeile fallen weg). So
// sieht man genau das PDF, das die Koautoren sehen; links und rechts bleibt der Rand für Notizen.
// Bis 10.12. lagen diese Streifen nahtlos untereinander auf hohen Seiten (höchstens 14 400 pt, die Grenze von PDF): Ein
// Antrag mit 24 A4-Seiten waren im Notizbuch 2 Seiten von je bis zu 5 m. Mathias' Wunsch 10.12.: „alle LaTeX-Dokumente
// sollen ganz normale Länge haben“. Seitdem ist jeder Streifen eine eigene Seite (perPage); die hohen Seiten gibt es nur
// noch mit perPage: false (notizbuch.json "ansicht": "a4-hoch").
//
// Dieses Modul liest das A4-PDF (pdfTeX, XeTeX, LuaTeX: auch mit Objekt- und Querverweis-Strömen), macht aus jeder
// Seite ein Formular-XObject, das auf den Streifen beschnitten ist, und schreibt ein neues PDF. Links (\ref, \cite,
// URLs) wandern mit, ebenso die benannten Sprungziele. Dazu kommen die Linien „p. n“ am Anfang jeder A4-Seite, die
// Sprungmarken nbS<n> (Seitenübersicht der App) und nbTeX (Lasso-Menü Edit …), und oben rechts die graue Zeile „Built …“.
// Keine Abhängigkeiten außer Node.

import zlib from "node:zlib";

// ---------- PDF-Werte ----------

export class Ref { constructor(num, gen = 0) { this.num = num; this.gen = gen; } }
export class Name { constructor(name) { this.name = name; } }
export class Str { constructor(bytes) { this.bytes = bytes; } }
export class Keyword { constructor(word) { this.word = word; } }
export class Dict {
  constructor(entries) { this.map = new Map(entries || []); }
  get(k) { return this.map.get(k); }
  set(k, v) { this.map.set(k, v); return this; }
  has(k) { return this.map.has(k); }
  delete(k) { this.map.delete(k); }
}
export class Stream { constructor(dict, raw) { this.dict = dict; this.raw = raw; } }

const isWS = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelim = (c) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d ||
  c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;

// ---------- Lesen ----------

class Parser {
  constructor(buf, pos = 0) { this.buf = buf; this.pos = pos; }

  skip() {
    const b = this.buf;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (isWS(c)) this.pos++;
      else if (c === 0x25) { while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++; }
      else break;
    }
  }

  regular() {
    const b = this.buf, start = this.pos;
    while (this.pos < b.length && !isWS(b[this.pos]) && !isDelim(b[this.pos])) this.pos++;
    return b.toString("latin1", start, this.pos);
  }

  value() {
    this.skip();
    const b = this.buf;
    const c = b[this.pos];
    if (c === undefined) throw new Error("PDF endet mitten in einem Objekt");
    if (c === 0x2f) { this.pos++; return new Name(this.name()); }
    if (c === 0x28) return this.literal();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) { this.pos += 2; return this.dict(); }
      return this.hex();
    }
    if (c === 0x5b) {
      this.pos++;
      const arr = [];
      for (let guard = 0; guard < 10_000_000; guard++) {
        this.skip();
        if (b[this.pos] === 0x5d) { this.pos++; return arr; }
        if (this.pos >= b.length) throw new Error("Feld ohne ]");
        arr.push(this.value());
      }
    }
    const tok = this.regular();
    if (!tok) { this.pos++; throw new Error(`Unerwartetes Zeichen ${String.fromCharCode(c)} bei ${this.pos - 1}`); }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
      const n = Number(tok);
      if (/^\d+$/.test(tok)) {
        // Vielleicht ein Verweis „n g R“
        const save = this.pos;
        this.skip();
        const g = this.regular();
        if (/^\d+$/.test(g)) {
          this.skip();
          if (b[this.pos] === 0x52 && (this.pos + 1 >= b.length || isWS(b[this.pos + 1]) || isDelim(b[this.pos + 1]))) {
            this.pos++;
            return new Ref(n, Number(g));
          }
        }
        this.pos = save;
      }
      return n;
    }
    if (tok === "true") return true;
    if (tok === "false") return false;
    if (tok === "null") return null;
    return new Keyword(tok);
  }

  name() {
    const raw = this.regular();
    return raw.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }

  literal() {
    const b = this.buf;
    this.pos++;
    const out = [];
    let depth = 1;
    while (this.pos < b.length) {
      let c = b[this.pos++];
      if (c === 0x5c) {
        c = b[this.pos++];
        const map = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 };
        if (map[c] !== undefined) out.push(map[c]);
        else if (c >= 0x30 && c <= 0x37) {
          let v = c - 0x30;
          for (let k = 0; k < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; k++) v = v * 8 + (b[this.pos++] - 0x30);
          out.push(v & 255);
        } else if (c === 13) { if (b[this.pos] === 10) this.pos++; } // Zeilenfortsetzung
        else if (c === 10) { /* Zeilenfortsetzung */ }
        else out.push(c);
        continue;
      }
      if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) return new Str(Buffer.from(out));
      out.push(c);
    }
    throw new Error("Zeichenkette ohne Ende");
  }

  hex() {
    const b = this.buf;
    this.pos++;
    let digits = "";
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++];
      if (!isWS(c)) digits += String.fromCharCode(c);
    }
    this.pos++;
    if (digits.length % 2) digits += "0";
    return new Str(Buffer.from(digits, "hex"));
  }

  dict() {
    const b = this.buf;
    const d = new Dict();
    for (let guard = 0; guard < 1_000_000; guard++) {
      this.skip();
      if (b[this.pos] === 0x3e && b[this.pos + 1] === 0x3e) { this.pos += 2; return d; }
      if (this.pos >= b.length) throw new Error("Wörterbuch ohne >>");
      const key = this.value();
      if (!(key instanceof Name)) throw new Error("Schlüssel im Wörterbuch ist kein Name");
      d.set(key.name, this.value());
    }
    throw new Error("Wörterbuch zu groß");
  }
}

function inflate(buf) {
  try { return zlib.inflateSync(buf); } catch {
    return zlib.inflateSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  }
}

/// PNG-Prädiktoren (Querverweis-Ströme von pdfTeX: /Predictor 12)
function unpredict(data, parms) {
  const num = (v) => (typeof v === "number" ? v : null);
  const pred = num(parms.get("Predictor")) || 1;
  if (pred === 1) return data;
  if (pred < 10) throw new Error(`TIFF-Prädiktor ${pred} nicht unterstützt`);
  const colors = num(parms.get("Colors")) || 1, bpc = num(parms.get("BitsPerComponent")) || 8;
  const cols = num(parms.get("Columns")) || 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * cols) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = Buffer.alloc(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)];
    const src = r * (rowLen + 1) + 1, dst = r * rowLen, up = dst - rowLen;
    for (let i = 0; i < rowLen; i++) {
      const raw = data[src + i];
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const above = r > 0 ? out[up + i] : 0;
      const ul = r > 0 && i >= bpp ? out[up + i - bpp] : 0;
      let v;
      if (type === 0) v = raw;
      else if (type === 1) v = raw + left;
      else if (type === 2) v = raw + above;
      else if (type === 3) v = raw + ((left + above) >> 1);
      else if (type === 4) {
        const p = left + above - ul;
        const pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? above : ul);
      } else throw new Error(`PNG-Prädiktor ${type} unbekannt`);
      out[dst + i] = v & 255;
    }
  }
  return out;
}

export class PDFReader {
  constructor(buf) {
    this.buf = buf;
    this.xref = new Map(); // Nummer → {type: 0} | {type: 1, offset} | {type: 2, stm, idx}
    this.cache = new Map();
    this.objStms = new Map();
    this.trailer = null;
    this.readXref();
  }

  resolve(v) {
    for (let guard = 0; v instanceof Ref && guard < 32; guard++) v = this.get(v.num);
    return v;
  }

  get(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    this.cache.set(num, null); // gegen Schleifen
    const e = this.xref.get(num);
    let v = null;
    if (e && e.type === 1) v = this.readAt(e.offset).value;
    else if (e && e.type === 2) v = this.fromObjStm(e.stm, num);
    this.cache.set(num, v);
    return v;
  }

  /// Stromdaten, entpackt (nur FlateDecode, mit Prädiktor)
  decode(stream) {
    let data = stream.raw;
    const filters = this.resolve(stream.dict.get("Filter"));
    const parms = this.resolve(stream.dict.get("DecodeParms"));
    if (!filters) return data;
    const fl = Array.isArray(filters) ? filters : [filters];
    const pl = Array.isArray(parms) ? parms : [parms];
    fl.forEach((f, i) => {
      const name = this.resolve(f)?.name;
      if (name !== "FlateDecode" && name !== "Fl") throw new Error(`Filter ${name} nicht unterstützt`);
      data = inflate(data);
      const p = this.resolve(pl[i]);
      if (p instanceof Dict) data = unpredict(data, p);
    });
    return data;
  }

  readAt(offset) {
    const p = new Parser(this.buf, offset);
    const num = p.value(), gen = p.value(), kw = p.value();
    if (typeof num !== "number" || typeof gen !== "number" || !(kw instanceof Keyword) || kw.word !== "obj") {
      throw new Error(`Kein Objekt bei ${offset}`);
    }
    let value = p.value();
    p.skip();
    if (value instanceof Dict && this.buf.toString("latin1", p.pos, p.pos + 6) === "stream") {
      p.pos += 6;
      if (this.buf[p.pos] === 13) p.pos++;
      if (this.buf[p.pos] === 10) p.pos++;
      const start = p.pos;
      let len = value.get("Length");
      if (len instanceof Ref) {
        const e = this.xref.get(len.num);
        len = e ? this.get(len.num) : null;
      }
      let end = typeof len === "number" ? start + len : -1;
      if (end < start || end > this.buf.length || !this.endstreamAt(end)) {
        const idx = this.buf.indexOf("endstream", start, "latin1");
        if (idx < 0) throw new Error("endstream fehlt");
        end = idx;
        if (this.buf[end - 1] === 10) end--;
        if (this.buf[end - 1] === 13) end--;
      }
      value = new Stream(value, this.buf.subarray(start, end));
    }
    return { num, gen, value };
  }

  endstreamAt(pos) {
    let i = pos;
    while (i < this.buf.length && isWS(this.buf[i])) i++;
    return this.buf.toString("latin1", i, i + 9) === "endstream";
  }

  fromObjStm(stmNum, num) {
    let entry = this.objStms.get(stmNum);
    if (!entry) {
      const stm = this.get(stmNum);
      if (!(stm instanceof Stream)) return null;
      const data = this.decode(stm);
      const n = stm.dict.get("N"), first = stm.dict.get("First");
      const head = new Parser(data, 0);
      const offsets = new Map();
      for (let i = 0; i < n; i++) {
        const objNum = head.value(), off = head.value();
        offsets.set(objNum, first + off);
      }
      entry = { data, offsets };
      this.objStms.set(stmNum, entry);
    }
    const off = entry.offsets.get(num);
    if (off === undefined) return null;
    return new Parser(entry.data, off).value();
  }

  readXref() {
    const tail = this.buf.toString("latin1", Math.max(0, this.buf.length - 4096));
    const all = [...tail.matchAll(/startxref\s+(\d+)/g)];
    if (!all.length) throw new Error("startxref fehlt");
    let offset = Number(all[all.length - 1][1]);
    const seen = new Set();
    while (offset !== null && !seen.has(offset) && offset < this.buf.length) {
      seen.add(offset);
      let trailer;
      const p = new Parser(this.buf, offset);
      p.skip();
      if (this.buf.toString("latin1", p.pos, p.pos + 4) === "xref") {
        p.pos += 4;
        for (;;) {
          p.skip();
          const save = p.pos;
          const tok = p.regular();
          if (tok === "trailer") { trailer = p.value(); break; }
          if (!/^\d+$/.test(tok)) { p.pos = save; throw new Error("Querverweistabelle kaputt"); }
          p.skip();
          const start = Number(tok), count = Number(p.regular());
          for (let i = 0; i < count; i++) {
            p.skip();
            const off = Number(p.regular());
            p.skip();
            const gen = Number(p.regular());
            p.skip();
            const kind = p.regular();
            const n = start + i;
            if (this.xref.has(n)) continue;
            this.xref.set(n, kind === "n" ? { type: 1, offset: off, gen } : { type: 0 });
          }
        }
        const stm = trailer.get("XRefStm");
        if (typeof stm === "number") {
          try { this.xrefStream(this.readAt(stm).value); } catch {}
        }
      } else {
        const stream = this.readAt(offset).value;
        if (!(stream instanceof Stream)) throw new Error("Querverweis-Strom fehlt");
        trailer = stream.dict;
        this.xrefStream(stream);
      }
      if (!this.trailer) this.trailer = trailer;
      const prev = trailer.get("Prev");
      offset = typeof prev === "number" ? prev : null;
    }
    if (!this.trailer) throw new Error("Trailer fehlt");
  }

  xrefStream(stream) {
    const d = stream.dict;
    const data = this.decode(stream);
    const W = d.get("W"), size = d.get("Size");
    const index = d.get("Index") || [0, size];
    let pos = 0;
    const field = (w) => { let v = 0; for (let i = 0; i < w; i++) v = v * 256 + data[pos++]; return v; };
    for (let k = 0; k + 1 < index.length; k += 2) {
      const start = index[k], count = index[k + 1];
      for (let i = 0; i < count; i++) {
        if (pos >= data.length) return;
        const t = W[0] ? field(W[0]) : 1;
        const f2 = field(W[1]);
        const f3 = W[2] ? field(W[2]) : 0;
        const n = start + i;
        if (this.xref.has(n)) continue;
        if (t === 1) this.xref.set(n, { type: 1, offset: f2, gen: f3 });
        else if (t === 2) this.xref.set(n, { type: 2, stm: f2, idx: f3 });
        else this.xref.set(n, { type: 0 });
      }
    }
  }

  catalog() { return this.resolve(this.trailer.get("Root")); }

  /// Alle Seiten in Reihenfolge, mit geerbten Einträgen: [{ref, dict, Resources, MediaBox, CropBox, Rotate}]
  pages() {
    const out = [];
    const seen = new Set();
    const walk = (ref, inherited, depth) => {
      if (ref instanceof Ref) {
        if (seen.has(ref.num)) return;
        seen.add(ref.num);
      }
      const node = this.resolve(ref);
      if (!(node instanceof Dict) || depth > 64) return;
      const inh = { ...inherited };
      for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"]) if (node.has(k)) inh[k] = node.get(k);
      const kids = this.resolve(node.get("Kids"));
      const type = this.resolve(node.get("Type"));
      if (Array.isArray(kids) && type?.name !== "Page") {
        for (const k of kids) walk(k, inh, depth + 1);
      } else out.push({ ref: ref instanceof Ref ? ref : null, dict: node, ...inh });
    };
    walk(this.catalog().get("Pages"), {}, 0);
    return out;
  }
}

// ---------- Schreiben ----------

function fmtNum(v) {
  if (!Number.isFinite(v)) return "0";
  if (Number.isInteger(v)) return String(v);
  let s = v.toFixed(5);
  s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

function escName(name) {
  const bytes = Buffer.from(name, "latin1");
  let out = "";
  for (const c of bytes) {
    if (c < 0x21 || c > 0x7e || c === 0x23 || isDelim(c)) out += "#" + c.toString(16).padStart(2, "0");
    else out += String.fromCharCode(c);
  }
  return out;
}

export function ser(v) {
  if (v === null || v === undefined) return "null";
  if (v === true) return "true";
  if (v === false) return "false";
  if (typeof v === "number") return fmtNum(v);
  if (v instanceof Ref) return `${v.num} ${v.gen || 0} R`;
  if (v instanceof Name) return "/" + escName(v.name);
  if (v instanceof Str) return "<" + v.bytes.toString("hex") + ">";
  if (Array.isArray(v)) return "[" + v.map(ser).join(" ") + "]";
  if (v instanceof Dict) return "<<" + [...v.map].map(([k, x]) => "/" + escName(k) + " " + ser(x)).join(" ") + ">>";
  if (v instanceof Keyword) return v.word;
  throw new Error("Unbekannter PDF-Wert");
}

class Writer {
  constructor(reader) {
    this.r = reader;
    this.objects = [];
    this.memo = new Map(); // alte Nummer → neue
  }
  alloc() { this.objects.push(null); return this.objects.length; }
  set(num, value) { this.objects[num - 1] = value; }
  add(value) { const n = this.alloc(); this.set(n, value); return new Ref(n); }

  /// Tiefe Kopie aus dem A4-PDF; Verweise auf Seiten oder den Seitenbaum fallen weg (null)
  copy(v) {
    if (v instanceof Ref) return this.copyRef(v);
    if (Array.isArray(v)) return v.map((x) => this.copy(x));
    if (v instanceof Dict) {
      const d = new Dict();
      for (const [k, x] of v.map) d.set(k, this.copy(x));
      return d;
    }
    if (v instanceof Stream) return new Stream(this.copy(v.dict), v.raw);
    return v;
  }

  copyRef(ref) {
    if (this.memo.has(ref.num)) {
      const n = this.memo.get(ref.num);
      return n ? new Ref(n) : null;
    }
    const orig = this.r.get(ref.num);
    const type = orig instanceof Dict ? orig.get("Type") : null;
    if (type instanceof Name && (type.name === "Page" || type.name === "Pages" || type.name === "Catalog")) {
      this.memo.set(ref.num, 0);
      return null;
    }
    const n = this.alloc();
    this.memo.set(ref.num, n);
    this.set(n, this.copy(orig));
    return new Ref(n);
  }

  toBuffer(root) {
    const parts = [Buffer.from("%PDF-1.5\n%\xE2\xE3\xCF\xD3\n", "latin1")];
    let pos = parts[0].length;
    const offsets = [];
    this.objects.forEach((v, i) => {
      const num = i + 1;
      let chunk;
      if (v instanceof Stream) {
        const d = new Dict(v.dict.map);
        d.set("Length", v.raw.length);
        chunk = Buffer.concat([Buffer.from(`${num} 0 obj\n${ser(d)}\nstream\n`, "latin1"), v.raw,
          Buffer.from("\nendstream\nendobj\n", "latin1")]);
      } else {
        chunk = Buffer.from(`${num} 0 obj\n${ser(v)}\nendobj\n`, "latin1");
      }
      offsets.push(pos);
      parts.push(chunk);
      pos += chunk.length;
    });
    let xref = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f\r\n`;
    for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n\r\n`;
    xref += `trailer\n<</Size ${this.objects.length + 1} /Root ${root.num} 0 R>>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(Buffer.from(xref, "latin1"));
    return Buffer.concat(parts);
  }
}

// ---------- Helvetica für Linien und graue Zeile ----------

// Breiten (1/1000 em) der Zeichen 32–126 von Helvetica bzw. Helvetica-Bold (Adobe-Metriken)
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260,
  334, 584];

/// Text in WinAnsi (· = 0xB7), unbekannte Zeichen als „?“
function winAnsi(text) {
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) out.push(c);
    else if (c === 0xb7 || c === 0x22c5) out.push(0xb7);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else out.push(0x3f);
  }
  return Buffer.from(out);
}

function textWidth(bytes, size) {
  let w = 0;
  for (const c of bytes) w += c >= 32 && c <= 126 ? HELV[c - 32] : c === 0xb7 ? 278 : 556;
  return (w * size) / 1000;
}

// ---------- Stapeln ----------

const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/// Baut aus dem A4-PDF das gestapelte. opts:
///   crops: je A4-Seite {top, bottom} in bp ab der Oberkante der Seite (fehlt: ganze Seite), oder eine Funktion, die
///          sie aus den Höhen der Seiten (bp) berechnet
///   stand: Text der grauen Zeile oben rechts (oder null), maxHeight (14 400), marks (Linien „p. n“, an)
///   perPage: jede A4-Seite (ihr Streifen samt seinen Lücken) auf eine eigene Seite, statt so viele Streifen wie
///          passen nahtlos auf eine hohe Seite (seit 10.12. im Notizbuch)
///   gaps: Lücken (Mathias' Wunsch 6.12.): [{id, a4 (Index der A4-Seite), at (bp ab Oberkante der A4-Seite), h (bp)}]. Der
///          Streifen der Seite wird bei `at` geteilt und dort h leerer Raum eingefügt (gedrehte Seiten: am Ende der Seite)
///   endSpace: leerer Raum (bp) nach dem letzten Streifen, zum Weiterschreiben am Ende des Dokuments
/// Ergebnis: {pdf (Buffer), pages: [{width, height}] je hoher Seite, place: je A4-Seite {tall (ab 1), y (bp ab Oberkante
/// der hohen Seite, wo der Streifen beginnt), top, bottom (der Streifen auf der A4-Seite)}, segments: die Stücke der
/// Streifen [{i (A4-Seite), tall, y, top, bottom}], gaps: [{id, tall, y, h}] wo die Lücken liegen, end: {tall, y, h} der
/// Raum am Ende (oder null), a4: Zahl der A4-Seiten}
export function stack(a4bytes, opts = {}) {
  const r = new PDFReader(a4bytes);
  const pages = r.pages();
  if (!pages.length) throw new Error("PDF ohne Seiten");
  const maxHeight = opts.maxHeight || 14400;
  const perPage = !!opts.perPage;
  // Oben auf der ersten Seite Platz für die graue Zeile, auf jeder weiteren für „p. n“; unten etwas Luft (je Seite eine
  // A4-Seite: weniger, die App setzt ohnehin 6 Punkte Abstand zwischen die Seiten)
  const topFirst = opts.topFirst ?? 24, topNext = opts.topNext ?? 16, bottomBand = opts.bottomBand ?? (perPage ? 8 : 12);
  const w = new Writer(r);

  // Maße je A4-Seite
  const info = pages.map((pg) => {
    const box = r.resolve(pg.CropBox) || r.resolve(pg.MediaBox) || [0, 0, 595.276, 841.89];
    const media = r.resolve(pg.MediaBox) || box;
    const b = (Array.isArray(box) && box.length >= 4 ? box : media).map((x) => num(r.resolve(x)));
    const x0 = Math.min(b[0], b[2]), x1 = Math.max(b[0], b[2]), y0 = Math.min(b[1], b[3]), y1 = Math.max(b[1], b[3]);
    const rot = ((num(r.resolve(pg.Rotate)) % 360) + 360) % 360;
    const pw = x1 - x0, ph = y1 - y0;
    const rotated = rot === 90 || rot === 270;
    return { pg, x0, x1, y0, y1, rot, dw: rotated ? ph : pw, dh: rotated ? pw : ph };
  });
  // Streifen: opts.crops (Feld, oder Funktion der Seitenhöhen); gedrehte Seiten bleiben ganz
  const crops = typeof opts.crops === "function" ? opts.crops(info.map((p) => p.dh)) : opts.crops;
  info.forEach((p, i) => {
    const c = p.rot === 0 && crops && crops[i];
    p.top = c ? Math.max(0, Math.min(num(c.top), p.dh - 1)) : 0;
    p.bottom = c ? Math.max(p.top + 1, Math.min(num(c.bottom, p.dh), p.dh)) : p.dh;
  });
  const width = Math.max(...info.map((p) => p.dw));

  // Stücke der Streifen: je A4-Seite eines, an Lücken geteilt (nach jedem Stück die Lücken an seinem unteren Ende)
  const gapList = (Array.isArray(opts.gaps) ? opts.gaps : [])
    .filter((g) => g && info[g.a4] && num(g.h) > 0)
    .map((g) => ({ id: String(g.id), a4: g.a4, at: num(g.at), h: Math.min(num(g.h), maxHeight / 2) }));
  const segs = [];
  info.forEach((p, i) => {
    const here = gapList.filter((g) => g.a4 === i)
      .map((g) => ({ ...g, at: p.rot === 0 ? Math.max(p.top, Math.min(g.at, p.bottom)) : p.bottom }))
      .sort((a, b) => a.at - b.at);
    let seg = { i, top: p.top, bottom: p.bottom, gaps: [] };
    for (const g of here) {
      if (g.at > seg.top + 0.01) {
        // Schnitt: das Stück bis hierher, die Lücke danach
        seg.bottom = g.at;
        seg.gaps.push(g);
        segs.push(seg);
        seg = { i, top: g.at, bottom: p.bottom, gaps: [] };
      } else if (segs.length) {
        // Gleiche Stelle wie die Lücke davor (oder ganz oben auf der Seite): nach dem Stück davor
        segs[segs.length - 1].gaps.push(g);
      } else {
        (seg.lead = seg.lead || []).push(g);
      }
    }
    // Ein leeres Reststück (Schnitt ganz unten) nur, wenn die Seite sonst keines hätte
    if (seg.bottom - seg.top > 0.01 || seg.lead || !segs.some((x) => x.i === i)) segs.push(seg);
  });

  // Verteilen auf die Seiten: je A4-Seite eine (perPage), sonst so viele Streifen wie auf eine hohe Seite passen
  const talls = [];
  let cur = { items: [], y: topFirst };
  const place = [];
  const gapsOut = [];
  const newTall = () => {
    cur.height = cur.y + bottomBand;
    talls.push(cur);
    cur = { items: [], y: topNext };
  };
  let prevA4 = -1;
  for (const s of segs) {
    const h = s.bottom - s.top;
    const lead = (s.lead || []).reduce((a, g) => a + g.h, 0);
    const after = s.gaps.reduce((a, g) => a + g.h, 0);
    // Das erste Stück einer A4-Seite beginnt mit perPage eine neue Seite; die übrigen Stücke derselben A4-Seite (an Lücken
    // geteilt) bleiben auf ihr, solange sie unter der Grenze von PDF bleibt
    const freshA4 = perPage && s.i !== prevA4;
    prevA4 = s.i;
    if (cur.items.length && (freshA4 || cur.y + lead + h + after + bottomBand > maxHeight)) newTall();
    for (const g of s.lead || []) { gapsOut.push({ id: g.id, tall: talls.length + 1, y: cur.y, h: g.h }); cur.y += g.h; }
    s.tall = talls.length + 1;
    s.y = cur.y;
    cur.items.push({ i: s.i, y: cur.y, seg: s });
    if (!place[s.i]) place[s.i] = { tall: s.tall, y: cur.y, top: s.top, bottom: info[s.i].bottom };
    cur.y += h;
    for (const g of s.gaps) { gapsOut.push({ id: g.id, tall: s.tall, y: cur.y, h: g.h }); cur.y += g.h; }
  }
  let end = null;
  const endSpace = Math.max(0, Math.min(num(opts.endSpace), maxHeight / 4));
  if (endSpace > 0) {
    if (cur.y + endSpace + bottomBand > maxHeight) newTall();
    end = { tall: talls.length + 1, y: cur.y, h: endSpace };
    cur.y += endSpace;
  }
  cur.height = cur.y + bottomBand;
  talls.push(cur);
  talls.forEach((t) => { t.height = Math.min(Math.max(t.height, 50), maxHeight); });

  // Gerüst: Katalog, Seitenbaum, hohe Seiten (Nummern zuerst, damit Ziele auf sie zeigen können)
  const catalogRef = new Ref(w.alloc());
  const pagesRef = new Ref(w.alloc());
  const tallRefs = talls.map(() => new Ref(w.alloc()));
  const pageNum = new Map(); // alte Seitennummer → A4-Index
  info.forEach((p, i) => { if (p.pg.ref) pageNum.set(p.pg.ref.num, i); });

  /// Ein Punkt der A4-Seite (PDF-Koordinaten) auf seiner hohen Seite, für ein Stück ihres Streifens (oder die Seite i:
  /// ihr erstes Stück)
  const firstSeg = (i) => segs.find((s) => s.i === i);
  const matrixFor = (sg) => {
    const pl = typeof sg === "number" ? firstSeg(sg) : sg;
    const p = info[pl.i], th = talls[pl.tall - 1].height;
    // Seite → angezeigte Seite (Ursprung unten links, Breite dw, Höhe dh)
    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
    let m;
    if (p.rot === 90) m = [0, -1, 1, 0, 0, pw];
    else if (p.rot === 180) m = [-1, 0, 0, -1, pw, ph];
    else if (p.rot === 270) m = [0, 1, -1, 0, ph, 0];
    else m = [1, 0, 0, 1, 0, 0];
    // zuerst (x0, y0) in den Ursprung, dann drehen, dann auf die hohe Seite: dort liegt die Oberkante des Stücks
    // (pl.top ab Oberkante der angezeigten Seite) bei th - pl.y. Nicht die des ganzen Streifens (p.top): Ein Stück unter
    // einer Lücke begann sonst um pl.top - p.top zu tief (RC-Runde 6.12.: rund 213 bp zu viel Raum, die Seite darunter
    // überdeckt, eine zweite Lücke ohne Raum)
    const tx = m[0] * -p.x0 + m[2] * -p.y0 + m[4];
    const ty = m[1] * -p.x0 + m[3] * -p.y0 + m[5];
    const shiftY = th - pl.y - (p.dh - pl.top);
    return [m[0], m[1], m[2], m[3], tx, ty + shiftY];
  };
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  // Formular-XObject je A4-Seite, auf den Streifen beschnitten
  const formRefs = info.map((p, i) => {
    const pg = p.pg;
    const contents = r.resolve(pg.dict.get("Contents"));
    const list = (Array.isArray(contents) ? contents : [pg.dict.get("Contents")]).map((x) => r.resolve(x))
      .filter((x) => x instanceof Stream);
    let raw, filter = null, parms = null;
    if (list.length === 1) {
      raw = list[0].raw;
      filter = w.copy(list[0].dict.get("Filter"));
      parms = w.copy(list[0].dict.get("DecodeParms"));
    } else {
      raw = zlib.deflateSync(Buffer.concat(list.flatMap((s) => [r.decode(s), Buffer.from("\n")])));
      filter = new Name("FlateDecode");
    }
    // BBox in Seitenkoordinaten: der Streifen (angezeigt von top bis bottom), bei gedrehten Seiten die ganze Seite
    const bbox = p.rot === 0 ? [p.x0, p.y1 - p.bottom, p.x1, p.y1 - p.top] : [p.x0, p.y0, p.x1, p.y1];
    const d = new Dict([["Type", new Name("XObject")], ["Subtype", new Name("Form")], ["FormType", 1],
      ["BBox", bbox], ["Matrix", [1, 0, 0, 1, 0, 0]]]);
    const res = w.copy(pg.Resources);
    d.set("Resources", res || new Dict());
    const group = pg.dict.get("Group");
    if (group) d.set("Group", w.copy(group));
    if (filter) d.set("Filter", filter);
    if (parms) d.set("DecodeParms", parms);
    return w.add(new Stream(d, raw));
  });
  const anyGroup = info.some((p) => p.pg.dict.get("Group"));

  // Schriften für Linien und graue Zeile
  const font = (base) => w.add(new Dict([["Type", new Name("Font")], ["Subtype", new Name("Type1")],
    ["BaseFont", new Name(base)], ["Encoding", new Name("WinAnsiEncoding")]]));
  const boldRef = font("Helvetica-Bold"), regularRef = font("Helvetica");

  // Ziele umrechnen: [Seite /XYZ links oben Zoom] usw. → hohe Seite
  /// Das Stück der Seite i, in dem y (PDF-Koordinaten der A4-Seite) liegt (darüber: das erste, darunter: das letzte)
  const segAt = (i, y) => {
    const p = info[i], list = segs.filter((s) => s.i === i);
    if (p.rot !== 0 || list.length === 1) return list[0];
    const fromTop = p.y1 - y;
    return list.find((s) => fromTop < s.bottom) || list[list.length - 1];
  };
  const yOn = (i, y) => {
    const pl = segAt(i, y), m = matrixFor(pl), p = info[i], th = talls[pl.tall - 1].height;
    const out = apply(m, p.x0, y)[1];
    const hi = th - pl.y, lo = th - pl.y - (pl.bottom - pl.top);
    return p.rot === 0 ? Math.min(hi, Math.max(lo, out)) : out;
  };
  const remapDest = (dest) => {
    const d = r.resolve(dest);
    if (d instanceof Str || d instanceof Name) return d; // benannt: im Namensbaum umgerechnet
    if (!Array.isArray(d) || !d.length) return null;
    const pref = d[0];
    const i = pref instanceof Ref ? pageNum.get(pref.num) : typeof pref === "number" ? pref : undefined;
    if (i === undefined || !info[i]) return null;
    const n = (k) => r.resolve(d[k]);
    const kind = r.resolve(d[1])?.name || "Fit";
    // Das Stück, in dem das Ziel liegt (XYZ, FitH: ihre Oberkante; sonst der Anfang der Seite)
    const at = kind === "XYZ" && typeof n(3) === "number" ? segAt(i, n(3))
      : (kind === "FitH" || kind === "FitBH") && typeof n(2) === "number" ? segAt(i, n(2)) : firstSeg(i);
    const tall = tallRefs[at.tall - 1];
    const topOfStrip = talls[at.tall - 1].height - at.y;
    if (kind === "XYZ") {
      const top = n(3);
      return [tall, new Name("XYZ"), typeof n(2) === "number" ? n(2) : null,
        typeof top === "number" ? yOn(i, top) : topOfStrip, typeof n(4) === "number" ? n(4) : null];
    }
    if (kind === "FitH" || kind === "FitBH") {
      const top = n(2);
      return [tall, new Name(kind), typeof top === "number" ? yOn(i, top) : topOfStrip];
    }
    if (kind === "FitR") {
      const y1 = yOn(i, num(n(3))), y2 = yOn(i, num(n(5)));
      return [tall, new Name("FitR"), num(n(2)), Math.min(y1, y2), num(n(4)), Math.max(y1, y2)];
    }
    if (kind === "FitV" || kind === "FitBV") return [tall, new Name(kind), num(n(2))];
    return [tall, new Name("XYZ"), null, topOfStrip, null];
  };

  // Links je A4-Seite → je hohe Seite
  const annots = talls.map(() => []);
  info.forEach((p, i) => {
    if (p.rot !== 0) return;
    const list = r.resolve(p.pg.dict.get("Annots"));
    if (!Array.isArray(list)) return;
    for (const a0 of list) {
      const a = r.resolve(a0);
      if (!(a instanceof Dict) || r.resolve(a.get("Subtype"))?.name !== "Link") continue;
      const rect = r.resolve(a.get("Rect"));
      if (!Array.isArray(rect) || rect.length < 4) continue;
      const rr = rect.map((x) => num(r.resolve(x)));
      // Das Stück, in dem die Oberkante des Links liegt
      const pl = segAt(i, Math.max(rr[1], rr[3]));
      const m = matrixFor(pl);
      const th = talls[pl.tall - 1].height;
      const hi = th - pl.y, lo = th - pl.y - (pl.bottom - pl.top);
      const [ax, ay] = apply(m, rr[0], rr[1]), [bx, by] = apply(m, rr[2], rr[3]);
      let ylo = Math.min(ay, by), yhi = Math.max(ay, by);
      if (yhi <= lo || ylo >= hi) continue; // im weggeschnittenen Rand
      ylo = Math.max(ylo, lo);
      yhi = Math.min(yhi, hi);
      const d = new Dict([["Type", new Name("Annot")], ["Subtype", new Name("Link")],
        ["Rect", [Math.min(ax, bx), ylo, Math.max(ax, bx), yhi]]]);
      for (const k of ["Border", "BS", "C", "H"]) if (a.has(k)) d.set(k, w.copy(a.get(k)));
      if (!a.has("Border") && !a.has("BS")) d.set("Border", [0, 0, 0]);
      const qp = r.resolve(a.get("QuadPoints"));
      if (Array.isArray(qp) && qp.length % 2 === 0) {
        const out = [];
        for (let k = 0; k < qp.length; k += 2) out.push(...apply(m, num(r.resolve(qp[k])), num(r.resolve(qp[k + 1]))));
        d.set("QuadPoints", out);
      }
      if (a.has("Dest")) {
        const dest = remapDest(a.get("Dest"));
        if (!dest) continue;
        d.set("Dest", dest instanceof Str || dest instanceof Name ? w.copy(dest) : dest);
      } else if (a.has("A")) {
        const act = r.resolve(a.get("A"));
        if (!(act instanceof Dict)) continue;
        const s = r.resolve(act.get("S"))?.name;
        if (s === "GoTo") {
          const dest = remapDest(act.get("D"));
          if (!dest) continue;
          d.set("A", new Dict([["S", new Name("GoTo")], ["D", dest instanceof Str || dest instanceof Name ? w.copy(dest) : dest]]));
        } else if (s === "URI" || s === "GoToR" || s === "Launch" || s === "Named") {
          const copy = new Dict();
          for (const [k, x] of act.map) if (k !== "Next") copy.set(k, w.copy(x));
          d.set("A", copy);
        } else continue;
      } else continue;
      annots[pl.tall - 1].push(w.add(d));
    }
  });

  // Inhalt der hohen Seiten: Streifen, Linien „p. n“, graue Zeile
  const marks = opts.marks !== false;
  talls.forEach((t, k) => {
    const lines = [];
    const xobj = new Dict();
    for (const it of t.items) {
      const sg = it.seg, p = info[it.i];
      if (sg.bottom - sg.top <= 0.01) continue;
      const m = matrixFor(sg).map(fmtNum).join(" ");
      xobj.set(`Fp${it.i}`, formRefs[it.i]);
      // Ein Stück eines geteilten Streifens: nur dieser Teil der Seite (Rechteck in Seitenkoordinaten)
      const whole = sg.top <= p.top + 0.01 && sg.bottom >= p.bottom - 0.01;
      const clip = whole || p.rot !== 0 ? "" : `${fmtNum(p.x0)} ${fmtNum(p.y1 - sg.bottom)} ${fmtNum(p.x1 - p.x0)} ${fmtNum(sg.bottom - sg.top)} re W n `;
      lines.push(`q ${m} cm ${clip}/Fp${it.i} Do Q`);
    }
    if (marks) {
      for (const it of t.items) {
        // Linie „p. n“ am Anfang jeder A4-Seite (an ihrem ersten Stück)
        if (it.i === 0 || it.seg !== firstSeg(it.i)) continue;
        const y = t.height - it.y;
        const label = winAnsi(`p. ${it.i + 1}`).toString("hex");
        for (const x of [10, width - 50]) {
          lines.push(`q 0 G 0.9 w [4.5 2.5] 0 d ${fmtNum(x)} ${fmtNum(y + 0.45)} m ${fmtNum(x + 39.5)} ${fmtNum(y + 0.45)} l S Q`);
          lines.push(`BT /NbB 8 Tf 0 g ${fmtNum(x)} ${fmtNum(y + 4)} Td <${label}> Tj ET`);
        }
      }
    }
    if (k === 0 && opts.stand) {
      const bytes = winAnsi(opts.stand);
      const x = width - 24 - textWidth(bytes, 7);
      lines.push(`BT /NbR 7 Tf 0.5 g ${fmtNum(x)} ${fmtNum(t.height - 15)} Td <${bytes.toString("hex")}> Tj ET`);
    }
    const content = w.add(new Stream(new Dict([["Filter", new Name("FlateDecode")]]),
      zlib.deflateSync(Buffer.from(lines.join("\n") + "\n", "latin1"))));
    const page = new Dict([["Type", new Name("Page")], ["Parent", pagesRef], ["MediaBox", [0, 0, width, t.height]],
      ["Resources", new Dict([["XObject", xobj], ["Font", new Dict([["NbB", boldRef], ["NbR", regularRef]])]])],
      ["Contents", content]]);
    if (annots[k].length) page.set("Annots", annots[k]);
    if (anyGroup) page.set("Group", new Dict([["S", new Name("Transparency")], ["CS", new Name("DeviceRGB")]]));
    w.set(tallRefs[k].num, page);
  });
  w.set(pagesRef.num, new Dict([["Type", new Name("Pages")], ["Kids", tallRefs], ["Count", tallRefs.length]]));

  // Benannte Ziele: die des Dokuments (umgerechnet), dazu nbTeX und nbS<n>
  const named = new Map(); // Name (latin1) → Ziel
  const take = (key, value) => {
    const v = r.resolve(value);
    const arr = v instanceof Dict ? r.resolve(v.get("D")) : v;
    const dest = remapDest(arr);
    if (dest && Array.isArray(dest)) named.set(key, dest);
  };
  const cat = r.catalog();
  const walkTree = (node, depth) => {
    const n = r.resolve(node);
    if (!(n instanceof Dict) || depth > 32) return;
    const names = r.resolve(n.get("Names"));
    if (Array.isArray(names)) {
      for (let k = 0; k + 1 < names.length; k += 2) {
        const key = r.resolve(names[k]);
        if (key instanceof Str) take(key.bytes.toString("latin1"), names[k + 1]);
      }
    }
    const kids = r.resolve(n.get("Kids"));
    if (Array.isArray(kids)) for (const kid of kids) walkTree(kid, depth + 1);
  };
  const nameDict = r.resolve(cat.get("Names"));
  if (nameDict instanceof Dict) walkTree(nameDict.get("Dests"), 0);
  const oldDests = r.resolve(cat.get("Dests"));
  if (oldDests instanceof Dict) for (const [k, v] of oldDests.map) take(k, v);
  named.set("nbTeX", [tallRefs[0], new Name("XYZ"), 0, talls[0].height, null]);
  for (let i = 1; i < info.length; i++) {
    const t = talls[place[i].tall - 1];
    named.set(`nbS${i + 1}`, [tallRefs[place[i].tall - 1], new Name("XYZ"), 0, t.height - place[i].y, null]);
  }
  const sorted = [...named.entries()].map(([k, v]) => [Buffer.from(k, "latin1"), v]).sort((a, b) => Buffer.compare(a[0], b[0]));
  const namesArr = sorted.flatMap(([k, v]) => [new Str(k), v]);
  const destsRef = w.add(new Dict([["Names", namesArr]]));
  w.set(catalogRef.num, new Dict([["Type", new Name("Catalog")], ["Pages", pagesRef],
    ["Names", new Dict([["Dests", destsRef]])]]));

  return {
    pdf: w.toBuffer(catalogRef),
    pages: talls.map((t) => ({ width, height: t.height })),
    place,
    segments: segs.map((s) => ({ i: s.i, tall: s.tall, y: s.y, top: s.top, bottom: s.bottom })),
    gaps: gapsOut,
    end,
    a4: info.length,
  };
}

// ---------- Satzspiegel und SyncTeX ----------

const PT_TO_BP = 72 / 72.27;

/// Pretex für den A4-Lauf: schreibt je ausgegebener Seite den Satzspiegel in <job>.nbgeo (ändert am PDF nichts).
/// Je Zeile in pt: Papierhöhe, Oberkante des Textes ab Papieroberkante, Texthöhe, footskip, headsep
export const GEO_PRETEX = String.raw`\makeatletter
\newwrite\nb@geo
\immediate\openout\nb@geo=\jobname.nbgeo\relax
\ifdefined\AddToHook\AddToHook{shipout/before}{\immediate\write\nb@geo{\strip@pt\paperheight\space
  \strip@pt\dimexpr1in+\voffset+\topmargin+\headheight+\headsep\relax\space\strip@pt\textheight\space
  \strip@pt\footskip\space\strip@pt\headsep}}\fi
\makeatother
`;

/// <job>.nbgeo lesen: je Seite {paper, top, text, foot, head} in pt
export function parseGeo(text) {
  return String(text || "").split("\n").map((l) => l.trim().split(/\s+/).map(Number))
    .filter((a) => a.length >= 5 && a.every(Number.isFinite))
    .map(([paper, top, textH, foot, head]) => ({ paper, top, text: textH, foot, head }));
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/// Streifen je A4-Seite in bp ab Papieroberkante: der Satzspiegel, etwas Luft darüber und darunter (weniger als bis zur
/// Kopf- bzw. Fußzeile), erweitert um Zeilen, die aus ihm herausragen (\enlargethispage, große Abbildungen). heights: Höhe
/// jeder A4-Seite in bp; rows: Zeilen aus SyncTeX (parseSynctex) des A4-Laufs
export function cropsFrom(geo, rows, heights) {
  return heights.map((H, i) => {
    const g = geo[i];
    if (!g) return { top: 0, bottom: H };
    const textTop = g.top * PT_TO_BP, textBottom = (g.top + g.text) * PT_TO_BP;
    const headBase = (g.top - g.head) * PT_TO_BP, footBase = textBottom + g.foot * PT_TO_BP;
    const padTop = g.head > 0 ? clamp(g.head * PT_TO_BP - 4, 2, 8) : 8;
    const padBottom = clamp(g.foot * PT_TO_BP - 11, 3, 8);
    let top = textTop - padTop, bottom = textBottom + padBottom;
    for (const r of rows) {
      if (r.page !== i + 1 || !(r.n > 0)) continue;
      if (r.v < textTop && Math.abs(r.v - headBase) < 4) continue; // Kopfzeile
      if (r.v > textBottom && Math.abs(r.v - footBase) < 4) continue; // Fußzeile
      if (r.bottom < textTop - 40 || r.top > textBottom + 40) continue; // weit draußen: eher Kopf/Fuß als Text
      top = Math.min(top, r.top - 2);
      bottom = Math.max(bottom, r.bottom + 2);
    }
    top = clamp(top, 0, H);
    return { top, bottom: clamp(bottom, top + 1, H) };
  });
}

/// SyncTeX-Zeilen des A4-Laufs auf die hohen Seiten umrechnen (Zeilen im weggeschnittenen Rand fallen weg). Mit
/// segments (stack, Lücken): je Zeile das Stück ihres Streifens, in dem ihre Grundlinie liegt
export function stackRows(sync, place, segments = null) {
  const rows = [];
  for (const r of sync.rows) {
    const pl = place[r.page - 1];
    if (!pl) continue;
    if (r.v < pl.top - 2 || r.v > pl.bottom + 2) continue;
    let sg = pl;
    if (segments) {
      const list = segments.filter((s) => s.i === r.page - 1);
      sg = list.find((s) => r.v < s.bottom) || list[list.length - 1] || pl;
    }
    const d = sg.y - sg.top;
    rows.push({ ...r, page: sg.tall, v: r.v + d, top: r.top + d, bottom: r.bottom + d, a4: r.page });
  }
  rows.sort((a, b) => a.page - b.page || a.v - b.v);
  return { inputs: sync.inputs, rows };
}

/// SyncTeX-Stand als JSON (stand/sync.json) und zurück
export function syncToJSON(sync) {
  return JSON.stringify({ inputs: [...sync.inputs], rows: sync.rows });
}
export function syncFromJSON(text) {
  const o = JSON.parse(text);
  return { inputs: new Map(o.inputs || []), rows: o.rows || [] };
}

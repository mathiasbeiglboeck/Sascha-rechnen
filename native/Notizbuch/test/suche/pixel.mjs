// Prüft ein Bildschirmfoto des Simulators an der Stelle des aktuellen Treffers (siehe mac-test.md):
//   node pixel.mjs <foto.png> <x0> <x1> <y0> <y1> [Pixel je Punkt, Vorgabe 2]
// x0…y1: „im Fenster x … y …“ aus dem Protokoll (Punkte). Ausgabe: Anteile orange (aktueller Treffer samt Rahmen),
// hell (andere Treffer, helleres Orange) und dunkel (Schrift) im Rechteck und in Streifen 4 bis 10 Punkte daneben; dazu
// ok/FAIL. Farben: Orange der Palette (#f59b25, in P3 gespeichert etwa #e89f43) mit 60 % (aktuell), 100 % (Rahmen) und
// 35 % (andere) auf Weiß.
import fs from "node:fs";
import zlib from "node:zlib";

function readPng(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("kein PNG");
  let at = 8, width = 0, height = 0, depth = 0, type = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), name = buf.toString("latin1", at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + len);
    if (name === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; if (data[12]) throw new Error("interlaced PNG"); }
    else if (name === "IDAT") idat.push(data);
    else if (name === "IEND") break;
    at += 12 + len;
  }
  if (depth !== 8 || (type !== 6 && type !== 2)) throw new Error(`PNG-Art nicht unterstützt (Tiefe ${depth}, Typ ${type})`);
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp] : 0, b = y > 0 ? px[row - stride + x] : 0, c = x >= bpp && y > 0 ? px[row - stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[row + x] = v & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = y * stride + x * bpp; return [px[i], px[i + 1], px[i + 2]]; } };
}

const [file, ...rest] = process.argv.slice(2);
const [x0, x1, y0, y1] = rest.slice(0, 4).map(Number), scale = Number(rest[4] || 2);
if (!file || [x0, x1, y0, y1].some((v) => !Number.isFinite(v))) {
  console.error("Aufruf: node pixel.mjs <foto.png> <x0> <x1> <y0> <y1> [Pixel je Punkt]");
  process.exit(2);
}
const img = readPng(file);
const orange = ([r, g, b]) => r >= 200 && b <= 160 && g >= b + 30 && g <= r - 25;
const light = ([r, g, b]) => r >= 235 && g >= 205 && g <= 240 && b >= 160 && b <= 205 && r - b >= 40;
const dark = ([r, g, b]) => r + g + b < 330;
/// Anteile in einem Rechteck (Punkte)
function stats(ax, bx, ay, by) {
  let n = 0, o = 0, yl = 0, d = 0;
  for (let y = Math.max(0, Math.round(ay * scale)); y < Math.min(img.height, Math.round(by * scale)); y++) {
    for (let x = Math.max(0, Math.round(ax * scale)); x < Math.min(img.width, Math.round(bx * scale)); x++) {
      const p = img.at(x, y);
      n++; if (orange(p)) o++; if (light(p)) yl++; if (dark(p)) d++;
    }
  }
  const f = (v) => (n ? Math.round((v / n) * 100) / 100 : 0);
  return { pixel: n, orange: f(o), hell: f(yl), dunkel: f(d) };
}
const inside = stats(x0 + 1, x1 - 1, y0 + 1, y1 - 1);
const left = stats(x0 - 10, x0 - 4, y0, y1), right = stats(x1 + 4, x1 + 10, y0, y1);
const above = stats(x0, x1, y0 - 12, y0 - 5), below = stats(x0, x1, y1 + 5, y1 + 12);
const ok = inside.orange >= 0.35 && [left, right, above, below].every((s) => s.orange <= 0.1);
console.log(JSON.stringify({ bild: `${img.width}×${img.height}`, innen: inside, links: left, rechts: right, oben: above, unten: below }));
console.log(ok ? "ok: der aktuelle Treffer ist orange, daneben nicht" : "FAIL: Orange nicht wie erwartet");
process.exit(ok ? 0 : 1);

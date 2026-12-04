// Test der Web-Ansicht (viewer.html) mit einer langen PDF-Seite, wie sie der LaTeX-Modus anlegt (595 × 14000 pt, gut 23 A4).
// Früher bekam so eine Seite Bilder mit über 100 Mio. Pixeln: Safari am iPad zeichnete nichts und lud ewig. Jetzt hat
// sie nur einen Ausschnitt um die sichtbare Stelle, der beim Scrollen mitwandert. Gegen einen lokalen Server:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey [LIBS=<Ordner mit pdf.min.js, pdf.worker.min.js>] node test/lange-seite.mjs
import { createRequire } from "node:module";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
const LIBS = process.env.LIBS || "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); }
};
async function api(method, p, { json, body, type } = {}) {
  const headers = { Authorization: `Bearer ${KEY}` };
  if (json !== undefined) { body = JSON.stringify(json); headers["content-type"] = "application/json"; }
  else if (type) headers["content-type"] = type;
  const r = await fetch(BASE + p, { method, headers, body });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Lange PDF-Seite: alle 500 pt ein schwarzer Balken (links, 40 pt hoch)
const PW = 595.276, PH = 14000, BARS = Array.from({ length: 27 }, (_, i) => 250 + i * 500);
function longPdf() {
  const content = "0 0 0 rg\n" + BARS.map((t) => `40 ${PH - t - 40} 200 40 re f`).join("\n") + "\n";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Contents 4 0 R /Resources << >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const W = 768, GAP = 6, U = W / PW, H = PH * U; // Seiteneinheiten
const line = (x0, y0, x1, y1) => ({ ink: "com.apple.ink.pen", c: [0, 0, 1, 1],
  p: Array.from({ length: 21 }, (_, i) => [x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * i / 20, i * 0.02, 6, 6, 1, 1, 0, 1.571]) });
// Blaue Striche rechts neben den Balken, oben und ganz unten
const INK = [["oben", 400], ["mitte", H / 2], ["unten", H - 300]].map(([n, y]) => [n, GAP + y]);

const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
await api("PUT", `/api/library/${id}`, { json: { id, title: "Lang", kind: "pdf", created: now, modified: now, pageCount: 1, pdfVersion: 1, pagesVersion: 1 } });
ok((await api("PUT", `/api/pdf/${id}`, { body: longPdf(), type: "application/pdf" })).status === 200, "PDF hochgeladen");
await api("POST", `/api/doc/${id}/sync`, { json: { since: 0, add: INK.map(([n, y]) => ({ id: n, data: JSON.stringify(line(400, y, 700, y)) })), remove: [] } });
const token = (await api("POST", `/api/share/${id}`)).data.token;

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices["iPad Pro 11"] });
if (LIBS) {
  const lib = (file) => (route) => route.fulfill({ path: path.join(LIBS, file),
    headers: { "access-control-allow-origin": "*", "content-type": "application/javascript; charset=utf-8" } });
  await context.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", lib("pdf.min.js"));
  await context.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js", lib("pdf.worker.min.js"));
}
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${BASE}/s/${token}`);
await page.waitForSelector(".page canvas.bg");

// Zustand der Seite: Größe der Bilder und Farbe an einer Stelle (Seiteneinheiten, von der Seitenoberkante)
const probe = (ys) => page.evaluate(({ ys, W }) => {
  const div = document.querySelector(".page"), bg = div.querySelector("canvas.bg"), dr = div.querySelector("canvas.draw");
  const css = div.clientWidth / W, top = parseFloat(bg.style.top || "0") / css, s = bg.width / W;
  const px = (c, x, y) => {
    const yy = Math.round((y - top) * s);
    if (yy < 0 || yy >= c.height) return null;
    return Array.from(c.getContext("2d").getImageData(Math.round(x * s), yy, 1, 1).data);
  };
  return {
    bgArea: bg.width * bg.height, drawArea: dr.width * dr.height, top, bottom: top + bg.height / s,
    divH: div.clientHeight / css, inkH: div.querySelector("canvas.ink").clientHeight / css,
    inkPixels: div.querySelector("canvas.ink").width * div.querySelector("canvas.ink").height,
    samples: ys.map(([x, y, which]) => px(which === "bg" ? bg : dr, x, y)),
  };
}, { ys, W });
const until = async (fn, ms = 8000) => { const t = Date.now(); let v; do { v = await fn(); if (v) return v; await sleep(150); } while (Date.now() - t < ms); return v; };

const barY = (t) => (t + 20) * U; // Mitte eines Balkens in Seiteneinheiten
const dark = (p) => p && p[0] < 60 && p[1] < 60 && p[2] < 60;
const blue = (p) => p && p[2] > 150 && p[0] < 80 && p[3] > 200;

{
  const r = await until(async () => { const r = await probe([[100, barY(BARS[0]), "bg"], [550, 400, "draw"]]); return dark(r.samples[0]) && blue(r.samples[1]) ? r : null; })
    || await probe([[100, barY(BARS[0]), "bg"], [550, 400, "draw"]]);
  ok(Math.abs(r.divH - H) < 1 && Math.abs(r.inkH - H) < 1, "Seite und Eingabefläche sind so hoch wie die ganze lange Seite", r);
  ok(r.bgArea <= 16e6 && r.drawArea <= 16e6, "Bilder bleiben unter Safaris Grenze von 16,7 Mio. Pixeln", r);
  ok(r.inkPixels === 0, "Eingabefläche hat keinen Bildspeicher", r);
  ok(r.top === 0 && r.bottom < H / 2, "oben: Ausschnitt beginnt am Seitenanfang", r);
  ok(dark(r.samples[0]), "oben: erster Balken aus dem PDF gezeichnet", r.samples);
  ok(blue(r.samples[1]), "oben: Strich gezeichnet", r.samples);
}

// Ganz nach unten scrollen: Der Ausschnitt wandert mit, Balken und Strich unten sind da
await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
const last = BARS.filter((t) => t * U < H - 100).at(-1);
{
  const ys = [[100, barY(last), "bg"], [550, H - 300, "draw"]];
  const r = await until(async () => { const r = await probe(ys); return dark(r.samples[0]) && blue(r.samples[1]) ? r : null; }) || await probe(ys);
  ok(r.top > H / 2 && Math.abs(r.bottom - H) < 2, "unten: Ausschnitt reicht bis zum Seitenende", r);
  ok(dark(r.samples[0]), "unten: letzter Balken aus dem PDF gezeichnet", r.samples);
  ok(blue(r.samples[1]), "unten: Strich gezeichnet", r.samples);
  ok(r.bgArea <= 16e6, "unten: Bild bleibt klein", r);
}

// Mitte (Sprung wie beim Ziehen am Rollbalken)
await page.evaluate((y) => { const d = document.querySelector(".page"); scrollTo(0, d.offsetTop + y * d.clientWidth / 768 - innerHeight / 2); }, GAP + H / 2);
{
  const mid = BARS.reduce((a, t) => Math.abs(t * U - H / 2) < Math.abs(a * U - H / 2) ? t : a);
  const ys = [[100, barY(mid), "bg"], [550, H / 2, "draw"]];
  const r = await until(async () => { const r = await probe(ys); return dark(r.samples[0]) && blue(r.samples[1]) ? r : null; }) || await probe(ys);
  ok(r.top > 0 && r.bottom < H, "Mitte: Ausschnitt in der Mitte", r);
  ok(dark(r.samples[0]) && blue(r.samples[1]), "Mitte: Balken und Strich gezeichnet", r.samples);

  // Ein Strich mit dem Stift in der Mitte landet an der richtigen Stelle der Seite
  const box = await page.locator(".page canvas.ink").boundingBox();
  // boundingBox zählt ab dem sichtbaren Ausschnitt; Maus zeichnet wie der Stift (Stift ist das Werkzeug zu Beginn)
  const css = box.width / W, y = H / 2 + 120, y0 = box.y + y * css;
  await page.mouse.move(box.x + 300 * css, y0);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + (300 + i * 20) * css, y0);
  await page.mouse.up();
  const got = await until(async () => {
    const r = await api("POST", `/api/doc/${id}/sync`, { json: { since: 0, add: [], remove: [] } });
    const mine = (r.data.changes || []).filter((c) => c.data && !INK.some(([n]) => n === c.id)).map((c) => JSON.parse(c.data));
    return mine.length ? mine : null;
  });
  const ys2 = got ? got[0].p.map((q) => q[1]) : [];
  ok(got && ys2.every((v) => Math.abs(v - (GAP + y)) < 2), "Strich in der Mitte kommt mit der richtigen Höhe am Server an", { want: GAP + y, ys2: ys2.slice(0, 3) });
}

ok(!errors.length, "keine Skriptfehler", errors);
await browser.close();
console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

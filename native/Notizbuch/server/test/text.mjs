// Test des Text-Werkzeugs der Web-Ansicht (viewer.html): getippter Text wird als Schreibschrift-Striche gesetzt. Gegen
// einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den echten; braucht Playwright mit Chromium (wie export.mjs):
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/text.mjs
// SHOTS=<Ordner> legt dort Bildschirmfotos ab.
import { createRequire } from "node:module";
import { SCHRIFT } from "../src/schrift.js";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
const SHOTS = process.env.SHOTS || "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); }
};
async function api(method, p, json) {
  const headers = { Authorization: `Bearer ${KEY}` };
  if (json !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: r.status, data: (r.headers.get("content-type") || "").includes("json") ? await r.json() : await r.text() };
}
async function newDoc() {
  const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
  await api("PUT", `/api/library/${id}`, { id, title: "Text", kind: "notebook", created: now, modified: now, pageCount: 1 });
  return id;
}
/// Alle Striche, die der Server für das Dokument hat: id → wire
async function serverStrokes(doc) {
  const r = await api("POST", `/api/doc/${doc}/sync`, { since: 0, add: [], remove: [] });
  const m = new Map();
  for (const c of r.data.changes || []) { if (c.data) m.set(c.id, JSON.parse(c.data)); else m.delete(c.id); }
  return m;
}
const W = 768, GAP = 6, A4H = W * 297 / 210, GRID = W / 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(doc, n, ms = 8000) {
  const t = Date.now();
  let m;
  do { m = await serverStrokes(doc); if (m.size === n) return m; await sleep(200); } while (Date.now() - t < ms);
  return m;
}

// Schrift am Server
{
  const r = await fetch(BASE + "/schrift.json");
  const f = await r.json();
  ok(r.status === 200 && /json/.test(r.headers.get("content-type")), "/schrift.json antwortet mit JSON");
  ok(["a", "ä", "ö", "ü", "ß", "Ä", "€", "?"].every((c) => f.glyphs[c]), "Schrift hat Umlaute, ß, €, ?");
  ok(Object.keys(f.glyphs).length === Object.keys(SCHRIFT.glyphs).length, "Schrift wie src/schrift.js");
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
// pdf.js kommt vom CDN, das hier gesperrt sein kann; für ein Notizbuch braucht es die Ansicht nicht
await context.route(/cdnjs\.cloudflare\.com/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const doc = await newDoc();
const token = (await api("POST", `/api/share/${doc}`)).data.token;
await page.goto(`${BASE}/s/${token}`);
await page.waitForFunction(() => document.querySelectorAll(".page").length > 0 && document.getElementById("status").classList.contains("live"), null, { timeout: 30000 });
const box = await page.locator(".page canvas.ink").first().boundingBox();
const sc = box.width / W;
const click = (x, y) => page.mouse.click(box.x + x * sc, box.y + (y - GAP) * sc);

// 1. Werkzeug per Taste T, Klick, Tippen: Vorschau, noch nichts am Server
await page.keyboard.press("t");
ok(await page.evaluate(() => document.getElementById("text").classList.contains("on")), "Taste T schaltet das Text-Werkzeug ein");
await click(100, GAP + 5 * GRID - 4);
ok(await page.locator("#text-box").isVisible(), "Klick öffnet das Eingabefeld");
ok(await page.evaluate(() => document.activeElement?.id === "text-input"), "Eingabefeld hat den Fokus");
await page.keyboard.type("Hallo Sascha: äöü ß e l p");
await page.waitForTimeout(300);
ok(await page.evaluate(() => !document.getElementById("eraser").classList.contains("on") && !document.getElementById("lasso").classList.contains("on")),
  "e, l, p im Text schalten keine Werkzeuge um");
ok((await serverStrokes(doc)).size === 0, "vor Enter ist nichts gesendet");
const preview = await page.evaluate(async () => { await loadSchrift(); return txt && { n: buildTextWires().length, baseline: txt.baseline, x: txt.x, fs: parseFloat(textInput.style.fontSize), sc: scale }; });
ok(preview && preview.n > 15, "Text ergibt Striche", preview);
const tb = await page.locator("#text-input").boundingBox();
ok(Math.abs(tb.x - (box.x + preview.x * sc)) < 4 && tb.y < box.y + (preview.baseline - GAP) * sc && tb.y + tb.height > box.y + (preview.baseline - GAP) * sc,
  "Eingabefeld liegt an der Stelle des Texts (über der Grundlinie)", { tb, base: box.y + (preview.baseline - GAP) * sc });
const size = await page.evaluate(() => textSize());
ok(Math.abs(size - 12 * W / 595.28) < 0.01, "Notizbuch: Schrift 12 pt (gedruckt auf A4)", size);
ok(Math.abs(preview.fs - size * preview.sc) < 0.05, "gedruckte Buchstaben beim Tippen in derselben Größe", preview);
ok(preview && Math.abs(preview.baseline - (GAP + 5 * GRID)) < 0.01, "Grundlinie rastet auf der Karolinie ein", preview);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/text-vorschau.png` });

// 2. Enter setzt: Striche am Server, Format wie Browser-Striche, Farbe Rot (Gäste beginnen mit Rot)
await page.keyboard.press("Enter");
let m = await settle(doc, preview.n);
ok(m.size === preview.n, "Enter setzt alle Striche am Server", { want: preview.n, got: m.size });
const wires = [...m.values()];
ok(wires.every((w) => w.ink === "com.apple.ink.pen" && w.p.length >= 2 && w.p.every((q) => q.length === 9 && q.every(Number.isFinite))),
  "Striche: Stift, je Punkt neun Zahlen, mindestens zwei Punkte");
ok(wires.every((w) => w.p.every((q, i) => i === 0 || q[0] !== w.p[i - 1][0] || q[1] !== w.p[i - 1][1])), "keine doppelten Punkte");
ok(wires.every((w) => JSON.stringify(w.c) === JSON.stringify([0.46, 0.008, 0, 1])), "Farbe wie gewählt (Rot)");
const ys = wires.flatMap((w) => w.p.map((q) => q[1])), xs = wires.flatMap((w) => w.p.map((q) => q[0]));
ok(Math.min(...xs) >= 95 && Math.max(...ys) <= GAP + 5 * GRID + size * 0.35 && Math.min(...ys) >= GAP + 5 * GRID - size * 0.9,
  "Text steht an der geklickten Stelle auf der Linie", { x0: Math.min(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
ok(!(await page.locator("#text-box").isVisible()), "nach Enter ist das Feld zu");
if (SHOTS) await page.screenshot({ path: `${SHOTS}/text-gesetzt.png` });

// 3. Rückgängig nimmt den ganzen Text zurück
await page.keyboard.press("Control+z");
m = await settle(doc, 0);
ok(m.size === 0, "Strg+Z nimmt den ganzen Text auf einmal zurück", m.size);

// 4. Shift+Enter: zweite Zeile ein Karo tiefer; andere Farbe und Größe
await page.locator("#colors .dot").nth(2).click(); // Blau
await page.locator("#widths .w").nth(4).click();   // größte Größe
ok(await page.evaluate(() => document.getElementById("text").classList.contains("on")), "Farbe/Größe wählen lässt das Text-Werkzeug an");
await click(200, GAP + 10 * GRID);
await page.keyboard.type("Erste Zeile");
await page.keyboard.press("Shift+Enter");
await page.keyboard.type("zweite");
const two = await page.evaluate(() => ({ n: buildTextWires().length, b: txt.baseline }));
await page.keyboard.press("Enter");
m = await settle(doc, two.n);
const w2 = [...m.values()];
ok(w2.length === two.n && w2.every((w) => JSON.stringify(w.c) === JSON.stringify([0.021, 0.275, 0.56, 1])), "zweiter Text in Blau gesetzt");
const lowest = Math.max(...w2.flatMap((w) => w.p.map((q) => q[1])));
ok(lowest > two.b + 0.8 * GRID && lowest < two.b + GRID + 8, "Shift+Enter: zweite Zeile ein Karo tiefer", { lowest, b: two.b });
ok(w2.every((w) => w.p[0][3] === 1.43), "größte Größe (1,5 × 12 pt) hat den dicksten Strich", w2[0].p[0][3]);

// 5. Esc verwirft, Klick woanders setzt den offenen Text und öffnet ein neues Feld
await click(100, GAP + 20 * GRID);
await page.keyboard.type("weg damit");
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
ok((await serverStrokes(doc)).size === two.n && !(await page.locator("#text-box").isVisible()), "Esc verwirft den Text");
await click(100, GAP + 20 * GRID);
await page.keyboard.type("x");
const nx = await page.evaluate(() => buildTextWires().length);
await click(450, GAP + 15 * GRID);
m = await settle(doc, two.n + nx);
ok(m.size === two.n + nx && (await page.locator("#text-box").isVisible()), "Klick woanders setzt den offenen Text, neues Feld offen", { size: m.size, want: two.n + nx, nx, vis: await page.locator("#text-box").isVisible(), t: await page.evaluate(() => txt && buildTextWires().length) });
// Werkzeug wechseln setzt ebenfalls (Lasso per Knopf)
await page.keyboard.type("y");
const ny = await page.evaluate(() => buildTextWires().length);
await page.click("#lasso");
m = await settle(doc, two.n + nx + ny);
ok(m.size === two.n + nx + ny && !(await page.locator("#text-box").isVisible()), "Werkzeugwechsel setzt den offenen Text");

// 6. Ein Text vom Server kommt in einer zweiten Ansicht an (wie am iPad über die Synchronisation)
const p2 = await context.newPage();
await p2.goto(`${BASE}/s/${token}`);
await p2.waitForFunction(() => document.getElementById("status").classList.contains("live"), null, { timeout: 30000 });
ok(await p2.evaluate(() => strokes.size) === m.size, "zweite Ansicht hat alle Text-Striche");
ok(errors.length === 0, "keine Skriptfehler", errors);

// 7. Telefon: kein Text-Werkzeug
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, screen: { width: 390, height: 844 } });
await phone.route(/cdnjs\.cloudflare\.com/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
const p3 = await phone.newPage();
await p3.goto(`${BASE}/s/${token}`);
await p3.waitForFunction(() => document.getElementById("status").classList.contains("live"), null, { timeout: 30000 });
await p3.click("#edit");
ok(!(await p3.locator("#text").isVisible()), "am Telefon kein Text-Knopf");

await browser.close();
console.log(`\n${passes} ok, ${failures} Fehler`);
process.exit(failures ? 1 : 0);

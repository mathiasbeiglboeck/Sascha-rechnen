// Test der Suche in der Web-Ansicht (viewer.html): gedruckter Text in PDFs, gelesen erst beim Öffnen der Suche. Mit
// selbst gebauten PDFs (Standardschriften, eine Ligatur, gedrehte Schrift, ein getrenntes Wort, eine lange Seite wie
// im LaTeX-Modus, eine Seite ohne Text). Gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey [LIBS=<Ordner mit pdf.min.js, pdf.worker.min.js>] node test/suche.mjs
// SHOTS=<Ordner> legt dort Bildschirmfotos ab.
import { createRequire } from "node:module";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
const LIBS = process.env.LIBS || "";
const SHOTS = process.env.SHOTS || "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ""); }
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

// ---------- PDFs ----------
// F1 Times-Roman, F2 Helvetica (beide WinAnsi, nicht eingebettet: pdf.js kennt ihre Breiten); Code 1 ist die Ligatur fi
const FONTS = `<< /F1 << /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi] >> >>
/F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >>`;
/// pages: [{w, h, content}] (content in WinAnsi, als JS-Zeichenkette mit \xe4 usw.)
function buildPdf(pages) {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", null];
  const kids = [];
  for (const p of pages) {
    const pageNo = objs.length + 1;
    kids.push(`${pageNo} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] /Contents ${pageNo + 1} 0 R /Resources << /Font ${FONTS} >> >>`);
    objs.push(`<< /Length ${Buffer.byteLength(p.content, "latin1")} >>\nstream\n${p.content}endstream`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = Buffer.byteLength(out, "latin1"); out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const A4 = [595.276, 841.89];
/// Zeilen wie LaTeX sie setzt: ein Textobjekt, Zeilen mit T*
const lines = (font, size, x, y, list) => `BT /${font} ${size} Tf ${size * 1.25} TL ${x} ${y} Td\n` +
  list.map((l) => `(${l}) Tj T*`).join("\n") + "\nET\n";
const docPdf = buildPdf([
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 770, [
    "Search Test Document",
    "The BANACH space is complete. Herr M\xfcller wohnt in der Stra\xdfe.",
    "Wir \\001nden die L\xf6sung in der Wahrscheinlichkeits-",
    "theorie und in well-",
    "known results.",
  ]) + lines("F2", 10, 72, 600, ["Sans serif line without the word."]) },
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 700, ["Banach and Banach again.", "A probability measure."]) },
  // gedreht: liest von unten nach oben
  { w: A4[0], h: A4[1], content: "BT /F1 14 Tf 0 1 -1 0 300 200 Tm (Rotated Banach text) Tj ET\n" },
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 60, ["Last Banach line"]) },
]);
// Lange Seite wie im LaTeX-Modus (595 × 14000 pt): oben, in der Mitte und unten etwas, dazwischen Füllzeilen
const LH = 14000;
const longPdf = buildPdf([{ w: A4[0], h: LH, content: lines("F1", 11, 72, LH - 60, [
  "Top line with Banach",
  ...Array.from({ length: 1000 }, (_, i) => i === 500 ? "Mitte des Dokuments" : `Filler line number ${i + 1} of the long page`),
  "Zielwort am Ende",
]) }]);
const noTextPdf = buildPdf([{ w: A4[0], h: A4[1], content: "0 0 1 rg 100 400 200 100 re f\n" }]);
const newPdf = buildPdf([{ w: A4[0], h: A4[1], content: lines("F1", 12, 72, 700, ["Ersatzwort im neuen PDF, ohne das alte Wort."]) }]);

async function pdfDoc(title, bytes, pages = 1) {
  const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
  await api("PUT", `/api/library/${id}`, { json: { id, title, kind: "pdf", created: now, modified: now, pageCount: pages, pdfVersion: 1, pagesVersion: 1 } });
  const r = await api("PUT", `/api/pdf/${id}`, { body: bytes, type: "application/pdf" });
  if (r.status !== 200) throw new Error("PDF nicht angenommen");
  return { id, token: (await api("POST", `/api/share/${id}`)).data.token };
}
async function notebookDoc() {
  const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
  await api("PUT", `/api/library/${id}`, { json: { id, title: "Heft", kind: "notebook", created: now, modified: now, pageCount: 1 } });
  return { id, token: (await api("POST", `/api/share/${id}`)).data.token };
}

// ---------- Browser ----------
const browser = await chromium.launch();
async function context(options = { viewport: { width: 1280, height: 900 } }) {
  const c = await browser.newContext(options);
  if (LIBS) {
    const lib = (file) => (route) => route.fulfill({ path: path.join(LIBS, file),
      headers: { "access-control-allow-origin": "*", "content-type": "application/javascript; charset=utf-8" } });
    await c.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", lib("pdf.min.js"));
    await c.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js", lib("pdf.worker.min.js"));
  }
  return c;
}
async function open(c, token) {
  const page = await c.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.goto(`${BASE}/s/${token}`);
  await page.waitForFunction(() => document.querySelectorAll(".page").length > 0 && document.getElementById("status").classList.contains("live"), null, { timeout: 30000 });
  return page;
}
const until = (page, fn, arg = null, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const count = (page) => page.evaluate(() => document.getElementById("find-count").textContent);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name) }); };
/// Eingabe ins Suchfeld und warten, bis gelesen und gesucht ist
async function search(page, text) {
  await page.fill("#find-input", text);
  await until(page, () => !findTimer && !find.reading);
  return count(page);
}
/// Lage des aktuellen Treffers: Flächen (Seiteneinheiten) und die Farbe der Tinten-Leinwand in ihrer Mitte
const current = async (page) => {
  await until(page, () => { const c = find.cur; return !c || (els[c.page].live && els[c.page].y0 <= c.y && els[c.page].y1 >= c.y); }, null, 5000);
  return page.evaluate(() => {
  const c = find.cur;
  if (!c) return null;
  const el = els[c.page], rs = pageRects(c.page).filter((r) => r.hit === c), r = rs[0];
  const s = el.draw.width / W, x = (r.x0 + r.x1) / 2, y = (r.y0 + r.y1) / 2;
  const yy = Math.round((y - el.y0) * s);
  const px = el.live && yy >= 0 && yy < el.draw.height ? Array.from(el.draw.getContext("2d").getImageData(Math.round(x * s), yy, 1, 1).data) : null;
  const ring = find.rings[0]?.getBoundingClientRect();
  return { page: c.page, rects: rs.map((q) => [q.x0, q.y0, q.x1, q.y1].map((v) => Math.round(v * 10) / 10)), px,
    ring: ring && { top: ring.top, bottom: ring.bottom, left: ring.left, right: ring.right, w: ring.width, h: ring.height },
    text: find.pages[c.page].text.slice(c.s, c.e), inner: innerHeight, bgArea: el.bg.width * el.bg.height };
  });
};
const orange = (p) => p && p[0] > 240 && p[1] > 110 && p[1] < 160 && p[2] < 30 && p[3] > 120;
const yellow = (p) => p && p[0] > 240 && p[1] > 190 && p[2] < 30 && p[3] > 90;
const clear = (p) => p && p[3] === 0;
/// Gut zu sehen: unter der Suchleiste und über dem unteren Rand
const inView = (page, ring) => page.evaluate((r) => r && r.top >= document.getElementById("find-wrap").getBoundingClientRect().bottom && r.bottom <= innerHeight, ring);

// ---------- 1. Notizbuch: keine Lupe, Cmd/Strg+F bleibt beim Browser ----------
{
  const nb = await notebookDoc();
  const c = await context();
  const page = await open(c, nb.token);
  ok(!(await page.isVisible("#search")), "Notizbuch: keine Lupe in der Leiste");
  await page.keyboard.press("Control+f");
  ok(!(await page.isVisible("#find")), "Notizbuch: Strg+F öffnet keine eigene Suche");
  ok(!page.errors.length, "Notizbuch: keine Skriptfehler", page.errors);
  await c.close();
}

// ---------- 2. PDF mit vier Seiten ----------
const doc = await pdfDoc("Suchtest", docPdf, 4);
{
  const c = await context();
  const page = await open(c, doc.token);
  ok(await page.isVisible("#search"), "PDF: Lupe in der Leiste");
  ok(await page.getAttribute("#search", "aria-label") === "Search", "Lupe heißt „Search“");
  await page.waitForTimeout(800);
  ok(await page.evaluate(() => find.source === null && !find.pages.some(Boolean)), "vor dem Öffnen der Suche wird kein Text gelesen");

  await page.keyboard.press("Control+f");
  ok(await page.isVisible("#find") && await page.evaluate(() => document.activeElement === findInput), "Strg+F öffnet das Suchfeld mit dem Cursor darin");
  ok(await page.getAttribute("#find-input", "placeholder") === "Search in this PDF", "Feld auf Englisch");
  const barBefore = await page.evaluate(() => document.querySelector(".page").getBoundingClientRect().top);

  ok(await search(page, "banach") === "1 of 5", "„banach“: 5 Treffer (groß/klein egal, gedreht mitgezählt), der erste aktuell", await count(page));
  ok(await page.evaluate(() => document.querySelector(".page").getBoundingClientRect().top) === barBefore, "das Suchfeld schiebt die Seiten nicht weg");
  ok(await page.evaluate(() => find.pages.filter(Boolean).length === 4 && find.source === pdf), "alle vier Seiten gelesen");
  let cur = await current(page);
  ok(cur && cur.text === "BANACH" && cur.page === 0, "erster Treffer: BANACH auf Seite 1", cur);
  ok(cur && orange(cur.px), "aktueller Treffer orange unter der Tinte", cur?.px);
  ok(cur && cur.ring && cur.ring.w > 20 && cur.ring.h > 8, "Rahmen um den aktuellen Treffer", cur?.ring);

  // Lage: Die Fläche deckt genau das gedruckte Wort (dunkle Spalten im Bild der Seite in der Zeile des Treffers)
  const fit = await page.evaluate(() => {
    const c = find.cur, el = els[c.page], r = pageRects(c.page).find((q) => q.hit === c), s = el.bg.width / W;
    const y0 = Math.round((r.y0 - el.y0) * s), y1 = Math.round((r.y1 - el.y0) * s);
    const img = el.bg.getContext("2d").getImageData(0, y0, el.bg.width, y1 - y0).data, w = el.bg.width;
    const dark = [];
    for (let x = 0; x < w; x++) {
      let d = false;
      for (let y = 0; y < y1 - y0 && !d; y++) { const i = 4 * (y * w + x); d = img[i] < 110 && img[i + 1] < 110 && img[i + 2] < 110; }
      dark.push(d);
    }
    // Wörter: dunkle Spalten, getrennt durch Lücken über 3,6 Seiteneinheiten (zwischen Buchstaben bis 3, zwischen Wörtern ab 5)
    const words = [];
    let start = -1, gap = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && dark[x]) { if (start < 0) start = x; gap = 0; }
      else if (start >= 0 && ++gap > 3.6 * s) { words.push([start / s, (x - gap + 1) / s]); start = -1; gap = 0; }
    }
    const word = words.find(([a, b]) => b > r.x0 && a < r.x1);
    return { word, rect: [r.x0, r.x1], words: words.length };
  });
  ok(fit.word && Math.abs(fit.word[0] - fit.rect[0]) < 3 && Math.abs(fit.word[1] - fit.rect[1]) < 3,
    "die Fläche liegt auf dem gedruckten Wort (±3 Seiteneinheiten)", fit);
  await shot(page, "suche-1.png");

  // Weiter mit Enter: Seite 2 (zweimal), gedreht auf Seite 3, Seite 4, dann wieder von vorn
  await page.keyboard.press("Enter");
  ok(await count(page) === "2 of 5", "Enter: 2 of 5");
  cur = await current(page);
  ok(cur.page === 1 && await inView(page, cur.ring), "zweiter Treffer auf Seite 2, ins Bild gescrollt", cur);
  const y2 = await page.evaluate(() => scrollY);
  await page.keyboard.press("Enter");
  cur = await current(page);
  ok(await count(page) === "3 of 5" && cur.page === 1 && await page.evaluate(() => scrollY) === y2, "dritter in derselben Zeile: kein Scrollen", { y2, cur });
  await page.keyboard.press("Enter");
  cur = await current(page);
  ok(await count(page) === "4 of 5" && cur.page === 2 && cur.rects[0][3] - cur.rects[0][1] > cur.rects[0][2] - cur.rects[0][0],
    "vierter: gedrehte Schrift, Fläche hochkant", cur);
  ok(orange(cur.px) && await inView(page, cur.ring), "gedrehter Treffer markiert und zu sehen", cur);
  await shot(page, "suche-gedreht.png");
  await page.keyboard.press("Enter");
  ok(await count(page) === "5 of 5" && (await current(page)).page === 3, "fünfter auf Seite 4");
  await page.keyboard.press("Enter");
  ok(await count(page) === "1 of 5" && (await current(page)).page === 0, "nach dem letzten wieder der erste");
  await page.keyboard.press("Shift+Enter");
  ok(await count(page) === "5 of 5", "Shift+Enter: zurück zum letzten");
  await page.click("#find-prev");
  ok(await count(page) === "4 of 5", "Knopf ↑: einer zurück");
  ok(await page.evaluate(() => document.activeElement === findInput), "Klick auf ↑ lässt den Cursor im Feld");
  await page.click("#find-next");
  ok(await count(page) === "5 of 5", "Knopf ↓: einer weiter");
  await page.keyboard.press("Control+g");
  ok(await count(page) === "1 of 5", "Strg+G: weiter");
  ok(await page.evaluate(() => !follow && !document.getElementById("follow").classList.contains("on")), "„Folgen“ ist nach dem Springen aus");

  // Andere Treffer gelb: zweiter Treffer auf Seite 2 (die Seite ist noch gezeichnet)
  const other = await page.evaluate(() => {
    const h = find.hits[1], el = els[h.page], r = pageRects(h.page).find((q) => q.hit === h), s = el.draw.width / W;
    if (!el.live) return null;
    return Array.from(el.draw.getContext("2d").getImageData(Math.round((r.x0 + r.x1) / 2 * s), Math.round(((r.y0 + r.y1) / 2 - el.y0) * s), 1, 1).data);
  });
  ok(other === null || yellow(other), "andere Treffer gelb", other);

  // Getrennt, Akzente, ß, Ligatur, Bindestrich am Zeilenende
  ok(await search(page, "Wahrscheinlichkeitstheorie") === "1 of 1", "am Zeilenende getrenntes Wort gefunden", await count(page));
  cur = await current(page);
  ok(cur.rects.length === 2 && await page.evaluate(() => find.rings.length) === 2, "getrenntes Wort: zwei Flächen und zwei Rahmen (beide Zeilen)", cur);
  ok(await search(page, "well-known") === "1 of 1", "„well-known“ über das Zeilenende");
  ok(await search(page, "muller") === "1 of 1", "„muller“ findet „Müller“");
  ok(await search(page, "MÜLLER") === "1 of 1", "„MÜLLER“ findet „Müller“");
  ok(await search(page, "strasse") === "1 of 1", "„strasse“ findet „Straße“");
  ok(await search(page, "Straße") === "1 of 1", "„Straße“ findet „Straße“");
  ok(await search(page, "finden") === "1 of 1", "„finden“ findet „ﬁnden“ (Ligatur)");
  ok(await search(page, "losung") === "1 of 1" && (await current(page)).text === "L\xf6sung", "„losung“ findet „Lösung“", await current(page));
  ok(await search(page, "space is   complete") === "1 of 1", "mehrere Wörter, Leerzeichen egal");
  ok(await search(page, "sans serif") === "1 of 1", "Text in Helvetica gefunden");
  ok(await search(page, "zzzq") === "No results" && await page.isDisabled("#find-next"), "nichts gefunden: „No results“, Pfeile aus");
  ok(await search(page, "") === "" && await page.evaluate(() => !find.hits.length), "leeres Feld: keine Treffer");

  // Tasten im Feld gehören dem Text: kein Radierer, Rückschritt löscht keine Auswahl
  const stroke = { ink: "com.apple.ink.pen", c: [0, 0, 1, 1], p: Array.from({ length: 5 }, (_, i) => [100 + i * 20, 900, i * 0.02, 3, 3, 1, 1, 0, 1.571]) };
  await api("POST", `/api/doc/${doc.id}/sync`, { json: { since: 0, add: [{ id: "s1", data: JSON.stringify(stroke) }], remove: [] } });
  await until(page, () => strokes.has("s1"));
  await page.evaluate(() => { lassoing = true; tools(); select(new Set(["s1"])); findInput.focus(); });
  await page.keyboard.type("ee");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  ok(await page.evaluate(() => !erasing && sel && sel.ids.has("s1") && strokes.has("s1")), "Tippen im Suchfeld: kein Radierer, Rückschritt löscht die Auswahl nicht");
  await page.evaluate(() => { lassoing = false; tools(); });

  // Schließen: Markierungen und Rahmen weg; wieder öffnen: alter Suchtext, gleich markiert
  await search(page, "banach");
  ok(orange((await current(page)).px), "vor dem Schließen markiert");
  const spot = await page.evaluate(() => { const c = find.cur, r = pageRects(c.page).find((q) => q.hit === c); return { page: c.page, x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }; });
  await page.keyboard.press("Escape");
  const after = await page.evaluate(({ page: i, x, y }) => {
    const el = els[i], s = el.draw.width / W;
    return { open: !document.getElementById("find-wrap").hidden, rings: document.querySelectorAll(".find-ring").length,
      px: Array.from(el.draw.getContext("2d").getImageData(Math.round(x * s), Math.round((y - el.y0) * s), 1, 1).data) };
  }, spot);
  ok(!after.open && after.rings === 0 && clear(after.px), "Esc schließt: keine Markierung, kein Rahmen", after);
  await page.click("#search");
  ok(await page.isVisible("#find") && await page.inputValue("#find-input") === "banach", "Lupe öffnet wieder, mit dem alten Suchtext");
  await until(page, () => !!find.cur);
  ok(await count(page) === "1 of 5" && orange((await current(page)).px), "wieder geöffnet: gleich markiert, ohne neu zu lesen");
  await page.click("#search");
  ok(!(await page.isVisible("#find")), "Lupe noch einmal: Suche zu");

  // Neues PDF (Seiten geändert oder neu gesetzt): Die Suche liest das neue
  await page.click("#search");
  const oldSource = await page.evaluate(() => { window.oldPdf = pdf; return true; });
  await api("PUT", `/api/pdf/${doc.id}`, { body: newPdf, type: "application/pdf" });
  const now = Date.now() / 1000;
  await api("PUT", `/api/library/${doc.id}`, { json: { id: doc.id, title: "Suchtest", kind: "pdf", created: now, modified: now + 5, pageCount: 1, pdfVersion: 2, pagesVersion: 2 } });
  ok(oldSource && await until(page, () => pdf && pdf !== window.oldPdf && find.source === pdf && !find.reading), "neues PDF: Suche liest es neu");
  ok(await count(page) === "No results", "altes Wort im neuen PDF: keine Treffer", await count(page));
  ok(await search(page, "ersatzwort") === "1 of 1", "neues Wort gefunden");
  ok(!page.errors.length, "keine Skriptfehler", page.errors);
  await c.close();
}

// ---------- 3. Lange Seite (LaTeX-Modus) ----------
{
  const long = await pdfDoc("Lang", longPdf);
  const c = await context({ ...devices["iPad Pro 11"] });
  const page = await open(c, long.token);
  await page.click("#search");
  ok(await search(page, "zielwort") === "1 of 1", "lange Seite: Wort ganz unten gefunden", await count(page));
  const cur = await until(page, () => { const c = find.cur, el = els[c.page]; return el.live && el.y1 > c.y; }) && await current(page);
  ok(cur && orange(cur.px), "lange Seite: Treffer im mitgewanderten Ausschnitt markiert", cur);
  ok(cur && await inView(page, cur.ring), "lange Seite: ganz nach unten gescrollt, Treffer zu sehen", cur);
  ok(cur && cur.bgArea <= 16e6, "lange Seite: Bild bleibt unter Safaris Grenze", cur?.bgArea);
  await shot(page, "suche-lang.png");
  ok(await search(page, "mitte des") === "1 of 1" && orange((await current(page)).px), "lange Seite: Mitte gefunden und markiert");
  ok(await search(page, "line") === "502 of 1000", "lange Seite: 1000 Treffer gezählt, aktuell der nächste nach der Mitte", await count(page));
  ok(!page.errors.length, "lange Seite: keine Skriptfehler", page.errors);
  await c.close();
}

// ---------- 4. PDF ohne Text ----------
{
  const blank = await pdfDoc("Bild", noTextPdf);
  const c = await context();
  const page = await open(c, blank.token);
  await page.click("#search");
  ok(await until(page, () => !find.reading) && await count(page) === "No text in this PDF", "PDF ohne Text: „No text in this PDF“", await count(page));
  // Teilen beendet: Suche zu, keine Lupe mehr
  await api("DELETE", `/api/share/${blank.id}`);
  ok(await until(page, () => gone) && !(await page.isVisible("#find")) && !(await page.isVisible("#search")), "Teilen beendet: Suche zu, keine Lupe");
  ok(!page.errors.length, "ohne Text und nach dem Ende: keine Skriptfehler", page.errors);
  await c.close();
}

// ---------- 5. Telefon ----------
{
  const c = await context({ ...devices["iPhone 13"] });
  const page = await open(c, doc.token);
  ok(await page.isVisible("#search"), "Telefon (Nur sehen): Lupe oben");
  await page.tap("#search");
  ok(await page.isVisible("#find"), "Telefon: Suchfeld auf");
  ok(await page.evaluate(() => getComputedStyle(findInput).fontSize) === "16px", "Telefon: 16 px im Feld (Safari zoomt sonst hinein)");
  ok(await search(page, "ersatzwort") === "1 of 1", "Telefon: Suche geht");
  const fits = await page.evaluate(() => { const f = document.getElementById("find").getBoundingClientRect(); return f.left >= 0 && f.right <= innerWidth; });
  ok(fits, "Telefon: Suchfeld passt in die Breite");
  await shot(page, "suche-telefon.png");
  await page.tap("#find-close");
  await page.tap("#edit");
  await page.waitForTimeout(600);
  ok(!(await page.isVisible("#search")), "Telefon beim Bearbeiten: keine Lupe (Leiste voll)");
  ok(!page.errors.length, "Telefon: keine Skriptfehler", page.errors);
  await c.close();
}

// ---------- 6. Leiste: Die Lupe nimmt dem Namen genau ihren Platz weg ----------
// Die Regeln sind (wie die für „Einfügen“) auf die Schrift am Mac und iPad abgestimmt; hier läuft eine breitere. Darum
// vergleicht der Test mit „Einfügen“, das gleich breit ist: PDF mit Lupe muss sich wie ein Notizbuch mit Einfügen
// verhalten, mit Gästen ebenso; mit Einfügen und Lupe gibt der Name noch einmal die Breite her
{
  const LONG = "Ein ziemlich langer Dokumenttitel für die Leiste";
  const p1 = await pdfDoc(LONG, docPdf, 4);
  const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
  await api("PUT", `/api/library/${id}`, { json: { id, title: LONG, kind: "notebook", created: now, modified: now, pageCount: 1 } });
  const n1 = (await api("POST", `/api/share/${id}`)).data.token;
  const c = await context();
  const pPdf = await open(c, p1.token), pNb = await open(c, n1);
  const rows = (page) => page.evaluate(() => Math.round(document.getElementById("tools").getBoundingClientRect().height / 36));
  const cap = (page) => page.evaluate(() => parseFloat(getComputedStyle(document.getElementById("title")).maxWidth));
  const set = (page, paste, guests) => page.evaluate(([a, g]) => { document.getElementById("paste").hidden = !a; status("live", true, g); }, [paste, guests]);
  const bad = [];
  for (let w = 701; w <= 1300; w += 3) {
    await pPdf.setViewportSize({ width: w, height: 800 }); await pNb.setViewportSize({ width: w, height: 800 });
    for (const guests of [1, 3]) {
      await set(pPdf, false, guests); await set(pNb, true, guests);
      const a = [await rows(pPdf), await cap(pPdf)], b = [await rows(pNb), await cap(pNb)];
      if (a[0] !== b[0] || a[1] !== b[1]) bad.push([w, guests, "wie Einfügen", a, b]);
      // Einfügen und Lupe: noch einmal so viel wie ein Knopf (32 px bis 820, darüber 36)
      await set(pPdf, true, guests);
      const want = w <= 820 ? Math.max(48, Math.min(83, w - (guests > 1 ? 710 : 678))) : Math.min(163, w - (guests > 1 ? 753 : 721));
      const got = await cap(pPdf);
      if (Math.abs(got - want) > 0.5) bad.push([w, guests, "Einfügen und Lupe", got, want]);
    }
  }
  ok(bad.length === 0, "Computer/iPad 701–1300 px: Lupe kostet den Namen genau ihre Breite", bad.slice(0, 10));
  // Ohne Verbindung: keine Lupe, die Leiste wie bisher
  const off = await pPdf.evaluate(() => { status("Verbindung unterbrochen …"); const r = getComputedStyle(document.getElementById("search")).display; status("live", true, 1); return r; });
  ok(off === "none", "ohne Verbindung keine Lupe in der Leiste", off);
  await c.close();

  const worse = [];
  for (const w of [320, 340, 360, 375, 390, 414, 430, 480, 540]) {
    const pc = await context({ ...devices["iPhone 13"], viewport: { width: w, height: 800 }, screen: { width: w, height: 800 } });
    const a = await open(pc, p1.token), b = await open(pc, n1);
    for (const [name, fn] of [["Nur sehen", () => {}], ["Gäste", () => status("live", true, 3)], ["Bearbeiten", () => setEditing(true)]]) {
      await a.evaluate(`(${fn})()`); await b.evaluate(`(${fn})()`);
      const ra = await rows(a), rb = await rows(b);
      if (ra > rb) worse.push([name, w, ra, rb]);
    }
    await pc.close();
  }
  ok(worse.length === 0, "Telefon 320–540 px: mit Lupe nie mehr Zeilen als ohne", worse);
}

await browser.close();
console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

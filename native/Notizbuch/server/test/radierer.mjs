// Test des Radierers der Web-Ansicht (viewer.html), Wunsch 9.12.: die eingestellte Dicke gilt auch für den Radierer
// (Radius am Bildschirm 3, 5, 8, 16, 32 wie in der App). Gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den
// echten; braucht Playwright mit Chromium (wie text.mjs):
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/radierer.mjs
import { createRequire } from "node:module";

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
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
async function serverStrokes(doc) {
  const r = await api("POST", `/api/doc/${doc}/sync`, { since: 0, add: [], remove: [] });
  const m = new Map();
  for (const c of r.data.changes || []) { if (c.data) m.set(c.id, JSON.parse(c.data)); else m.delete(c.id); }
  return m;
}
const W = 768, GAP = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const id = crypto.randomUUID().toUpperCase(), now = Date.now() / 1000;
await api("PUT", `/api/library/${id}`, { id, title: "Radierer", kind: "notebook", created: now, modified: now, pageCount: 1 });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.route(/cdnjs\.cloudflare\.com/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const token = (await api("POST", `/api/share/${id}`)).data.token;
await page.goto(`${BASE}/s/${token}`);
await page.waitForFunction(() => document.querySelectorAll(".page").length > 0 && document.getElementById("status").classList.contains("live"), null, { timeout: 30000 });
const box = await page.locator(".page canvas.ink").first().boundingBox();
const sc = box.width / W;

// Je Größe eine Reihe dünner senkrechter Striche rechts von einem Punkt, 1 bis 40 Bildschirmpunkte entfernt: Ein Tippen
// mit dem Radierer auf den Punkt nimmt die Striche bis zu seinem Radius
const RADII = [3, 5, 8, 16, 32];
const rowY = (i) => 80 + i * 90;
const x0 = 100;
const add = [];
RADII.forEach((_, i) => {
  for (let k = 1; k <= 40; k++) {
    const x = x0 + k / sc, y = rowY(i);
    const w = { ink: "com.apple.ink.pen", c: [0.1, 0.1, 0.11, 1], p: [[x, y - 30, 0, 0.1, 1, 0, 0, 0, 0], [x, y + 30, 0.1, 0.1, 1, 0, 0, 0, 0]] };
    add.push({ id: `r${i}-${k}`, data: JSON.stringify(w) });
  }
});
await api("POST", `/api/doc/${id}/sync`, { since: 9e15, add, remove: [] });
await page.reload();
await page.waitForFunction((n) => document.getElementById("status").classList.contains("live") && strokes.size === n, add.length, { timeout: 30000 });

await page.keyboard.press("e");
ok(await page.evaluate(() => erasing), "Taste E: Radierer an");
for (let i = 0; i < RADII.length; i++) {
  await page.locator("#widths .w, .w").nth(i).click();
  const st = await page.evaluate(() => ({ erasing, width, ring: document.body.classList.contains("erasing") }));
  ok(st.erasing && st.width === i, `Dicke ${i + 1} beim Radieren: Radierer bleibt an`, st);
  // Mauszeiger: Kreis in der Größe des Radierers
  await page.mouse.move(box.x + (x0 - 40) * sc, box.y + (rowY(i) - GAP) * sc);
  const d = await page.evaluate(() => parseFloat(document.getElementById("eraser-cursor").style.width));
  ok(Math.abs(d - 2 * RADII[i]) < 0.01, `Kreis am Zeiger ${2 * RADII[i]} Punkte breit`, d);
  const before = (await serverStrokes(id)).size;
  await page.mouse.click(box.x + x0 * sc, box.y + (rowY(i) - GAP) * sc);
  await sleep(600);
  const left = await serverStrokes(id);
  const erased = [...Array(40).keys()].map((k) => `r${i}-${k + 1}`).filter((s) => !left.has(s)).length;
  ok(Math.abs(erased - RADII[i]) <= 1 && before - left.size === erased, `Größe ${i + 1}: ${erased} Striche weg (Radius ${RADII[i]})`, { erased, before, after: left.size });
}
ok(await page.evaluate(() => getComputedStyle(document.querySelector(".w span")).backgroundColor === "rgba(0, 0, 0, 0)"), "beim Radieren sind die Dicken Ringe");
await page.keyboard.press("e");
await page.locator(".w").nth(1).click();
ok(await page.evaluate(() => !erasing && width === 1 && !document.body.classList.contains("erasing")), "ohne Radierer: Dicke wie bisher für den Stift");
ok(errors.length === 0, "keine Fehler auf der Seite", errors);

await browser.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

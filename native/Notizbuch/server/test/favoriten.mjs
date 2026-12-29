// Test der Ordner-Sterne (src/favoriten.js, Wunsch 29.12.) gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen
// den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/favoriten.mjs
const BASE = process.env.BASE || "http://127.0.0.1:8792";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ""); }
};
async function api(method, p, { json, body, key = KEY } = {}) {
  const h = { ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.text() };
}
const R = Math.random().toString(36).slice(2, 6);
const put = (favoriten, key = KEY) => api("PUT", "/api/favoriten", { json: { favoriten }, key });
const mine = (list) => (list || []).filter((f) => f.ordner.toLowerCase().endsWith(R));
const eintrag = (list, name) => (list || []).find((f) => f.ordner.toLowerCase() === name.toLowerCase());

console.log("Stern setzen, Bibliothek");
const MATHE = "Mathe " + R, JUX = "JUX " + R, TEMP = "temp" + R;
let r = await api("GET", "/api/favoriten");
ok(r.status === 200 && Array.isArray(r.data.favoriten) && mine(r.data.favoriten).length === 0, "anfangs keine eigenen Sterne", r.data);
r = await put([{ ordner: MATHE, an: true, t: 1000 }, { ordner: JUX, an: true, t: 1000 }]);
ok(r.status === 200 && eintrag(r.data.favoriten, MATHE)?.an === true && eintrag(r.data.favoriten, JUX)?.an === true,
  "zwei Sterne gesetzt, Antwort = ganzer Stand", r.data);
ok(eintrag(r.data.favoriten, MATHE)?.t === 1000, "t bleibt, wie das Gerät es schickt (ms)", eintrag(r.data.favoriten, MATHE));
let L = (await api("GET", "/api/library")).data;
ok(Array.isArray(L.favoriten) && eintrag(L.favoriten, MATHE)?.an === true, "die Bibliothek der App nennt die Sterne", L.favoriten);
ok(Array.isArray(L.docs) && L.konto?.id === "haupt", "Bibliothek sonst wie bisher (docs, konto)", Object.keys(L));
const LA = (await api("GET", "/api/library?alle=1")).data;
ok(LA.favoriten === undefined && Array.isArray(LA.docs), "der Helfer (?alle=1) bekommt keine Sterne", Object.keys(LA));
r = await api("GET", "/api/favoriten");
ok(r.status === 200 && mine(r.data.favoriten).length === 2, "GET /api/favoriten = derselbe Stand", r.data);

console.log("Die neueste Änderung gewinnt");
r = await put([{ ordner: MATHE, an: false, t: 900 }]);
ok(eintrag(r.data.favoriten, MATHE)?.an === true && eintrag(r.data.favoriten, MATHE)?.t === 1000,
  "ältere Änderung (ein Gerät mit altem Stand) zählt nicht", eintrag(r.data.favoriten, MATHE));
r = await put([{ ordner: MATHE, an: false, t: 1000 }]);
ok(eintrag(r.data.favoriten, MATHE)?.an === true, "gleich alt: der gespeicherte bleibt", eintrag(r.data.favoriten, MATHE));
r = await put([{ ordner: MATHE, an: false, t: 2000 }]);
ok(eintrag(r.data.favoriten, MATHE)?.an === false && eintrag(r.data.favoriten, MATHE)?.t === 2000,
  "neuer: abgewählt, und der Eintrag bleibt (an false)", eintrag(r.data.favoriten, MATHE));
r = await put([{ ordner: MATHE, an: true, t: 1500 }]);
ok(eintrag(r.data.favoriten, MATHE)?.an === false, "ein älterer Stern bringt ihn nicht zurück", eintrag(r.data.favoriten, MATHE));
r = await put([{ ordner: "  mathe   " + R.toUpperCase() + " ", an: true, t: 3000 }]);
ok(mine(r.data.favoriten).filter((f) => f.ordner.toLowerCase().startsWith("mathe")).length === 1 && eintrag(r.data.favoriten, MATHE)?.an === true,
  "Groß/klein und Leerraum: derselbe Ordner", mine(r.data.favoriten));
ok(eintrag(r.data.favoriten, MATHE)?.ordner === "mathe " + R.toUpperCase(), "… mit der neuesten Schreibweise", eintrag(r.data.favoriten, MATHE));
r = await put([{ ordner: TEMP, an: true, t: Date.now() + 86400000 }]);
const tt = eintrag(r.data.favoriten, TEMP)?.t;
ok(r.status === 200 && tt <= Date.now() + 5 * 60 * 1000 + 2000 && tt >= Date.now() + 4 * 60 * 1000,
  "eine Uhr, die einen Tag vorgeht: gilt als jetzt + 5 min", { tt, now: Date.now() });
r = await put([{ ordner: TEMP, an: false, t: Date.now() }]);
ok(eintrag(r.data.favoriten, TEMP)?.an === true, "ein Gerät mit richtiger Uhr kommt erst nach diesen 5 min dagegen an",
  eintrag(r.data.favoriten, TEMP));
await new Promise((res) => setTimeout(res, 20));
r = await put([{ ordner: TEMP, an: false, t: Date.now() + 86400000 }]);
ok(eintrag(r.data.favoriten, TEMP)?.an === false, "das vorgehende Gerät selbst ändert ihn wieder (seine Zeiten wachsen mit)",
  eintrag(r.data.favoriten, TEMP));
r = await put([]);
ok(r.status === 200 && mine(r.data.favoriten).length === 3, "leere Liste: nichts ändert sich", mine(r.data.favoriten));

console.log("Falsche Aufrufe");
for (const [name, body] of [
  ["ohne favoriten", {}],
  ["favoriten keine Liste", { favoriten: { ordner: "x", an: true, t: 1 } }],
  ["an kein Wahrheitswert", { favoriten: [{ ordner: "x" + R, an: "ja", t: 1 }] }],
  ["ohne Ordner", { favoriten: [{ ordner: "   ", an: true, t: 1 }] }],
  ["Ordner kein Text", { favoriten: [{ ordner: 7, an: true, t: 1 }] }],
  ["ohne t", { favoriten: [{ ordner: "x" + R, an: true }] }],
  ["t negativ", { favoriten: [{ ordner: "x" + R, an: true, t: -5 }] }],
  ["Name zu lang", { favoriten: [{ ordner: "x".repeat(301), an: true, t: 1 }] }],
  ["zu viele auf einmal", { favoriten: Array.from({ length: 201 }, (_, i) => ({ ordner: `v${i}${R}`, an: true, t: 1 })) }],
]) {
  r = await api("PUT", "/api/favoriten", { json: body });
  ok(r.status === 400, `${name}: 400`, r);
}
r = await api("PUT", "/api/favoriten", { body: "kein json" });
ok(r.status === 400, "kein JSON: 400", r);
r = await api("PUT", "/api/favoriten", { json: { favoriten: [{ ordner: "ok" + R, an: true, t: 5 }, { ordner: "", an: true, t: 5 }] } });
ok(r.status === 400, "ein falscher Eintrag: der ganze Aufruf abgelehnt …", r);
ok(!eintrag((await api("GET", "/api/favoriten")).data.favoriten, "ok" + R), "… und nichts davon gespeichert");
r = await api("DELETE", "/api/favoriten");
ok(r.status === 405, "DELETE: 405", r);
r = await api("GET", "/api/favoriten", { key: "" });
ok(r.status === 401, "ohne Schlüssel: 401", r.status);
r = await api("PUT", "/api/favoriten/x");
ok(r.status === 404, "/api/favoriten/<etwas> gibt es nicht", r.status);

console.log("Je Konto getrennt (Walter)");
const W = "walter" + R;
r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: "Walter" + R } });
ok(r.status === 200, "Konto Walter", r.data);
const WK = (await api("POST", `/api/konten/${W}/schluessel`)).data.schluessel;
r = await api("GET", "/api/favoriten", { key: WK });
ok(r.status === 200 && r.data.favoriten.length === 0, "Walter: keine Sterne (Mathias' sieht er nicht)", r.data);
r = await put([{ ordner: "Paper", an: true, t: 100 }, { ordner: JUX, an: false, t: 99999 }], WK);
ok(r.status === 200 && r.data.favoriten.length === 2 && eintrag(r.data.favoriten, "Paper")?.an === true,
  "Walter setzt seine (Ordner, wie seine App sie zeigt)", r.data);
L = (await api("GET", "/api/library", { key: WK })).data;
ok(L.konto?.id === W && L.favoriten?.length === 2, "Walters Bibliothek: nur seine", L.favoriten);
r = await api("GET", "/api/favoriten");
ok(eintrag(r.data.favoriten, JUX)?.an === true && !eintrag(r.data.favoriten, "Paper"),
  "Mathias' Stand unverändert (Walters JUX-Abwahl zählt nur bei Walter)", mine(r.data.favoriten));

console.log("Obergrenze je Konto");
for (let n = 0; n < 11; n++) {
  const list = Array.from({ length: 200 }, (_, i) => ({ ordner: `alt ${n}-${i}`, an: false, t: 1000 + n * 200 + i }));
  r = await put(list, WK);
  if (r.status !== 200) break;
}
ok(r.status === 200 && r.data.favoriten.length <= 2000, "über 2000: die ältesten Abgewählten fallen weg", r.data.favoriten?.length);
ok(eintrag(r.data.favoriten, "Paper")?.an === true, "ein gesetzter Stern bleibt", eintrag(r.data.favoriten, "Paper"));
ok(!eintrag(r.data.favoriten, "alt 0-0") && eintrag(r.data.favoriten, "alt 10-199"), "weg sind die ältesten, die neuesten bleiben");

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

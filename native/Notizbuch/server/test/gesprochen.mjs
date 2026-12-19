// Gesprochene Fragen (Mathias' Wunsch 19.12.: „speech modus“) gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen
// den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/gesprochen.mjs
// - meta.gesprochen (was er zur Stelle gesagt hat, vom iPad in Text umgewandelt) steht in der Liste der Apps und im Auftrag
//   für den Helfer, bereinigt (Steuerzeichen und Zeilenumbrüche als Leerzeichen, Leerraum zusammengefasst, höchstens 4000
//   Zeichen)
// - ohne Text, mit leerem Text oder etwas anderem als Text: kein Feld in der Liste, null im Auftrag (wie bisher)
// - mit jeder Art Auftrag (Ask, Edit, Annotate …), nicht bei Lernwörtern
// - Antwort, Verschieben und Löschen wie bei jeder Frage
const BASE = process.env.BASE || "http://127.0.0.1:8791";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); }
};
async function api(method, p, { json, body, key = KEY } = {}) {
  const h = { Authorization: `Bearer ${key}` };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}
const uuid = () => crypto.randomUUID().toUpperCase();
const now = () => Date.now() / 1000;
const R = Math.random().toString(36).slice(2, 6);
const JPG = (n = 300, seed = 13) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) b[i] = (i * seed) & 255; return b; };

/// multipart wie die App: meta, question (JPEG: die Stelle mit dem Gesagten darüber), page
function askForm(meta) {
  const f = new FormData();
  f.append("meta", JSON.stringify(meta));
  f.append("question", new Blob([JPG(500, 3)], { type: "image/jpeg" }), "question.jpg");
  f.append("page", new Blob([JPG(800, 5)], { type: "image/jpeg" }), "page.jpg");
  return f;
}
const claim = async (id) => api("POST", `/api/asks/${id}/claim`, { json: { lease: 600 } });
const listed = (r, id) => r.data?.asks?.find((a) => a.id === id);

const doc = uuid();
let r = await api("PUT", `/api/library/${doc}`, { json: { id: doc, title: "Paper " + R, kind: "pdf", created: now(), modified: now(),
  pageCount: 3, pagesVersion: 7, pdfVersion: 7 } });
ok(r.status === 200, "Dokument angelegt", r.data);
const anchor = { page: 1, x: 120, y: 340, w: 300, h: 60 };
const base = { anchor, pv: 7, effort: "quick", created: now(), from: "iPad" };

console.log("Frage mit Gesprochenem");
const said = "Was bedeutet hier das Integral über die Martingale?";
const a1 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a1}`, { body: askForm({ ...base, gesprochen: said }) });
ok(r.status === 200 && listed(r, a1)?.gesprochen === said, "angenommen, die Liste nennt das Gesagte", r.data);
r = await api("GET", `/api/doc/${doc}/asks`);
ok(listed(r, a1)?.gesprochen === said, "auch beim Holen der Liste", listed(r, a1));
r = await claim(a1);
ok(r.status === 200 && r.data.gesprochen === said && r.data.mode === null, "der Helfer bekommt es im Auftrag (Ask: mode null)", r.data);
r = await api("PUT", `/api/asks/${a1}/answer`, { json: { claim: r.data.claim, markdown: "Das ist …" } });
ok(r.status === 200, "beantwortet", r.data);
r = await api("GET", `/api/doc/${doc}/asks`);
ok(listed(r, a1)?.status === "answered" && listed(r, a1)?.gesprochen === said, "nach der Antwort steht das Gesagte noch da",
  listed(r, a1));

console.log("Bereinigt und begrenzt");
const a2 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a2}`, {
  body: askForm({ ...base, mode: "write", gesprochen: "  Kürze\n\tdiesen   Absatz\u0007 bitte  " }) });
ok(listed(r, a2)?.gesprochen === "Kürze diesen Absatz bitte" && listed(r, a2)?.mode === "write",
  "Zeilenumbrüche, Tabs, Steuerzeichen und doppelter Leerraum werden ein Leerzeichen, außen getrimmt", listed(r, a2));
r = await claim(a2);
ok(r.data.gesprochen === "Kürze diesen Absatz bitte" && r.data.mode === "write", "Edit mit Gesprochenem", r.data);
const a3 = uuid();
const long = "ä".repeat(3000) + "😀".repeat(1500);
r = await api("PUT", `/api/doc/${doc}/asks/${a3}`, { body: askForm({ ...base, gesprochen: long }) });
const cut = listed(r, a3)?.gesprochen || "";
ok([...cut].length === 4000 && cut.startsWith("ä".repeat(3000)) && cut.endsWith("😀") && !/\uD83D$/.test(cut),
  "höchstens 4000 Zeichen, nicht mitten in einem Emoji abgeschnitten", { length: [...cut].length });
const a4 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a4}`, { body: askForm({ ...base, gesprochen: "a\u0308hnlich" }) });
ok(listed(r, a4)?.gesprochen === "ähnlich", "Unicode zusammengesetzt (NFC)", listed(r, a4));

console.log("Ohne Gesprochenes wie bisher");
for (const [name, value] of [["ohne Feld", undefined], ["leer", ""], ["nur Leerraum", " \n "], ["Zahl", 42],
  ["Liste", ["a"]], ["Objekt", { t: "x" }], ["null", null]]) {
  const id = uuid();
  const meta = { ...base };
  if (value !== undefined) meta.gesprochen = value;
  r = await api("PUT", `/api/doc/${doc}/asks/${id}`, { body: askForm(meta) });
  const l = listed(r, id);
  ok(r.status === 200 && l && !("gesprochen" in l), `${name}: angenommen, kein Feld in der Liste`, l);
  r = await claim(id);
  ok(r.status === 200 && r.data.gesprochen === null, `${name}: im Auftrag null`, r.data.gesprochen);
}

console.log("Löschen");
r = await api("DELETE", `/api/doc/${doc}/asks/${a3}`);
ok(r.status === 200 && !listed(r, a3), "gelöscht wie jede Frage", r.data);
// Aufräumen: Andere Suiten am selben Server erwarten keine offenen Fragen
r = await api("GET", `/api/doc/${doc}/asks`);
for (const a of r.data?.asks || []) await api("DELETE", `/api/doc/${doc}/asks/${a.id}`);
r = await api("GET", "/api/asks/open");
ok(!(r.data?.asks || []).some((a) => a.doc === doc), "aufgeräumt: keine offene Frage dieses Tests", r.data);

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

// Test: Jeder Eintrag der Bibliothek ist für die Apps lesbar (eintrag.js, Wunsch 18.12.: „robuster machen“).
// Teil 1 prüft fuerApps für sich (ohne Server). Teil 2 gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den
// echten: spielt die kaputten Einträge aus test/bibliothek/kaputt.mjs ein und liest die Bibliothek wie eine App.
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/eintrag.mjs
// Ohne BASE nur Teil 1.
import { fuerApps } from "../src/eintrag.js";
import { KAPUTT } from "../../test/bibliothek/kaputt.mjs";

const BASE = process.env.BASE;
const KEY = process.env.KEY || "testkey";
if (BASE && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""); }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/// Liest ein Eintrag so streng wie RemoteMeta in der App bis 372 (Swift Codable)? null = ja, sonst warum nicht
function streng(e) {
  const isInt = (x) => typeof x === "number" && Number.isInteger(x) && Math.abs(x) < 9e18;
  const isNum = (x) => typeof x === "number" && Number.isFinite(x);
  const opt = (k, test) => e[k] === undefined || e[k] === null || test(e[k]);
  if (!e || typeof e !== "object") return "kein Objekt";
  if (typeof e.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e.id)) return "id";
  if (typeof e.title !== "string") return "title";
  if (e.kind !== "notebook" && e.kind !== "pdf") return "kind";
  if (!isNum(e.created)) return "created";
  if (!isNum(e.modified)) return "modified";
  if (!isInt(e.pageCount)) return "pageCount";
  for (const k of ["deleted", "hasPDF"]) if (!opt(k, (x) => typeof x === "boolean")) return k;
  for (const k of ["strokeSeq", "pdfVersion", "pagesVersion"]) if (!opt(k, isInt)) return k;
  for (const k of ["titleSet", "folderSet"]) if (!opt(k, isNum)) return k;
  for (const k of ["folder", "source", "copiedFrom"]) if (!opt(k, (x) => typeof x === "string")) return k;
  if (!opt("neu", (x) => typeof x === "object" && isInt(x.v) && typeof x.type === "string")) return "neu";
  return null;
}

// ---------- Teil 1: fuerApps für sich ----------
console.log("Teil 1: fuerApps");
const U = "6F1E2D3C-4B5A-4987-8654-3210FEDCBA98";
const full = { id: U, title: "Paper", kind: "pdf", created: 100, modified: 200.5, pageCount: 3, deleted: false,
  strokeSeq: 7, hasPDF: true, folder: "JUX", pdfVersion: 1734000000000, pagesVersion: 1734000000000, titleSet: 150.25,
  folderSet: 160, source: "md", neu: { v: 1734000000001, type: "pdf" }, copiedFrom: "X", layoutVersion: 2, ersteller: "haupt" };
const input = JSON.parse(JSON.stringify(full));
ok(same(fuerApps(full), full), "vollständiger Eintrag bleibt genau so (auch unbekannte Felder wie layoutVersion)");
ok(same(full, input), "das Original wird nicht verändert");
let r = fuerApps({ id: U, title: "Cap", kind: "pdf", created: 1, modified: 11, deleted: true });
ok(r.pageCount === 0 && r.deleted === true && r.title === "Cap" && r.kind === "pdf" && streng(r) === null,
  "Grabstein ohne Seitenzahl (der Anlass): Seitenzahl 0, sonst gleich", r);
r = fuerApps({ id: U, title: "N", kind: "notebook", created: 1, modified: 1, pagesVersion: 5000 });
ok(r.pageCount === 0 && !("pagesVersion" in r) && streng(r) === null,
  "ohne Seitenzahl: 0, und der Seitenstand fällt weg (sonst kürzte eine App das Notizbuch auf eine Seite)", r);
r = fuerApps({ id: U, title: "N", kind: "notebook", created: 1, modified: 1, pageCount: -2, pagesVersion: 9, deleted: true });
ok(r.pageCount === 0 && r.pagesVersion === 9, "Grabstein mit unbrauchbarer Seitenzahl behält seinen Seitenstand", r);
ok(fuerApps({ id: U, kind: "notebook", created: 1, modified: 1, pageCount: 1 }).title === "", "ohne Namen: \"\"");
ok(fuerApps({ id: U, title: null, kind: "notebook", created: 1, modified: 1, pageCount: 1 }).title === "", "Name null: \"\"");
ok(fuerApps({ id: U, title: 2024, kind: "notebook", created: 1, modified: 1, pageCount: 1 }).title === "2024", "Name als Zahl: als Text");
ok(fuerApps({ id: U, title: "", created: 1, modified: 1, pageCount: 1, hasPDF: true }).kind === "pdf", "ohne Art, mit PDF: pdf");
ok(fuerApps({ id: U, title: "", created: 1, modified: 1, pageCount: 1 }).kind === "notebook", "ohne Art, ohne PDF: notebook");
ok(fuerApps({ id: U, title: "", kind: "video", created: 1, modified: 1, pageCount: 1 }).kind === "notebook", "unbekannte Art: notebook");
r = fuerApps({ id: U, title: "", kind: "notebook", pageCount: 1 });
ok(r.created === 0 && r.modified === 0, "ohne Zeiten: beide 0", r);
r = fuerApps({ id: U, title: "", kind: "notebook", created: 50, pageCount: 1 });
ok(r.created === 50 && r.modified === 50, "nur created: modified = created", r);
r = fuerApps({ id: U, title: "", kind: "notebook", modified: 70, pageCount: 1 });
ok(r.created === 70 && r.modified === 70, "nur modified: created = modified", r);
r = fuerApps({ id: U, title: "", kind: "notebook", created: "50", modified: "70.5", pageCount: "3" });
ok(r.created === 50 && r.modified === 70.5 && r.pageCount === 3, "Zahlen als Text: als Zahlen", r);
r = fuerApps({ id: U, title: "T", kind: "notebook", created: 1, modified: 1, pageCount: 2.7, deleted: "nein", folder: 5,
  pdfVersion: 12.5, titleSet: "gestern", copiedFrom: 7, source: 1, hasPDF: "ja", strokeSeq: "x", neu: { v: "x", type: "pdf" } });
ok(r.pageCount === 2 && !("deleted" in r) && !("folder" in r) && r.pdfVersion === 12 && !("titleSet" in r)
  && !("copiedFrom" in r) && !("source" in r) && !("hasPDF" in r) && !("strokeSeq" in r) && !("neu" in r) && streng(r) === null,
  "falsche Typen: weg (ganze Zahlen abgerundet)", r);
r = fuerApps({ id: U, title: "T", kind: "notebook", created: 1, modified: 1, pageCount: 1e19, pdfVersion: 1e300,
  pagesVersion: 7.5, strokeSeq: -1e20, neu: { v: 1e300, type: "pdf" } });
ok(r.pageCount === 0 && !("pagesVersion" in r) && !("pdfVersion" in r) && !("strokeSeq" in r) && !("neu" in r)
  && streng(r) === null, "zu große Zahlen (passen nicht in Int): weg bzw. Seitenzahl 0 ohne Seitenstand", r);
r = fuerApps({ id: U, title: "T", kind: "notebook", created: 1, modified: 1, pageCount: 2, pagesVersion: 7.5 });
ok(r.pageCount === 2 && r.pagesVersion === 7 && streng(r) === null, "Kommazahl: abgerundet", r);
r = fuerApps({ id: U, title: "T", kind: "pdf", created: 1, modified: 1, pageCount: 1, folder: null, neu: { v: 5.5, type: "md" } });
ok(r.folder === null && same(r.neu, { v: 5, type: "md" }) && streng(r) === null, "folder null bleibt, neu.v abgerundet", r);
ok(fuerApps({ id: "kaputt", title: "", kind: "notebook", created: 1, modified: 1, pageCount: 1 }) === null, "ID ohne UUID: ausgelassen");
ok(fuerApps({ title: "", kind: "notebook", created: 1, modified: 1, pageCount: 1 }) === null, "ohne ID: ausgelassen");
ok(fuerApps(null) === null && fuerApps("x") === null, "kein Objekt: ausgelassen");
ok(fuerApps({ ...full, id: U.toLowerCase() })?.id === U.toLowerCase(), "UUID klein geschrieben: bleibt");
for (const [name, id, meta] of KAPUTT(1734500000)) {
  const e = fuerApps({ id, ...meta });
  if (name === "keine-uuid") ok(e === null, `kaputt.mjs ${name}: ausgelassen`);
  else ok(e && streng(e) === null, `kaputt.mjs ${name}: streng lesbar`, e);
}

// ---------- Teil 2: gegen den lokalen Server ----------
if (BASE) {
  console.log("Teil 2: Server " + BASE);
  const H = { Authorization: `Bearer ${KEY}` };
  const api = async (method, path, json) => {
    const h = { ...H };
    if (json !== undefined) h["content-type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const now = Math.floor(Date.now() / 1000);
  const ids = {};
  for (const [name, id, meta] of KAPUTT(now)) {
    const p = await api("PUT", `/api/library/${id}?alle=1`, { id, ...meta });
    ok(p.status === 200, `eingespielt (wie der Helfer): ${name}`, p);
    ids[name] = id;
  }
  const gueltig = crypto.randomUUID().toUpperCase();
  await api("PUT", `/api/library/${gueltig}`, { id: gueltig, title: "Nach den kaputten", kind: "notebook", created: now,
    modified: now + 1, pageCount: 1 });

  const app = await api("GET", "/api/library");
  ok(app.status === 200 && Array.isArray(app.data?.docs), "Bibliothek für die App", app.status);
  const docs = app.data.docs;
  const bad = docs.map((e) => [e?.id, streng(e)]).filter(([, why]) => why);
  ok(bad.length === 0, `jeder der ${docs.length} Einträge ist so streng lesbar wie in App 372 (auch die anderer Tests)`, bad);
  const by = new Map(docs.map((e) => [e.id, e]));
  ok(by.has(gueltig), "das gültige Notizbuch danach ist da");
  ok(!by.has(ids["keine-uuid"]), "ohne UUID: nicht in der Bibliothek der App");
  ok(by.get(ids["grabstein-ohne-seiten"])?.deleted === true && by.get(ids["grabstein-ohne-seiten"])?.pageCount === 0,
    "Grabstein ohne Seitenzahl: gelöscht, Seitenzahl 0", by.get(ids["grabstein-ohne-seiten"]));
  const ohne = by.get(ids["ohne-seiten"]);
  ok(ohne?.pageCount === 0 && !("pagesVersion" in ohne), "ohne Seitenzahl: 0, ohne Seitenstand", ohne);
  const typen = by.get(ids["falsche-typen"]);
  ok(typen?.pageCount === 3 && !("deleted" in typen) && typen.folder == null && typen.pdfVersion === 12, "falsche Typen", typen);
  ok(by.get(ids["unbekannte-art"])?.kind === "notebook", "unbekannte Art: notebook");
  ok(by.get(ids["grabstein-unbekannte-art"])?.deleted === true, "Grabstein unbekannter Art: gelöscht");
  ok(by.get(ids["null-titel"])?.title === "", "Name null: \"\"");

  const helper = await api("GET", "/api/library?alle=1");
  const raw = new Map((helper.data?.docs || []).map((e) => [e.id, e]));
  ok(raw.has(ids["keine-uuid"]), "der Helfer (?alle=1) sieht auch den Eintrag ohne UUID");
  ok(raw.get(ids["grabstein-ohne-seiten"]) && !("pageCount" in raw.get(ids["grabstein-ohne-seiten"])),
    "gespeichert bleibt, wie es war (der Helfer sieht den Grabstein ohne Seitenzahl)", raw.get(ids["grabstein-ohne-seiten"]));

  // Eine App lädt einen älteren Stand hoch: Die Antwort ist der Eintrag, der gilt, und auch er ist lesbar
  const put = await api("PUT", `/api/library/${ids["ohne-seiten"]}`, { id: ids["ohne-seiten"], title: "Ohne Seitenzahl",
    kind: "notebook", created: now - 100, modified: now - 100, pageCount: 4 });
  ok(put.status === 200 && put.data?.modified === now && put.data?.pageCount === 0 && streng(put.data) === null,
    "älterer Stand einer App: Antwort = der geltende Eintrag, lesbar", put.data);
  // Ein neuerer Stand einer App ersetzt den kaputten Eintrag (so repariert ihn die App mit ihrer Kopie)
  const fix = await api("PUT", `/api/library/${ids["ohne-seiten"]}`, { id: ids["ohne-seiten"], title: "Ohne Seitenzahl",
    kind: "notebook", created: now, modified: now + 50, pageCount: 4, pagesVersion: 5000 });
  ok(fix.status === 200 && fix.data?.pageCount === 4 && fix.data?.pagesVersion === 5000, "neuerer Stand einer App ersetzt ihn", fix.data);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

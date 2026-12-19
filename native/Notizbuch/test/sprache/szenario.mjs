// Ask per Sprache (Wunsch 19.12.): Hilfen für die RC-Runde im Simulator (test/sprache/rc-runde.md), nur gegen einen
// lokalen Wegwerf-Server, nie gegen den echten:
//   BASE=http://127.0.0.1:8798 KEY=testkey node test/sprache/szenario.mjs stand
//       je Frage am Server: Dokument, Kennung, Status, Art, Stufe und was er gesagt hat (gesprochen), sonst „-“
//   … szenario.mjs bilder <ordner> [<kennung-anfang>]
//       question und page der neuesten Frage (oder der mit dieser Kennung) nach <ordner>, mit Art und Größe der Bilder
//   … szenario.mjs antworten
//       wie der Helfer: jede offene Frage übernehmen und beantworten; die Antwort nennt, was gesagt wurde
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8798";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}

async function api(method, p, json) {
  const h = { Authorization: `Bearer ${KEY}` };
  let body;
  if (json !== undefined) { body = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}

/// Alle Fragen aller Dokumente, älteste zuerst, je mit dem Titel ihres Dokuments
async function alleFragen() {
  const lib = await api("GET", "/api/library");
  if (lib.status !== 200) throw new Error(`GET /api/library: ${lib.status}`);
  const out = [];
  for (const d of lib.data.docs || []) {
    if (d.deleted) continue;
    const r = await api("GET", `/api/doc/${d.id}/asks`);
    for (const a of r.data?.asks || []) out.push({ ...a, docTitle: d.title || d.id.slice(0, 8), docKind: d.kind });
  }
  return out.sort((a, b) => (a.created || 0) - (b.created || 0));
}

const kurz = (t, n = 80) => (t.length > n ? t.slice(0, n) + " …" : t);
const art = (b) => (b[0] === 0xff && b[1] === 0xd8 ? "JPEG" : b[0] === 0x89 && b[1] === 0x50 ? "PNG" : b[0] === 0x25 ? "PDF" : "?");

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "stand") {
  const asks = await alleFragen();
  console.log(`Server: ${asks.length} Fragen`);
  for (const a of asks) {
    console.log(`  ${a.docTitle} (${a.docKind}) ${a.id.slice(0, 8)} ${a.status} ${a.mode || "ask"} ${a.effort} Seite ${a.anchor?.page}`
      + ` gesprochen ${a.gesprochen ? "„" + kurz(a.gesprochen) + "“" : "-"}`);
  }
} else if (cmd === "bilder") {
  const [ordner, anfang] = args;
  if (!ordner) { console.error("bilder <ordner> [<kennung-anfang>]"); process.exit(2); }
  const asks = await alleFragen();
  const a = anfang ? asks.find((x) => x.id.toUpperCase().startsWith(anfang.toUpperCase())) : asks.at(-1);
  if (!a) { console.log("keine solche Frage"); process.exit(1); }
  mkdirSync(ordner, { recursive: true });
  for (const name of ["question", "page"]) {
    const r = await api("GET", `/api/asks/${a.id}/${name}`);
    if (r.status !== 200) { console.log(`  ${name}: ${r.status}`); continue; }
    const file = join(ordner, `${a.id.slice(0, 8)}-${name}.${art(r.data) === "PNG" ? "png" : "jpg"}`);
    writeFileSync(file, r.data);
    console.log(`  ${name}: ${art(r.data)}, ${r.data.length} Bytes → ${file}`);
  }
  console.log(`  Frage ${a.id.slice(0, 8)} ${a.mode || "ask"} gesprochen ${a.gesprochen ? "„" + kurz(a.gesprochen) + "“" : "-"}`);
} else if (cmd === "antworten") {
  const open = await api("GET", "/api/asks/open");
  const list = open.data?.asks || [];
  console.log(`offen: ${list.length}`);
  for (const o of list) {
    const c = await api("POST", `/api/asks/${o.id}/claim`, { lease: 600 });
    if (c.status !== 200) { console.log(`  ${o.id.slice(0, 8)}: übernehmen ${c.status}`); continue; }
    const said = c.data.gesprochen;
    const markdown = said
      ? `Test answer from the stand-in helper. You said: „${said}“`
      : "Test answer from the stand-in helper (nothing was said).";
    const r = await api("PUT", `/api/asks/${o.id}/answer`, { claim: c.data.claim, markdown });
    console.log(`  ${o.id.slice(0, 8)} ${c.data.mode || "ask"}: beantwortet ${r.status}, gesprochen im Auftrag `
      + (said ? `„${kurz(said)}“` : "null"));
  }
} else {
  console.error("stand | bilder <ordner> [<kennung>] | antworten");
  process.exit(2);
}

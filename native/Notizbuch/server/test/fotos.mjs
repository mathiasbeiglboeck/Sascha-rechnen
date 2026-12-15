// Fotos von Papierzetteln (Walters Wunsch 15.12.) gegen einen lokalen Server mit Wegwerf-Schlüssel, nie gegen den echten:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8791 --var SECRET:testkey --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8791 KEY=testkey node test/fotos.mjs
// - eine Frage mit mode "fotos" und Teilen "foto": Der Helfer holt die Fotos (/api/asks/<id>/foto-<n>), Claude setzt ihren
//   Text an der Stelle in die .tex; mit der Antwort oder dem Löschen sind die Fotos weg
// - Vortragsmodus (Mathias' Wunsch 15.12.): vortrag "stelle" oder "ende" nur bei mode "fotos"; "ende" gilt auch mit einem
//   älteren Seitenstand (der Mac setzte das Dokument inzwischen neu), "stelle" und Walters Fotos dann nicht
// - ein neues LaTeX-Dokument aus Fotos in einem Projekt-Ordner (POST /api/projekte/<Ordner>/fotos): eine Frage im
//   Pseudo-Dokument „neu-aus-fotos“ mit Ordner und Titel, auch aus Walters App (sein Ordnername, sein Konto)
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
const PNG = (n = 200) => { const b = new Uint8Array(n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); for (let i = 8; i < n; i++) b[i] = (i * 7) & 255; return b; };
const JPG = (n = 300, seed = 13) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) b[i] = (i * seed) & 255; return b; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/// multipart wie die App: meta, question, page und die Fotos (mit Dateinamen)
function askForm(meta, fotos = [], { names = true } = {}) {
  const f = new FormData();
  f.append("meta", JSON.stringify(meta));
  f.append("question", new Blob([JPG(500, 3)], { type: "image/jpeg" }), "question.jpg");
  f.append("page", new Blob([JPG(800, 5)], { type: "image/jpeg" }), "page.jpg");
  fotos.forEach((b, i) => {
    if (names) f.append("foto", new Blob([b], { type: "image/jpeg" }), `foto-${i + 1}.jpg`);
    else f.append("foto", new TextDecoder("latin1").decode(b));
  });
  return f;
}
function neuForm(meta, fotos) {
  const f = new FormData();
  if (meta !== undefined) f.append("meta", JSON.stringify(meta));
  fotos.forEach((b, i) => f.append("foto", new Blob([b], { type: "image/jpeg" }), `foto-${i + 1}.jpg`));
  return f;
}
const openAsk = async (id) => (await api("GET", "/api/asks/open")).data.asks.find((a) => a.id === id);
const claim = async (id) => api("POST", `/api/asks/${id}/claim`, { json: { lease: 600 } });

// Ein Dokument (wie aus LaTeX gesetzt)
const doc = uuid();
let r = await api("PUT", `/api/library/${doc}`, { json: { id: doc, title: "Paper " + R, kind: "pdf", created: now(), modified: now(),
  pageCount: 2, pagesVersion: 5, pdfVersion: 5, folder: "Fotos" + R } });
ok(r.status === 200, "Dokument angelegt", r.data);
const anchor = { page: 1, x: 300, y: 400, w: 40, h: 24 };
const fotos = [JPG(5000, 17), JPG(7000, 19)];

console.log("Frage mit Fotos (mode fotos)");
const a1 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a1}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), from: "iPad", mode: "fotos" }, fotos) });
const listed = r.data.asks?.find((a) => a.id === a1);
ok(r.status === 200 && listed?.mode === "fotos" && listed?.fotos === 2, "angenommen, mit zwei Fotos", r.data);
const o1 = await openAsk(a1);
ok(o1?.mode === "fotos", "offen, als Auftrag (mode fotos)", o1);
r = await claim(a1);
const job = r.data;
ok(r.status === 200 && job.mode === "fotos" && Array.isArray(job.images?.fotos) && job.images.fotos.length === 2 &&
  job.images.fotos.every((f) => f?.type === "image/jpeg") && job.images.fotos[0].size === 5000 && job.images.fotos[1].size === 7000,
  "übernommen: Größe und Art je Foto", job.images);
for (const i of [1, 2]) {
  r = await api("GET", `/api/asks/${a1}/foto-${i}`);
  ok(r.status === 200 && same(r.data, fotos[i - 1]), `Foto ${i} wie hochgeladen`, r.status);
}
r = await api("GET", `/api/asks/${a1}/foto-3`);
ok(r.status === 404, "kein drittes", r.status);
r = await api("GET", `/api/asks/${a1}/foto-x`);
ok(r.status === 404, "nur foto-<Zahl>", r.status);
r = await api("PUT", `/api/asks/${a1}/answer`, { json: { claim: job.claim, markdown: "Eingefügt nach Zeile 12." } });
ok(r.status === 200, "beantwortet", r.data);
r = await api("GET", `/api/asks/${a1}/foto-1`);
ok(r.status === 404, "nach der Antwort sind die Fotos weg", r.status);

console.log("Gelöscht: Fotos mit");
const a2 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a2}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), from: "iPad", mode: "fotos" }, [JPG(900)]) });
ok(r.status === 200, "zweite Frage mit einem Foto", r.data);
r = await api("DELETE", `/api/doc/${doc}/asks/${a2}`);
ok(r.status === 200 && !r.data.asks.some((a) => a.id === a2), "gelöscht", r.data);
r = await api("GET", `/api/asks/${a2}/foto-1`);
ok(r.status === 404, "Foto weg", r.status);

console.log("Abgelehnt");
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" }, []) });
ok(r.status === 400, "mode fotos ohne Fotos", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" },
  Array.from({ length: 13 }, () => JPG(100))) });
ok(r.status === 413 && r.data.code === "too-many-photos", "13 Fotos", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" },
  [new Uint8Array([1, 2, 3, 4, 5])]) });
ok(r.status === 400, "kein Bild", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" },
  [JPG(100)], { names: false }) });
ok(r.status === 400, "Fotos ohne Dateinamen zählen nicht", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" },
  [JPG(7 * 1024 * 1024)]) });
ok(r.status === 413, "Foto über 6 MB", r.status);

console.log("Eine gewöhnliche Frage: Fotos bleiben weg");
const a3 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a3}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), from: "iPad" }, [JPG(400)]) });
ok(r.status === 200 && !r.data.asks.find((a) => a.id === a3)?.fotos, "angenommen, ohne Fotos", r.data);
r = await claim(a3);
ok(r.status === 200 && r.data.mode === null && r.data.images.fotos.length === 0, "übernommen: keine Fotos", r.data.images);
r = await api("GET", `/api/asks/${a3}/foto-1`);
ok(r.status === 404, "nichts gespeichert", r.status);
await api("PUT", `/api/asks/${a3}/answer`, { json: { claim: r.data?.claim, markdown: "x" } }).catch(() => {});
await api("DELETE", `/api/doc/${doc}/asks/${a3}`);

console.log("Vortragsmodus (vortrag: stelle oder ende)");
const a4 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a4}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), from: "iPad",
  mode: "fotos", vortrag: "ende" }, [JPG(1200, 29)]) });
ok(r.status === 200 && r.data.asks.find((a) => a.id === a4)?.vortrag === "ende", "ans Ende: angenommen, die Apps sehen vortrag", r.data);
let vj = (await claim(a4)).data;
ok(vj.mode === "fotos" && vj.vortrag === "ende" && vj.images?.fotos?.length === 1, "der Helfer bekommt vortrag ende", vj);
await api("PUT", `/api/asks/${a4}/answer`, { json: { claim: vj.claim, markdown: "Added to Talk notes." } });
// Der Mac setzt das Dokument neu (etwa mit dem Text des vorigen Fotos): neuer Seitenstand
r = await api("PUT", `/api/library/${doc}`, { json: { id: doc, title: "Paper " + R, kind: "pdf", created: now() - 100, modified: now(),
  pageCount: 3, pagesVersion: 9, pdfVersion: 9, folder: "Fotos" + R } });
ok(r.status === 200, "neuer Seitenstand 9", r.data);
const a5 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a5}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), from: "iPad",
  mode: "fotos", vortrag: "ende" }, [JPG(1300, 31)]) });
ok(r.status === 200 && r.data.asks.find((a) => a.id === a5)?.vortrag === "ende", "ans Ende mit altem Seitenstand: trotzdem angenommen", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos",
  vortrag: "stelle" }, [JPG(1300)]) });
ok(r.status === 409 && r.data.code === "stale-pages", "an eine Stelle mit altem Seitenstand: abgelehnt (die Stelle stimmt nicht mehr)", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 5, effort: "quick", created: now(), mode: "fotos" },
  [JPG(1300)]) });
ok(r.status === 409 && r.data.code === "stale-pages", "Walters Fotos mit altem Seitenstand: abgelehnt wie bisher", r.data);
const a6 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a6}`, { body: askForm({ anchor, pv: 9, effort: "quick", created: now(), mode: "fotos",
  vortrag: "stelle" }, [JPG(1400, 37)]) });
ok(r.status === 200 && r.data.asks.find((a) => a.id === a6)?.vortrag === "stelle", "an die Stelle: angenommen", r.data);
const a7 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a7}`, { body: askForm({ anchor, pv: 9, effort: "quick", created: now(), mode: "fotos",
  vortrag: "irgendwo" }, [JPG(1400, 41)]) });
ok(r.status === 200 && !("vortrag" in r.data.asks.find((a) => a.id === a7)), "unbekannter Wert: Fotos wie bisher, ohne vortrag", r.data);
const a8 = uuid();
r = await api("PUT", `/api/doc/${doc}/asks/${a8}`, { body: askForm({ anchor, pv: 9, effort: "quick", created: now(), mode: "write",
  vortrag: "ende" }, []) });
ok(r.status === 200 && !("vortrag" in r.data.asks.find((a) => a.id === a8)), "vortrag nur bei mode fotos", r.data);
r = await api("PUT", `/api/doc/${doc}/asks/${uuid()}`, { body: askForm({ anchor, pv: 9, effort: "quick", created: now(), mode: "fotos",
  vortrag: "ende" }, []) });
ok(r.status === 400, "ans Ende ohne Fotos: abgelehnt", r.data);
for (const id of [a5, a6, a7]) {
  vj = (await claim(id)).data;
  if (id === a6) ok(vj.vortrag === "stelle" && vj.images?.fotos?.length === 1, "der Helfer bekommt vortrag stelle", vj);
  if (id === a7) ok(vj.vortrag === null && vj.mode === "fotos", "ohne vortrag: null", vj);
  await api("PUT", `/api/asks/${id}/answer`, { json: { claim: vj.claim, markdown: "ok" } });
}
await api("DELETE", `/api/doc/${doc}/asks/${a8}`);

console.log("Neues LaTeX-Dokument aus Fotos (Projekt-Ordner)");
const ORD = "Fotos" + R;
r = await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ORD, name: ORD, icloud: true }] } });
ok(r.status === 200, "Projekt gemeldet", r.data);
const drei = [JPG(3000, 7), JPG(4000, 11), JPG(5000, 23)];
r = await api("POST", `/api/projekte/${encodeURIComponent(ORD)}/fotos`, { body: neuForm({ name: "  Notes   from photos ", from: "iPad" }, drei) });
const n1 = r.data;
ok(r.status === 200 && n1.ok && n1.ordner === ORD && n1.name === "Notes from photos" && n1.fotos === 3 && /^[0-9A-F-]{36}$/.test(n1.id),
  "angenommen: Ordner, Titel, drei Fotos", n1);
const on = await openAsk(n1.id);
ok(on?.doc === "neu-aus-fotos" && on.ordner === ORD && on.mode === "neu", "offen im Pseudo-Dokument, mit Ordner, als Auftrag", on);
r = await claim(n1.id);
const nj = r.data;
ok(r.status === 200 && nj.mode === "neu" && nj.neu?.ordner === ORD && nj.neu?.name === "Notes from photos" && nj.konto === "haupt" &&
  nj.images.fotos.length === 3 && nj.images.fotos.every((f) => f.type === "image/jpeg"), "übernommen: Ordner, Titel, Konto, Fotos", nj);
r = await api("GET", `/api/asks/${n1.id}/foto-3`);
ok(r.status === 200 && same(r.data, drei[2]), "drittes Foto wie hochgeladen", r.status);
r = await api("PUT", `/api/asks/${n1.id}/answer`, { json: { claim: nj.claim, markdown: "Notes from photos.tex geschrieben" } });
ok(r.status === 200, "beantwortet", r.data);
r = await api("GET", `/api/asks/${n1.id}/foto-1`);
ok(r.status === 404, "Fotos danach weg", r.status);
r = await api("POST", `/api/projekte/${encodeURIComponent(ORD)}/fotos`, { body: neuForm({ name: "" }, drei) });
ok(r.status === 400 && r.data.code === "name", "ohne Titel", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent(ORD)}/fotos`, { body: neuForm({ name: "Leer" }, []) });
ok(r.status === 400, "ohne Fotos", r.data);
r = await api("POST", `/api/projekte/${encodeURIComponent("Gibt es nicht " + R)}/fotos`, { body: neuForm({ name: "X" }, drei) });
ok(r.status === 404, "unbekannter Ordner", r.data);
r = await api("PUT", `/api/doc/neu-aus-fotos/asks/${uuid()}`, { body: askForm({ anchor, pv: 0, effort: "quick", created: now(), mode: "fotos" }, [JPG(100)]) });
ok(r.status === 400 && r.data.code === "bad-doc", "nicht als gewöhnliche Frage", r.data);

console.log("Aus Walters App: sein Ordnername, sein Konto");
const W = "walter" + R, WROOT = "Walter" + R;
r = await api("PUT", `/api/konten/${W}`, { json: { name: "Walter", wurzel: WROOT } });
ok(r.status === 200, "Konto", r.data);
const WK = (await api("POST", `/api/konten/${W}/schluessel`)).data.schluessel;
await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ORD, name: ORD, icloud: true }, { ordner: `${WROOT}/Thesis`, name: "Thesis", icloud: true }] } });
r = await api("POST", `/api/projekte/${encodeURIComponent("Thesis")}/fotos`, { key: WK, body: neuForm({ name: "Chapter 3", from: "iPad" }, [JPG(2000)]) });
ok(r.status === 200 && r.data.ordner === "Thesis" && r.data.name === "Chapter 3", "Walter: in „Thesis“ (sieht seinen Namen)", r.data);
const wj = (await claim(r.data.id)).data;
ok(wj.neu?.ordner === `${WROOT}/Thesis` && wj.konto === W && wj.images?.fotos?.length === 1, "der Helfer bekommt den echten Ordner und Walters Konto", wj);
await api("PUT", `/api/asks/${wj.id}/answer`, { json: { claim: wj.claim, error: "Test" } });
r = await api("POST", `/api/projekte/${encodeURIComponent(ORD)}/fotos`, { key: WK, body: neuForm({ name: "Fremd" }, [JPG(2000)]) });
ok(r.status === 404 || r.status === 400, "nicht in Mathias' Ordnern", r);
await api("DELETE", `/api/konten/${W}`);

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

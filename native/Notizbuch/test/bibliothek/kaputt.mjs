// Kaputte Einträge für die Bibliothek eines LOKALEN Testservers (Wunsch 18.12.: „robuster machen“). Bis App 372 hielt
// jeder einzelne davon den ganzen Abgleich der Bibliothek an; seit 18.12. macht der Server sie für die Apps lesbar
// (server/src/eintrag.js), und die App liest nachsichtig (Notizbuch/RemoteLibrary.swift).
//
// Als Modul: KAPUTT(now) für server/test/eintrag.mjs. Als Skript: spielt sie in einen lokalen Server ein, dazu ein
// gültiges Notizbuch „Nach den kaputten“ (daran sieht man, ob eine App danach noch abgleicht), und schreibt die
// Bibliothek, wie eine App sie bekommt, in die Datei des ersten Arguments (falls angegeben):
//   BASE=http://127.0.0.1:8795 KEY=testkey node test/bibliothek/kaputt.mjs [bibliothek.json]
// Ausgabe: eine Zeile JSON {gueltig: <ID des gültigen Notizbuchs>, kaputt: <Zahl>, ids: {Name: ID}}
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/// [Name, ID, Eintrag] je kaputtem Eintrag; `now` in Sekunden. Die IDs sind fest (so passen die Fixtures in
/// test/bibliothek/ zu test/bibliothek/main.swift)
export function KAPUTT(now) {
  const t = Math.floor(now);
  const id = (n) => `0B1B0000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
  return [
    // Genau so schrieb ihn server/test/asks.mjs (der Anlass)
    ["grabstein-ohne-seiten", id(1), { title: "Cap", kind: "pdf", created: t, modified: t + 10, deleted: true }],
    ["ohne-seiten", id(2), { title: "Ohne Seitenzahl", kind: "notebook", created: t, modified: t, pagesVersion: 5000 }],
    ["ohne-titel", id(3), { kind: "notebook", created: t, modified: t, pageCount: 2 }],
    ["ohne-zeiten", id(4), { title: "Ohne Zeiten", kind: "notebook", pageCount: 1 }],
    ["ohne-art", id(5), { title: "Ohne Art", created: t, modified: t, pageCount: 1 }],
    ["falsche-typen", id(6), { title: "Falsche Typen", kind: "notebook", created: t, modified: t, pageCount: "3",
      deleted: "nein", folder: 5, pdfVersion: 12.5, titleSet: "gestern", copiedFrom: 7, source: 1 }],
    ["keine-uuid", "kaputt-keine-uuid", { title: "Keine UUID", kind: "notebook", created: t, modified: t, pageCount: 1 }],
    ["unbekannte-art", id(8), { title: "Unbekannte Art", kind: "video", created: t, modified: t, pageCount: 1 }],
    ["grabstein-unbekannte-art", id(9), { title: "", kind: "video", created: t, modified: t + 5, pageCount: 0, deleted: true }],
    ["null-titel", id(10), { title: null, kind: "notebook", created: t, modified: t, pageCount: 1 }],
    // Passen nicht in Swifts Int: daran scheitert Foundation mit einem Fehler, der kein Feld nennt (RC-Runde 18.12.)
    ["riesige-zahlen", id(11), { title: "Riesige Zahlen", kind: "notebook", created: t, modified: t, pageCount: 1,
      pdfVersion: 1e300, pagesVersion: 7.5 }],
  ];
}

async function main() {
  const BASE = process.env.BASE || "http://127.0.0.1:8795";
  const KEY = process.env.KEY || "testkey";
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
    console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
    process.exit(2);
  }
  const H = { Authorization: `Bearer ${KEY}`, "content-type": "application/json" };
  const put = async (id, meta, alle) => {
    const r = await fetch(`${BASE}/api/library/${id}${alle ? "?alle=1" : ""}`, { method: "PUT", headers: H,
      body: JSON.stringify({ id, ...meta }) });
    if (r.status !== 200) throw new Error(`PUT ${id}: ${r.status} ${await r.text()}`);
  };
  const now = Date.now() / 1000;
  const ids = {};
  // Wie der Helfer (?alle=1): So landen sie unverändert im Speicher
  for (const [name, id, meta] of KAPUTT(now)) {
    await put(id, meta, true);
    ids[name] = id;
  }
  // Danach ein gültiges Notizbuch, wie eine App es anlegt (es muss in jeder App erscheinen)
  const gueltig = crypto.randomUUID().toUpperCase();
  await put(gueltig, { title: "Nach den kaputten", kind: "notebook", created: now + 1, modified: now + 1, pageCount: 1,
    titleSet: now + 1, folderSet: now + 1 }, false);
  if (process.argv[2]) {
    const r = await fetch(`${BASE}/api/library`, { headers: H });
    writeFileSync(process.argv[2], await r.text());
  }
  console.log(JSON.stringify({ gueltig, kaputt: Object.keys(ids).length, ids }));
}

// Als Skript gestartet (auch über einen Pfad mit Symlink, etwa /tmp am Mac)?
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

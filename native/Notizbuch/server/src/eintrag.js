// Bibliotheks-Einträge so, dass jede App sie lesen kann (Wunsch 18.12.: „robuster machen“).
//
// Die Apps (bis 372) lesen GET /api/library streng: Fehlt einem einzigen Eintrag ein Pflichtfeld (Name, Art, Zeiten,
// Seitenzahl), hat ein Feld den falschen Typ oder ist die ID keine UUID, scheitert der ganze Abgleich der Bibliothek,
// auf jedem Gerät und bei jedem Versuch, bis der Eintrag weg ist. So kam es nach einem Test, der einen Grabstein ohne
// Seitenzahl geschrieben hatte. Darum geht jeder Eintrag für die Apps hier durch (libraryFor, putMetaAs): Pflichtfelder
// ergänzt, bekannte Felder mit falschem Typ weggelassen, Einträge ohne UUID ausgelassen. Gespeichert bleibt alles, wie
// es war; der Helfer am Mac (?alle=1) bekommt die Einträge unverändert.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTEN = new Set(["notebook", "pdf"]);

/// Eine endliche Zahl, auch aus Text wie "3"; sonst undefined
function zahl(x) {
  if (typeof x === "number") return Number.isFinite(x) ? x : undefined;
  if (typeof x === "string" && x.trim() !== "") {
    const n = Number(x);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/// Ein Eintrag (wie library() ihn baut) als Kopie, die jede App lesen kann; null, wenn seine ID keine UUID ist (eine App
/// kann ihn keinem Dokument zuordnen)
export function fuerApps(meta) {
  if (!meta || typeof meta !== "object" || typeof meta.id !== "string" || !UUID_RE.test(meta.id)) return null;
  const out = { ...meta };
  // Optionale Felder, die die Apps kennen: mit falschem Typ weg (ganze Zahlen abgerundet)
  for (const k of ["deleted", "hasPDF"]) if (k in out && typeof out[k] !== "boolean") delete out[k];
  for (const k of ["folder", "source", "copiedFrom"]) if (k in out && out[k] !== null && typeof out[k] !== "string") delete out[k];
  for (const k of ["strokeSeq", "pdfVersion", "pagesVersion", "titleSet", "folderSet"]) {
    if (!(k in out) || out[k] === null) continue;
    const n = zahl(out[k]);
    if (n === undefined) delete out[k];
    else out[k] = k.endsWith("Set") ? n : Math.floor(n);
  }
  if ("neu" in out && out.neu !== null) {
    const v = out.neu && typeof out.neu === "object" ? zahl(out.neu.v) : undefined;
    if (v === undefined || typeof out.neu.type !== "string") delete out.neu;
    else out.neu = { ...out.neu, v: Math.floor(v) };
  }
  // Pflichtfelder
  if (typeof out.title !== "string") out.title = typeof out.title === "number" ? String(out.title) : "";
  if (!ARTEN.has(out.kind)) out.kind = out.hasPDF === true ? "pdf" : "notebook";
  const modified = zahl(out.modified), created = zahl(out.created);
  out.modified = modified ?? created ?? 0;
  out.created = created ?? out.modified;
  const pages = zahl(out.pageCount);
  if (pages === undefined || pages < 0) {
    out.pageCount = 0;
    // Ohne Seitenzahl gilt auch der Seitenstand nicht: Eine App mit älterem Seitenstand nähme sonst die 0 (als eine
    // Seite) für die neueste Seitenänderung und kürzte ein Notizbuch auf eine Seite
    if (out.deleted !== true) delete out.pagesVersion;
  } else {
    out.pageCount = Math.floor(pages);
  }
  return out;
}

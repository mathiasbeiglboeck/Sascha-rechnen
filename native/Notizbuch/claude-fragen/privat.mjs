// BetterNotes – Graue Schrift sieht nur Mathias (Wunsch 18.12.: „wenn ich etwas in Grau schreibe, dass das dann nur ich
// sehe und die anderen nicht … wenn ich das File geteilt habe mit jemandem“). Dieselbe Regel wie am Server
// (server/src/privat.js, dort die ganze Beschreibung) und in der App (Notizbuch/PrivateInk.swift).
//
// Der Helfer bekommt als Hauptkonto alle Striche, auch Mathias' private. Arbeitet er für ein anderes Konto (Walter fragt,
// job.konto), lässt er sie weg: keine weiteren Seiten und Ordner-Dokumente damit (weitere-seiten.mjs), keine Erkennung
// des Durchgestrichenen daraus (markierung.mjs über helfer.mjs), und nach einem Auftrag räumt er sie nicht weg, sondern
// verschiebt sie mit ihren Zeilen (latex.mjs). Sonst läse Claude sie und schriebe womöglich darüber, oder sie wären weg.
// Fehlt diese Datei, laden latex.mjs und weitere-seiten.mjs nicht: einrichten.sh kopiert sie (test/einrichten-test.mjs).

/// Grau: ohne Farbstich (größter minus kleinster Anteil höchstens 0,06) und mittelhell (Mittel 0,35 bis 0,85)
export function isGray(r, g, b) {
  if (![r, g, b].every((v) => typeof v === "number" && Number.isFinite(v))) return false;
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), mean = (r + g + b) / 3;
  return hi - lo <= 0.06 && mean >= 0.35 && mean <= 0.85;
}

/// Deckkraft, an der die App offenes Grau erkennt: 254/255 (im JSON 0,996). Die Leiste und der Browser schreiben 1
export function isOpenAlpha(a) {
  return typeof a === "number" && a >= 0.99 && a < 0.9985;
}

/// Ein Strich als Objekt (wire-JSON wie StrokeCodec.wire): grau, nicht von Claude ("by":"claude") und nicht offen
/// ("offen":true, Graues von Gästen und anderen Konten, setzt der Server; oder die Deckkraft 254/255, mit der die App
/// es sich merkt)
export function isPrivateWire(w) {
  if (!w || typeof w !== "object") return false;
  if (w.by === "claude" || w.offen === true) return false;
  const c = w.c;
  return Array.isArray(c) && c.length >= 3 && isGray(c[0], c[1], c[2]) && !isOpenAlpha(c[3]);
}

/// Arbeitet der Helfer für ein anderes Konto als das Hauptkonto? konto: wie der Server es beim Übernehmen meldet
/// (claimAsk: "haupt" oder die Kennung des Kontos; ältere Server: nichts, also das Hauptkonto)
export function forOtherAccount(konto) {
  return typeof konto === "string" && konto !== "" && konto !== "haupt";
}

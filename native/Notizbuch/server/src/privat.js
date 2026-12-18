// Graue Schrift sieht nur Mathias (Wunsch 18.12.: „Können wir ändern, dass wenn ich etwas in Grau schreibe, dass das
// dann nur ich sehe und die anderen nicht? … wenn ich das File geteilt habe mit jemandem, dass die dann den grauen Teil
// nicht sehen?“).
//
// Privat ist ein Strich in Grau (die Farbe der Leiste, #a8a8ad = 0,66/0,66/0,68; bis 19.11. war sie 0,52/0,52/0,54),
// außer Claudes Tinte ("by":"claude") und offenem Grau ("offen":true oder die Deckkraft 254/255, siehe unten). Privat heißt: nur das Hauptkonto bekommt ihn, also
// Mathias' Geräte und der Helfer am Mac. Gäste im Browser (/s/<token>) und andere Konten (Walter, geteilte Ordner)
// bekommen ihn nie: weder in der Momentaufnahme noch live noch beim Abgleich. Was sie schon hatten, verschwindet bei ihnen
// (index.js: syncDoc, missed; die Grenze ist privatAb, siehe privatAnfang).
//
// "offen": Graues von Gästen und anderen Konten ist nicht privat (es gehört ja nicht Mathias). Der Server setzt beim
// Ankommen "offen":true (markOpen). Das Feld bleibt beim Verschieben erhalten (Helfer: latex.mjs shifted, Browser:
// viewer.html shifted); die App merkt es sich im Strich selbst als Deckkraft 254/255 (PrivateInk.swift; im JSON c[3]
// 0,996, im PencilKit-Original pk ebenso) und schickt "offen":true beim nächsten Hochladen wieder mit. Eine App von
// davor kennt das Feld nicht, schickt die Deckkraft aber mit: Darum gilt sie hier auch als offen.
//
// Dieselbe Regel steht im Helfer (claude-fragen/privat.mjs) und in der App (Notizbuch/PrivateInk.swift).

/// Grau: ohne Farbstich (größter minus kleinster Anteil höchstens 0,06) und mittelhell (Mittel 0,35 bis 0,85). Schwarz
/// (0,1) und alle Buntfarben der Leiste liegen weit draußen; die Grautöne der Leiste (0,66 und früher 0,52) mitten drin
export function isGray(r, g, b) {
  if (![r, g, b].every((v) => typeof v === "number" && Number.isFinite(v))) return false;
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), mean = (r + g + b) / 3;
  return hi - lo <= 0.06 && mean >= 0.35 && mean <= 0.85;
}

/// Deckkraft, an der die App offenes Grau erkennt: 254/255 (im JSON auf drei Stellen 0,996; Spielraum für 8 Bit je
/// Kanal). Die Leiste und der Browser schreiben 1
export function isOpenAlpha(a) {
  return typeof a === "number" && a >= 0.99 && a < 0.9985;
}

/// Ein Strich als Objekt (wire-JSON wie StrokeCodec.wire)
export function isPrivateWire(w) {
  if (!w || typeof w !== "object") return false;
  if (w.by === "claude" || w.offen === true) return false;
  const c = w.c;
  return Array.isArray(c) && c.length >= 3 && isGray(c[0], c[1], c[2]) && !isOpenAlpha(c[3]);
}

// Die Farbe steht vorn im JSON (App: Schlüssel sortiert, nur alias und by davor; Browser und Helfer: c zuerst bzw. früh);
// das PencilKit-Original pk (Base64) und die Punkte enthalten kein "c":[
const C_RE = /"c"\s*:\s*\[\s*(-?[0-9.eE+-]+)\s*,\s*(-?[0-9.eE+-]+)\s*,\s*(-?[0-9.eE+-]+)/;

/// Ein Strich, wie er in der Tabelle steht (Text). Schnell für die vielen bunten: nur die Farbe lesen; nur graue ganz
/// lesen (by und offen können überall stehen). Unlesbares Graues gilt als privat (zeichnen kann es ohnehin niemand)
export function isPrivateData(data) {
  if (typeof data !== "string") return false;
  const m = C_RE.exec(data);
  if (!m || !isGray(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
  let w;
  try {
    w = JSON.parse(data);
  } catch {
    return true;
  }
  return isPrivateWire(w);
}

/// Grauer Strich von einem Gast oder einem anderen Konto: als offen kennzeichnen (sonst gälte er als Mathias' privater).
/// Andere Striche bleiben, wie sie sind
export function markOpen(data) {
  if (!isPrivateData(data)) return data;
  try {
    const w = JSON.parse(data);
    if (!w || typeof w !== "object" || Array.isArray(w)) return data;
    w.offen = true;
    return JSON.stringify(w);
  } catch {
    return data;
  }
}

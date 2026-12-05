// Baut die Test-PDFs für die Suche in der App (Simulator, siehe mac-test.md): node pdfs.mjs <Ordner>
// suche.pdf (6 Seiten): Standardschriften, Ligatur fi, Umlaute und ß, ein am Zeilenende getrenntes Wort, gedrehte
//   Schrift (S. 3), eine Seite mit /Rotate 90 (S. 5) und eine mit verschobener CropBox (S. 6). „banach“: 7 Treffer.
// lang.pdf: eine lange Seite wie im LaTeX-Modus (595 × 14000 pt), oben, in der Mitte und ganz unten ein Wort.
// ohnetext.pdf: nur eine Fläche, kein Text.
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] || ".";
fs.mkdirSync(out, { recursive: true });

// F1 Times-Roman, F2 Helvetica (beide WinAnsi, nicht eingebettet); Code 1 ist die Ligatur fi
const FONTS = `<< /F1 << /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi] >> >>
/F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >>`;
const A4 = [595.276, 841.89];

/// pages: [{w, h, content, extra}] (content in WinAnsi als JS-Zeichenkette mit \xe4 usw.; extra: weitere Einträge der Seite)
function buildPdf(pages) {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", null];
  const kids = [];
  for (const p of pages) {
    const pageNo = objs.length + 1;
    kids.push(`${pageNo} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] ${p.extra || ""} /Contents ${pageNo + 1} 0 R /Resources << /Font ${FONTS} >> >>`);
    objs.push(`<< /Length ${Buffer.byteLength(p.content, "latin1")} >>\nstream\n${p.content}endstream`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = Buffer.byteLength(pdf, "latin1"); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
/// Zeilen wie LaTeX sie setzt: ein Textobjekt, Zeilen mit T*
const lines = (font, size, x, y, list) => `BT /${font} ${size} Tf ${size * 1.25} TL ${x} ${y} Td\n` +
  list.map((l) => `(${l}) Tj T*`).join("\n") + "\nET\n";

const suche = buildPdf([
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 770, [
    "Search Test Document",
    "The BANACH space is complete. Herr M\xfcller wohnt in der Stra\xdfe.",
    "Wir \\001nden die L\xf6sung in der Wahrscheinlichkeits-",
    "theorie und in well-",
    "known results.",
  ]) + lines("F2", 10, 72, 600, ["Sans serif line without the word."]) },
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 700, ["Banach and Banach again.", "A probability measure."]) },
  // gedrehte Schrift: liest von unten nach oben
  { w: A4[0], h: A4[1], content: "BT /F1 14 Tf 0 1 -1 0 300 200 Tm (Rotated Banach text) Tj ET\n" },
  { w: A4[0], h: A4[1], content: lines("F1", 12, 72, 60, ["Last Banach line"]) },
  // ganze Seite gedreht: erscheint quer, die Zeile läuft am Bildschirm von oben nach unten
  { w: A4[0], h: A4[1], extra: "/Rotate 90", content: lines("F1", 14, 72, 770, ["Turned page with Banach"]) },
  // nur ein Ausschnitt der Seite ist zu sehen (CropBox mit Ursprung 100, 100)
  { w: A4[0], h: A4[1], extra: "/CropBox [100 100 495 742]", content: lines("F1", 14, 150, 600, ["Cropped page Banach here"]) },
]);
fs.writeFileSync(path.join(out, "suche.pdf"), suche);

const LH = 14000;
const lang = buildPdf([{ w: A4[0], h: LH, content: lines("F1", 11, 72, LH - 60, [
  "Top line with Banach",
  ...Array.from({ length: 1000 }, (_, i) => i === 500 ? "Mitte des Dokuments" : `Filler line number ${i + 1} of the long page`),
  "Zielwort am Ende",
]) }]);
fs.writeFileSync(path.join(out, "lang.pdf"), lang);

fs.writeFileSync(path.join(out, "ohnetext.pdf"), buildPdf([{ w: A4[0], h: A4[1], content: "0 0 1 rg 100 400 200 100 re f\n" }]));
console.log(`suche.pdf, lang.pdf, ohnetext.pdf in ${out}`);

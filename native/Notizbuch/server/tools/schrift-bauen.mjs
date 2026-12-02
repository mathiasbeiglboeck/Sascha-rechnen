// Baut src/schrift.js aus der Schreibschrift des Helfers (claude-fragen/schrift/EMSFelix.svg, SIL Open Font License):
// je Zeichen Vorschub und Linienzüge (Kurven schon in Strecken zerlegt, wie in schrift.mjs), für das Text-Werkzeug der
// Web-Ansicht. Nach einer Änderung der Schrift neu bauen:  node tools/schrift-bauen.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFont } from "../../claude-fragen/schrift.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const font = loadFont();
const r1 = (v) => Math.round(v * 10) / 10;
const glyphs = {};
for (const [ch, g] of font.glyphs) glyphs[ch] = [g.adv, g.paths.map((p) => p.flatMap(([x, y]) => [r1(x), r1(y)]))];
const out = `// Erzeugt von tools/schrift-bauen.mjs aus claude-fragen/schrift/EMSFelix.svg (EMS Felix, SIL Open Font License,
// siehe claude-fragen/schrift/LIZENZ.txt). Nicht von Hand ändern.
export const SCHRIFT = ${JSON.stringify({ def: font.def, xHeight: font.xHeight, glyphs })};
`;
fs.writeFileSync(path.join(HERE, "..", "src", "schrift.js"), out);
console.log("src/schrift.js:", Object.keys(glyphs).length, "Zeichen,", out.length, "Bytes");

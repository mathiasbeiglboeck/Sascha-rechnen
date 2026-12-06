// Baut die Daten für tinte.mjs (Claudes Notizen als Tinte) neu. Nur nötig, wenn sich eine Quelle ändert; das Ergebnis
// liegt im Repository (claude-fragen/tinte/), der Helfer braucht weder npm noch Netz.
//
//   node tools/tinte-bauen.mjs <hersheytext-Paket> <node_modules mit mathjax-full@3.2.2 und esbuild>
//
// <hersheytext-Paket>: entpacktes npm-Paket hersheytext@2.0.0 (npm pack hersheytext@2.0.0, tar xzf …): daraus die
// Hershey-Schriften (Linienzüge, je Zeichen ein paar Striche) → tinte/hershey.json, nur die gebrauchten Schriften.
// Die Handschrift für Text (schrift/EMSTech.svg) stammt aus demselben Paket (svg_fonts/), unverändert.
// <node_modules>: npm install mathjax-full@3.2.2 esbuild → tinte/mathjax.mjs, ein Bündel aus tools/mathjax-eingang.mjs
// ohne die Umrisse der Schrift (nur Maße; die Striche zeichnet tinte.mjs selbst).

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const [hershey, modules] = process.argv.slice(2);
if (!hershey || !modules) {
  console.error("Aufruf: node tools/tinte-bauen.mjs <hersheytext-Paket> <node_modules>");
  process.exit(1);
}

// Hershey: Serif kursiv (Variablen), Serif gerade (Ziffern, Funktionsnamen), fett, griechisch, Mathe-Zeichen,
// Schreibschrift (\mathcal), serifenlos (\mathsf, Code), Symbole (große Klammern, §, †)
const FONTS = ["timesi", "timesr", "timesrb", "timesib", "timesg", "mathlow", "mathupp", "scripts", "futural", "symbolic"];
const all = JSON.parse(fs.readFileSync(path.join(hershey, "hersheytext.min.json"), "utf8"));
const out = {};
for (const f of FONTS) {
  if (!all[f]) throw new Error(`Schrift ${f} fehlt`);
  out[f] = all[f].chars.map((c) => [c.d, Number(c.o)]);
}
fs.mkdirSync(path.join(ROOT, "tinte"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "tinte", "hershey.json"), JSON.stringify(out));
fs.copyFileSync(path.join(hershey, "svg_fonts", "EMSTech.svg"), path.join(ROOT, "schrift", "EMSTech.svg"));
console.log("tinte/hershey.json:", FONTS.join(", "));

// MathJax-Bündel
const require = createRequire(path.join(modules, "x.js"));
const esbuild = require("esbuild");
const mjVersion = JSON.parse(fs.readFileSync(path.join(modules, "mathjax-full", "package.json"), "utf8")).version;
const res = await esbuild.build({
  entryPoints: [path.join(HERE, "mathjax-eingang.mjs")],
  bundle: true, format: "esm", platform: "node", minify: true, write: false, legalComments: "none",
  nodePaths: [modules], absWorkingDir: modules,
});
let code = res.outputFiles[0].text;
const before = code.length;
// Umrisse der Glyphen weg (p:"M…"): nur die Maße bleiben
// (AddPaths(…, {33: "78 661Q78 682 …", …}): Zahlen, Leerzeichen und Pfadbuchstaben, nichts anderes)
code = code.replace(/(\b(?:0x[0-9A-Fa-f]+|\d+)):"([^"]{12,})"/g, (m, k, d) => (/^[0-9 .\-MQTZLHVCSAmqtzlhvcsa]+$/.test(d) &&
  /\d/.test(d) && /[QLTZ]/.test(d) ? `${k}:""` : m));
const header = `// MathJax ${mjVersion} (Apache License 2.0, https://www.mathjax.org, siehe tinte/LIZENZ.txt), TeX → SVG ohne Browser,\n` +
  "// gebündelt von tools/tinte-bauen.mjs aus tools/mathjax-eingang.mjs, ohne die Umrisse der Schrift. Nicht von Hand ändern.\n";
fs.writeFileSync(path.join(ROOT, "tinte", "mathjax.mjs"), header + code);
console.log(`tinte/mathjax.mjs: ${(code.length / 1024).toFixed(0)} KB (vorher ${(before / 1024).toFixed(0)} KB)`);

// Setzt eine .tex wie der Helfer als lange Seite (mit A4-Linien und Sprungmarken nbS<n>), in einer Kopie des
// Projektordners (der echte Ordner und sein .notizbuch bleiben unberührt), und legt das PDF nach <ziel.pdf>.
// node test/latex-pdf.mjs <projektordner> <datei.tex> <ziel.pdf> [texbin]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";

const [src, file, target, texbinArg] = process.argv.slice(2);
if (!src || !file || !target) {
  console.log("node test/latex-pdf.mjs <projektordner> <datei.tex> <ziel.pdf> [texbin]");
  process.exit(2);
}
const texbin = texbinArg || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-latex-pdf-")));
const dir = path.join(root, path.basename(path.resolve(src)));
fs.cpSync(src, dir, { recursive: true, filter: (p) => ![".git", ".notizbuch"].includes(path.basename(p)) });
const H = L.create({ api: async () => { throw new Error("kein Server"); }, upload: async () => {}, log: console.log,
  getConfig: () => ({ latex: { wurzeln: [root], texbin } }) });
const project = L.findProjects([root])[0] || { dir, name: path.basename(dir) };
const r = await H.compile(project, file);
if (!r.ok) {
  console.log("Setzen fehlgeschlagen:", r.error);
  process.exit(1);
}
fs.copyFileSync(r.pdf, target);
const marks = path.join(dir, ".notizbuch", file.replace(/\.tex$/, ""), "marken.tex");
console.log(fs.existsSync(marks) ? fs.readFileSync(marks, "utf8").trim() : "keine marken.tex");
console.log(`PDF: ${target} (${fs.statSync(target).size} Bytes)`);
fs.rmSync(root, { recursive: true, force: true });

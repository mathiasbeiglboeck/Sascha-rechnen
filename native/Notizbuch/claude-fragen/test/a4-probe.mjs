// Probe der Ansicht „a4“ an einem echten Dokument, ohne Server und ohne etwas am Original zu ändern: kopiert den Ordner
// (ohne Verstecktes) in einen Wegwerf-Ordner, setzt die .tex wie ein iCloud-Projekt (A4 setzen, Ränder weg, stapeln) und
// legt das gestapelte PDF und das A4-PDF in <aus>. Mit pdftoppm auch Bilder der Nähte (naht-<n>.png, oberste 3).
//   node test/a4-probe.mjs <Ordner mit der .tex> <Datei.tex> <aus> [texbin]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as L from "../latex.mjs";
import * as S from "../stapel.mjs";

const [srcDir, file, outDir, texArg] = process.argv.slice(2);
if (!srcDir || !file || !outDir) {
  console.error("node test/a4-probe.mjs <Ordner> <Datei.tex> <aus> [texbin]");
  process.exit(2);
}
const texbin = texArg || (fs.existsSync("/Library/TeX/texbin/latexmk") ? "/Library/TeX/texbin" : "/usr/bin");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-a4probe-")));
const icloud = path.join(root, "iCloud Drive");
fs.mkdirSync(icloud, { recursive: true });
fs.mkdirSync(path.join(root, "ClaudeCode"), { recursive: true });

const lib = new Map(), pdfs = new Map();
const api = async (method, p, { json } = {}) => {
  let m;
  if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
  if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
  if (method === "GET" && /^\/api\/doc\/[^/]+\/strokes/.test(p)) return { data: { top: 0, last: 0, more: false, changes: [] } };
  if (method === "POST") return { data: {} };
  throw new Error(`unbekannt ${method} ${p}`);
};
const logs = [];
const H = L.create({ api, upload: async (p, b) => pdfs.set(p, b), log: (...a) => logs.push(a.join(" ")),
  getConfig: () => ({ latex: { wurzeln: [path.join(root, "ClaudeCode")], texbin, icloud,
    icloudProjekte: path.join(root, "ClaudeCode", "Notizbuch") } }) });
const made = H.createProject("Probe");
if (!made.ok) throw new Error("Projekt nicht angelegt: " + made.error);
const project = L.findProjects(H.cfg().roots).find((p) => p.dir === made.dir);
// Ohne Verstecktes (.git, .notizbuch) und ohne die notizbuch.json des Originals: Die Probe bleibt ein iCloud-Projekt
fs.cpSync(srcDir, made.dir, { recursive: true, filter: (src) => src === srcDir ||
  (!path.basename(src).startsWith(".") && path.basename(src) !== "notizbuch.json") });

const t0 = Date.now();
const r = await H.build(project, file, "Probe");
const seconds = (Date.now() - t0) / 1000;
fs.mkdirSync(outDir, { recursive: true });
if (!r.ok) {
  console.log("NICHT GESETZT:", JSON.stringify(r));
  console.log(logs.join("\n"));
  process.exit(1);
}
const stacked = pdfs.get(`/api/pdf/${r.doc}`);
const job = file.replace(/\.tex$/, "");
fs.writeFileSync(path.join(outDir, "gestapelt.pdf"), stacked);
fs.copyFileSync(path.join(made.dir, job + ".pdf"), path.join(outDir, "a4.pdf"));
const a4 = new S.PDFReader(fs.readFileSync(path.join(made.dir, job + ".pdf")));
const out = new S.PDFReader(stacked);
const pages = out.pages();
const z = JSON.parse(fs.readFileSync(path.join(made.dir, ".notizbuch", job, "zustand.json"), "utf8"));
const names = out.resolve(out.resolve(out.catalog().get("Names"))?.get("Dests"));
const keys = (out.resolve(names?.get("Names")) || []).filter((x) => x instanceof S.Str).map((x) => x.bytes.toString("latin1"));
const links = pages.reduce((n, p) => n + (out.resolve(p.dict.get("Annots")) || []).length, 0);
const a4Pages = a4.pages();
const a4Height = a4Pages.reduce((h, p) => h + (a4.resolve(p.MediaBox)?.[3] || 0), 0);
console.log(`gesetzt in ${seconds.toFixed(1)} s: ${a4Pages.length} A4-Seiten (${Math.round(a4Height)} pt) → ` +
  `${pages.length} hohe Seite(n), zusammen ${Math.round(z.pages.reduce((h, p) => h + p.height, 0))} pt, Breite ${z.pages[0].width} pt`);
console.log(`Sprungmarken: nbTeX ${keys.includes("nbTeX") ? "ja" : "NEIN"}, nbS ${keys.filter((k) => k.startsWith("nbS")).length}` +
  ` (erwartet ${a4Pages.length - 1}), weitere ${keys.filter((k) => !k.startsWith("nb")).length}; Links ${links}`);
console.log(logs.filter((l) => !/angelegt/.test(l)).join("\n"));

// Bilder um die ersten drei Nähte (je 220 pt darüber und darunter), wenn pdftoppm da ist
let pdftoppm = null;
for (const dir of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", texbin]) {
  if (fs.existsSync(path.join(dir, "pdftoppm"))) { pdftoppm = path.join(dir, "pdftoppm"); break; }
}
if (pdftoppm) {
  const zoom = 1.5;
  const values = out.resolve(names.get("Names"));
  let n = 0;
  for (let i = 2; i <= a4Pages.length && n < 3; i++) {
    const k = values.findIndex((x) => x instanceof S.Str && x.bytes.toString("latin1") === `nbS${i}`);
    const dest = k >= 0 ? out.resolve(values[k + 1]) : null;
    if (!Array.isArray(dest)) continue;
    const pageIndex = pages.findIndex((p) => p.ref && dest[0] && p.ref.num === dest[0].num);
    if (pageIndex < 0) continue;
    const height = out.resolve(pages[pageIndex].MediaBox)[3];
    const y = Math.max(0, height - dest[3] - 220);
    execFileSync(pdftoppm, ["-png", "-r", String(72 * zoom), "-f", String(pageIndex + 1), "-l", String(pageIndex + 1),
      "-x", "0", "-y", String(Math.round(y * zoom)), "-W", String(Math.round(z.pages[0].width * zoom)),
      "-H", String(Math.round(440 * zoom)), "-singlefile", path.join(outDir, "gestapelt.pdf"), path.join(outDir, `naht-${i}`)]);
    n++;
  }
  console.log(`Bilder: ${n} Nähte in ${outDir}`);
} else {
  console.log("pdftoppm fehlt: keine Bilder (gestapelt.pdf in Vorschau ansehen)");
}
fs.rmSync(root, { recursive: true, force: true });

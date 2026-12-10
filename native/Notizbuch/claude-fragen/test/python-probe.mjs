// Probe vor dem Einspielen am Mac (Python-Code als Dokumente, Wunsch 10.12.): Welche Dokumente bekämen die echten
// Projekt-Ordner (jede .py direkt im Ordner einzeln, je Unterordner mit .py eines), und lässt sich jedes setzen? Liest
// die echten Ordner nur; gesetzt wird eine Kopie des Codes in einem Wegwerf-Ordner, ohne Server, ohne iCloud, mit
// eigenem Schreib-Budget.
//   node test/python-probe.mjs [texbin] [wurzel …]
// Ohne Wurzeln: ~/Documents/ClaudeCode, ~/Documents/ClaudeCode/Notizbuch und darin Walter (wie der Helfer).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nb-py-probe-")));
// Vor dem Laden: Das Schreib-Budget des echten Helfers bleibt unberührt
process.env.BETTERNOTES_HELFER_HOME = path.join(tmp, "helfer");
fs.mkdirSync(process.env.BETTERNOTES_HELFER_HOME, { recursive: true });
const L = await import("../latex.mjs");

const texbin = process.argv[2] || "/Library/TeX/texbin";
const home = os.homedir();
const given = process.argv.slice(3);
const local = path.join(home, "Documents", "ClaudeCode", "Notizbuch");
const roots = given.length ? given : [path.join(home, "Documents", "ClaudeCode"), local, path.join(local, "Walter")]
  .filter((r) => fs.existsSync(r));

/// Alle .py eines Ordners (bis Tiefe 6, ohne Verstecktes), relativ: zum Vergleich mit dem, was Dokument wird
function allPy(dir) {
  const out = [];
  const walk = (rel, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const sub = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && depth < 6) walk(sub, depth + 1);
      else if (e.isFile() && /\.py$/i.test(e.name)) out.push(sub);
    }
  };
  walk("", 0);
  return out;
}
const lines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").length; } catch { return -1; } };
const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

// 1. Welche Ordner, welche Dokumente
const docs = [];
console.log(`Wurzeln: ${roots.join(", ")}`);
for (const p of L.findProjects(roots)) {
  const all = allPy(p.dir);
  if (!all.length) continue;
  const mains = L.mainFiles(p);
  const tex = mains.filter((f) => f.endsWith(".tex")), code = mains.filter((f) => L.isCode(f));
  const why = p.cfg?.latex === false ? "LaTeX aus" : p.cfg?.python === false ? "\"python\": false"
    : code.length ? "" : Array.isArray(p.files) ? `notizbuch.json "dateien" nennt keinen Code (${JSON.stringify(p.files)})`
    : Array.isArray(p.cfg?.python) ? `notizbuch.json "python" nennt nichts davon (${JSON.stringify(p.cfg.python)})`
    : "kein LaTeX-Ordner (keine .tex mit \\documentclass, kein iCloud-Projekt)";
  console.log(`\n${p.name} (Notizbuch-Ordner „${p.folder}“): ${tex.length} .tex-Dokumente, ${all.length} .py` +
    (why ? ` → kein Code-Dokument: ${why}` : ""));
  const covered = new Set();
  for (const f of code) {
    const files = L.codeFiles(p, f);
    files.forEach((x) => covered.add(x));
    const n = files.reduce((s, x) => s + lines(path.join(p.dir, x)), 0);
    const kb = files.reduce((s, x) => s + size(path.join(p.dir, x)), 0) / 1000;
    console.log(`  wird Dokument „${L.codeTitle(f)}“: ${files.length} .py, ${n} Zeilen, ${kb.toFixed(1)} KB` +
      (L.isPyDir(f) ? ` (${files.map((x) => path.posix.basename(x)).join(", ")})` : ""));
    docs.push({ p, f, files });
  }
  const left = all.filter((x) => !covered.has(x));
  if (left.length && !why) console.log(`  nicht dabei (${left.length}, leer, zu tief oder in venv/__pycache__/…): ` +
    left.slice(0, 6).join(", ") + (left.length > 6 ? " …" : ""));
}
console.log(`\nZusammen: ${docs.length} neue Dokumente`);

// 2. Jedes in einer Kopie setzen (Server im Speicher)
if (docs.length && fs.existsSync(path.join(texbin, "latexmk"))) {
  const lib = new Map();
  const api = async (method, p, { json } = {}) => {
    let m;
    if (method === "GET" && p === "/api/library") return { data: { docs: [...lib.values()] } };
    if (method === "PUT" && (m = /^\/api\/library\/(.+)$/.exec(p))) { lib.set(m[1], json); return { data: json }; }
    if (method === "GET" && /^\/api\/doc\/[^/]+\/strokes/.test(p)) return { data: { top: 0, last: 0, more: false, changes: [] } };
    if (method === "GET" && /^\/api\/doc\/[^/]+\/asks$/.test(p)) return { data: { v: 1, asks: [] } };
    if (method === "GET" && p === "/api/luecken/offen") return { data: { ops: [] } };
    return { data: {} };
  };
  const root = path.join(tmp, "ClaudeCode");
  const H = L.create({ api, upload: async () => {}, log: () => {}, now: Date.now,
    getConfig: () => ({ latex: { wurzeln: [root], texbin, icloud: path.join(tmp, "icloud"), icloudProjekte: path.join(tmp, "lokal") } }) });
  let bad = 0;
  for (const [i, { p, f, files }] of docs.entries()) {
    const dir = path.join(root, `p${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "notizbuch.json"), JSON.stringify({ ordner: `probe ${i}`, python: true }));
    for (const x of files) {
      fs.mkdirSync(path.dirname(path.join(dir, x)), { recursive: true });
      fs.copyFileSync(path.join(p.dir, x), path.join(dir, x));
    }
    L.forgetScans();
    const project = L.findProjects([root]).find((x) => x.dir === fs.realpathSync(dir));
    const t0 = Date.now();
    const r = await H.build(project, f, "Probe");
    const dd = path.join(dir, ".notizbuch", L.docName(f));
    let err = "";
    try { err = fs.readFileSync(path.join(dd, "fehler.txt"), "utf8").trim().slice(0, 300); } catch {}
    const z = (() => { try { return JSON.parse(fs.readFileSync(path.join(dd, "zustand.json"), "utf8")); } catch { return null; } })();
    if (!r.ok) bad++;
    console.log(`${r.ok ? "ok    " : "FEHLER"} ${p.name}/${f}: ${r.ok ? `${z?.pages?.length} Seiten` : err || r.error}, ${Date.now() - t0} ms`);
  }
  console.log(`\n${docs.length - bad} gesetzt, ${bad} mit Fehler`);
} else if (docs.length) console.log(`latexmk fehlt in ${texbin}: nicht gesetzt`);
fs.rmSync(tmp, { recursive: true, force: true });

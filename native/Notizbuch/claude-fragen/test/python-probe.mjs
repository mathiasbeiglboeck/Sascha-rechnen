// Probe vor dem Einspielen am Mac (Python-Dateien als Dokumente, Wunsch 10.12.): Welche .py in den echten
// Projekt-Ordnern würden Dokumente im Notizbuch, und lässt sich jede setzen? Liest die echten Ordner nur; gesetzt wird
// eine Kopie jeder .py in einem Wegwerf-Ordner, ohne Server, ohne iCloud, mit eigenem Schreib-Budget.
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

// 1. Welche Ordner, welche .py
const docs = [];
const lines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").length; } catch { return -1; } };
console.log(`Wurzeln: ${roots.join(", ")}`);
for (const p of L.findProjects(roots)) {
  const mains = L.mainFiles(p);
  const tex = mains.filter((f) => f.endsWith(".tex")), pys = mains.filter((f) => L.isPy(f));
  let all = [];
  try { all = fs.readdirSync(p.dir).filter((n) => /\.py$/i.test(n) && !n.startsWith(".")); } catch {}
  if (!all.length) continue;
  const why = p.cfg?.latex === false ? "LaTeX aus" : p.cfg?.python === false ? "\"python\": false"
    : !pys.length ? "kein LaTeX-Ordner (keine .tex mit \\documentclass, kein iCloud-Projekt)" : "";
  console.log(`\n${p.name} (Notizbuch-Ordner „${p.folder}“): ${tex.length} .tex-Dokumente, ${all.length} .py direkt darin` +
    (why ? ` → keine wird Dokument: ${why}` : ""));
  for (const f of pys) {
    const st = fs.statSync(path.join(p.dir, f));
    console.log(`  wird Dokument: ${f} (${lines(path.join(p.dir, f))} Zeilen, ${Math.round(st.size / 100) / 10} KB)`);
    docs.push({ p, f });
  }
}
console.log(`\nZusammen: ${docs.length} neue Dokumente`);

// 2. Jede in einer Kopie setzen (Server im Speicher)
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
  for (const [i, { p, f }] of docs.entries()) {
    const dir = path.join(root, `p${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "notizbuch.json"), JSON.stringify({ ordner: `probe ${i}`, python: true }));
    fs.copyFileSync(path.join(p.dir, f), path.join(dir, f));
    const project = L.findProjects([root]).find((x) => x.dir === fs.realpathSync(dir));
    const t0 = Date.now();
    const r = await H.build(project, f, "Probe");
    let err = "";
    try { err = fs.readFileSync(path.join(dir, ".notizbuch", f, "fehler.txt"), "utf8").trim().slice(0, 300); } catch {}
    const z = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, ".notizbuch", f, "zustand.json"), "utf8")); } catch { return null; } })();
    if (!r.ok) bad++;
    console.log(`${r.ok ? "ok    " : "FEHLER"} ${p.name}/${f}: ${r.ok ? `${z?.pages?.length} Seiten` : err || r.error}, ${Date.now() - t0} ms`);
  }
  console.log(`\n${docs.length - bad} gesetzt, ${bad} mit Fehler`);
} else if (docs.length) console.log(`latexmk fehlt in ${texbin}: nicht gesetzt`);
fs.rmSync(tmp, { recursive: true, force: true });

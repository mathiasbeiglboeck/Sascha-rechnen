#!/usr/bin/env node
// Die LaTeX-Ausgabe eines Projekt-Ordners in ein iCloud-Projekt umziehen (Mathias' Wunsch 7.12.: SKR → „SKR LaTeX“,
// JUX → „JUX LaTeX“, wie am 6.12. Exciting Games). Nur die LaTeX-Dokumente ziehen um, das übrige Projekt bleibt:
//
// - Jede Haupt-.tex samt allem, was ihr letzter Satz gelesen hat (Abbildungen, \input), ihrer Literatur und den Dateien
//   des iCloud-Abgleichs kommt in den neuen Ordner ~/Documents/ClaudeCode/Notizbuch/<Name> (↔ iCloud Drive „Claude
//   icloud/Notizbuch/<Name>“). Der Abgleich mit der Quelle (notizbuch.json "icloud", etwa iCloud Drive/SKR) zieht mit:
//   Dort wird weiter gearbeitet, Änderungen aus dem Notizbuch gehen dorthin zurück.
// - Das Dokument im Notizbuch bleibt dasselbe (gleiche ID, Mathias' Notizen bleiben): Sein Zustand (.notizbuch/<Name>/,
//   ohne die Läufe von latexmk) zieht mit um, die Pfade in SyncTeX werden angepasst, und es kommt in den Notizbuch-Ordner
//   <Name>. Vorher werden alle seine Striche gesichert (.notizbuch/<Name>/vor-umzug/<Zeit>.json, wie geloescht/).
// - Der alte Ordner setzt die umgezogenen Dokumente nicht mehr ("dateien" ohne sie, sein alter Zustand heißt dann
//   „<Name>.umgezogen-<Datum>“). Sein iCloud-Abgleich bleibt: Seine Kopie der .tex bleibt aktuell (für seinen Claude).
//
// node latex-umzug.mjs <alter Ordner> <neuer Name> [--probe] [--claude <CLAUDE.md>] [--los]
//   <alter Ordner>: Pfad oder Name unter ~/Documents/ClaudeCode (oder der Name des Notizbuch-Ordners)
//   ohne --los: nur prüfen und den Plan zeigen (ändert nichts)
//   --probe: vorher im neuen Ordner einmal probehalber setzen (latexmk); misslingt es, bleibt alles beim Alten
//   --claude: CLAUDE.md für den neuen Ordner (sonst eine kurze englische Vorlage)
// Läuft mit dem node des Helfers (~/Documents/ClaudeCode/Sascha/.notizbuch-tools/…/bin/node, ab v18 wegen fetch). Liest
// url und Schlüssel des Servers aus der config.json des Helfers; der Schlüssel wird nie ausgegeben.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); if (i < 0) return false; argv.splice(i, 1); return true; };
const option = (n) => { const i = argv.indexOf(n); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const LOS = flag("--los");
const PROBE = flag("--probe");
const CLAUDE = option("--claude");
const QUIET_S = Number(option("--ruhe") || 30); // so lange muss der alte Zustand unverändert sein, bevor er umzieht
const WAIT_S = Number(option("--warten") || 480); // so lange auf den ersten Satz im neuen Ordner warten
const [oldArg, newName] = argv;
if (!oldArg || !newName) {
  console.log("node latex-umzug.mjs <alter Ordner> <neuer Name> [--probe] [--claude <CLAUDE.md>] [--los]");
  process.exit(2);
}

const home = os.homedir();
const tilde = (p) => String(p).replace(/^~(?=$|\/)/, home);
const helferHome = process.env.BETTERNOTES_HELFER_HOME || path.join(home, "Library", "Application Support", "BetterNotes-Helfer");
const config = JSON.parse(fs.readFileSync(path.join(helferHome, "config.json"), "utf8"));
const lx = config.latex || {};
const icloud = tilde(lx.icloud || path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs"));
const icloudBase = lx.icloudOrdner || "Claude icloud/Notizbuch";
const icloudLocal = tilde(lx.icloudProjekte || path.join(home, "Documents", "ClaudeCode", "Notizbuch"));
const roots = (lx.wurzeln || [path.join(home, "Documents", "ClaudeCode")]).map(tilde);
const texbin = lx.texbin || "/Library/TeX/texbin";
const logFile = path.join(helferHome, "helfer.log");

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const today = new Date().toISOString().slice(0, 10);
const lower = (x) => String(x || "").normalize("NFC").trim().toLocaleLowerCase("de");
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const readJSON = (f, fallback = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const writeJSON = (f, v) => { fs.writeFileSync(f + ".nb-tmp", JSON.stringify(v, null, 2)); fs.renameSync(f + ".nb-tmp", f); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg) => { console.log("ABBRUCH:", msg); process.exit(1); };
const say = (...a) => console.log(...a);
const helperLog = (line) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch {} };

// ---------- wie in latex.mjs ----------

/// Ordnername am Mac aus dem Namen im Notizbuch (folderFileName in latex.mjs)
const folderFileName = (name) => String(name || "").normalize("NFC").replace(/[/\\:\u0000-\u001f]/g, "-")
  .replace(/^[.\s]+/, "").replace(/\s+/g, " ").trim().slice(0, 80).trim();

/// Projektordner: direkte Unterordner der Wurzeln mit einer notizbuch.json (findProjects in latex.mjs)
function findProjects() {
  const out = [];
  for (const root of [...roots, ...(roots.includes(icloudLocal) ? [] : [icloudLocal])]) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      let dir = path.join(root, e.name);
      try { dir = fs.realpathSync(dir); } catch {}
      const cfg = readJSON(path.join(dir, "notizbuch.json"), null);
      if (cfg) out.push({ dir, raw: path.join(root, e.name), name: e.name, folder: String(cfg.ordner || e.name).slice(0, 80), cfg });
    }
  }
  return out;
}

/// Haupt-.tex eines Projekts (mainFiles in latex.mjs)
function mainFiles(dir, cfg) {
  if (cfg?.latex === false) return [];
  if (Array.isArray(cfg?.dateien)) return cfg.dateien.filter((f) => typeof f === "string" && f.endsWith(".tex"));
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.endsWith(".tex") && !n.startsWith(".")).filter((n) => {
    try { return /^[^%\n]*\\documentclass/m.test(fs.readFileSync(path.join(dir, n), "utf8").slice(0, 20000)); } catch { return false; }
  }).sort();
}

// ---------- Server ----------

async function api(method, p, json) {
  // Wie der Helfer: die Bibliothek aller Konten mit echten Ordnernamen (konten.js)
  if (/^\/api\/library(\/|\?|$)/.test(p)) p += (p.includes("?") ? "&" : "?") + "alle=1";
  const headers = { Authorization: `Bearer ${config.key}` };
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(String(config.url).replace(/\/+$/, "") + p, {
    method, headers, body: json === undefined ? undefined : JSON.stringify(json), signal: AbortSignal.timeout(60000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p.replace(/\?.*$/, "")}: HTTP ${res.status}`);
  return data;
}

async function strokesOf(doc) {
  const out = new Map();
  let since = 0;
  for (let guard = 0; guard < 400; guard++) {
    const r = await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`);
    for (const ch of r.changes || []) {
      if (ch.data) out.set(ch.id, ch.data);
      else out.delete(ch.id);
    }
    since = r.last;
    if (!r.more) break;
  }
  return out;
}

// ---------- Plan ----------

const projects = findProjects();
let old = null;
if (path.isAbsolute(tilde(oldArg))) {
  let d = tilde(oldArg);
  try { d = fs.realpathSync(d); } catch {}
  old = projects.find((p) => p.dir === d);
} else {
  old = projects.find((p) => p.name === oldArg) || projects.find((p) => lower(p.folder) === lower(oldArg));
}
if (!old) die(`Projekt-Ordner „${oldArg}“ nicht gefunden (Wurzeln: ${roots.join(", ")})`);
if (old.cfg.kaputt) die(`${old.dir}/notizbuch.json lässt sich nicht lesen`);
if (old.cfg.icloudOrdner) die(`„${old.folder}“ ist schon ein iCloud-Projekt (${old.cfg.icloudOrdner})`);

const fileName = folderFileName(newName);
const folder = String(newName).normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 80).trim();
if (!fileName || !folder || lower(folder) === "temp" || folder.includes("/")) die(`Name „${newName}“ geht nicht`);
let newDir = path.join(icloudLocal, fileName);
const remoteRel = `${icloudBase}/${fileName}`;
const remoteDir = path.join(icloud, remoteRel);
const clash = projects.find((p) => lower(p.folder) === lower(folder));
if (clash) die(`Den Notizbuch-Ordner „${folder}“ hat schon das Projekt ${clash.dir}`);
if (exists(path.join(newDir, "notizbuch.json"))) die(`${newDir}/notizbuch.json gibt es schon`);
if (exists(newDir) && fs.readdirSync(newDir).some((n) => !n.startsWith(".") && n !== "Icon\r")) {
  die(`${newDir} gibt es schon und ist nicht leer`);
}
if (!exists(icloud)) die(`iCloud Drive fehlt (${icloud})`);
if (exists(remoteDir)) die(`In iCloud gibt es „${remoteRel}“ schon (der Helfer machte daraus ein eigenes Projekt)`);

const mains = mainFiles(old.dir, old.cfg);
if (!mains.length) die(`${old.dir} setzt keine LaTeX-Dokumente`);
const docs = mains.map((file) => {
  const base = file.replace(/\.tex$/, "");
  const stateDir = path.join(old.dir, ".notizbuch", base);
  const z = readJSON(path.join(stateDir, "zustand.json"), null);
  return { file, base, stateDir, z, doc: typeof z?.doc === "string" ? z.doc : null };
});

// Was umzieht: die Haupt-.tex, was ihr letzter Satz gelesen hat (zustand.json "inputs"), die Dateien des iCloud-Abgleichs,
// die Literatur (\bibliography, \addbibresource) und eine .latexmkrc
const files = new Set();
const warnings = [];
const inProject = (rel) => {
  const n = path.normalize(String(rel));
  return n && !n.startsWith("..") && !path.isAbsolute(n) && !n.startsWith(".notizbuch") && n !== "notizbuch.json";
};
const addFile = (rel, why) => {
  const n = path.normalize(String(rel));
  if (!inProject(n)) { warnings.push(`${why}: ${rel} liegt außerhalb des Projekts (bleibt, wo es ist)`); return; }
  if (isFile(path.join(old.dir, n))) files.add(n);
  else warnings.push(`${why}: ${n} fehlt im alten Ordner`);
};
const uncomment = (tex) => tex.split("\n").map((l) => l.replace(/(^|[^\\])%.*$/, "$1")).join("\n");
for (const d of docs) {
  addFile(d.file, "Dokument");
  for (const rel of d.z?.inputs || []) if (rel !== d.file) addFile(rel, `gelesen von ${d.file}`);
  let tex = "";
  try { tex = uncomment(fs.readFileSync(path.join(old.dir, d.file), "utf8")); } catch {}
  for (const m of tex.matchAll(/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    for (const name of m[1].split(",").map((s) => s.trim()).filter(Boolean)) {
      const rel = /\.bib$/i.test(name) ? name : name + ".bib";
      if (path.isAbsolute(rel)) warnings.push(`Literatur ${rel}: absoluter Pfad (bleibt, wo er ist)`);
      else addFile(rel, `Literatur von ${d.file}`);
    }
  }
  // Was der letzte Lauf außerhalb des Projekts gelesen hat (ohne TeX selbst): bleibt erreichbar, solange es absolut ist
  for (const sub of ["a4", "bau"]) {
    let fls = "";
    try { fls = fs.readFileSync(path.join(d.stateDir, sub, d.base + ".fls"), "utf8"); } catch { continue; }
    let pwd = old.dir;
    const outside = new Set();
    for (const l of fls.split("\n")) {
      if (l.startsWith("PWD ")) pwd = l.slice(4).trim();
      if (!l.startsWith("INPUT ")) continue;
      const p = path.resolve(pwd, l.slice(6).trim());
      if (p.startsWith(old.dir + path.sep)) continue;
      if (/\/(texmf[^/]*|texlive|TeX|tex)\//i.test(p) || /^\/(usr|opt|Library|System|dev|private\/var|var)\//.test(p)) continue;
      outside.add(p);
    }
    for (const p of outside) warnings.push(`${d.file} las beim letzten Satz ${p} (außerhalb des Projekts)`);
    break;
  }
}
const map = old.cfg.icloud && typeof old.cfg.icloud === "object" ? old.cfg.icloud : {};
for (const rel of Object.keys(map)) addFile(rel, "iCloud-Abgleich");
if (isFile(path.join(old.dir, ".latexmkrc"))) files.add(".latexmkrc");
// Der Abgleich im neuen Ordner: nur für Dateien, die umziehen
const newMap = Object.fromEntries(Object.entries(map).filter(([rel]) => files.has(path.normalize(rel))));
const newCfg = { ordner: folder, icloudOrdner: remoteRel, ansicht: "a4", ...(Object.keys(newMap).length ? { icloud: newMap } : {}) };
const oldDateien = mains.filter((f) => !docs.some((d) => d.file === f));

say(`Umzug der LaTeX-Ausgabe: „${old.folder}“ (${old.dir}) → iCloud-Projekt „${folder}“`);
say(`  neuer Ordner am Mac: ${newDir}`);
say(`  in iCloud Drive:     ${remoteRel}`);
say(`  Dokumente: ${docs.map((d) => `${d.file} (${d.doc ? "Notizbuch " + d.doc : "noch nie gesetzt"}${d.z?.ansicht ? ", " + d.z.ansicht : ""})`).join("; ")}`);
say(`  Dateien (${files.size}): ${[...files].sort().join(", ")}`);
say(`  iCloud-Abgleich mit: ${Object.values(newMap).join(", ") || "(keiner)"}`);
say(`  neue notizbuch.json: ${JSON.stringify(newCfg)}`);
say(`  alte notizbuch.json: "dateien": ${JSON.stringify(oldDateien)} (sonst unverändert)`);
for (const w of warnings) say(`  Hinweis: ${w}`);

// Das Dokument im Notizbuch (gibt es das noch? wie viele Striche?)
const lib = (await api("GET", "/api/library")).docs || [];
for (const d of docs) {
  if (!d.doc) continue;
  d.meta = lib.find((m) => m.id === d.doc) || null;
  if (!d.meta || d.meta.deleted) {
    say(`  Hinweis: ${d.file}: Dokument ${d.doc} gibt es im Notizbuch nicht mehr, der neue Ordner legt ein neues an`);
    d.doc = null;
    continue;
  }
  say(`  ${d.file}: im Notizbuch „${d.meta.title}“ in „${d.meta.folder ?? "(kein Ordner)"}“, ${d.meta.pageCount} S., Version ${d.meta.pdfVersion}`);
}
if (!LOS) {
  say("Nur angesehen (ohne --los ändert sich nichts).");
  process.exit(0);
}

// ---------- 1. Dateien in den neuen Ordner (ohne notizbuch.json: der Helfer sieht ihn noch nicht) ----------

fs.mkdirSync(newDir, { recursive: true });
newDir = fs.realpathSync(newDir); // so steht er später in SyncTeX (TeX schreibt echte Pfade)
const copyKeep = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  const st = fs.statSync(from);
  fs.utimesSync(to, st.atime, st.mtime); // „source saved“ in der grauen Zeile bleibt
};
for (const rel of files) copyKeep(path.join(old.dir, rel), path.join(newDir, rel));
say(`1. ${files.size} Dateien kopiert nach ${newDir}`);

// ---------- 2. Probe: setzt es sich im neuen Ordner? ----------

if (PROBE) {
  for (const d of docs) {
    const src = fs.readFileSync(path.join(newDir, d.file), "utf8").slice(0, 3000);
    const engine = /%\s*!TEX\s+(?:TS-)?program\s*=\s*xelatex/i.test(src) ? "-xelatex"
      : /%\s*!TEX\s+(?:TS-)?program\s*=\s*lualatex/i.test(src) ? "-lualatex" : "-pdf";
    const out = path.join(".notizbuch", "umzug-probe", d.base);
    const r = spawnSync(path.join(texbin, "latexmk"), [engine, "-interaction=nonstopmode", "-file-line-error",
      `-outdir=${out}`, `-jobname=${d.base}`, d.file], {
      cwd: newDir, encoding: "utf8", timeout: 300000,
      env: { HOME: home, PATH: `${texbin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`, LANG: "en_US.UTF-8" },
    });
    const pdf = path.join(newDir, out, d.base + ".pdf");
    if (r.status !== 0 || !isFile(pdf)) {
      let logText = "";
      try { logText = fs.readFileSync(path.join(newDir, out, d.base + ".log"), "utf8"); } catch {}
      const errs = logText.split("\n").filter((l) => /^!|^[^\s:]+\.tex:\d+:/.test(l)).slice(0, 8).join("\n");
      die(`Probe: ${d.file} setzt sich im neuen Ordner nicht (latexmk ${r.status ?? r.error?.code}).\n${errs}\n` +
        `Geändert ist nur der neue Ordner ${newDir} (ohne notizbuch.json, der Helfer kennt ihn nicht).`);
    }
    say(`2. Probe: ${d.file} setzt sich im neuen Ordner (${Math.round(fs.statSync(pdf).size / 1024)} KB)`);
  }
  fs.rmSync(path.join(newDir, ".notizbuch", "umzug-probe"), { recursive: true, force: true });
}

// ---------- 3. Der alte Ordner setzt die Dokumente nicht mehr ----------

const oldCfgFile = path.join(old.dir, "notizbuch.json");
fs.mkdirSync(path.join(old.dir, ".notizbuch"), { recursive: true });
fs.copyFileSync(oldCfgFile, path.join(old.dir, ".notizbuch", `notizbuch.vor-umzug-${stamp}.json`));
writeJSON(oldCfgFile, { ...old.cfg, dateien: oldDateien });
let movedDocs = 0; // Dokumente, die im Notizbuch schon im neuen Ordner liegen
/// Geht etwas schief, bevor ein Dokument verschoben ist: alles zurück wie vorher (nur der neue Ordner ohne notizbuch.json
/// bleibt liegen, der Helfer kennt ihn nicht)
function rollback(why) {
  if (movedDocs) die(`${why}. Schon verschoben: ${movedDocs} Dokument(e); bitte von Hand weiter (siehe oben)`);
  writeJSON(oldCfgFile, old.cfg);
  for (const d of docs) fs.rmSync(path.join(newDir, ".notizbuch", d.base), { recursive: true, force: true });
  helperLog(`LaTeX: Umzug ${old.name} → ${fileName} abgebrochen, alter Ordner setzt wieder (${why})`);
  die(`${why}. Zurückgenommen: ${oldCfgFile} wieder wie vorher, im Notizbuch nichts verschoben. ` +
    `Übrig ist nur ${newDir} ohne notizbuch.json (der Helfer kennt ihn nicht; kann weg).`);
}
helperLog(`LaTeX: Umzug ${old.name} → ${fileName}: alter Ordner setzt ${docs.map((d) => d.file).join(", ")} nicht mehr`);
say(`3. ${oldCfgFile}: "dateien": ${JSON.stringify(oldDateien)} (vorher gesichert in .notizbuch/notizbuch.vor-umzug-${stamp}.json)`);

// Warten, bis ein Satz, der vielleicht gerade lief, fertig ist: nichts im Zustand ändert sich mehr seit QUIET_S
const newest = (dir) => {
  let t = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { try { t = Math.max(t, fs.statSync(p).mtimeMs); } catch {} }
    }
  };
  walk(dir);
  return t;
};
{
  const t3 = Date.now();
  for (;;) {
    const t = Math.max(...docs.map((d) => newest(d.stateDir)), 0);
    if (Date.now() - Math.max(t, t3) >= QUIET_S * 1000) break;
    if (Date.now() - t3 > 6 * 60 * 1000) rollback("Der alte Zustand kommt seit 6 Minuten nicht zur Ruhe (läuft gerade ein Satz?)");
    await sleep(2000);
  }
  say(`   alter Zustand seit ${QUIET_S} s ruhig`);
}

// ---------- 4. Zustand umziehen, Striche sichern, Dokument in den neuen Notizbuch-Ordner ----------

// Nicht mit: die Läufe von latexmk und was aus ihnen entsteht (setzt der neue Ordner selbst neu)
const SKIP = new Set(["a4", "bau", "lang", "gestapelt.pdf", "marken.tex", "fehler.txt", "umzug-probe"]);
/// Pfade des alten Ordners in SyncTeX auf den neuen umschreiben (stand/sync.json bei A4, stand/synctex.gz bei langer Seite)
const moved = (p) => {
  for (const from of new Set([old.dir, old.raw])) {
    if (p === from || p.startsWith(from + "/")) return newDir + p.slice(from.length);
  }
  return p;
};
function fixStand(standDir) {
  const json = path.join(standDir, "sync.json"), gz = path.join(standDir, "synctex.gz");
  let n = 0, total = 0;
  if (isFile(json)) {
    const o = JSON.parse(fs.readFileSync(json, "utf8"));
    o.inputs = (o.inputs || []).map(([tag, p]) => { total++; const q = moved(String(p)); if (q !== p) n++; return [tag, q]; });
    fs.writeFileSync(json + ".nb-tmp", JSON.stringify(o));
    fs.renameSync(json + ".nb-tmp", json);
  } else if (isFile(gz)) {
    const text = zlib.gunzipSync(fs.readFileSync(gz)).toString("utf8");
    const out = text.replace(/^Input:(\d+):(.*)$/gm, (all, tag, p) => { total++; const q = moved(p); if (q !== p) n++; return `Input:${tag}:${q}`; });
    fs.writeFileSync(gz + ".nb-tmp", zlib.gzipSync(Buffer.from(out, "utf8")));
    fs.renameSync(gz + ".nb-tmp", gz);
  }
  return { n, total };
}
for (const d of docs) {
 try {
  const to = path.join(newDir, ".notizbuch", d.base);
  fs.mkdirSync(to, { recursive: true });
  let entries = [];
  try { entries = fs.readdirSync(d.stateDir); } catch {}
  for (const name of entries) {
    if (SKIP.has(name)) continue;
    fs.cpSync(path.join(d.stateDir, name), path.join(to, name), { recursive: true, preserveTimestamps: true });
  }
  const fix = fixStand(path.join(to, "stand"));
  say(`4. Zustand von ${d.file} umgezogen (${entries.filter((e) => !SKIP.has(e)).join(", ") || "leer"}; SyncTeX: ${fix.n} von ${fix.total} Pfaden angepasst)`);
  if (d.doc) {
    // Alle Striche sichern (Format wie geloescht/: id und Daten je Strich)
    const all = await strokesOf(d.doc);
    const backup = path.join(to, "vor-umzug");
    fs.mkdirSync(backup, { recursive: true });
    const dump = JSON.stringify([...all].map(([id, data]) => ({ id, data })));
    fs.writeFileSync(path.join(backup, `${stamp}.json`), dump);
    fs.mkdirSync(path.join(d.stateDir, "vor-umzug"), { recursive: true });
    fs.writeFileSync(path.join(d.stateDir, "vor-umzug", `${stamp}.json`), dump);
    say(`   ${all.size} Striche gesichert (.notizbuch/${d.base}/vor-umzug/${stamp}.json, alt und neu)`);
    // In den neuen Notizbuch-Ordner: neuerer Stand und neuerer Ordner-Zeitpunkt (folderSet), wie Verschieben in der App
    const cur = ((await api("GET", "/api/library")).docs || []).find((m) => m.id === d.doc) || d.meta;
    const nowS = Date.now() / 1000;
    const next = { ...cur, folder, folderSet: nowS, modified: Math.max(nowS, (Number(cur.modified) || 0) + 0.01) };
    delete next.strokeSeq;
    delete next.hasPDF;
    delete next.neu;
    const res = await api("PUT", `/api/library/${d.doc}`, next);
    if (!res || res.folder !== folder) throw new Error(`Dokument ${d.doc} nicht verschoben (Server: ${JSON.stringify(res && res.folder)})`);
    movedDocs++;
    say(`   im Notizbuch verschoben: „${cur.title}“ ${cur.folder ?? "(kein Ordner)"} → ${folder}`);
  }
  // Der alte Zustand bleibt (für alle Fälle), aber unter anderem Namen: Niemand setzt so noch einmal dasselbe Dokument
  fs.renameSync(d.stateDir, `${d.stateDir}.umgezogen-${stamp.slice(0, 16)}`);
 } catch (e) {
  rollback(`${d.file}: ${e.message}`);
 }
}

// ---------- 5. CLAUDE.md, git, notizbuch.json, Ordner in iCloud ----------

const claudeText = CLAUDE ? fs.readFileSync(tilde(CLAUDE), "utf8") : `# ${folder}

This folder belongs to the notebook folder "${folder}" in Mathias's notebook app (BetterNotes, iPad and iPhone). It holds
the LaTeX documents that the project in ${old.dir.replace(home, "~")} (notebook folder "${old.folder}") shows in the
notebook; they moved here on ${today}. Everything else of that project stays there.

- Every .tex file directly in this folder that has a \\documentclass is typeset on the MacBook Pro and shown in the
  notebook as the normal A4 PDF, top and bottom margins cut away, pages stacked; dashed lines "p. n" show where A4 page n
  begins. The A4 PDF lies next to the .tex.
- The files live in iCloud Drive ("${remoteRel}") and are mirrored to ${newDir.replace(home, "~")}, where the notebook's
  Claude works and git keeps the history.${Object.keys(newMap).length ? `
- Synced with their source (both directions; if both changed, the source wins and the other version is kept next to it
  as "... (notebook <time>)"): ${Object.entries(newMap).map(([a, b]) => `${a} <-> iCloud Drive/${b}`).join("; ")}.` : ""}
- Write in English (co-authors). Suggestions are \\nbSuggestion{...} ("Suggestion:").

## Notes
`;
fs.writeFileSync(path.join(newDir, "CLAUDE.md"), claudeText);
const git = (args) => spawnSync("/usr/bin/git", ["-c", "user.name=BetterNotes-Helfer", "-c", "user.email=helfer@localhost", ...args],
  { cwd: newDir, encoding: "utf8", timeout: 60000, env: { HOME: home, PATH: "/usr/bin:/bin" } });
if (!exists(path.join(newDir, ".git")) && isFile("/usr/bin/git")) {
  fs.writeFileSync(path.join(newDir, ".gitignore"), ".notizbuch/\n*.aux\n*.log\n*.synctex.gz\n*.fls\n*.fdb_latexmk\n" +
    docs.map((d) => "/" + d.base + ".pdf").join("\n") + "\n");
  const ok = git(["init", "-q"]).status === 0 && git(["add", "-A", "."]).status === 0 &&
    git(["commit", "-q", "-m", `Umzug aus ${old.name} (${today}): LaTeX-Ausgabe jetzt im iCloud-Projekt ${folder}`]).status === 0;
  say(`5. CLAUDE.md geschrieben, git ${ok ? "angelegt" : "NICHT angelegt (macht der Helfer beim ersten Auftrag)"}`);
}
writeJSON(path.join(newDir, "notizbuch.json"), newCfg);
const logStart = (() => { try { return fs.statSync(logFile).size; } catch { return 0; } })();
const t5 = Date.now();
fs.mkdirSync(remoteDir, { recursive: true });
helperLog(`LaTeX: Umzug ${old.name} → ${fileName}: neuer Ordner eingerichtet (${newDir} ↔ iCloud Drive/${remoteRel})`);
say(`   ${newDir}/notizbuch.json geschrieben, Ordner in iCloud angelegt`);

// ---------- 6. Warten, bis der Helfer im neuen Ordner gesetzt hat ----------

const prefix = `LaTeX: ${path.basename(newDir)}/`;
const done = new Map(); // Datei → Zeile im Protokoll
let mirrored = 0;
for (;;) {
  let text = "";
  try {
    const fd = fs.openSync(logFile, "r");
    const size = fs.fstatSync(fd).size;
    const from = size >= logStart ? logStart : 0; // Protokoll gekippt (helfer.log.1)
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    text = buf.toString("utf8");
  } catch {}
  mirrored = text.split("\n").filter((l) => l.includes(prefix) && l.includes("→ iCloud")).length;
  for (const d of docs) {
    const line = text.split("\n").find((l) => l.includes(prefix + d.file + " ") &&
      /neu gesetzt|neu im Notizbuch|lässt sich nicht setzen/.test(l));
    if (line) done.set(d.file, line.replace(/^\S+\s/, ""));
    // Unverändert gesetzt (gleiches PDF) steht nicht im Protokoll: Dann liegt ein frischer A4-Lauf da und nichts tut sich
    else if (!done.has(d.file)) {
      const a4pdf = path.join(newDir, ".notizbuch", d.base, "a4", d.base + ".pdf");
      try {
        const st = fs.statSync(a4pdf);
        if (st.mtimeMs > t5 && Date.now() - newest(path.join(newDir, ".notizbuch", d.base)) > 20000) done.set(d.file, "gesetzt, unverändert");
      } catch {}
    }
  }
  if (done.size === docs.length || Date.now() - t5 > WAIT_S * 1000) break;
  await sleep(3000);
}
say(`6. Helfer: ${mirrored} Dateien nach iCloud gespiegelt`);
for (const d of docs) say(`   ${d.file}: ${done.get(d.file) || "noch nicht gesetzt (Helfer läuft? Protokoll: " + logFile + ")"}`);
const after = ((await api("GET", "/api/library")).docs || []);
for (const d of docs) {
  if (!d.doc) continue;
  const m = after.find((x) => x.id === d.doc);
  say(`   Notizbuch: „${m?.title}“ in „${m?.folder}“, ${m?.pageCount} S., Version ${m?.pdfVersion} (vorher ${d.meta?.pdfVersion})`);
}
const fehler = docs.map((d) => path.join(newDir, ".notizbuch", d.base, "fehler.txt")).filter(isFile);
for (const f of fehler) say(`   FEHLER beim Setzen (${f}):\n${fs.readFileSync(f, "utf8").slice(0, 1500)}`);
say(`Rückgängig: ${newDir}/notizbuch.json löschen; alte notizbuch.json aus ${old.dir}/.notizbuch/notizbuch.vor-umzug-${stamp}.json ` +
  `zurück; .notizbuch/<Name>.umgezogen-${stamp.slice(0, 16)} wieder in <Name> umbenennen; das Dokument in der App zurück nach „${old.folder}“.`);
process.exit(fehler.length || done.size < docs.length ? 1 : 0);

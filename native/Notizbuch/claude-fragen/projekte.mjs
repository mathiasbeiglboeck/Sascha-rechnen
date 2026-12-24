// BetterNotes – Projekt-Ordner im Helfer (geladen von helfer.mjs; Server: server/src/projekte.js).
//
// Ein Projekt-Ordner ist ein Ordner am Mac direkt unter den Wurzeln (etwa ~/Documents/ClaudeCode/SKR) mit einer
// notizbuch.json {"ordner": "<Notizbuch-Ordner>"}. Dieses Modul
// - meldet dem Server, welche Projekt-Ordner es gibt (die App färbt sie ein), welche Dokumente aus LaTeX gesetzt werden
//   und welche Textdateien im Mac-Ordner liegen,
// - spiegelt die Textdateien samt Inhalt auf den Server (der Connector liest sie, damit ein claude.ai-Projekt auf dem
//   neuesten Stand weiterarbeitet),
// - schreibt Dateien, die über den Connector kommen, in den Mac-Ordner (mit git-Commit; eine .tex setzt latex.mjs danach
//   von selbst neu) und meldet den Auftrag als erledigt,
// - legt auf Wunsch aus der App iCloud-Projekte an („anlegen“) und darin neue .tex aus der Vorlage („tex“; latex.mjs),
// - löscht auf Wunsch aus der App ein Projekt („loeschen“, Wunsch 10.12.): Dokumente sichern, Ordner beiseitelegen,
//   Dokumente im Notizbuch löschen (latex.mjs removeProject),
// - hängt Text vom Connector unten an eine Datei („anhaengen“, Wunsch 24.12., Sati in der Claude-App: nur das Neue statt
//   der ganzen Datei) und schreibt Notizen vom Connector als Claudes Tinte in ein Notizbuch des Ordners („notiz“; das
//   Zeichnen macht annotate.mjs writeNote).
// Es wacht auf, wenn der Server {type: "projekt"} schickt, und sonst jede Minute.

import fs from "node:fs";
import path from "node:path";

// Wie WRITE_EXT im Server: Diese Endungen werden gespiegelt und dürfen geschrieben werden (.py seit 10.12.: Python-Dateien
// in LaTeX-Ordnern sind Dokumente; ein Server ohne .py in WRITE_EXT nimmt nur keine Lieferungen davon an)
export const TEXT_EXT = [".tex", ".bib", ".md", ".txt", ".sty", ".cls", ".bst", ".csv", ".py"];
const MAX_FILE_BYTES = 400000;
const MAX_MIRROR_BYTES = 2500000;
const MAX_FILES = 400;
// Nicht spiegeln: Pakete und virtuelle Python-Umgebungen (venv: tausende .py, die niemand liest)
const SKIP_DIRS = new Set(["node_modules", "__pycache__", "venv", "env", "site-packages", "dist-packages"]);

/// Wie safePath im Server: relativ, ohne .., nichts Verstecktes, nicht notizbuch.json, nur Textendungen
export function safePath(p) {
  if (typeof p !== "string") return null;
  const parts = p.replace(/\\/g, "/").split("/").filter((x) => x && x !== ".");
  if (!parts.length || parts.length > 6) return null;
  if (parts.some((x) => x === ".." || x.startsWith(".") || x.length > 120 || /[\u0000-\u001f]/.test(x))) return null;
  const clean = parts.join("/");
  if (clean.toLowerCase() === "notizbuch.json") return null;
  const dot = clean.lastIndexOf(".");
  if (dot < 0 || !TEXT_EXT.includes(clean.slice(dot).toLowerCase())) return null;
  return clean;
}

/// Die Textdateien eines Projekts: [{pfad, size, modified}] (Tiefe bis 4, ohne Verstecktes, höchstens MAX_FILES), die .py
/// in Unterordnern am Ende: Wird es zu viel, fallen sie zuerst weg (Skripte sollen keine .tex oder .bib verdrängen)
export function textFiles(dir) {
  const out = [];
  const walk = (sub, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, sub), { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= MAX_FILES * 5) return;
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 4) walk(rel, depth + 1);
        continue;
      }
      if (!e.isFile() || !safePath(rel)) continue;
      try {
        const st = fs.statSync(path.join(dir, rel));
        out.push({ pfad: rel, size: st.size, modified: Math.round(st.mtimeMs) / 1000 });
      } catch {}
    }
  };
  walk("", 0);
  // .py in Unterordnern zuletzt (stabil): Sie fallen zuerst weg, beim Deckel von MAX_FILES Dateien wie beim Deckel der
  // Größe in step() (RC 10.12.: sonst verdrängten die 37 Skripte in SKR/original_paper_code references.bib)
  const later = (f) => (/\.py$/i.test(f.pfad) && f.pfad.includes("/") ? 1 : 0);
  return out.map((f, i) => [f, i]).sort((a, b) => later(a[0]) - later(b[0]) || a[1] - b[1]).map(([f]) => f).slice(0, MAX_FILES);
}

/// Text unten an eine Datei, wie „anhaengen“ ihn schreibt: auf einer eigenen Zeile (endet die Datei ohne Zeilenende,
/// kommt eines davor) und mit Zeilenende am Schluss. last: das letzte Byte der Datei (null: leer oder neu)
export function appendText(text, last) {
  return (last !== null && last !== 0x0a ? "\n" : "") + text + (text.endsWith("\n") ? "" : "\n");
}

export function create({ api, log, projects, latexDocs, latexSetzt = null, commit, createProject = null, newTex = null,
  removeProject = null, writeNote = null, now = Date.now }) {
  let lastReport = "", lastReportAt = 0;
  const mirrored = new Map(); // Ordner (klein) → Map pfad → "size:modified", was der Server hat
  let running = false, again = false;
  // Schon ausgeführte Aufträge, deren Meldung an den Server noch nicht durchkam (Auftrag-ID → Meldung): Ein neuer
  // Versuch meldet nur noch einmal, statt ein zweites Mal anzuhängen oder zu zeichnen
  const applied = new Map();
  // Notizen, deren Zeichnen am Netz oder Server scheiterte: Auftrag-ID → Zahl der Versuche
  const noteTries = new Map();

  async function step(why) {
    const list = projects();
    // 1. Aufträge zuerst (danach zeigt der Spiegel schon den neuen Stand)
    let ops = [];
    try {
      ops = ((await api("GET", "/api/projekte")).data.ops || [])
        .filter((o) => o.status === "offen" && ["datei", "anlegen", "tex", "loeschen", "anhaengen", "notiz"].includes(o.kind));
    } catch (e) {
      if (e.status === 404) return; // Server ohne Projekt-Ordner (noch nicht aktualisiert)
      throw e;
    }
    for (const op of ops) await runOp(op, list);
    // 2. Welche Projekte es gibt
    const report = projects().map((p) => {
      const files = textFiles(p.dir);
      return { p, files, entry: { ordner: p.folder, name: p.name, latex: latexDocs(p),
        ...(latexSetzt ? { setzt: latexSetzt(p) } : {}),
        ...(p.cfg?.icloudOrdner ? { icloud: true } : {}),
        dateien: files.map((f) => ({ pfad: f.pfad, size: f.size, modified: f.modified })) } };
    });
    const text = JSON.stringify(report.map((r) => r.entry));
    if (text !== lastReport || now() - lastReportAt > 30 * 60000) {
      await api("PUT", "/api/projekte", { json: { projekte: report.map((r) => r.entry) } });
      if (text !== lastReport) log(`Projekt-Ordner gemeldet (${why}): ${report.map((r) => r.entry.ordner).join(", ") || "keine"}`);
      lastReport = text;
      lastReportAt = now();
    }
    // 3. Spiegel der Textdateien
    const keep = new Set();
    for (const { p, files } of report) {
      const k = p.folder.trim().toLocaleLowerCase("de");
      keep.add(k);
      const had = mirrored.get(k);
      const set = [], seen = new Map();
      let total = 0;
      for (const f of files) {
        if (f.size > MAX_FILE_BYTES || total + f.size > MAX_MIRROR_BYTES) continue;
        total += f.size;
        const sig = `${f.size}:${f.modified}`;
        seen.set(f.pfad, sig);
        if (had && had.get(f.pfad) === sig) continue;
        let content;
        try { content = fs.readFileSync(path.join(p.dir, f.pfad), "utf8"); } catch { seen.delete(f.pfad); continue; }
        set.push({ pfad: f.pfad, text: content, modified: f.modified });
      }
      const remove = had ? [...had.keys()].filter((x) => !seen.has(x)) : [];
      if (!had || set.length || remove.length) {
        // In Stücken (eine Anfrage höchstens ~1 MB)
        let first = !had, batch = [], size = 0;
        const send = async (last) => {
          await api("PUT", `/api/projekte/${encodeURIComponent(p.folder)}/dateien`,
            { json: { alle: first, set: batch, remove: last ? remove : [] }, timeout: 120000 });
          first = false;
          batch = [];
          size = 0;
        };
        for (const f of set) {
          if (size + f.text.length > 1000000 && batch.length) await send(false);
          batch.push(f);
          size += f.text.length;
        }
        await send(true);
        mirrored.set(k, seen);
        if (had) log(`Projekt ${p.name}: Spiegel ${set.length} neu, ${remove.length} weg`);
      }
    }
    for (const k of [...mirrored.keys()]) if (!keep.has(k)) mirrored.delete(k);
  }

  async function runOp(op, list) {
    const p = list.find((x) => x.folder.trim().toLocaleLowerCase("de") === op.k);
    const done = (ok, meldung) => api("POST", `/api/projekte/ops/${encodeURIComponent(op.id)}`, { json: { ok, meldung } });
    if (op.kind === "anlegen") {
      if (!createProject) return done(false, "Dieser Helfer kann keine iCloud-Projekte anlegen");
      const r = createProject(op.ordner);
      if (r.ok) log(`Projekt ${op.ordner}: ${r.neu ? "angelegt" : "gab es schon"} (aus der App)`);
      return done(r.ok, r.ok ? (r.neu ? "angelegt" : "gab es schon") : r.error);
    }
    if (op.kind === "loeschen") {
      // Am Mac schon weg (etwa von Hand beiseitegelegt): erledigt, die App hat nichts weiter zu erwarten
      if (!p) return done(true, "gab es am Mac schon nicht mehr");
      if (!removeProject) return done(false, "Dieser Helfer kann keine Projekte löschen");
      const r = await removeProject(p, { when: Math.round((Number(op.created) || now() / 1000) * 1000) });
      if (r.later) return; // läuft gerade ein Setzlauf oder Auftrag, oder der Server war weg: beim nächsten Durchgang
      const n = `${r.dokumente} Dokument${r.dokumente === 1 ? "" : "e"}`;
      if (r.ok) log(`Projekt ${p.name}: gelöscht (aus der App), ${n} gesichert, beiseite: ${r.wohin}`);
      return done(r.ok, r.ok ? `beiseitegelegt: ${r.wohin}${r.icloud ? ` (iCloud: ${r.icloud})` : ""}; ${n} ` +
        `gesichert, ${r.geloescht} im Notizbuch gelöscht` : r.error);
    }
    if (!p) return done(false, "Diesen Projekt-Ordner gibt es am Mac nicht (mehr)");
    // Schon ausgeführt, nur die Meldung kam nicht an: noch einmal melden
    if (applied.has(op.id)) {
      const a = applied.get(op.id);
      await done(a.ok, a.meldung);
      applied.delete(op.id);
      return;
    }
    if (op.kind === "anhaengen") return append(p, op, done);
    if (op.kind === "notiz") {
      if (!writeNote) return done(false, "Dieser Helfer schreibt keine Notizen ins Notizbuch (Tinte aus)");
      let r;
      try {
        r = await writeNote(op);
        noteTries.delete(op.id);
      } catch (e) {
        // Server oder Netz weg: beim nächsten Durchgang noch einmal (dieselben Striche an dieselbe Stelle), höchstens
        // fünfmal; anderes (etwa ein Fehler beim Setzen) gleich als Fehler, sonst hielte der Auftrag alle späteren auf
        const net = e.status >= 500 || (!e.status && (/^fetch failed/.test(e.message || "") || ["TimeoutError", "AbortError"].includes(e.name)));
        const n = (noteTries.get(op.id) || 0) + 1;
        if (net && n < 5) {
          noteTries.set(op.id, n);
          throw e;
        }
        noteTries.delete(op.id);
        r = { ok: false, meldung: `Nicht geschrieben (${e.status ? `Server ${e.status}${e.body?.error ? `: ${e.body.error}` : ""}` : `am Mac: ${e.message || e}`})` };
      }
      log(`Projekt ${p.name}: Notiz für „${op.titel}“: ${r.meldung}`);
      return report(op, done, r.ok, r.meldung);
    }
    if (op.kind === "tex") {
      if (!newTex) return done(false, "Dieser Helfer kann keine .tex anlegen");
      const r = newTex(p, op.name, typeof op.konto === "string" ? op.konto : null);
      if (!r.ok) return done(false, r.error);
      const hash = await commit(p, `Neues Dokument aus dem Notizbuch: ${r.file}`).catch(() => null);
      return done(true, `${r.file} angelegt${hash ? `, git ${hash}` : ""}`);
    }
    const rel = safePath(op.pfad);
    if (!rel || typeof op.inhalt !== "string") return done(false, "Pfad oder Inhalt ungültig");
    const target = path.join(p.dir, rel);
    // Kein Ausbruch über einen symbolischen Link im Projekt
    const parent = path.dirname(target);
    try {
      fs.mkdirSync(parent, { recursive: true });
      const real = fs.realpathSync(parent);
      if (real !== p.dir && !real.startsWith(p.dir + path.sep)) return done(false, "Pfad zeigt aus dem Projekt hinaus");
      if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) return done(false, "Ziel ist ein symbolischer Link");
      // Was andere vorher geändert haben, als eigener Stand
      await commit(p, "Stand vor einer Lieferung über den Connector").catch(() => null);
      const tmp = `${target}.notizbuch-${process.pid}.tmp`;
      fs.writeFileSync(tmp, op.inhalt);
      fs.renameSync(tmp, target);
      const hash = await commit(p, `Über den Connector: ${op.nachricht || rel}`).catch(() => null);
      log(`Projekt ${p.name}: ${rel} geschrieben (${op.inhalt.length} Zeichen${hash ? `, git ${hash}` : ""})`);
      return done(true, hash ? `geschrieben, git ${hash}` : "geschrieben");
    } catch (e) {
      log(`Projekt ${p.name}: ${rel} nicht geschrieben:`, e.message);
      return done(false, `Am Mac nicht geschrieben: ${e.code || e.message}`);
    }
  }

  /// Ausgeführt: melden. Kommt die Meldung nicht an (Netz weg), merkt applied sie sich für den nächsten Durchgang
  async function report(op, done, ok, meldung) {
    applied.set(op.id, { ok, meldung });
    await done(ok, meldung);
    applied.delete(op.id);
  }

  /// Text vom Connector unten an eine Datei („anhaengen“): an den Stand, den sie am Mac gerade hat (appendText). Ohne
  /// neu nur an eine Datei, die es gibt; nie über einen symbolischen Link hinaus. Mit git wie eine Lieferung: der Stand
  /// davor und das Angehängte je als Commit
  async function append(p, op, done) {
    const rel = safePath(op.pfad);
    if (!rel || typeof op.inhalt !== "string" || !op.inhalt.trim()) return done(false, "Pfad oder Text ungültig");
    const target = path.join(p.dir, rel);
    let meldung;
    try {
      meldung = await appendFile(p, op, rel, target);
    } catch (e) {
      log(`Projekt ${p.name}: an ${rel} nicht angehängt:`, e.message);
      return done(false, `Am Mac nicht angehängt: ${e.code || e.message}`);
    }
    if (meldung.fehler) return done(false, meldung.fehler);
    return report(op, done, true, meldung.ok);
  }

  /// Der Teil von append, der die Datei anfasst: {ok: Meldung} oder {fehler}; wirft bei Fehlern der Platte
  async function appendFile(p, op, rel, target) {
    let st = null;
    try { st = fs.lstatSync(target); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (!st && op.neu !== true) return { fehler: `${rel} gibt es im Mac-Ordner nicht (mehr); mit neu: true legt der Mac sie an` };
    if (st?.isSymbolicLink()) return { fehler: "Ziel ist ein symbolischer Link" };
    if (st && !st.isFile()) return { fehler: "Ziel ist keine Datei" };
    const parent = path.dirname(target);
    fs.mkdirSync(parent, { recursive: true });
    const real = fs.realpathSync(parent);
    if (real !== p.dir && !real.startsWith(p.dir + path.sep)) return { fehler: "Pfad zeigt aus dem Projekt hinaus" };
    await commit(p, "Stand vor einer Lieferung über den Connector").catch(() => null);
    // Das letzte Byte: endet die Datei ohne Zeilenende, beginnt das Neue trotzdem auf einer eigenen Zeile
    let lastByte = null;
    if (st && st.size > 0) {
      const fd = fs.openSync(target, "r");
      try {
        const b = Buffer.alloc(1);
        if (fs.readSync(fd, b, 0, 1, fs.fstatSync(fd).size - 1) === 1) lastByte = b[0];
      } finally {
        fs.closeSync(fd);
      }
    }
    // Anhängen (O_APPEND): kommt ans Ende, auch wenn gerade jemand anderes an die Datei schreibt
    fs.appendFileSync(target, appendText(op.inhalt, lastByte));
    const size = fs.statSync(target).size;
    const hash = await commit(p, `Über den Connector: ${op.nachricht || `${rel} ergänzt`}`).catch(() => null);
    log(`Projekt ${p.name}: an ${rel} angehängt (${op.inhalt.length} Zeichen${hash ? `, git ${hash}` : ""})`);
    const big = size > 0.75 * MAX_FILE_BYTES
      ? `; die Datei hat jetzt ${Math.round(size / 1000)} KB, ab ${MAX_FILE_BYTES / 1000} KB kann der Connector sie nicht mehr lesen`
      : "";
    return { ok: `${op.inhalt.length} Zeichen${st ? "" : ", Datei neu angelegt"}${hash ? `, git ${hash}` : ""}${big}` };
  }

  function wake(why) {
    if (running) {
      again = true;
      return;
    }
    running = true;
    (async () => {
      do {
        again = false;
        try {
          await step(why);
        } catch (e) {
          log("Projekt-Ordner:", e.message || e);
        }
      } while (again);
      running = false;
    })();
  }

  return { wake, step };
}

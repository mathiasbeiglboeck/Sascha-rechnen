// Projekt-Ordner (Mathias' Wunsch, 2.12.): Ein Ordner im Notizbuch gehört zu einem Ordner am Mac (dort eine
// notizbuch.json) und hat einen einzigen fortlaufenden Claude. Der Helfer am Mac meldet hier, welche Projekt-Ordner es gibt,
// welche Dokumente er aus LaTeX setzt und welche Textdateien im Mac-Ordner liegen (samt Inhalt, damit ein claude.ai-Projekt
// über den Connector auf dem neuesten Stand weiterarbeiten kann). Die App färbt diese Ordner ein (Bibliothek: projekte).
//
// Von außen (Connector) kommen zwei Arten von Lieferungen:
// - ablegen: Markdown oder PDF landet im Notizbuch-Ordner des Projekts statt in „temp“. Gibt es dort schon ein Dokument
//   mit diesem Namen, ist es eine neue Fassung: Sie liegt unter neu/<id>, bis ein Gerät mit der neuen App sie übernimmt
//   (Markdown setzt es auf Seiten, zählt die Seiten und legt das PDF über PUT /api/neu/<id> ab). Erst dann tauscht der
//   Server das PDF aus, mit neuer pdfVersion: Alle Geräte holen es wie jedes neue PDF, die Notizen bleiben, wo sie sind.
// - datei: eine Textdatei (.tex, .md, …) für den Mac-Ordner. Der Helfer erfährt es über seinen WebSocket
//   ({type: "projekt"}), schreibt sie (git-Commit) und meldet den Auftrag als erledigt; eine .tex setzt er danach neu.
//
// Dazu (Mathias' Wunsch 7.12.: „sollten das nicht alle selber wissen?“): entfernen löscht ein Dokument aus dem
// Notizbuch-Ordner eines Projekts, aber nur, wenn nichts darauf steht (keine Striche, keine Sprechblasen) und der Mac es
// nicht aus LaTeX setzt (das käme beim nächsten Setzen wieder). Und der Helfer meldet je .tex, wann sie zuletzt gesetzt
// wurde und woran das Setzen gerade scheitert (latex: gesetzt, fehler), dazu, welche .tex der Ordner überhaupt setzt.
//
// Aus der App (Mathias' Wunsch 5.12., iCloud-Projekte) zwei weitere Aufträge an den Helfer:
// - anlegen: ein neuer Ordner im Notizbuch bekommt einen Ordner in iCloud Drive („Claude icloud/Notizbuch/<Name>“) und
//   einen eigenen Claude (POST /api/projekte/<Ordner>/anlegen). Bis der Helfer das Projekt meldet, gibt es es hier nicht.
// - tex: eine neue LaTeX-Datei aus der Vorlage in einem iCloud-Projekt (POST /api/projekte/<Ordner>/tex {name}); der
//   Helfer setzt sie danach wie jede andere und sie erscheint im Ordner.
// - fotos (Walters Wunsch 15.12.): ein neues LaTeX-Dokument aus Fotos von Papierzetteln (POST /api/projekte/<Ordner>/fotos,
//   multipart mit meta {name} und den Fotos). Das ist eine Frage an den Claude des Projekts (createNeuAusFotos in
//   index.js): Der Helfer legt die .tex aus der Vorlage an, und Claude schreibt sie aus den Fotos.
// - loeschen (Mathias' Wunsch 10.12.: Ordner löschen, auch Projekt-Ordner, „Dateien beiseitelegen“): Der Helfer sichert
//   die Dokumente des Ordners (Striche, PDFs) in den Mac-Ordner, legt den Mac-Ordner (und den Ordner in iCloud) beiseite,
//   löscht dann die Dokumente im Notizbuch und meldet das Projekt nicht mehr (POST /api/projekte/<Ordner>/loeschen). Bis
//   dahin trägt das Projekt in der Bibliothek `loeschen: true`: Die Apps zeigen den Ordner nicht mehr.

import { clipTitle, markdownText, markdownTitle } from "./index.js";

const MAX_PROJECTS = 50;
const MAX_LIST_CHARS = 200000;
export const MAX_FILE_CHARS = 400000;
const MAX_MIRROR_CHARS = 3000000;
const MAX_OPEN_OPS = 100;
const MAX_PDF_BYTES = 30 * 1024 * 1024;
// Was in einen Mac-Ordner geschrieben werden darf (der Helfer prüft es noch einmal). .py seit 10.12.: Python-Dateien in
// LaTeX-Ordnern sind Dokumente (ein Helfer von davor nimmt Lieferungen davon nur nicht an)
export const WRITE_EXT = [".tex", ".bib", ".md", ".txt", ".sty", ".cls", ".bst", ".csv", ".py"];

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);
const key = (s) => String(s || "").trim().toLocaleLowerCase("de").normalize("NFC");

/// Ein relativer Pfad im Mac-Ordner, den Lieferungen schreiben dürfen: keine Ausbrüche, nichts Verstecktes, nicht
/// notizbuch.json, nur Textdateien mit bekannter Endung. Ergebnis: der bereinigte Pfad oder null
export function safePath(p) {
  if (typeof p !== "string") return null;
  const parts = p.replace(/\\/g, "/").split("/").filter((x) => x && x !== ".");
  if (!parts.length || parts.length > 6) return null;
  if (parts.some((x) => x === ".." || x.startsWith(".") || x.length > 120 || /[\u0000-\u001f]/.test(x))) return null;
  const clean = parts.join("/");
  if (clean.toLowerCase() === "notizbuch.json") return null;
  const dot = clean.lastIndexOf(".");
  if (dot < 0 || !WRITE_EXT.includes(clean.slice(dot).toLowerCase())) return null;
  return clean;
}

export function setupProjekte(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS projekte (k TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS projekt_dateien (k TEXT NOT NULL, pfad TEXT NOT NULL, text TEXT NOT NULL,
                                                modified REAL NOT NULL, PRIMARY KEY (k, pfad));
    CREATE TABLE IF NOT EXISTS projekt_ops (id TEXT PRIMARY KEY, k TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
                                            created REAL NOT NULL, status TEXT, meldung TEXT);
  `);
}

/// Methoden für Store (index.js mischt sie ein); `this` ist das Durable Object
export const projekteMethods = {
  projectList() {
    return this.sql.exec("SELECT k, data, updated FROM projekte ORDER BY k").toArray()
      .map((r) => ({ ...JSON.parse(r.data), k: r.k, updated: r.updated }));
  },

  /// Ein Projekt nach Notizbuch-Ordner oder Name des Mac-Ordners (Groß-/Kleinschreibung egal)
  findProject(name) {
    const k = key(name);
    if (!k) return null;
    const all = this.projectList();
    return all.find((p) => p.k === k) || all.find((p) => key(p.name) === k) || null;
  },

  /// Für die Bibliothek der App: nur, welche Ordner Projekte sind (icloud: ein iCloud-Projekt, neue .tex möglich;
  /// loeschen: in einer App gelöscht, der Helfer hat es noch nicht erledigt, siehe requestRemoveProject)
  projectFolders() {
    const { removing, failed } = this.removingProjects();
    return this.projectList().map((p) => ({ ordner: p.ordner, name: p.name, ...(p.icloud ? { icloud: true } : {}),
      ...(removing.has(p.k) ? { loeschen: true } : failed.has(p.k) ? { loeschenFehler: failed.get(p.k) } : {}) }));
  },

  /// Projekte mit einem offenen Auftrag „loeschen“ (removing: Schlüssel), und warum der letzte Auftrag des letzten Tages
  /// scheiterte (failed: Schlüssel → Meldung des Helfers; die App sagt es, wenn der Ordner wieder erscheint)
  removingProjects() {
    const removing = new Set(), failed = new Map();
    const rows = this.sql.exec("SELECT k, status, meldung FROM projekt_ops WHERE kind = 'loeschen' AND created > ? ORDER BY created",
      Date.now() / 1000 - 86400).toArray();
    for (const r of rows) {
      if (r.status === null) removing.add(r.k);
      if (r.status === "fehler") failed.set(r.k, r.meldung || "Fehler am Mac");
      else failed.delete(r.k);
    }
    // Ältere offene Aufträge auch (schlief der Mac länger)
    for (const r of this.sql.exec("SELECT k FROM projekt_ops WHERE kind = 'loeschen' AND status IS NULL").toArray()) removing.add(r.k);
    return { removing, failed };
  },

  /// Der Helfer meldet alle Projekt-Ordner: { projekte: [{ ordner, name, latex: [{doc, datei, gesetzt, fehler}],
  /// setzt, dateien: [{pfad, size, modified}] }] }. latex: je Haupt-.tex das Dokument (fehlt, solange sie sich noch nie
  /// setzen ließ), wann sie zuletzt gesetzt wurde und der Fehler, an dem das Setzen gerade scheitert; setzt: welche .tex
  /// der Ordner setzt ("alle", "keine" oder die Liste aus notizbuch.json "dateien"; ältere Helfer melden es nicht).
  /// Was fehlt, ist kein Projekt mehr (samt seinem Spiegel und offenen Aufträgen)
  putProjects(body) {
    const list = Array.isArray(body?.projekte) ? body.projekte.slice(0, MAX_PROJECTS) : null;
    if (!list) return fail("projekte fehlt", "body", 400);
    const now = Date.now() / 1000;
    const seen = new Set();
    this.ctx.storage.transactionSync(() => {
      for (const p of list) {
        const k = key(p?.ordner);
        if (!k || k.length > 80 || seen.has(k) || k === "temp") continue;
        seen.add(k);
        const data = {
          ordner: String(p.ordner).trim().slice(0, 80),
          name: String(p.name || p.ordner).slice(0, 120),
          ...(p.icloud === true ? { icloud: true } : {}),
          latex: (Array.isArray(p.latex) ? p.latex : []).slice(0, 50)
            .filter((x) => typeof x?.doc === "string" || (typeof x?.datei === "string" && typeof x?.fehler === "string"))
            .map((x) => ({
              ...(typeof x.doc === "string" ? { doc: x.doc.toUpperCase().slice(0, 64) } : {}),
              datei: String(x.datei || "").slice(0, 200),
              ...(typeof x.gesetzt === "string" && x.gesetzt ? { gesetzt: x.gesetzt.slice(0, 40) } : {}),
              ...(typeof x.fehler === "string" && x.fehler.trim() ? { fehler: x.fehler.trim().slice(0, 600) } : {}),
            })),
          ...(p.setzt === "alle" || p.setzt === "keine" ? { setzt: p.setzt }
            : Array.isArray(p.setzt) ? { setzt: p.setzt.filter((f) => typeof f === "string").slice(0, 50).map((f) => f.slice(0, 200)) } : {}),
          dateien: (Array.isArray(p.dateien) ? p.dateien : []).slice(0, 2000)
            .filter((x) => typeof x?.pfad === "string").map((x) => ({ pfad: x.pfad.slice(0, 300), size: Number(x.size) || 0, modified: Number(x.modified) || 0 })),
        };
        let text = JSON.stringify(data);
        if (text.length > MAX_LIST_CHARS) {
          data.dateien = data.dateien.slice(0, 200);
          data.gekuerzt = true;
          text = JSON.stringify(data);
        }
        this.sql.exec("INSERT INTO projekte (k, data, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET data = excluded.data, updated = excluded.updated",
          k, text, now);
      }
      for (const r of this.sql.exec("SELECT k FROM projekte").toArray()) {
        if (seen.has(r.k)) continue;
        this.sql.exec("DELETE FROM projekte WHERE k = ?", r.k);
        this.sql.exec("DELETE FROM projekt_dateien WHERE k = ?", r.k);
        // Ein Auftrag „anlegen“ gilt einem Projekt, das es noch nicht gibt: bleibt
        this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND kind != 'anlegen'", r.k);
      }
    });
    return json({ ok: true, projekte: seen.size });
  },

  /// Spiegel der Textdateien eines Projekts: { set: [{pfad, text, modified}], remove: [pfad], alle: bool }. alle = der
  /// Helfer schickt den ganzen Stand, alles andere fällt weg
  putProjectFiles(name, body) {
    const p = this.findProject(name);
    if (!p) return fail("Dieses Projekt gibt es nicht", "unknown", 404);
    const set = Array.isArray(body?.set) ? body.set : [];
    const remove = Array.isArray(body?.remove) ? body.remove : [];
    this.ctx.storage.transactionSync(() => {
      if (body?.alle === true) this.sql.exec("DELETE FROM projekt_dateien WHERE k = ?", p.k);
      for (const f of remove) if (typeof f === "string") this.sql.exec("DELETE FROM projekt_dateien WHERE k = ? AND pfad = ?", p.k, f);
      for (const f of set) {
        if (typeof f?.pfad !== "string" || typeof f.text !== "string" || f.text.length > MAX_FILE_CHARS) continue;
        this.sql.exec("INSERT INTO projekt_dateien (k, pfad, text, modified) VALUES (?, ?, ?, ?) ON CONFLICT(k, pfad) DO UPDATE SET text = excluded.text, modified = excluded.modified",
          p.k, f.pfad.slice(0, 300), f.text, Number(f.modified) || Date.now() / 1000);
      }
      const total = this.sql.exec("SELECT COALESCE(SUM(LENGTH(text)), 0) AS n FROM projekt_dateien WHERE k = ?", p.k).one().n;
      if (total > MAX_MIRROR_CHARS) throw new Error(`Zu viel Text im Spiegel (höchstens ${MAX_MIRROR_CHARS / 1e6} Mio. Zeichen)`);
    });
    return json({ ok: true });
  },

  /// Eine Datei aus dem Spiegel (Connector); ohne pfad die Liste
  projectFile(name, pfad) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    if (!pfad) {
      const rows = this.sql.exec("SELECT pfad, LENGTH(text) AS n, modified FROM projekt_dateien WHERE k = ? ORDER BY pfad", p.k).toArray();
      return json({ ordner: p.ordner, dateien: rows.map((r) => ({ pfad: r.pfad, zeichen: r.n, modified: r.modified })) });
    }
    const row = this.sql.exec("SELECT text, modified FROM projekt_dateien WHERE k = ? AND pfad = ?", p.k, pfad).toArray()[0];
    if (!row) return fail("Diese Datei liegt nicht im Spiegel des Projekts (nur Textdateien bis 400 000 Zeichen)", "file", 404);
    return json({ ordner: p.ordner, pfad, text: row.text, modified: row.modified });
  },

  unknownProject() {
    const known = this.projectList().map((p) => p.ordner);
    return `Dieses Projekt gibt es nicht. Projekt-Ordner: ${known.join(", ") || "noch keine (meldet der Mac)"}`;
  },

  projectOps(k = null) {
    const rows = k ? this.sql.exec("SELECT * FROM projekt_ops WHERE k = ? ORDER BY created", k).toArray()
      : this.sql.exec("SELECT * FROM projekt_ops ORDER BY created").toArray();
    return rows.map((r) => ({ id: r.id, k: r.k, kind: r.kind, ...JSON.parse(r.data), created: r.created, status: r.status || "offen",
      meldung: r.meldung || null }));
  },

  /// Eine Datei für den Mac-Ordner: { pfad, inhalt, nachricht }
  addProjectOp(name, body, src) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    const pfad = safePath(body?.pfad);
    if (!pfad) return fail(`pfad ungültig: relativ im Projekt, ohne .. und versteckte Ordner, Endung ${WRITE_EXT.join(" ")}, nie notizbuch.json`, "pfad", 400);
    if (typeof body.inhalt !== "string") return fail("inhalt fehlt", "inhalt", 400);
    if (body.inhalt.length > MAX_FILE_CHARS) return fail("Datei zu groß (höchstens 400 000 Zeichen)", "size", 413);
    // Ältere, fertige Meldungen aufräumen (eine Woche)
    this.sql.exec("DELETE FROM projekt_ops WHERE status IS NOT NULL AND created < ?", Date.now() / 1000 - 7 * 86400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM projekt_ops WHERE status IS NULL").one().n;
    if (open >= MAX_OPEN_OPS) return fail("Zu viele offene Aufträge (schläft der Mac?)", "full", 429);
    // Ein noch offener Auftrag für dieselbe Datei gilt nicht mehr: nur der letzte zählt
    this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND status IS NULL AND json_extract(data, '$.pfad') = ?", p.k, pfad);
    const id = crypto.randomUUID();
    const nachricht = typeof body.nachricht === "string" ? body.nachricht.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, 'datei', ?, ?)",
      id, p.k, JSON.stringify({ pfad, inhalt: body.inhalt, nachricht, src: src || null }), Date.now() / 1000);
    this.broadcast(null, { type: "projekt" }, "helper");
    return json({ ok: true, id, ordner: p.ordner, pfad });
  },

  /// Aus der App: ein neuer Ordner wird ein iCloud-Projekt (der Helfer legt die Ordner an und meldet das Projekt)
  requestProject(name) {
    const ordner = String(name || "").normalize("NFC").replace(/\s+/g, " ").trim();
    const k = key(ordner);
    if (!k || k.length > 80 || k === "temp" || /[\u0000-\u001f]/.test(k)) return fail("Name ungültig", "name", 400);
    const known = this.findProject(ordner);
    if (known && known.icloud) return json({ ok: true, ordner: known.ordner, schon: true });
    this.sql.exec("DELETE FROM projekt_ops WHERE status IS NOT NULL AND created < ?", Date.now() / 1000 - 7 * 86400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM projekt_ops WHERE status IS NULL").one().n;
    if (open >= MAX_OPEN_OPS) return fail("Zu viele offene Aufträge (schläft der Mac?)", "full", 429);
    this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND kind = 'anlegen' AND status IS NULL", k);
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, 'anlegen', ?, ?)",
      id, k, JSON.stringify({ ordner }), Date.now() / 1000);
    this.broadcast(null, { type: "projekt" }, "helper");
    return json({ ok: true, id, ordner });
  },

  /// Aus der App: eine neue LaTeX-Datei aus der Vorlage in einem iCloud-Projekt ({name}, ohne Endung). konto: wer sie
  /// anlegt (der Helfer nimmt dessen Namen als Autor, etwa Walter in einem mit ihm geteilten Ordner)
  requestTex(name, body, konto = null) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    const title = typeof body?.name === "string" ? body.name.normalize("NFC").replace(/\s+/g, " ").trim() : "";
    if (!title || title.length > 80 || /[\u0000-\u001f]/.test(title)) return fail("name fehlt oder ungültig", "name", 400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM projekt_ops WHERE status IS NULL").one().n;
    if (open >= MAX_OPEN_OPS) return fail("Zu viele offene Aufträge (schläft der Mac?)", "full", 429);
    this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND kind = 'tex' AND status IS NULL AND json_extract(data, '$.name') = ?", p.k, title);
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, 'tex', ?, ?)",
      id, p.k, JSON.stringify({ name: title, ...(konto ? { konto } : {}) }), Date.now() / 1000);
    this.broadcast(null, { type: "projekt" }, "helper");
    return json({ ok: true, id, ordner: p.ordner, name: title });
  },

  /// Aus der App: ein neues LaTeX-Dokument aus Fotos von Papierzetteln (Walters Wunsch 15.12.; multipart, siehe
  /// createNeuAusFotos). who: wer fragt (Konto), der Helfer zählt die Nutzung bei ihm
  async requestFotos(name, request, who = null) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    return await this.createNeuAusFotos(p.ordner, request, who);
  },

  /// Aus der App: einen Projekt-Ordner löschen (Wunsch 10.12., „Dateien beiseitelegen“). Den Rest macht der Helfer am Mac
  /// (Dokumente sichern, Ordner beiseitelegen, Dokumente löschen); bis dahin zeigen die Apps den Ordner nicht mehr
  /// (projectFolders: loeschen). Nur der Notizbuch-Ordner selbst zählt, nicht der Name des Mac-Ordners (findProject fände
  /// sonst ein anderes Projekt, dessen Mac-Ordner so heißt). who: wer fragt (die App eines Kontos über projekteAs mit dem
  /// echten Namen); löschen darf nur, wem der Ordner gehört, auch das Hauptkonto keine Ordner anderer Konten
  requestRemoveProject(name, who = null) {
    const k = key(name);
    const p = k ? this.projectList().find((x) => x.k === k) : null;
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    if (who && !who.alle && typeof this.ordnerKonto === "function" && this.ordnerKonto(p.ordner) !== who.id) {
      return fail("Löschen kann nur, wem der Ordner gehört", "owner", 403);
    }
    this.sql.exec("DELETE FROM projekt_ops WHERE status IS NOT NULL AND created < ?", Date.now() / 1000 - 7 * 86400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM projekt_ops WHERE status IS NULL").one().n;
    if (open >= MAX_OPEN_OPS) return fail("Zu viele offene Aufträge (schläft der Mac?)", "full", 429);
    // Noch einmal (etwa nach einem Fehler beim ersten Mal): nur der letzte Auftrag zählt
    this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND kind = 'loeschen' AND status IS NULL", p.k);
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, 'loeschen', ?, ?)",
      id, p.k, JSON.stringify({ ordner: p.ordner, ...(who?.id ? { konto: who.id } : {}) }), Date.now() / 1000);
    this.broadcast(null, { type: "projekt" }, "helper");
    return json({ ok: true, id, ordner: p.ordner });
  },

  /// Der Helfer hat einen Auftrag ausgeführt ({ok: true}) oder nicht ({ok: false, meldung})
  finishProjectOp(id, body) {
    const row = this.sql.exec("SELECT id, k, kind FROM projekt_ops WHERE id = ?", id).toArray()[0];
    if (!row) return json({ ok: true, gone: true });
    const status = body?.ok === false ? "fehler" : "erledigt";
    const meldung = typeof body?.meldung === "string" ? body.meldung.slice(0, 500) : null;
    this.ctx.storage.transactionSync(() => {
      // Den Inhalt braucht danach niemand mehr
      this.sql.exec("UPDATE projekt_ops SET status = ?, meldung = ?, data = json_remove(data, '$.inhalt') WHERE id = ?",
        status, meldung, id);
      // Gelöscht: Das Projekt gibt es gleich nicht mehr (sonst zeigten die Apps es bis zur nächsten Meldung des Helfers
      // wieder, nun ohne loeschen)
      if (row.kind === "loeschen" && status === "erledigt") {
        this.sql.exec("DELETE FROM projekte WHERE k = ?", row.k);
        this.sql.exec("DELETE FROM projekt_dateien WHERE k = ?", row.k);
      }
    });
    return json({ ok: true });
  },

  /// Markdown oder PDF in den Notizbuch-Ordner des Projekts: neu, oder neue Fassung eines Dokuments gleichen Namens
  ablegen(name, bytes, { title, md }) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    const isPDF = String.fromCharCode(...new Uint8Array(bytes.slice(0, 5))) === "%PDF-";
    if (!isPDF && !md) return fail("Das ist kein PDF (Markdown mit type=md)", "type", 400);
    if (isPDF && bytes.byteLength > MAX_PDF_BYTES) return fail("PDF zu groß (höchstens 30 MB)", "size", 413);
    let text = null;
    if (!isPDF) text = markdownText(bytes);
    const docTitle = clipTitle(String(title || (text && markdownTitle(text)) || "").trim());
    if (!docTitle) return fail("title fehlt", "title", 400);
    const folder = key(p.ordner), want = key(docTitle);
    const same = this.sql.exec("SELECT id, meta FROM docs").toArray().map((r) => JSON.parse(r.meta))
      .filter((m) => !m.deleted && m.kind === "pdf" && key(m.folder) === folder && key(m.title) === want)
      .sort((a, b) => (Number(b.modified) || 0) - (Number(a.modified) || 0))[0];
    if (same) {
      if (p.latex.some((x) => x.doc === String(same.id).toUpperCase())) {
        return fail(`„${same.title}“ setzt der Mac aus LaTeX (${p.latex.find((x) => x.doc === String(same.id).toUpperCase()).datei}). ` +
          "Neue Fassung: die Quelle mit notizbuch_projekt_datei_schreiben ändern, der Mac setzt sie neu.", "latex", 409);
      }
      const utf8 = isPDF ? null : new TextEncoder().encode(text);
      this.putBlob(`neu/${same.id}`, isPDF ? bytes : utf8.buffer.slice(utf8.byteOffset, utf8.byteOffset + utf8.byteLength),
        isPDF ? "application/pdf" : "text/markdown; charset=utf-8");
      // Die Geräte erfahren es beim nächsten Abgleich der Bibliothek (pendingVersions)
      return json({ ok: true, id: same.id, title: same.title, ordner: p.ordner, fassung: "neu" });
    }
    const r = this.inboxCreate(bytes, { isPDF, text, title: docTitle, folder: p.ordner });
    return json({ ok: true, ...r, ordner: p.ordner, fassung: "erste" });
  },

  /// Ein Dokument aus dem Notizbuch-Ordner eines Projekts löschen (Connector, Mathias' Wunsch 7.12.), nur wenn nichts
  /// darauf steht: keine lebenden Striche (seine Notizen, auch getippter Text und Claudes Tinte sind Striche), keine
  /// Sprechblasen. Ein Dokument, das der Mac aus LaTeX setzt, käme beim nächsten Setzen wieder: abgelehnt. Gelöscht wird
  /// wie in der App, mit einem Grabstein (putMeta räumt Striche, PDF und Markdown weg; die Geräte beim nächsten Abgleich,
  /// außer wo es gerade offen ist oder seitdem beschrieben wurde: dort bleibt es und kommt zurück)
  removeProjectDoc(name, body) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    const asked = String(body?.titel ?? body?.title ?? "").trim();
    const want = key(asked);
    if (!want) return fail("titel fehlt", "title", 400);
    const folder = key(p.ordner);
    const rows = this.sql.exec("SELECT meta, modified FROM docs").toArray()
      .map((r) => ({ meta: JSON.parse(r.meta), modified: Number(r.modified) || 0 }))
      .filter(({ meta: m }) => !m.deleted && key(m.folder) === folder && key(m.title) === want);
    if (!rows.length) {
      return fail(`Im Ordner „${p.ordner}“ gibt es kein Dokument „${asked.slice(0, 120)}“ (die Titel zeigt notizbuch_projekte).`,
        "missing", 404);
    }
    if (rows.length > 1) {
      return fail(`Im Ordner „${p.ordner}“ heißen ${rows.length} Dokumente „${rows[0].meta.title}“: Welches weg soll, entscheidet ` +
        "Mathias in der App.", "ambiguous", 409);
    }
    const { meta, modified } = rows[0];
    const id = String(meta.id);
    const tex = p.latex.find((x) => x.doc === id.toUpperCase());
    if (tex) {
      // Ein Code-Ordner (datei mit / am Ende, etwa code/plotting/): alle .py darin in einem Dokument
      const gone = tex.datei.endsWith("/") ? `im Mac-Ordner ${tex.datei} keine .py mehr liegt`
        : `${tex.datei} nicht mehr direkt im Mac-Ordner liegt`;
      return fail(`„${meta.title}“ setzt der Mac aus ${tex.datei}: Gelöscht käme es beim nächsten Setzen wieder. Es geht erst ` +
        `weg, wenn ${gone} (verschieben oder löschen können das nur Mathias und der ` +
        "Claude am Mac); danach lässt es sich hiermit entfernen.", "latex", 409);
    }
    const strokes = this.sql.exec("SELECT COUNT(*) AS n FROM strokes WHERE doc = ? AND alive = 1", id).one().n;
    if (strokes) {
      return fail(`Auf „${meta.title}“ steht etwas (${strokes} Striche, also Notizen): Löschen kann es nur Mathias in der App.`,
        "notes", 409);
    }
    const asks = this.sql.exec("SELECT COUNT(*) AS n FROM asks WHERE doc = ?", id).one().n;
    if (asks) {
      return fail(`An „${meta.title}“ hängen ${asks} Sprechblasen (Fragen an Claude): Löschen kann es nur Mathias in der App.`,
        "asks", 409);
    }
    this.deleteBlob(`neu/${id}`);
    this.putMeta(id, { ...meta, deleted: true, modified: Math.max(Date.now() / 1000, modified + 0.01) });
    return json({ ok: true, id, title: meta.title, ordner: p.ordner });
  },

  /// Wartende neue Fassungen für die Bibliothek: id → {v, type}. Liest nur die Zeilen mit neu/… (Index über key)
  pendingVersions() {
    const out = new Map();
    for (const r of this.sql.exec("SELECT key, type, created FROM blobmeta WHERE key >= 'neu/' AND key < 'neu0'").toArray()) {
      out.set(r.key.slice(4), { v: Math.round(r.created * 1000), type: String(r.type).startsWith("application/pdf") ? "pdf" : "md" });
    }
    return out;
  },

  /// Ein Gerät hat die neue Fassung übernommen (Markdown gesetzt bzw. PDF geprüft und Seiten gezählt): Jetzt gilt sie.
  /// v: die Fassung, die es übernommen hat (eine neuere seitdem: abgelehnt, das Gerät holt die neuere)
  takeVersion(id, bytes, v, pages) {
    if (String.fromCharCode(...new Uint8Array(bytes.slice(0, 5))) !== "%PDF-") throw new Error("Das ist kein PDF");
    const pending = this.pendingVersions().get(id);
    if (!pending) return { ok: false, gone: true };
    if (Math.abs(pending.v - Number(v)) > 1) return { ok: false, stale: true };
    const row = this.sql.exec("SELECT meta, modified FROM docs WHERE id = ?", id).toArray()[0];
    const meta = row ? JSON.parse(row.meta) : null;
    if (!meta || meta.deleted) {
      this.deleteBlob(`neu/${id}`);
      return { ok: false, gone: true };
    }
    const n = Math.max(1, Math.min(2000, Math.floor(Number(pages)) || 1));
    const version = Math.max(Date.now(), (Number(meta.pagesVersion) || 0) + 1, (Number(meta.pdfVersion) || 0) + 1);
    meta.pdfVersion = version;
    meta.pagesVersion = version;
    meta.pageCount = n;
    meta.modified = Math.max(Number(row.modified) || 0, Date.now() / 1000) + 0.01;
    this.ctx.storage.transactionSync(() => {
      this.writeBlob(`pdf/${id}`, bytes, "application/pdf");
      this.sql.exec("DELETE FROM blobs WHERE key = ?", `neu/${id}`);
      this.sql.exec("DELETE FROM blobmeta WHERE key = ?", `neu/${id}`);
      this.sql.exec("UPDATE docs SET meta = ?, modified = ?, seq = ? WHERE id = ?",
        JSON.stringify(meta), meta.modified, this.nextSeq(), id);
    });
    this.broadcast(id, { type: "pages", pagesVersion: version, pdfVersion: version });
    return { ok: true, pdfVersion: version, pageCount: n };
  },

  /// /api/projekte…  (Helfer, Connector) und /api/neu/<id> (Apps)
  async projekteRoute(request, url, id, sub, extra, who = null) {
    const method = request.method;
    if (!id && method === "GET") return json({ projekte: this.projectList(), ops: this.projectOps() });
    if (!id && method === "PUT") return this.putProjects(await safeJSON(request));
    if (id === "ops" && sub && method === "POST") return this.finishProjectOp(sub, await safeJSON(request));
    if (id && sub === "dateien" && method === "PUT") return this.putProjectFiles(id, await safeJSON(request));
    if (id && sub === "dateien" && method === "GET") return this.projectFile(id, url.searchParams.get("pfad"));
    if (id && sub === "ops" && method === "POST") return this.addProjectOp(id, await safeJSON(request), "api");
    if (id && sub === "anlegen" && method === "POST") return this.requestProject(id);
    if (id && sub === "tex" && method === "POST") return this.requestTex(id, await safeJSON(request), who?.id || null);
    if (id && sub === "fotos" && method === "POST") return await this.requestFotos(id, request, who);
    if (id && sub === "loeschen" && method === "POST") return this.requestRemoveProject(id, who);
    if (id && sub === "entfernen" && method === "POST") return this.removeProjectDoc(id, await safeJSON(request));
    if (id && sub === "ablegen" && method === "POST") {
      const type = (url.searchParams.get("type") || "").toLowerCase();
      return this.ablegen(id, await request.arrayBuffer(), { title: url.searchParams.get("title"), md: type === "md" || type === "markdown" });
    }
    return fail("Unbekannte Adresse", "route", 404);
  },
};

async function safeJSON(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

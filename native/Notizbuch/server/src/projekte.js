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
//
// Für Sati in der Claude-App (Mathias' Wunsch 24.12.) zwei weitere Lieferungen vom Connector:
// - anhaengen: Text unten an eine Datei im Mac-Ordner, ohne sie ganz neu zu schreiben (POST …/<Ordner>/anhaengen). Der
//   Helfer hängt ihn an den Stand an, den die Datei am Mac gerade hat; mehrere kommen in ihrer Reihenfolge an.
// - notiz: eine Notiz als Claudes Tinte in ein handschriftliches Dokument des Ordners, wie Annotate in der App
//   (POST …/<Ordner>/notiz). Wohin genau, rechnet der Helfer aus den Strichen aus (annotate.mjs placeInNotebook).
// Auf beide wartet der Connector ein paar Sekunden (GET /api/projekte/ops/<id>), damit Claude gleich weiß, ob es klappte.
//
// Und für alle Projekte (Wunsch 29.12. aus dem Projekt „Elena“: eine kleine Änderung an einer langen .tex dauerte vier
// Minuten, weil Claude die ganze Datei ausschreiben musste, und einmal überschrieb das Mathias' Änderungen von inzwischen):
// - aendern: eine Stelle in einer Datei im Mac-Ordner ersetzen (POST …/<Ordner>/aendern {pfad, alter_text, neuer_text}).
//   Der Helfer ersetzt sie in dem Stand, den die Datei am Mac gerade hat, nur wenn der alte Text dort genau einmal steht,
//   und sagt sonst, wo er ihn gefunden hat. Auch darauf wartet der Connector ein paar Sekunden.

import { clipTitle, markdownText, markdownTitle } from "./index.js";

const MAX_PROJECTS = 50;
const MAX_LIST_CHARS = 200000;
export const MAX_FILE_CHARS = 400000;
const MAX_MIRROR_CHARS = 3000000;
const MAX_OPEN_OPS = 100;
const MAX_PDF_BYTES = 30 * 1024 * 1024;
// Höchstens so viel auf einmal anhängen bzw. als eine Notiz schreiben (wie MAX_NOTE_CHARS im Helfer)
export const MAX_APPEND_CHARS = 100000;
export const MAX_NOTE_CHARS = 8000;
// Alter und neuer Text einer Änderung (aendern) zusammen höchstens
export const MAX_CHANGE_CHARS = 100000;
// Farben und Größen einer Notiz, wie Claude sie nennt (Palette der App; annotate.mjs kennt dieselben)
const NOTE_COLORS = { blau: "blue", rot: "red", grün: "green", gruen: "green", schwarz: "black", grau: "gray",
  orange: "orange", blue: "blue", red: "red", green: "green", black: "black", gray: "gray", grey: "gray" };
const NOTE_SIZES = { klein: "small", normal: "normal", groß: "large", gross: "large", small: "small", large: "large" };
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
          // Welche neueren Aufträge der Helfer ausführt (seit 29.12.: "aendern"); ältere Helfer melden nichts
          ...(Array.isArray(p.kann) ? { kann: p.kann.filter((x) => typeof x === "string").slice(0, 20).map((x) => x.slice(0, 40)) } : {}),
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
    // Ein noch offener Auftrag für dieselbe Datei gilt nicht mehr: nur der letzte zählt. Angehängtes (anhaengen) bleibt und
    // kommt in seiner Reihenfolge davor an
    this.sql.exec("DELETE FROM projekt_ops WHERE k = ? AND kind = 'datei' AND status IS NULL AND json_extract(data, '$.pfad') = ?", p.k, pfad);
    const id = crypto.randomUUID();
    const nachricht = typeof body.nachricht === "string" ? body.nachricht.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, 'datei', ?, ?)",
      id, p.k, JSON.stringify({ pfad, inhalt: body.inhalt, nachricht, src: src || null }), Date.now() / 1000);
    this.broadcast(null, { type: "projekt" }, "helper");
    return json({ ok: true, id, ordner: p.ordner, pfad });
  },

  /// Ein Auftrag für den Helfer, der nichts Älteres ersetzt (anhaengen, notiz): alte Meldungen aufräumen, Grenze der
  /// offenen Aufträge, eintragen, Helfer wecken. Gibt die id zurück oder eine fertige Antwort (Fehler)
  queueProjectOp(p, kind, data) {
    this.sql.exec("DELETE FROM projekt_ops WHERE status IS NOT NULL AND created < ?", Date.now() / 1000 - 7 * 86400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM projekt_ops WHERE status IS NULL").one().n;
    if (open >= MAX_OPEN_OPS) return { response: fail("Zu viele offene Aufträge (schläft der Mac?)", "full", 429) };
    const id = crypto.randomUUID();
    // Eindeutige Zeit: Zwei Aufträge derselben Millisekunde kommen sonst nicht sicher in ihrer Reihenfolge an
    const last = this.sql.exec("SELECT MAX(created) AS t FROM projekt_ops").one().t || 0;
    const created = Math.max(Date.now() / 1000, last + 0.001);
    this.sql.exec("INSERT INTO projekt_ops (id, k, kind, data, created) VALUES (?, ?, ?, ?, ?)",
      id, p.k, kind, JSON.stringify(data), created);
    this.broadcast(null, { type: "projekt" }, "helper");
    return { id };
  },

  /// Text unten an eine Datei im Mac-Ordner (Wunsch 24.12., Sati in der Claude-App: nur das Neue schicken, statt die
  /// ganze Datei neu zu schreiben): { pfad, text, nachricht, neu }. Der Helfer hängt es an den Stand an, den die Datei am
  /// Mac gerade hat (der Spiegel hier kann älter sein). Mehrere Aufträge zur selben Datei bleiben alle und kommen in ihrer
  /// Reihenfolge an. Die Datei muss es geben (laut Meldung des Helfers), außer mit neu: true
  addAppendOp(name, body, src) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    let pfad = safePath(body?.pfad);
    if (!pfad) return fail(`pfad ungültig: relativ im Projekt, ohne .. und versteckte Ordner, Endung ${WRITE_EXT.join(" ")}, nie notizbuch.json`, "pfad", 400);
    const text = typeof body.text === "string" ? body.text : typeof body.inhalt === "string" ? body.inhalt : "";
    if (!text.trim()) return fail("text fehlt", "text", 400);
    if (text.length > MAX_APPEND_CHARS) return fail("Zu viel auf einmal (höchstens 100 000 Zeichen)", "size", 413);
    const neu = body.neu === true;
    const known = macPath(p, pfad);
    if (known) pfad = known;
    else if (!neu && !p.gekuerzt) {
      return fail(`${pfad} gibt es im Mac-Ordner von „${p.ordner}“ nicht (Textdateien: ${fileList(p)}). ` +
        "Mit neu: true legt der Mac sie an.", "missing", 404);
    }
    const nachricht = typeof body.nachricht === "string" ? body.nachricht.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    const q = this.queueProjectOp(p, "anhaengen", { pfad, inhalt: text, nachricht, ...(neu ? { neu: true } : {}), src: src || null });
    if (q.response) return q.response;
    return json({ ok: true, id: q.id, ordner: p.ordner, pfad });
  },

  /// Eine Stelle in einer Datei im Mac-Ordner ersetzen (Wunsch 29.12. aus dem Projekt „Elena“, für alle Projekte: nur
  /// die Stelle schicken statt die ganze Datei auszuschreiben): { pfad, alter_text, neuer_text, nachricht }. Der Helfer
  /// ersetzt sie in dem Stand, den die Datei am Mac gerade hat (der Spiegel hier kann älter sein; was Mathias inzwischen
  /// geändert hat, bleibt), und nur, wenn der alte Text dort genau einmal steht. Mehrere Aufträge zur selben Datei kommen
  /// in ihrer Reihenfolge an. Die Datei muss es geben, und der Helfer muss es können (er meldet kann: ["aendern"]; ein
  /// älterer ließe den Auftrag liegen, und der Connector wartete umsonst)
  addChangeOp(name, body, src) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    if (!(Array.isArray(p.kann) && p.kann.includes("aendern"))) {
      return fail("Der Helfer am Mac kann einzelne Stellen noch nicht ändern (er braucht ein Update, das macht Mathias). " +
        "Bis dahin die ganze Datei mit notizbuch_projekt_datei_schreiben.", "helper", 409);
    }
    let pfad = safePath(body?.pfad);
    if (!pfad) return fail(`pfad ungültig: relativ im Projekt, ohne .. und versteckte Ordner, Endung ${WRITE_EXT.join(" ")}, nie notizbuch.json`, "pfad", 400);
    const alt = typeof body.alter_text === "string" ? body.alter_text : "";
    const ersatz = typeof body.neuer_text === "string" ? body.neuer_text : null;
    if (!alt) {
      return fail("alter_text fehlt: die Stelle, die ersetzt werden soll, genau so, wie sie in der Datei steht (nur unten " +
        "etwas anfügen: notizbuch_projekt_datei_anhaengen)", "alt", 400);
    }
    if (ersatz === null) return fail("neuer_text fehlt (leer: die Stelle löschen)", "neu", 400);
    if (alt === ersatz) return fail("alter_text und neuer_text sind gleich: nichts zu ändern", "same", 400);
    if (alt.length + ersatz.length > MAX_CHANGE_CHARS) {
      return fail("Zu viel auf einmal (alter und neuer Text zusammen höchstens 100 000 Zeichen): in mehrere Änderungen " +
        "teilen, oder eine ganz neue Fassung mit notizbuch_projekt_datei_schreiben", "size", 413);
    }
    const known = macPath(p, pfad);
    if (known) pfad = known;
    else if (!p.gekuerzt) {
      return fail(`${pfad} gibt es im Mac-Ordner von „${p.ordner}“ nicht (Textdateien: ${fileList(p)}). Eine neue Datei: ` +
        "notizbuch_projekt_datei_schreiben.", "missing", 404);
    }
    const nachricht = typeof body.nachricht === "string" ? body.nachricht.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    const q = this.queueProjectOp(p, "aendern", { pfad, alt, ersatz, nachricht, src: src || null });
    if (q.response) return q.response;
    return json({ ok: true, id: q.id, ordner: p.ordner, pfad });
  },

  /// Eine Notiz als Claudes Tinte in ein Notizbuch-Dokument des Ordners (Wunsch 24.12., Sati in der Claude-App: „so wie
  /// Annotate“): { dokument, text, seite (ab 1), neue_seite, farbe, groesse }. Wohin genau, rechnet der Helfer aus den
  /// Strichen aus (unter das zuletzt Geschriebene, nie darüber). Nur handschriftliche Dokumente: Auf einem PDF weiß er
  /// nicht, wo gedruckter Text steht. Listen beschreibt notizbuch_liste_eintragen (sonst läse der Mac die Notiz als Eintrag)
  addNoteOp(name, body, src) {
    const p = this.findProject(name);
    if (!p) return fail(this.unknownProject(), "unknown", 404);
    const asked = String(body?.dokument ?? body?.titel ?? body?.title ?? "").trim();
    const want = key(asked);
    if (!want) return fail("dokument fehlt (Titel wie in notizbuch_projekte)", "title", 400);
    const folder = key(p.ordner);
    const docs = this.sql.exec("SELECT meta FROM docs").toArray().map((r) => JSON.parse(r.meta))
      .filter((m) => !m.deleted && key(m.folder) === folder);
    const hits = docs.filter((m) => key(m.title) === want);
    if (!hits.length) {
      return fail(`Im Ordner „${p.ordner}“ gibt es kein Dokument „${asked.slice(0, 120)}“. Dokumente: ` +
        `${docs.map((m) => `„${m.title}“`).slice(0, 60).join(", ") || "keine"}.`, "missing", 404);
    }
    if (hits.length > 1) {
      return fail(`Im Ordner „${p.ordner}“ heißen ${hits.length} Dokumente „${hits[0].title}“: Welches gemeint ist, weiß ich ` +
        "nicht. Mathias kann eines in der App umbenennen.", "ambiguous", 409);
    }
    const meta = hits[0];
    if ((meta.kind || "notebook") !== "notebook") {
      return fail(`„${meta.title}“ ist ein PDF: Notizen als Tinte schreibt dieses Werkzeug nur in handschriftliche Dokumente ` +
        "(Notizbücher), weil der Mac auf einem PDF nicht weiß, wo gedruckter Text steht.", "pdf", 409);
    }
    if (typeof this.listDocs === "function" && this.listDocs().has(meta.id)) {
      return fail(`„${meta.title}“ ist eine Liste: Einträge kommen mit notizbuch_liste_eintragen darauf.`, "liste", 409);
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return fail("text fehlt", "text", 400);
    if (text.length > MAX_NOTE_CHARS) return fail("Notiz zu lang (höchstens 8000 Zeichen): in mehrere teilen", "size", 413);
    let seite = null;
    if (body.seite !== undefined && body.seite !== null && body.seite !== "") {
      seite = Number(body.seite);
      const pages = Math.max(1, Number(meta.pageCount) || 1);
      if (!Number.isInteger(seite) || seite < 1) return fail("seite: eine ganze Zahl ab 1", "seite", 400);
      if (seite > pages + 1) {
        return fail(`„${meta.title}“ hat ${pages} Seite${pages === 1 ? "" : "n"} (seite höchstens ${pages + 1}, die leere danach).`,
          "seite", 400);
      }
    }
    const farbe = NOTE_COLORS[String(body.farbe ?? body.color ?? "").trim().toLocaleLowerCase("de")] || "blue";
    const groesse = NOTE_SIZES[String(body.groesse ?? body.größe ?? body.size ?? "").trim().toLocaleLowerCase("de")] || "normal";
    const q = this.queueProjectOp(p, "notiz", { doc: meta.id, titel: meta.title, inhalt: text, ...(seite ? { seite } : {}),
      ...(body.neue_seite === true ? { neue_seite: true } : {}), farbe, groesse, src: src || null });
    if (q.response) return q.response;
    return json({ ok: true, id: q.id, ordner: p.ordner, titel: meta.title });
  },

  /// Stand eines Auftrags (der Connector wartet darauf): { id, kind, status, meldung }
  projectOpStatus(id) {
    const r = this.sql.exec("SELECT id, kind, status, meldung FROM projekt_ops WHERE id = ?", id).toArray()[0];
    if (!r) return fail("Diesen Auftrag gibt es nicht (mehr)", "gone", 404);
    return json({ id: r.id, kind: r.kind, status: r.status || "offen", meldung: r.meldung || null });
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
    // Bis 2000 Zeichen: Eine abgelehnte Änderung (aendern) zeigt, wie die Stelle in der Datei genau steht
    const meldung = typeof body?.meldung === "string" ? body.meldung.slice(0, 2000) : null;
    this.ctx.storage.transactionSync(() => {
      // Den Inhalt braucht danach niemand mehr (auch nicht alten und neuen Text einer Änderung)
      this.sql.exec("UPDATE projekt_ops SET status = ?, meldung = ?, data = json_remove(data, '$.inhalt', '$.alt', '$.ersatz') WHERE id = ?",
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
          "Neue Fassung: die Quelle ändern (eine Stelle mit notizbuch_projekt_datei_aendern, ganz neu mit " +
          "notizbuch_projekt_datei_schreiben), der Mac setzt sie neu.", "latex", 409);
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
    if (id === "ops" && sub && method === "GET") return this.projectOpStatus(sub);
    if (id && sub === "anhaengen" && method === "POST") return this.addAppendOp(id, await safeJSON(request), "api");
    if (id && sub === "aendern" && method === "POST") return this.addChangeOp(id, await safeJSON(request), "api");
    if (id && sub === "notiz" && method === "POST") return this.addNoteOp(id, await safeJSON(request), "api");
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

/// Ein Pfad, wie der Mac ihn schreibt: Groß- und Kleinschreibung egal (wie APFS), dann in seiner Schreibweise; null,
/// wenn der Helfer die Datei nicht gemeldet hat. Eine gekürzte Meldung (sehr viele Dateien, gekuerzt) nennt nicht alle:
/// Dann prüft nur der Helfer
function macPath(p, pfad) {
  const want = pfad.normalize("NFC").toLocaleLowerCase("de");
  return p.dateien.find((f) => String(f.pfad).normalize("NFC").toLocaleLowerCase("de") === want)?.pfad ?? null;
}

/// Die Textdateien eines Projekts für eine Fehlermeldung (die ersten 40)
const fileList = (p) => p.dateien.map((f) => f.pfad).slice(0, 40).join(", ") || "keine";

async function safeJSON(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

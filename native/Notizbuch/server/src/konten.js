// Konten, geteilte Ordner und der Nutzungszähler (Mathias' Wunsch 6.12.: Walter bekommt eine eigene App mit eigenem
// Konto; Ordner lassen sich gegenseitig teilen und erscheinen dann auf beiden iPads; je Person zählt der Helfer, wie viel
// Claude gebraucht hat).
//
// Konten: Das Hauptkonto („haupt“, Mathias) meldet sich mit SECRET an, wie bisher; ihm gehört alles, was es schon gibt.
// Jedes weitere Konto (etwa „walter“) hat einen eigenen Schlüssel „<id>.<32 Zeichen>“, abgeleitet aus SECRET (HMAC über
// id und version, kein zweites Geheimnis; version hochzählen sperrt den alten Schlüssel), und eine Wurzel: einen Ordner
// (etwa „Walter“), unter dem alle seine Dokumente liegen. Der Server hält die echten Ordnernamen („Walter/Paper“);
// Walters App sieht und schickt sie ohne die Wurzel („Paper“, oberste Ebene = „Walter“). So bleiben die Namen eindeutig,
// und der Helfer am Mac, der Connector und die Projekt-Ordner arbeiten mit den echten Namen wie bisher.
//
// Sichtbar ist für ein Konto, was unter seiner Wurzel liegt (das Hauptkonto: alles, was unter keiner anderen Wurzel
// liegt), und jeder Ordner, den ein anderes Konto mit ihm teilt (freigaben). Geteilte Ordner heißen beim anderen Konto
// so wie beim Besitzer, nur ohne dessen Wurzel, wenn es das eigene Konto ist. Der Helfer am Mac (SECRET mit ?alle=1)
// sieht alles mit echten Namen.
//
// Teilen hört auf: Die Dokumente kommen beim anderen Konto als gelöscht an (entzogen), damit seine Geräte die Kopien
// wegräumen; teilt der Besitzer wieder, sind sie wieder da.
//
// Nutzung: Der Helfer am Mac meldet je Konto und Tag (Ortszeit Wien), wie viele Tokens Claude für dessen Fragen und
// Aufträge brauchte (aus der Antwort von claude -p), dazu, was er über das Wochenlimit weiß (nur so gut, wie Claude Code
// es meldet). Die App zeigt die Summe der laufenden Woche.

import { fuerApps } from "./eintrag.js";

export const HAUPT = "haupt";
const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
const TOKEN_RE = /^([a-z][a-z0-9-]{0,23})\.([A-Za-z0-9_-]{32})$/;
const MAX_KONTEN = 20;
const MAX_FREIGABEN = 200;
// Nach so vielen Tagen vergisst der Server, dass ein Dokument einem Konto entzogen wurde (dessen Geräte haben es längst
// weggeräumt)
const ENTZOGEN_TAGE = 60;
const NUTZUNG_TAGE = 120;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);
/// Ordner vergleichen wie App und Helfer: ohne Leerraum am Rand, Groß/klein egal
export const folderKey = (s) => String(s ?? "").trim().toLocaleLowerCase("de").normalize("NFC");

export function setupKonten(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS konten (id TEXT PRIMARY KEY, name TEXT NOT NULL, wurzel TEXT NOT NULL,
                                       version INTEGER NOT NULL DEFAULT 1, aus INTEGER NOT NULL DEFAULT 0,
                                       created REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS freigaben (k TEXT NOT NULL, ordner TEXT NOT NULL, mit TEXT NOT NULL, von TEXT NOT NULL,
                                          t REAL NOT NULL, PRIMARY KEY (k, mit));
    CREATE TABLE IF NOT EXISTS entzogen (konto TEXT NOT NULL, doc TEXT NOT NULL, t REAL NOT NULL, PRIMARY KEY (konto, doc));
    CREATE TABLE IF NOT EXISTS nutzung (konto TEXT NOT NULL, tag TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (konto, tag));
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, t REAL NOT NULL);
  `);
}

/// Schlüssel eines Kontos: „<id>.“ + HMAC-SHA256(SECRET, "konto:<id>:<version>"), base64url, 32 Zeichen
export async function kontoKey(secret, id, version) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`konto:${id}:${version}`)));
  return `${id}.` + btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}

export const isKontoToken = (t) => TOKEN_RE.test(String(t || ""));

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/// Name einer Wurzel: ein Ordnername ohne „/“, nicht „temp“
function cleanRoot(s) {
  const r = String(s ?? "").normalize("NFC").replace(/[/\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return r && folderKey(r) !== "temp" ? r : null;
}

/// Methoden für Store (index.js mischt sie ein); `this` ist das Durable Object
export const kontenMethods = {
  // ---------- Konten ----------

  /// Alle Konten (dazu höchstens eine Zeile „haupt“ mit dem Namen des Hauptkontos), je {id, name, wurzel, version, aus}.
  /// Nur kontenRoute ändert sie (und vergisst dann diese Kopie)
  kontenListe() {
    if (!this._konten) this._konten = this.sql.exec("SELECT id, name, wurzel, version, aus FROM konten ORDER BY id").toArray();
    return this._konten;
  },

  /// Name des Hauptkontos (einstellbar über PUT /api/konten/haupt), sonst „Mathias“
  hauptName() {
    return this.kontenListe().find((k) => k.id === HAUPT)?.name || "Mathias";
  },

  /// Wer fragt: aus dem Schlüssel eines Kontos (vom Worker in x-nb-schluessel), sonst das Hauptkonto (SECRET oder eine
  /// Anfrage aus dem Worker selbst, etwa vom Connector). alle: der Helfer am Mac (?alle=1) sieht alles mit echten Namen
  async whoFrom(request, url) {
    const token = request.headers.get("x-nb-schluessel");
    if (!token) return { id: HAUPT, admin: true, alle: url.searchParams.get("alle") === "1", wurzel: "", name: this.hauptName() };
    const m = String(token).match(TOKEN_RE);
    if (!m || m[1] === HAUPT || !this.env.SECRET) return null;
    const k = this.kontenListe().find((x) => x.id === m[1]);
    if (!k || k.aus) return null;
    // Geprüfte Schlüssel merken (je Konto der eine gültige): sonst rechnete jede Anfrage den HMAC neu
    this._schluessel = this._schluessel || new Map();
    let ok = this._schluessel.get(k.id);
    if (!ok || ok.version !== k.version) {
      ok = { version: k.version, key: await kontoKey(this.env.SECRET, k.id, k.version) };
      this._schluessel.set(k.id, ok);
    }
    if (!sameText(token, ok.key)) return null;
    return this.wer(k.id);
  },

  /// Das Konto `id` als „wer fragt“ (für Prüfungen im Namen eines Kontos)
  wer(id) {
    if (id === HAUPT) return { id: HAUPT, admin: true, alle: false, wurzel: "", name: this.hauptName() };
    const k = this.kontenListe().find((x) => x.id === id);
    return k ? { id: k.id, admin: false, alle: false, wurzel: k.wurzel, name: k.name } : null;
  },

  /// Was ein Konto (nicht das Hauptkonto) aufrufen darf: Bibliothek, Teilen, Nutzung, eigene Projekte anlegen, Sterne
  /// an Ordnern (favoriten.js, nur die eigenen), und alles zu Dokumenten, die es sieht. Nicht: Helfer-Adressen,
  /// Briefkasten, Lernwörter, Listen, Konten
  kontoDenied(who, area, id, sub, method) {
    if (["doc", "pdf", "md", "neu", "share"].includes(area)) {
      if (!id) return fail("Nicht erlaubt", "forbidden", 403);
      if (!this.docSichtbar(who, id)) return fail("Dieses Dokument gibt es nicht", "no-doc", 404);
      return null;
    }
    if (["library", "ich", "freigaben", "nutzung", "projekte", "favoriten"].includes(area)) return null;
    // Countdown (Wunsch 19.12. abends, Walters App): die Prognose der eigenen Fragen lesen (prognose filtert nach Konto)
    if (area === "asks" && id === "prognose" && !sub && method === "GET") return null;
    return fail("Nicht erlaubt", "forbidden", 403);
  },

  /// Projekt-Aufträge aus der App eines Kontos: ein eigener Ordner wird ein iCloud-Projekt (anlegen) oder bekommt eine
  /// neue .tex (tex, auch in einem mit ihm geteilten Projekt; ebenso fotos: eine neue .tex aus Fotos, Wunsch 15.12.), ein
  /// eigenes Projekt wird gelöscht (loeschen, Wunsch 10.12.). Ordnernamen hin und zurück wie das Konto sie sieht
  async projekteAs(who, request, url, id, sub) {
    if (request.method !== "POST" || !id || !["anlegen", "tex", "fotos", "loeschen"].includes(sub)) return fail("Nicht erlaubt", "forbidden", 403);
    const real = this.echterOrdner(who, id);
    if (!real || folderKey(real) === folderKey(who.wurzel)) return fail("Name ungültig", "name", 400);
    if ((sub === "anlegen" || sub === "loeschen") && this.ordnerKonto(real) !== who.id) return fail("Nur in eigenen Ordnern", "owner", 403);
    if ((sub === "tex" || sub === "fotos") && !this.sichtbar(who, real)) return fail("Dieses Projekt gibt es nicht", "unknown", 404);
    const res = await this.projekteRoute(request, url, real, sub, undefined, who);
    let data = null;
    try { data = await res.json(); } catch {}
    if (data && typeof data.ordner === "string") data.ordner = this.zeigeOrdner(who, data.ordner) ?? data.ordner;
    return json(data, res.status);
  },

  /// Konto, dem ein Ordner gehört (echter Name): das Konto, unter dessen Wurzel er liegt, sonst das Hauptkonto
  ordnerKonto(folder) {
    const f = folderKey(folder);
    if (!f) return HAUPT;
    for (const k of this.kontenListe()) {
      if (k.id === HAUPT || !k.wurzel) continue;
      const w = folderKey(k.wurzel);
      if (f === w || f.startsWith(w + "/")) return k.id;
    }
    return HAUPT;
  },

  /// Alle geteilten Ordner; nur setFreigabe ändert sie (und vergisst dann diese Kopie)
  freigabenListe() {
    if (!this._freigaben) this._freigaben = this.sql.exec("SELECT k, ordner, mit, von, t FROM freigaben").toArray();
    return this._freigaben;
  },

  /// Sieht `who` einen Ordner (echter Name)?
  sichtbar(who, folder) {
    if (who.admin && who.alle) return true;
    if (this.ordnerKonto(folder) === who.id) return true;
    const k = folderKey(folder);
    return this.freigabenListe().some((f) => f.k === k && f.mit === who.id);
  },

  /// Echter Ordnername → wie ihn das Konto sieht (null = oberste Ebene)
  zeigeOrdner(who, folder) {
    if (!who.wurzel) return folder ?? null;
    if (folder == null) return folder;
    const f = folderKey(folder), w = folderKey(who.wurzel);
    if (f === w) return null;
    if (f.startsWith(w + "/")) return String(folder).trim().slice(String(who.wurzel).length + 1).trim() || null;
    return folder;
  },

  /// Ordnername aus der App eines Kontos → echter Name: ein mit ihm geteilter Ordner, sonst unter seiner Wurzel
  echterOrdner(who, folder) {
    if (!who.wurzel) return folder ?? null;
    const name = typeof folder === "string" ? folder.normalize("NFC").replace(/\s+/g, " ").trim() : "";
    if (!name) return who.wurzel;
    const k = folderKey(name);
    const shared = this.freigabenListe().find((f) => f.mit === who.id && f.k === k);
    if (shared) return shared.ordner;
    return `${who.wurzel}/${name}`;
  },

  /// Darf `who` ein Dokument sehen? Unbekannte Dokumente ja (die App legt es gerade an)
  docSichtbar(who, docId) {
    if (who.admin && who.alle) return true;
    const row = this.sql.exec("SELECT meta FROM docs WHERE id = ?", docId).toArray()[0];
    if (!row) return true;
    const meta = JSON.parse(row.meta);
    return this.sichtbar(who, meta.folder ?? null);
  },

  /// Ein Dokument für die App eines Kontos (Ordner ohne seine Wurzel)
  zeigeMeta(who, meta) {
    if (!meta || !who.wurzel) return meta;
    return { ...meta, folder: this.zeigeOrdner(who, meta.folder ?? null) };
  },

  /// Bibliothek für `who`: nur Sichtbares, Ordner so, wie das Konto sie sieht; dazu Grabsteine für Dokumente, die ihm
  /// entzogen wurden (seine Geräte räumen sie weg). Entzogen ist auch, was das Konto aus einem fremden geteilten Ordner
  /// gelöscht hat: Es verschwindet nur bei ihm (putMetaAs)
  libraryFor(who) {
    const all = this.library();
    if (who.admin && who.alle) return all;
    const now = Date.now() / 1000;
    this.sql.exec("DELETE FROM entzogen WHERE t < ?", now - ENTZOGEN_TAGE * 86400);
    const gone = new Map(this.sql.exec("SELECT doc, t FROM entzogen WHERE konto = ?", who.id).toArray().map((r) => [r.doc, r.t]));
    const out = [];
    for (const raw of all) {
      // Jeder Eintrag so, dass die App ihn lesen kann (eintrag.js): Ein einziger unlesbarer hielt sonst ihren ganzen
      // Abgleich der Bibliothek an
      const d = fuerApps(raw);
      if (!d || gone.has(d.id) || !this.sichtbar(who, d.folder ?? null)) continue;
      out.push(this.zeigeMeta(who, d));
    }
    for (const [doc, t] of gone) out.push(grabstein(doc, t));
    return out;
  },

  /// Projekt-Ordner für die Bibliothek eines Kontos
  projectFoldersFor(who) {
    const all = this.projectFolders();
    if (who.admin && who.alle) return all;
    return all.filter((p) => this.sichtbar(who, p.ordner)).map((p) => (who.wurzel
      ? { ...p, ordner: this.zeigeOrdner(who, p.ordner) ?? p.ordner } : p)).filter((p) => p.ordner);
  },

  /// Geteilte Ordner, wie die App eines Kontos sie anzeigt: Ordner (wie es ihn sieht) → {von: Name} bzw. {mit: [Namen]}
  freigabenFor(who) {
    const names = this.kontoNamen();
    const out = {};
    for (const f of this.freigabenListe()) {
      if (f.mit === who.id) {
        const o = this.zeigeOrdner(who, f.ordner);
        if (o) out[o] = { ...(out[o] || {}), von: names.get(f.von) || f.von };
      } else if (f.von === who.id) {
        const o = this.zeigeOrdner(who, f.ordner);
        if (!o) continue;
        const cur = out[o] || {};
        out[o] = { ...cur, mit: [...(cur.mit || []), names.get(f.mit) || f.mit] };
      }
    }
    return out;
  },

  kontoNamen() {
    const m = new Map([[HAUPT, this.hauptName()]]);
    for (const k of this.kontenListe()) if (k.id !== HAUPT) m.set(k.id, k.name);
    return m;
  },

  /// PUT /api/library/<id> aus der App (Hauptkonto ohne alle, oder ein Konto): Ordner auf echte Namen, Rechte prüfen.
  /// Antwortet nie mit einem Fehler (sonst hinge der Abgleich der Bibliothek des Geräts), sondern mit dem Eintrag, der
  /// jetzt gilt: Sieht das Konto das Dokument nicht (mehr), einem Grabstein, und das Gerät räumt seine Kopie weg.
  /// Löschen darf, wem der Ordner gehört oder wer das Dokument angelegt hat; löscht ein anderes Konto es aus einem mit
  /// ihm geteilten Ordner, verschwindet es nur bei ihm. Aus einem fremden geteilten Ordner herausnehmen darf nur dessen
  /// Besitzer (sonst bleibt es, wo es ist)
  putMetaAs(who, id, meta) {
    if (typeof meta !== "object" || meta === null) throw new Error("meta fehlt");
    if (who.admin && who.alle) return this.putMeta(id, meta);
    const row = this.sql.exec("SELECT meta FROM docs WHERE id = ?", id).toArray()[0];
    const before = row ? JSON.parse(row.meta) : null;
    const now = Date.now() / 1000;
    const hide = () => {
      this.sql.exec("INSERT INTO entzogen (konto, doc, t) VALUES (?, ?, ?) ON CONFLICT(konto, doc) DO UPDATE SET t = excluded.t",
        who.id, id, now);
      return grabstein(id, now);
    };
    if (before && !this.sichtbar(who, before.folder ?? null)) return hide();
    const next = { ...meta };
    delete next.ersteller;
    delete next.entzogen;
    if (next.deleted) {
      // Grabsteine der Apps haben keinen Ordner: putMeta behält den bisherigen
      delete next.folder;
      if (before && !before.deleted && this.ordnerKonto(before.folder ?? null) !== who.id &&
          (before.ersteller || HAUPT) !== who.id) return hide();
    } else {
      next.folder = this.echterOrdner(who, meta.folder ?? null);
      if (next.folder == null) delete next.folder;
      if (before && folderKey(next.folder) !== folderKey(before.folder)) {
        const ownerBefore = this.ordnerKonto(before.folder ?? null);
        if (ownerBefore !== who.id && this.ordnerKonto(next.folder ?? null) !== ownerBefore) {
          // Bleibt im geteilten Ordner, mit neuerem Zeitpunkt für den Ordner: So übernimmt das Gerät ihn wieder (sonst
          // schickte es seinen bei jedem Abgleich noch einmal)
          if (before.folder == null) delete next.folder;
          else next.folder = before.folder;
          next.folderSet = Math.max(Number(meta.folderSet) || 0, Number(before.folderSet) || 0, now) + 0.01;
          next.modified = Math.max(Number(meta.modified) || 0, Number(before.modified) || 0) + 0.01;
        }
      }
    }
    if (!before) next.ersteller = who.id;
    if (before) this.sql.exec("DELETE FROM entzogen WHERE konto = ? AND doc = ?", who.id, id);
    // Die Antwort liest die App wie einen Eintrag der Bibliothek (etwa der ältere, der hier gilt)
    const saved = this.putMeta(id, next);
    return this.zeigeMeta(who, fuerApps(saved) ?? saved);
  },

  /// Nach putMeta: Ein Dokument kam in einen anderen Ordner. Konten, die es vorher sahen und jetzt nicht mehr, bekommen
  /// einen Grabstein (ihre Geräte räumen es weg); wer es wieder sieht, bekommt es zurück
  sichtbarkeitNachher(id, before, after) {
    if (before.deleted || after.deleted || folderKey(before.folder) === folderKey(after.folder)) return;
    const now = Date.now() / 1000;
    const ids = [HAUPT, ...this.kontenListe().filter((k) => k.id !== HAUPT && !k.aus).map((k) => k.id)];
    for (const k of ids) {
      const w = this.wer(k);
      if (!w) continue;
      const vorher = this.sichtbar(w, before.folder ?? null), nachher = this.sichtbar(w, after.folder ?? null);
      if (vorher && !nachher) {
        this.sql.exec("INSERT INTO entzogen (konto, doc, t) VALUES (?, ?, ?) ON CONFLICT(konto, doc) DO UPDATE SET t = excluded.t",
          k, id, now);
        this.kontoTrennen(k, [id]);
      } else if (!vorher && nachher) {
        this.sql.exec("DELETE FROM entzogen WHERE konto = ? AND doc = ?", k, id);
      }
    }
  },

  /// Offene Verbindungen der Apps eines Kontos zu diesen Dokumenten trennen (das Hauptkonto trägt keine Marke)
  kontoTrennen(konto, docs) {
    if (konto === HAUPT) return;
    for (const doc of docs) {
      for (const ws of this.ctx.getWebSockets(`app:${doc}`)) {
        if (this.ctx.getTags(ws).includes(`konto:${konto}`)) try { ws.close(4003, "Nicht mehr geteilt"); } catch {}
      }
    }
  },

  // ---------- Teilen ----------

  /// GET /api/freigaben: wer ich bin, mit wem ich teilen kann, meine geteilten Ordner, mit mir geteilte
  freigabenInfo(who) {
    const names = this.kontoNamen();
    const konten = [...names.entries()].filter(([id]) => id !== who.id)
      .filter(([id]) => id === HAUPT || !this.kontenListe().find((k) => k.id === id)?.aus)
      .map(([id, name]) => ({ id, name }));
    const mine = new Map(), forMe = [];
    for (const f of this.freigabenListe()) {
      if (f.von === who.id) {
        const o = this.zeigeOrdner(who, f.ordner);
        if (!mine.has(o)) mine.set(o, []);
        mine.get(o).push({ id: f.mit, name: names.get(f.mit) || f.mit });
      } else if (f.mit === who.id) {
        forMe.push({ ordner: this.zeigeOrdner(who, f.ordner), von: { id: f.von, name: names.get(f.von) || f.von } });
      }
    }
    return { ich: { id: who.id, name: who.name }, konten, meine: [...mine.entries()].map(([ordner, mit]) => ({ ordner, mit })),
      fuerMich: forMe };
  },

  /// POST /api/freigaben {ordner (wie die App ihn sieht), mit (Konto), an: true|false} oder {ordner, verlassen: true}
  setFreigabe(who, body) {
    const shown = typeof body?.ordner === "string" ? body.ordner.normalize("NFC").replace(/\s+/g, " ").trim() : "";
    if (!shown) return fail("ordner fehlt", "ordner", 400);
    const now = Date.now() / 1000;
    if (body.verlassen === true) {
      const f = this.freigabenListe().find((x) => x.mit === who.id && x.k === folderKey(this.echterOrdner(who, shown)));
      if (!f) return json(this.freigabenInfo(who));
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM freigaben WHERE k = ? AND mit = ?", f.k, who.id);
        this.entziehen(who.id, f.k, now);
      });
      this._freigaben = null;
      return json(this.freigabenInfo(who));
    }
    const real = this.echterOrdner(who, shown);
    const k = folderKey(real);
    if (!k || k === "temp") return fail("Diesen Ordner kann man nicht teilen", "ordner", 400);
    const owner = this.ordnerKonto(real);
    if (owner !== who.id) return fail("Teilen kann nur, wem der Ordner gehört", "owner", 403);
    if (this.kontenListe().some((x) => x.wurzel && folderKey(x.wurzel) === k)) {
      return fail("Den ganzen Ordner eines Kontos kann man nicht teilen", "wurzel", 400);
    }
    const mit = String(body.mit || "");
    const names = this.kontoNamen();
    if (mit === who.id || !names.has(mit) || this.kontenListe().find((x) => x.id === mit)?.aus) {
      return fail("Unbekanntes Konto", "konto", 400);
    }
    if (body.an === false) {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM freigaben WHERE k = ? AND mit = ?", k, mit);
        this.entziehen(mit, k, now);
      });
      this._freigaben = null;
      return json(this.freigabenInfo(who));
    }
    // Hat das andere Konto selbst einen Ordner, der bei ihm genauso hieße? Dann lägen beide in einem Ordner
    const other = mit === HAUPT ? { id: HAUPT, admin: true, alle: false, wurzel: "" }
      : { id: mit, admin: false, alle: false, wurzel: this.kontenListe().find((x) => x.id === mit).wurzel };
    const shownThere = this.zeigeOrdner(other, real);
    const clashMsg = () => fail(`${names.get(mit)} hat schon einen Ordner „${shownThere}“. Bitte einen der beiden umbenennen.`, "clash", 409);
    // Ein anderer Ordner, der bei ihm genauso heißt und mit ihm geteilt ist
    if (this.freigabenListe().some((f) => f.mit === mit && f.k !== k && folderKey(this.zeigeOrdner(other, f.ordner)) === folderKey(shownThere))) {
      return clashMsg();
    }
    if (other.wurzel) {
      const clash = folderKey(`${other.wurzel}/${shownThere}`);
      const docs = this.sql.exec("SELECT meta FROM docs").toArray().map((r) => JSON.parse(r.meta));
      if (docs.some((d) => !d.deleted && folderKey(d.folder) === clash) || this.freigabenListe().some((f) => f.k === clash)) {
        return clashMsg();
      }
    }
    if (this.freigabenListe().length >= MAX_FREIGABEN) return fail("Zu viele geteilte Ordner", "full", 429);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO freigaben (k, ordner, mit, von, t) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(k, mit) DO UPDATE SET ordner = excluded.ordner, von = excluded.von, t = excluded.t", k, real, mit, owner, now);
      // Wieder geteilt: was ihm entzogen war, ist wieder da
      for (const d of this.docsIn(k)) this.sql.exec("DELETE FROM entzogen WHERE konto = ? AND doc = ?", mit, d.id);
    });
    this._freigaben = null;
    return json(this.freigabenInfo(who));
  },

  docsIn(k) {
    return this.sql.exec("SELECT id, meta FROM docs").toArray().map((r) => ({ id: r.id, meta: JSON.parse(r.meta) }))
      .filter((d) => folderKey(d.meta.folder) === k);
  },

  /// Die Dokumente eines Ordners sind für `konto` nicht mehr sichtbar: als entzogen merken (Grabstein in seiner Bibliothek)
  entziehen(konto, k, now) {
    const docs = this.docsIn(k);
    for (const d of docs) {
      this.sql.exec("INSERT INTO entzogen (konto, doc, t) VALUES (?, ?, ?) ON CONFLICT(konto, doc) DO UPDATE SET t = excluded.t",
        konto, d.id, now);
    }
    this.kontoTrennen(konto, docs.map((d) => d.id));
  },

  // ---------- Konten verwalten (nur Hauptkonto) ----------

  async kontenRoute(request, who, id, sub) {
    const method = request.method;
    if (!who.admin) return fail("Nur mit dem Hauptschlüssel", "admin", 403);
    if (!id && method === "GET") {
      return json({ konten: [{ id: HAUPT, name: this.hauptName(), wurzel: "", version: 0, aus: 0 },
        ...this.kontenListe().filter((k) => k.id !== HAUPT)] });
    }
    if (!id || !ID_RE.test(id)) return fail("Kennung: Kleinbuchstaben, Ziffern, -", "id", 400);
    if (method === "PUT" && !sub) {
      let body = null;
      try { body = await request.json(); } catch {}
      const name = typeof body?.name === "string" ? body.name.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 40) : "";
      if (id === HAUPT) {
        if (!name) return fail("name fehlt", "name", 400);
        this.sql.exec("INSERT INTO konten (id, name, wurzel, version, aus, created) VALUES (?, ?, '', 0, 0, ?) " +
          "ON CONFLICT(id) DO UPDATE SET name = excluded.name", HAUPT, name, Date.now() / 1000);
        this._konten = null;
        return json({ ok: true, id, name });
      }
      const existing = this.kontenListe().find((k) => k.id === id);
      const wurzel = cleanRoot(body?.wurzel ?? existing?.wurzel ?? name);
      if (!name && !existing) return fail("name fehlt", "name", 400);
      if (!wurzel) return fail("wurzel ungültig", "wurzel", 400);
      if (this.kontenListe().some((k) => k.id !== id && k.wurzel && folderKey(k.wurzel) === folderKey(wurzel))) {
        return fail("Diese Wurzel hat schon ein anderes Konto", "wurzel", 409);
      }
      if (existing && folderKey(existing.wurzel) !== folderKey(wurzel)) {
        return fail("Die Wurzel eines Kontos lässt sich nicht ändern (Dokumente liegen darunter)", "wurzel", 409);
      }
      if (!existing && this.kontenListe().filter((k) => k.id !== HAUPT).length >= MAX_KONTEN) return fail("Zu viele Konten", "full", 429);
      this.sql.exec("INSERT INTO konten (id, name, wurzel, version, aus, created) VALUES (?, ?, ?, 1, 0, ?) " +
        "ON CONFLICT(id) DO UPDATE SET name = excluded.name, aus = 0", id, name || existing.name, wurzel, Date.now() / 1000);
      this._konten = null;
      return json({ ok: true, id, name: name || existing.name, wurzel });
    }
    const k = this.kontenListe().find((x) => x.id === id && x.id !== HAUPT);
    if (!k) return fail("Unbekanntes Konto", "konto", 404);
    if (method === "POST" && sub === "schluessel") {
      return json({ id, schluessel: await kontoKey(this.env.SECRET, id, k.version) });
    }
    if (method === "POST" && sub === "sperren") {
      // Neuer Schlüssel, der alte gilt nicht mehr
      this.sql.exec("UPDATE konten SET version = version + 1 WHERE id = ?", id);
      this._konten = null;
      return json({ id, schluessel: await kontoKey(this.env.SECRET, id, k.version + 1) });
    }
    if (method === "DELETE" && !sub) {
      this.sql.exec("UPDATE konten SET aus = 1, version = version + 1 WHERE id = ?", id);
      this._konten = null;
      return json({ ok: true });
    }
    return fail("Unbekannte Adresse", "route", 404);
  },

  // ---------- Nutzung ----------

  /// Der Helfer meldet Tagessummen: {tage: [{konto, tag: "YYYY-MM-DD", eingabe, ausgabe, cacheSchreiben, cacheLesen,
  /// kosten, laeufe}], limit: {...} | null}. Je Konto und Tag gilt die zuletzt gemeldete Summe (er schickt immer die ganze)
  putNutzung(body) {
    const tage = Array.isArray(body?.tage) ? body.tage.slice(0, 500) : [];
    const num = (v) => Math.max(0, Math.round(Number(v) || 0));
    this.ctx.storage.transactionSync(() => {
      for (const t of tage) {
        const konto = String(t?.konto || "");
        if (!ID_RE.test(konto) || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.tag || ""))) continue;
        const data = { eingabe: num(t.eingabe), ausgabe: num(t.ausgabe), cacheSchreiben: num(t.cacheSchreiben),
          cacheLesen: num(t.cacheLesen), kosten: Math.max(0, Number(t.kosten) || 0), laeufe: num(t.laeufe) };
        this.sql.exec("INSERT INTO nutzung (konto, tag, data) VALUES (?, ?, ?) ON CONFLICT(konto, tag) DO UPDATE SET data = excluded.data",
          konto, t.tag, JSON.stringify(data));
      }
      if (body?.limit && typeof body.limit === "object") {
        const text = JSON.stringify(body.limit);
        if (text.length < 4000) this.sql.exec("INSERT INTO kv (k, v, t) VALUES ('limit', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t",
          text, Date.now() / 1000);
      }
      const cut = wienTag(Date.now() - NUTZUNG_TAGE * 86400000);
      this.sql.exec("DELETE FROM nutzung WHERE tag < ?", cut);
    });
    return json({ ok: true });
  },

  /// GET /api/nutzung: Summen der laufenden Woche (ab Montag, Wien) und der Vorwoche je Konto, dazu das Wochenlimit, so
  /// gut es der Helfer kennt. Ein Konto sieht nur sich selbst (und das Limit)
  nutzung(who) {
    const today = wienTag(Date.now());
    const monday = montag(today), prev = addDays(monday, -7);
    const rows = this.sql.exec("SELECT konto, tag, data FROM nutzung WHERE tag >= ?", prev).toArray();
    const names = this.kontoNamen();
    const sums = new Map();
    const empty = () => ({ eingabe: 0, ausgabe: 0, cacheSchreiben: 0, cacheLesen: 0, kosten: 0, laeufe: 0 });
    for (const r of rows) {
      if (!(who.admin) && r.konto !== who.id) continue;
      if (!sums.has(r.konto)) sums.set(r.konto, { woche: empty(), vorwoche: empty() });
      const d = JSON.parse(r.data), s = sums.get(r.konto)[r.tag >= monday ? "woche" : "vorwoche"];
      for (const k of Object.keys(s)) s[k] += Number(d[k]) || 0;
    }
    if (!sums.has(who.id)) sums.set(who.id, { woche: empty(), vorwoche: empty() });
    const konten = [...sums.entries()].map(([id, s]) => ({ id, name: names.get(id) || id, ...s }))
      .sort((a, b) => (a.id === who.id ? -1 : b.id === who.id ? 1 : a.name.localeCompare(b.name)));
    const lim = this.sql.exec("SELECT v, t FROM kv WHERE k = 'limit'").toArray()[0];
    // Je Art des Limits (etwa five_hour, seven_day) {status, resetsAt, utilization, overage, t}; gemeldet: wann zuletzt
    let limit = null;
    try { limit = lim ? { arten: JSON.parse(lim.v), gemeldet: lim.t } : null; } catch {}
    return { heute: today, wocheAb: monday, konten, limit };
  },
};

/// Grabstein für ein Dokument, das ein Konto nicht (mehr) sieht. Sein Zeitpunkt liegt weit hinter allem, was ein Gerät
/// selbst geändert haben kann: So räumt jedes Gerät seine Kopie weg, statt sie zurückzubringen
function grabstein(id, t) {
  return { id, title: "", kind: "notebook", created: t, modified: t + 1e6, pageCount: 0, deleted: true, entzogen: true,
    strokeSeq: 0, hasPDF: false };
}

/// Datum in Wien (YYYY-MM-DD) zu einem Zeitpunkt (ms)
export function wienTag(ms) {
  try {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(ms));
    if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return p;
  } catch {}
  return new Date(ms + 3600000).toISOString().slice(0, 10);
}

function addDays(tag, n) {
  const d = new Date(tag + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/// Montag der Woche eines Datums
export function montag(tag) {
  const d = new Date(tag + "T12:00:00Z");
  return addDays(tag, -((d.getUTCDay() + 6) % 7));
}

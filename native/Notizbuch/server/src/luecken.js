// Lücken in LaTeX-Dokumenten (Mathias' Wunsch 6.12.): In der gestapelten A4-Ansicht zieht man mit dem Lasso eine
// gerade Linie nach unten zwischen zwei Zeilen; dort öffnet sich eine Lücke so hoch wie die Linie (oder „+ Space“ im
// Lasso-Menü). Eine Linie nach oben in der Lücke macht sie kleiner (nie unter die Tinte darin), „×“ schließt eine leere
// Lücke. Die Lücke hängt an der Zeile darüber (SyncTeX) und bleibt dort, auch wenn das Dokument neu gesetzt wird.
// „Typeset“ (Knopf an der Lücke oder im Lasso-Menü) setzt die Handschrift darin an genau dieser Stelle in die .tex
// (eine Frage mit mode "typeset", siehe index.js), danach schließt sich die Lücke.
//
// Die Lücken baut der Helfer am Mac ins gestapelte PDF ein (er kennt die Zeilen und verschiebt die Striche darunter
// mit). Die App schickt nur Aufträge und zeigt, bis das neue PDF da ist, einen vorläufigen Streifen:
//   PUT  /api/doc/<doc>/luecken/<opId>  {op: "open", page, y, h, pv} | {op: "resize", gap, h} | {op: "close", gap}
//        (Seite ab 0, y und h in Seitenpunkten der App: Seitenbreite 768)
//   GET  /api/doc/<doc>/luecken         {v, pv, dv, gaps: [{id, page, y, h}], ops: [{id, op, status, note, …}]}
//   DELETE /api/doc/<doc>/luecken/<opId>  einen gescheiterten Auftrag (samt Meldung) wegräumen
// Der Helfer holt offene Aufträge und meldet nach jedem Bau, wo die Lücken jetzt liegen:
//   GET  /api/luecken/offen             {ops: [{id, doc, op, …}]}, der älteste zuerst
//   PUT  /api/luecken/<doc>             {pv, dv, gaps, erledigt: [opId], fehler: [{id, note}]}
// pv und dv: Seiten- und PDF-Stand, für den die Lagen gelten (die App zeigt sie erst mit genau diesem PDF).
// Nach jeder Änderung: Apps bekommen {type: "luecken", v}, der Helfer {type: "luecke"}.

const MAX_OPEN_OPS = 20;
const MAX_GAPS = 60;
const MAX_H = 4000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : Number.NaN);

export function setupLuecken(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS luecken (doc TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS luecken_ops (id TEXT PRIMARY KEY, doc TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL,
                                            note TEXT, created REAL NOT NULL, updated REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS luecken_ops_status ON luecken_ops (status);
    CREATE INDEX IF NOT EXISTS luecken_ops_doc ON luecken_ops (doc);
  `);
}

/// Ein Auftrag der App, geprüft; null wenn ungültig
function cleanOp(body) {
  const op = body?.op;
  if (op === "open") {
    const page = num(body.page), y = num(body.y), h = num(body.h);
    if (!Number.isInteger(page) || page < 0 || !(y >= 0) || !(h >= 8) || h > MAX_H) return null;
    return { op, page, y: Math.round(y * 100) / 100, h: Math.round(h * 100) / 100,
      pv: Number.isInteger(body.pv) && body.pv >= 0 ? body.pv : 0, ...(body.knopf === true ? { knopf: true } : {}) };
  }
  if (op === "resize") {
    const h = num(body.h);
    if (typeof body.gap !== "string" || !ID_RE.test(body.gap) || !(h >= 0) || h > MAX_H) return null;
    return { op, gap: body.gap, h: Math.round(h * 100) / 100 };
  }
  if (op === "close") {
    if (typeof body.gap !== "string" || !ID_RE.test(body.gap)) return null;
    return { op, gap: body.gap };
  }
  return null;
}

/// Lagen der Lücken, wie der Helfer sie meldet (Seitenpunkte der App)
function cleanGaps(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const g of list.slice(0, MAX_GAPS)) {
    const page = num(g?.page), y = num(g?.y), h = num(g?.h);
    if (typeof g?.id !== "string" || !ID_RE.test(g.id) || !Number.isInteger(page) || page < 0 || !(y >= 0) || !(h >= 0)) continue;
    out.push({ id: g.id, page, y: Math.round(y * 100) / 100, h: Math.round(Math.min(h, MAX_H) * 100) / 100 });
  }
  return out;
}

/// Methoden für Store (index.js mischt sie ein); `this` ist das Durable Object
export const lueckenMethods = {
  nextLueckenV() {
    return this.sql
      .exec("INSERT INTO counter (k, v) VALUES ('luecken', 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v")
      .one().v;
  },

  /// Stand eines Dokuments für die App: Lücken (für pv/dv) und Aufträge, die noch laufen oder eben scheiterten
  docLuecken(doc) {
    const v = this.sql.exec("SELECT v FROM counter WHERE k = 'luecken'").toArray()[0]?.v || 0;
    const row = this.sql.exec("SELECT data FROM luecken WHERE doc = ?", doc).toArray()[0];
    const data = row ? JSON.parse(row.data) : { pv: 0, dv: 0, gaps: [] };
    const cut = Date.now() / 1000 - 600;
    const ops = this.sql.exec("SELECT id, data, status, note, created FROM luecken_ops WHERE doc = ? AND " +
      "(status = 'open' OR (status = 'fehler' AND updated > ?)) ORDER BY created", doc, cut).toArray()
      .map((r) => ({ id: r.id, ...JSON.parse(r.data), status: r.status, note: r.note, created: r.created }));
    return { v, pv: data.pv || 0, dv: data.dv || 0, gaps: data.gaps || [], ops };
  },

  lueckenChanged(doc) {
    const v = this.nextLueckenV();
    this.broadcast(doc, { type: "luecken", v }, `app:${doc}`);
    return v;
  },

  async lueckenRoute(request, who, doc, opId) {
    const method = request.method;
    if (!opId && method === "GET") return json(this.docLuecken(doc));
    if (!opId || !ID_RE.test(opId)) return fail("Unbekannte Adresse", "route", 404);
    if (method === "DELETE") {
      this.sql.exec("DELETE FROM luecken_ops WHERE id = ? AND doc = ? AND status != 'open'", opId, doc);
      this.lueckenChanged(doc);
      return json(this.docLuecken(doc));
    }
    if (method !== "PUT") return fail("Unbekannte Adresse", "route", 404);
    let body = null;
    try { body = await request.json(); } catch {}
    // Schon da (die Antwort auf das erste Hochladen ging verloren): nichts Neues
    if (this.sql.exec("SELECT 1 FROM luecken_ops WHERE id = ?", opId).toArray().length) return json(this.docLuecken(doc));
    const op = cleanOp(body);
    if (!op) return fail("Auftrag ungültig", "bad-body", 400);
    const d = this.sql.exec("SELECT meta FROM docs WHERE id = ?", doc).toArray()[0];
    const meta = d ? JSON.parse(d.meta) : null;
    if (!meta || meta.deleted || meta.kind !== "pdf") return fail("Dokument nicht auf dem Server", "no-doc", 404);
    if (op.op === "open" && op.pv < (Number(meta.pagesVersion) || 0)) {
      return fail("Die Seiten haben sich inzwischen geändert", "stale-pages", 409);
    }
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM luecken_ops WHERE doc = ? AND status = 'open'", doc).one().n;
    if (open >= MAX_OPEN_OPS) return fail("Zu viele offene Aufträge (schläft der Mac?)", "too-many", 429);
    const now = Date.now() / 1000;
    if (who && !who.admin) op.konto = who.id;
    this.sql.exec("INSERT INTO luecken_ops (id, doc, data, status, created, updated) VALUES (?, ?, ?, 'open', ?, ?)",
      opId, doc, JSON.stringify(op), now, now);
    this.lueckenChanged(doc);
    this.broadcast(null, { type: "luecke" }, "helper");
    return json(this.docLuecken(doc));
  },

  async lueckenHelperRoute(request, id, sub) {
    const method = request.method;
    if (id === "offen" && !sub && method === "GET") {
      const ops = this.sql.exec("SELECT id, doc, data, created FROM luecken_ops WHERE status = 'open' ORDER BY created")
        .toArray().map((r) => ({ id: r.id, doc: r.doc, ...JSON.parse(r.data), created: r.created }));
      return json({ ops });
    }
    if (id && id !== "offen" && !sub && method === "PUT") {
      let body = null;
      try { body = await request.json(); } catch {}
      if (!body || typeof body !== "object") return fail("body fehlt", "bad-body", 400);
      const now = Date.now() / 1000;
      this.ctx.storage.transactionSync(() => {
        if (Array.isArray(body.gaps)) {
          const data = { pv: Math.max(0, Math.trunc(Number(body.pv) || 0)), dv: Math.max(0, Math.trunc(Number(body.dv) || 0)),
            gaps: cleanGaps(body.gaps) };
          this.sql.exec("INSERT INTO luecken (doc, data, updated) VALUES (?, ?, ?) " +
            "ON CONFLICT(doc) DO UPDATE SET data = excluded.data, updated = excluded.updated", id, JSON.stringify(data), now);
        }
        for (const opId of Array.isArray(body.erledigt) ? body.erledigt.slice(0, 100) : []) {
          if (typeof opId === "string") {
            this.sql.exec("UPDATE luecken_ops SET status = 'erledigt', updated = ? WHERE id = ? AND doc = ?", now, opId, id);
          }
        }
        for (const f of Array.isArray(body.fehler) ? body.fehler.slice(0, 100) : []) {
          if (typeof f?.id === "string") {
            this.sql.exec("UPDATE luecken_ops SET status = 'fehler', note = ?, updated = ? WHERE id = ? AND doc = ?",
              String(f.note || "Fehler").slice(0, 300), now, f.id, id);
          }
        }
        // Erledigtes und Gescheitertes nach einem Tag vergessen
        this.sql.exec("DELETE FROM luecken_ops WHERE status != 'open' AND updated < ?", now - 86400);
      });
      this.lueckenChanged(id);
      return json(this.docLuecken(id));
    }
    return fail("Unbekannte Adresse", "route", 404);
  },

  /// Das Dokument wurde gelöscht: seine Lücken und Aufträge mit
  deleteLuecken(doc) {
    this.sql.exec("DELETE FROM luecken WHERE doc = ?", doc);
    this.sql.exec("DELETE FROM luecken_ops WHERE doc = ?", doc);
  },
};

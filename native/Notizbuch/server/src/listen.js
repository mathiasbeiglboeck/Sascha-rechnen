// Listen (Todo, Einkauf): Mathias' Listen sind Notizbuch-Dokumente im Ordner „me“, mit der Hand geschrieben. Der Helfer am
// Mac liest sie (Claude) und legt hier ihren Stand ab: je Liste die Einträge mit Text, erledigt und Lage auf der Seite.
// Von überall kommen Aufträge dazu (listen_ops): ein Eintrag (vom Connector oder der Listen-Seite am iPhone), abhaken,
// Haken weg. Der Helfer erfährt neue Aufträge sofort über seinen WebSocket ({type: "liste"}), schreibt den Eintrag in
// Schreibschrift ins Dokument bzw. streicht ihn durch und meldet den Auftrag als erledigt. Ändern sich die Striche eines
// Listen-Dokuments (er schreibt oder streicht mit dem Stift), bekommt er {type: "liste-striche", doc} und liest neu.
//
// Die Listen-Seite fürs iPhone liegt unter /l/<Listen-Schlüssel>/ (aus SECRET abgeleitet, wie der Connector-Schlüssel):
// Sie darf nur die Listen lesen und Aufträge stellen, sonst nichts.

export const LIST_NAME = /^[a-z0-9-]{1,30}$/;
const MAX_STATE_CHARS = 300000;
const MAX_OPEN_OPS = 300;
export const MAX_ENTRY_CHARS = 300;
const OP_KINDS = ["add", "check", "uncheck"];

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);

/// „Todo-Liste“, „todo liste“, „Aufgaben“ → todo; „Einkaufsliste“, „einkaufen“ → einkauf; sonst klein geschrieben
export function listKey(name) {
  const s = String(name || "").toLocaleLowerCase("de").normalize("NFC");
  if (/todo|to-do|to do|aufgabe|erledig/.test(s)) return "todo";
  if (/einkauf|shopping|besorg/.test(s)) return "einkauf";
  return s.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
}

/// Ein Eintrag als eine Zeile: Leerraum zusammengezogen, höchstens MAX_ENTRY_CHARS Zeichen
export function cleanEntry(t) {
  if (typeof t !== "string") return "";
  return t.replace(/\s+/g, " ").trim().slice(0, MAX_ENTRY_CHARS);
}

export function setupListen(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS listen (name TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS listen_ops (id TEXT PRIMARY KEY, liste TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
                                           created REAL NOT NULL, src TEXT);
  `);
}

/// Methoden für Store (index.js mischt sie ein); `this` ist das Durable Object
export const listenMethods = {
  listState(name) {
    const row = this.sql.exec("SELECT data FROM listen WHERE name = ?", name).toArray()[0];
    return row ? JSON.parse(row.data) : null;
  },

  listOps(name = null) {
    const rows = name
      ? this.sql.exec("SELECT * FROM listen_ops WHERE liste = ? ORDER BY created", name).toArray()
      : this.sql.exec("SELECT * FROM listen_ops ORDER BY created").toArray();
    return rows.map((r) => ({ id: r.id, liste: r.liste, kind: r.kind, ...JSON.parse(r.data), created: r.created, src: r.src }));
  },

  /// Alle Listen mit ihren offenen Aufträgen (Helfer, Connector, Listen-Seite)
  listenAll() {
    const listen = {};
    for (const r of this.sql.exec("SELECT name, data, updated FROM listen ORDER BY name").toArray()) {
      listen[r.name] = { ...JSON.parse(r.data), updated: r.updated };
    }
    return { listen, ops: this.listOps() };
  },

  /// Die Dokumente der Listen (für applyOps: Ändern sich ihre Striche, erfährt es der Helfer)
  listDocs() {
    if (!this._listDocs) {
      this._listDocs = new Set();
      for (const r of this.sql.exec("SELECT data FROM listen").toArray()) {
        try {
          const d = JSON.parse(r.data).doc;
          if (typeof d === "string") this._listDocs.add(d);
        } catch {}
      }
    }
    return this._listDocs;
  },

  /// Der Helfer legt den Stand einer Liste ab: { title, doc, entries: [{ id, text, done, page, box }], … }.
  /// null bzw. { remove: true } nimmt sie weg (samt ihren offenen Aufträgen)
  putList(name, body) {
    if (!LIST_NAME.test(name || "")) return fail("Name der Liste ungültig", "name", 400);
    if (body && body.remove === true) {
      this.sql.exec("DELETE FROM listen WHERE name = ?", name);
      this.sql.exec("DELETE FROM listen_ops WHERE liste = ?", name);
      this._listDocs = null;
      return json({ ok: true });
    }
    if (!body || typeof body !== "object" || !Array.isArray(body.entries)) return fail("entries fehlt", "body", 400);
    const text = JSON.stringify(body);
    if (text.length > MAX_STATE_CHARS) return fail("Liste zu groß", "size", 413);
    this.sql.exec(
      "INSERT INTO listen (name, data, updated) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated = excluded.updated",
      name, text, Date.now() / 1000,
    );
    this._listDocs = null;
    this.broadcast(null, { type: "listen" }, "listweb");
    return json({ ok: true });
  },

  /// Ein Auftrag: { kind: "add", text } | { kind: "check" | "uncheck", entry }. Mehrere Zeilen bei add: je Zeile einer
  addListOp(name, body, src) {
    const key = listKey(name);
    const state = LIST_NAME.test(key) ? this.listState(key) : null;
    if (!state) {
      const known = this.sql.exec("SELECT name FROM listen ORDER BY name").toArray().map((r) => r.name);
      return fail(`Diese Liste gibt es nicht. Bekannt: ${known.join(", ") || "noch keine"}`, "unknown", 404);
    }
    const kind = body?.kind;
    if (!OP_KINDS.includes(kind)) return fail(`kind muss ${OP_KINDS.join(", ")} sein`, "kind", 400);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM listen_ops").one().n;
    const now = Date.now() / 1000;
    const ids = [];
    if (kind === "add") {
      const raw = Array.isArray(body.texts) ? body.texts : String(body.text ?? "").split(/\n+/);
      const texts = raw.map(cleanEntry).filter(Boolean);
      if (!texts.length) return fail("Text fehlt", "text", 400);
      if (open + texts.length > MAX_OPEN_OPS) return fail("Zu viele offene Aufträge", "full", 429);
      for (const t of texts) {
        const id = crypto.randomUUID();
        // Eindeutige Zeitstempel: Die Reihenfolge der Einträge bleibt die des Auftrags
        this.sql.exec("INSERT INTO listen_ops (id, liste, kind, data, created, src) VALUES (?, ?, 'add', ?, ?, ?)",
          id, key, JSON.stringify({ text: t }), now + ids.length * 1e-3, src || null);
        ids.push(id);
      }
    } else {
      const entry = typeof body.entry === "string" ? body.entry : "";
      if (!state.entries.some((e) => e.id === entry)) return fail("Diesen Eintrag gibt es nicht (mehr)", "entry", 404);
      if (open + 1 > MAX_OPEN_OPS) return fail("Zu viele offene Aufträge", "full", 429);
      // Ein früherer, noch offener Haken-Auftrag zum selben Eintrag gilt nicht mehr: nur der letzte zählt
      this.sql.exec("DELETE FROM listen_ops WHERE liste = ? AND kind IN ('check', 'uncheck') AND json_extract(data, '$.entry') = ?",
        key, entry);
      const id = crypto.randomUUID();
      this.sql.exec("INSERT INTO listen_ops (id, liste, kind, data, created, src) VALUES (?, ?, ?, ?, ?, ?)",
        id, key, kind, JSON.stringify({ entry }), now, src || null);
      ids.push(id);
    }
    this.broadcast(null, { type: "liste" }, "helper");
    this.broadcast(null, { type: "listen" }, "listweb");
    return json({ ok: true, liste: key, ids });
  },

  /// Der Helfer hat einen Auftrag ausgeführt (oder verworfen): weg damit
  doneListOp(id) {
    this.sql.exec("DELETE FROM listen_ops WHERE id = ?", id);
    this.broadcast(null, { type: "listen" }, "listweb");
    return json({ ok: true });
  },

  /// /api/listen…  (Helfer und Connector mit dem Hauptschlüssel; die Listen-Seite über /api/listen/web/…)
  async listenRoute(request, id, sub, extra) {
    const method = request.method;
    if (!id && method === "GET") return json(this.listenAll());
    // Listen-Seite: nur lesen und Aufträge stellen
    if (id === "web") {
      if (!sub && method === "GET") return json(webView(this.listenAll()));
      if (sub === "ws" && method === "GET") return this.acceptListWeb(request);
      if (sub && method === "POST") return this.addListOp(sub, await safeJSON(request), "web");
      return fail("Unbekannte Adresse", "route", 404);
    }
    if (id === "ops" && sub && method === "DELETE") return this.doneListOp(sub);
    if (id && !sub && method === "PUT") return this.putList(id, await safeJSON(request));
    if (id && !sub && method === "GET") {
      const s = this.listState(listKey(id));
      return s ? json({ ...s, ops: this.listOps(listKey(id)) }) : fail("Diese Liste gibt es nicht", "unknown", 404);
    }
    if (id && sub === "ops" && method === "POST") return this.addListOp(id, await safeJSON(request), "api");
    return fail("Unbekannte Adresse", "route", 404);
  },

  /// Die Listen-Seite hält einen WebSocket offen und lädt neu, sobald sich etwas ändert ({type: "listen"})
  acceptListWeb(request) {
    if (request.headers.get("upgrade") !== "websocket") return json({ error: "WebSocket erwartet" }, 426);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ["listweb"]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  },
};

async function safeJSON(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/// Was die Listen-Seite sieht: Einträge (Text, erledigt) und offene Aufträge, ohne Lage und Striche
function webView(all) {
  const listen = {};
  for (const [name, s] of Object.entries(all.listen)) {
    listen[name] = {
      title: s.title || name,
      entries: (s.entries || []).map((e) => ({ id: e.id, text: e.text, done: !!e.done })),
      read: s.read || null,
      error: s.error || null,
      updated: s.updated,
    };
  }
  return { listen, ops: all.ops.map(({ id, liste, kind, text, entry, created }) => ({ id, liste, kind, text, entry, created })) };
}

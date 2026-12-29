// Favoriten-Ordner (Mathias' Wunsch 29.12.: „den Foldern einen Favoritenstern, den ich antippen kann. Der sorgt dann
// dafür, dass sie oben stehen“). Je Konto, auf allen Geräten dieses Kontos gleich.
//
// Ein Eintrag je Ordner (so geschrieben, wie die App des Kontos ihn zeigt; verglichen wie überall mit folderKey): an =
// Stern gesetzt oder abgewählt, t = wann das auf dem Gerät geschah (ms seit 1970). Die neueste Änderung gewinnt, auch
// ein Abwählen: Es bleibt als Eintrag mit an = false stehen, sonst brächte ein Gerät mit älterem Stand den Stern zurück.
// Die Apps schicken nur, was sich bei ihnen geändert hat, und bekommen in der Bibliothek (GET /api/library, Feld
// `favoriten`) den ganzen Stand ihres Kontos. Ältere Server kennen das Feld nicht: Dann bleiben die Sterne auf dem Gerät
// und gehen hinauf, sobald der Server es kann. Der Helfer am Mac und der Connector brauchen das nicht.

import { folderKey } from "./konten.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);

/// Höchstens so viele Einträge je Aufruf, so viele je Konto (darüber fallen die ältesten Abgewählten weg) und so lang
/// darf ein Ordnername sein
const MAX_JE_AUFRUF = 200;
const MAX_JE_KONTO = 2000;
const MAX_NAME = 300;
/// Eine Uhr, die vorgeht, soll einen Stern nicht für immer festhalten: Zeiten in der Zukunft gelten als jetzt (+ 5 min)
const VORLAUF_MS = 5 * 60 * 1000;

export function setupFavoriten(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS favoriten (konto TEXT NOT NULL, k TEXT NOT NULL, ordner TEXT NOT NULL, an INTEGER NOT NULL,
                                          t INTEGER NOT NULL, PRIMARY KEY (konto, k));
  `);
}

export const favoritenMethods = {
  /// Der Stand eines Kontos, wie die Apps ihn bekommen: [{ordner, an, t}], nach Ordner sortiert
  favoritenFor(who) {
    return this.sql.exec("SELECT ordner, an, t FROM favoriten WHERE konto = ? ORDER BY k", who.id).toArray()
      .map((r) => ({ ordner: r.ordner, an: r.an === 1, t: r.t }));
  },

  /// GET → {favoriten}; PUT {favoriten: [{ordner, an, t}]} → {favoriten} (der ganze Stand danach)
  async favoritenRoute(request, who) {
    if (request.method === "GET") return json({ favoriten: this.favoritenFor(who) });
    if (request.method !== "PUT") return fail("Nur GET oder PUT", "method", 405);
    let body;
    try { body = await request.json(); } catch { return fail("Kein JSON", "json", 400); }
    const list = body && body.favoriten;
    if (!Array.isArray(list)) return fail("favoriten fehlt (Liste)", "favoriten", 400);
    if (list.length > MAX_JE_AUFRUF) return fail(`Höchstens ${MAX_JE_AUFRUF} auf einmal`, "zu-viele", 400);
    const eintraege = [];
    for (const e of list) {
      // Wie die App vergleicht (folderKey): nur ohne Leerraum am Rand, sonst so, wie sie ihn zeigt
      const ordner = typeof e?.ordner === "string" ? e.ordner.normalize("NFC").trim() : "";
      if (!ordner || ordner.length > MAX_NAME) return fail("Ordnername fehlt oder ist zu lang", "ordner", 400);
      if (typeof e.an !== "boolean") return fail("an muss true oder false sein", "an", 400);
      const t = Number(e.t);
      if (!Number.isFinite(t) || t <= 0) return fail("t fehlt (ms seit 1970)", "t", 400);
      eintraege.push({ ordner, k: folderKey(ordner), an: e.an, t: Math.min(Math.floor(t), Date.now() + VORLAUF_MS) });
    }
    for (const e of eintraege) {
      // Nur eine neuere Änderung ersetzt den Eintrag (gleich alt: der gespeicherte bleibt)
      this.sql.exec(
        `INSERT INTO favoriten (konto, k, ordner, an, t) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(konto, k) DO UPDATE SET ordner = excluded.ordner, an = excluded.an, t = excluded.t
         WHERE excluded.t > favoriten.t`,
        who.id, e.k, e.ordner, e.an ? 1 : 0, e.t,
      );
    }
    const zahl = this.sql.exec("SELECT COUNT(*) AS n FROM favoriten WHERE konto = ?", who.id).one().n;
    if (zahl > MAX_JE_KONTO) {
      this.sql.exec(
        `DELETE FROM favoriten WHERE konto = ? AND k IN
           (SELECT k FROM favoriten WHERE konto = ? AND an = 0 ORDER BY t LIMIT ?)`,
        who.id, who.id, zahl - MAX_JE_KONTO,
      );
    }
    return json({ favoriten: this.favoritenFor(who) });
  },
};

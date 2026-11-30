// BetterNotes – Listen des Helfers (Todo, Einkauf; helfer.mjs lädt es mit import(), fehlt es, läuft alles wie bisher).
//
// Eine Liste ist ein Notizbuch-Dokument in einem Themenordner (etwa „todo liste“ im Ordner „me“, siehe Themenordner in
// helfer.mjs). Der Helfer
// - liest sie, sobald Mathias darauf geschrieben hat und eine Weile Ruhe ist: Die Striche werden zu Wortgruppen (Zeile
//   nach der Lage auf den Karos, dann Lücken), die Seiten mit roten Nummern über den Gruppen gezeichnet, und Claude sagt,
//   welche Gruppen zusammen welchen Eintrag bilden, was dort steht und ob er durchgestrichen ist;
// - legt den Stand am Server ab (PUT /api/listen/<name>): Die Listen-Seite am iPhone und der Connector zeigen ihn;
// - führt Aufträge aus (/api/listen, ops): einen Eintrag in Schreibschrift unten auf die Liste schreiben (schrift.mjs),
//   einen Eintrag durchstreichen (abhaken) oder den Strich wieder wegnehmen.
// Was der Helfer selbst schreibt, kennt er: Es löst kein neues Lesen aus.
//
// Zustand in <HOME>/listen/zustand.json: je Liste das Dokument, die Striche (Kopie vom Server), die Einträge mit ihren
// Strichen, was beim Lesen als „kein Eintrag“ galt.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { lineStrokes, loadFont, strikeStroke, wrap } from "./schrift.mjs";

export const GRID = 768 / 30; // Karos der App (PageView.gridStep)
const PAGE_W = 768;
export const DEFAULTS_LISTEN = {
  // Schriftgröße (Punkte je Geviert) für Einträge in Schreibschrift
  groesse: 26,
  // So lange nach seinem letzten Strich warten, bevor gelesen wird (er schreibt vielleicht weiter)
  ruheSekunden: 12,
  // Lesen: Aufwand und höchstens so viele Minuten
  effort: "medium",
  minuten: 4,
  // Nach einem gescheiterten Lesen so lange warten
  fehlerPauseSekunden: 600,
};

const r2 = (v) => Math.round(v * 100) / 100;
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
};

// ---------- Striche, Seiten, Gruppen (rein, ohne Server; getestet in test/listen-test.mjs) ----------

/// Seiten eines Notizbuchs (wie weitere-seiten.mjs notebookFrames): Seite i beginnt bei GAP + i·(A4H + GAP)
export const A4H = 768 * 297 / 210, GAP = 6;
export const pageTop = (i) => GAP + i * (A4H + GAP);
export const pageOf = (y) => Math.max(0, Math.floor((y - GAP / 2) / (A4H + GAP)));

/// Ein Strich (JSON vom Server) kurz: {id, x0, y0, x1, y1, my (Median der y), page, row, color, pen, n}. null, wenn unbrauchbar
export function strokeInfo(id, data) {
  let w;
  try {
    w = JSON.parse(data);
  } catch {
    return null;
  }
  if (!Array.isArray(w?.p) || !w.p.length) return null;
  const ys = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of w.p) {
    if (!Array.isArray(q) || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) return null;
    x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
    ys.push(q[1]);
  }
  const my = median(ys);
  const page = pageOf(my);
  const row = Math.floor((my - pageTop(page)) / GRID);
  // Gezeichnete Breite: aus der App Breite × Zweitskala × 2, aus dem Browser die Breite selbst (siehe StrokeCodec.swift)
  const q = w.p[0];
  const pen = q.length >= 10 ? q[3] * q[9] * 2 : q[3];
  return {
    id, x0, y0, x1, y1, my, page, row, pen: Number.isFinite(pen) ? pen : 1.6, n: w.p.length,
    color: Array.isArray(w.c) && w.c.length >= 3 ? w.c.slice(0, 4) : [0, 0, 0, 1],
    marker: w.ink === "com.apple.ink.marker",
  };
}

/// Wortgruppen: je Seite und Karo-Zeile (nach dem Median der y), dort von links nach rechts, getrennt, wo die Lücke
/// größer als `gap` Punkte ist. In Lesereihenfolge nummeriert ab 1: [{n, ids, page, row, x0, y0, x1, y1}]
export function groups(infos, gap = 7) {
  const byRow = new Map();
  for (const s of infos) {
    const k = `${s.page}:${s.row}`;
    if (!byRow.has(k)) byRow.set(k, []);
    byRow.get(k).push(s);
  }
  const keys = [...byRow.keys()].sort((a, b) => {
    const [pa, ra] = a.split(":").map(Number), [pb, rb] = b.split(":").map(Number);
    return pa - pb || ra - rb;
  });
  const out = [];
  for (const k of keys) {
    const list = byRow.get(k).sort((a, b) => a.x0 - b.x0);
    let g = null;
    for (const s of list) {
      if (g && s.x0 - g.x1 <= gap) {
        g.ids.push(s.id);
        g.x1 = Math.max(g.x1, s.x1); g.y0 = Math.min(g.y0, s.y0); g.y1 = Math.max(g.y1, s.y1);
      } else {
        g = { n: out.length + 1, ids: [s.id], page: s.page, row: s.row, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1 };
        out.push(g);
      }
    }
  }
  return out;
}

/// Wohin ein neuer Eintrag kommt: unter die letzte beschriebene Karo-Zeile der letzten beschriebenen Seite, links bündig
/// mit dem, was dort steht. {page, baseline (absolut), x}; page kann eine neue Seite hinter der letzten sein
export function placeNext(infos, pageCount, lines = 1) {
  const pages = Math.max(1, pageCount || 1);
  const ink = infos.filter((s) => !s.marker);
  if (!ink.length) return { page: 0, baseline: pageTop(0) + 3 * GRID, x: 2 * GRID };
  const last = Math.max(...ink.map((s) => s.page));
  const on = ink.filter((s) => s.page === last);
  const row = Math.max(...on.map((s) => s.row));
  const x = Math.max(GRID, Math.min(...on.map((s) => s.x0)));
  const baseline = pageTop(last) + (row + 2) * GRID;
  // Passt der Eintrag (alle Zeilen) samt Unterlänge nicht mehr auf die Seite: oben auf die nächste
  if (baseline + (lines - 1) * GRID + GRID > pageTop(last) + A4H) {
    return { page: last + 1, baseline: pageTop(last + 1) + 3 * GRID, x: 2 * GRID, newPage: last + 1 >= pages };
  }
  return { page: last, baseline, x };
}

/// Häufigste Farbe und mittlere Stiftbreite seiner Striche (für Einträge, die wie seine aussehen sollen)
export function penOf(infos) {
  const own = infos.filter((s) => !s.marker);
  if (!own.length) return { color: [0.021, 0.275, 0.56, 1], pen: 1.6 };
  const counts = new Map();
  for (const s of own) {
    const k = s.color.join(",");
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const color = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
  // Etwas über dem Median: Seine Striche werden mit dem Druck dicker, eine gleich dicke Linie wirkt sonst dünner
  const pen = Math.min(3, Math.max(0.8, 1.25 * median(own.map((s) => s.pen))));
  return { color: color.length === 4 ? color : [...color, 1], pen: r2(pen) };
}

/// Die Antwort von Claude als JSON (auch in ```json … ```); null, wenn keine
export function parseReading(text) {
  const m = String(text || "").match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = m ? m[1] : String(text || "").slice(String(text || "").indexOf("{"));
  try {
    const o = JSON.parse(body.slice(0, body.lastIndexOf("}") + 1));
    if (!Array.isArray(o?.eintraege)) return null;
    return o;
  } catch {
    return null;
  }
}

/// Aus der Antwort und den Gruppen die Einträge: Kennungen bleiben, wo sich die Striche mit einem früheren Eintrag
/// decken; durchgestrichene Einträge merken sich ihre Durchstreich-Striche (flach und breit), damit „Haken weg“ sie
/// entfernen kann. Gibt {entries, ignored} zurück
export function buildEntries(reading, grps, infosById, previous = []) {
  const byN = new Map(grps.map((g) => [g.n, g]));
  const used = new Set();
  const entries = [];
  for (const e of reading.eintraege) {
    const text = typeof e?.text === "string" ? e.text.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    const ns = (Array.isArray(e?.gruppen) ? e.gruppen : []).map(Number).filter((n) => byN.has(n) && !used.has(n));
    if (!text || !ns.length) continue;
    ns.forEach((n) => used.add(n));
    const ids = ns.flatMap((n) => byN.get(n).ids);
    const infos = ids.map((id) => infosById.get(id)).filter(Boolean);
    const box = [Math.min(...infos.map((s) => s.x0)), Math.min(...infos.map((s) => s.y0)),
      Math.max(...infos.map((s) => s.x1)), Math.max(...infos.map((s) => s.y1))].map(r2);
    const width = box[2] - box[0];
    const done = e.erledigt === true;
    const strike = done ? infos.filter((s) => s.x1 - s.x0 >= Math.max(12, 0.5 * width) &&
      s.y1 - s.y0 <= Math.max(7, 0.25 * (s.x1 - s.x0))).map((s) => s.id) : [];
    entries.push({ text, done, page: byN.get(ns[0]).page, box, strokes: ids, strike, mid: r2(median(infos.map((s) => s.my))) });
  }
  // Kennungen: gleiche Striche wie ein früherer Eintrag (zu mehr als 30 %) → dessen Kennung
  const taken = new Set();
  for (const e of entries) {
    const mine = new Set(e.strokes);
    let best = null, score = 0.3;
    for (const p of previous) {
      if (taken.has(p.id)) continue;
      const theirs = p.strokes || [];
      const inter = theirs.filter((id) => mine.has(id)).length;
      const j = inter / (mine.size + theirs.length - inter || 1);
      if (j > score) { best = p; score = j; }
    }
    e.id = best ? best.id : randomUUID();
    if (best) {
      taken.add(best.id);
      if (best.own) e.own = true;
      // Selbst gezogene Durchstreich-Striche bleiben seine, solange sie noch da sind
      const strike = new Set([...e.strike, ...(best.strike || []).filter((id) => mine.has(id))]);
      e.strike = e.done ? [...strike] : [];
    }
  }
  const ignored = grps.filter((g) => !used.has(g.n)).flatMap((g) => g.ids);
  return { entries, ignored };
}

const LESEN_SYSTEM = (title) => `Du liest Mathias' handgeschriebene Liste „${title}“ aus seiner Notizbuch-App (eine \
Todo- oder Einkaufsliste). Die Seiten liegen als PDF vor. Über jeder Wortgruppe steht eine kleine rote Nummer: Die hat \
der Mac gesetzt, nicht er; sie gehört nicht zum Text.

Aufgabe: Teile die Schrift in Einträge. Ein Eintrag ist eine Sache auf der Liste. Mehrere Einträge können in einer \
Zeile stehen, getrennt durch einen größeren Abstand, ein Komma, einen Punkt oder Strich; ein Eintrag kann auch in die \
nächste Zeile weiterlaufen. Gib zu jedem Eintrag die Nummern aller Wortgruppen, die dazugehören, und den Text so, wie er \
dasteht (Abkürzungen lassen, offensichtliche Schreibfehler nicht ausbessern, ohne Aufzählungszeichen). erledigt ist true, \
wenn der Eintrag durchgestrichen oder abgehakt ist. Gruppen, die kein Eintrag sind (Überschrift, Datum, Kritzelei, ein \
Haken oder Strich allein), kommen in ignoriert. Jede Nummer genau einmal.

Lies die Seiten mit Read. Antworte nur mit JSON in dieser Form, ohne weiteren Text:
{"eintraege": [{"text": "Milch", "gruppen": [1], "erledigt": false}], "ignoriert": [4]}`;

// ---------- Mit Server und Claude ----------

export function create({ HOME, api, log, getConfig, W, findClaude, claudeCaps, runClaude, parseResult, topics, now = Date.now }) {
  const DIR = path.join(HOME, "listen");
  const FILE = path.join(DIR, "zustand.json");
  let state = { lists: {} };
  try {
    state = JSON.parse(fs.readFileSync(FILE, "utf8"));
    state.lists = state.lists || {};
  } catch {}
  const save = () => {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(FILE + ".tmp", JSON.stringify(state));
    fs.renameSync(FILE + ".tmp", FILE);
  };
  const cfg = () => ({ ...DEFAULTS_LISTEN, ...(getConfig().listen || {}) });
  let running = false, again = false, timer = null, libAt = 0, lib = null;

  function wakeIn(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => wake("Zeit"), Math.max(200, ms));
  }

  function wake(why) {
    if (getConfig().listen === false) return;
    if (running) { again = true; return; }
    running = true;
    (async () => {
      do {
        again = false;
        try {
          await step(why);
        } catch (e) {
          log("Listen:", e.message);
        }
      } while (again);
      running = false;
    })();
  }

  /// Welche Listen es gibt: in jedem Themenordner die Dokumente, deren Titel nach Todo bzw. Einkauf klingt (oder wie in
  /// notizbuch.json unter "listen" angegeben: {"todo": "todo liste", "einkauf": "einkaufsliste"})
  async function configured(force) {
    if (force || !lib || now() - libAt > 120000) {
      lib = (await api("GET", "/api/library")).data.docs || [];
      libAt = now();
    }
    const out = {};
    for (const t of topics()) {
      const folder = t.folder.trim().toLocaleLowerCase("de");
      const docs = lib.filter((d) => !d.deleted && d.kind !== "pdf" && typeof d.folder === "string" &&
        d.folder.trim().toLocaleLowerCase("de") === folder);
      const named = t.cfg?.listen && typeof t.cfg.listen === "object" ? t.cfg.listen : null;
      const want = named || { todo: /todo|to-do|aufgaben/i, einkauf: /einkauf/i };
      for (const [key, m] of Object.entries(want)) {
        if (out[key] || !/^[a-z0-9-]{1,30}$/.test(key)) continue;
        const d = typeof m === "string"
          ? docs.find((x) => (x.title || "").trim().toLocaleLowerCase("de") === m.trim().toLocaleLowerCase("de"))
          : docs.filter((x) => m.test(x.title || "")).sort((a, b) => (a.created || 0) - (b.created || 0))[0];
        if (d) out[key] = { doc: d.id, title: d.title || key, meta: d };
      }
    }
    return out;
  }

  /// Striche einer Liste vom Server nachholen (nur lesen, in Stücken); true, wenn sich etwas geändert hat
  async function pull(st) {
    let changed = false;
    for (let round = 0; round < 50; round++) {
      const since = st.cursor || 0;
      const r = (await api("GET", `/api/doc/${st.doc}/strokes?since=${since}&limit=1000`)).data;
      if (since > 0 && ((r.low && r.low > since) || r.top < since)) {
        st.strokes = {};
        st.cursor = 0;
        changed = true;
        continue;
      }
      if (r.meta) st.pageCount = r.meta.pageCount || 1;
      for (const c of r.changes || []) {
        if (c.data) st.strokes[c.id] = c.data;
        else delete st.strokes[c.id];
        if (!st.mine?.[c.id]) st.foreignAt = now();
        changed = true;
      }
      if (typeof r.last === "number" && r.last > since) st.cursor = r.last;
      if (!r.more) break;
    }
    return changed;
  }

  const infosOf = (st) => Object.entries(st.strokes).map(([id, d]) => strokeInfo(id, d)).filter(Boolean);

  /// Striche ins Dokument (wie der Browser): add [{id, data}], remove [id]
  async function sync(st, add, remove) {
    await api("POST", `/api/doc/${st.doc}/sync`, { json: { since: 9e15, add, remove } });
    st.mine = st.mine || {};
    for (const a of add) {
      st.mine[a.id] = 1;
      st.strokes[a.id] = a.data;
    }
    for (const id of remove) {
      delete st.strokes[id];
      delete st.mine[id];
    }
  }

  async function wireIds(wires) {
    const { strokeID } = await import("./latex.mjs");
    return wires.map((w) => {
      const data = JSON.stringify(w);
      return { id: strokeID(w), data };
    });
  }

  /// Ein Eintrag in Schreibschrift unten auf die Liste
  async function addEntry(st, text, meta) {
    const c = cfg();
    const font = loadFont();
    const infos = infosOf(st);
    const { color, pen } = penOf(infos);
    let spot = placeNext(infos, st.pageCount, 1);
    const lines = wrap(font, text, c.groesse, PAGE_W - spot.x - 2 * GRID);
    if (lines.length > 1) spot = placeNext(infos, st.pageCount, lines.length);
    if (spot.newPage) {
      // Eine Seite mehr (gleicher Seitenstand: die App lässt die Seitenzahl nur wachsen, siehe SyncEngine)
      const m = (await api("GET", "/api/library")).data.docs.find((d) => d.id === st.doc) || meta;
      const { strokeSeq, hasPDF, ...rest } = m;
      const count = Math.max(Number(m.pageCount) || 1, spot.page + 1);
      await api("PUT", `/api/library/${st.doc}`, { json: { ...rest, pageCount: count, modified: now() / 1000 } });
      st.pageCount = count;
    }
    const wires = [];
    let box = null;
    lines.forEach((line, i) => {
      const r = lineStrokes(font, line, { x: spot.x + (i ? GRID : 0), baseline: spot.baseline + i * GRID, size: c.groesse,
        pen, color, seed: now() + i });
      wires.push(...r.strokes);
      if (r.box) box = box ? [Math.min(box[0], r.box[0]), Math.min(box[1], r.box[1]), Math.max(box[2], r.box[2]),
        Math.max(box[3], r.box[3])] : r.box;
    });
    if (!wires.length) return null;
    const add = await wireIds(wires);
    await sync(st, add, []);
    const xh = loadFont().xHeight * c.groesse / 1000;
    const entry = { id: randomUUID(), text, done: false, page: spot.page, box, strokes: add.map((a) => a.id), strike: [],
      mid: r2(spot.baseline - xh / 2), own: true };
    st.entries.push(entry);
    return entry;
  }

  async function setDone(st, entry, done) {
    if (done && !entry.done) {
      const { color, pen } = penOf(infosOf(st));
      const w = strikeStroke({ x0: entry.box[0] - 3, x1: entry.box[2] + 3, y: entry.mid ?? (entry.box[1] + entry.box[3]) / 2,
        pen, color, seed: now() });
      const add = await wireIds([w]);
      await sync(st, add, []);
      entry.strike = [...(entry.strike || []), add[0].id];
      entry.strokes = [...entry.strokes, add[0].id];
      entry.done = true;
    } else if (!done && entry.done) {
      const gone = (entry.strike || []).filter((id) => st.strokes[id]);
      if (gone.length) await sync(st, [], gone);
      const g = new Set(entry.strike || []);
      entry.strokes = entry.strokes.filter((id) => !g.has(id));
      entry.strike = [];
      entry.done = false;
    }
  }

  /// Was beim letzten Lesen bekannt war: Striche der Einträge und die übergangenen
  function unknownStrokes(st) {
    const known = new Set([...(st.ignored || []), ...st.entries.flatMap((e) => e.strokes)]);
    const alive = Object.keys(st.strokes);
    const unknown = alive.filter((id) => !known.has(id));
    const aliveSet = new Set(alive);
    const lost = [...known].filter((id) => !aliveSet.has(id));
    return { unknown, lost };
  }

  /// Die Liste mit Claude lesen
  async function read(st, title) {
    const c = cfg();
    const bin = findClaude();
    if (!bin) throw new Error("Claude Code fehlt am Mac");
    const infos = infosOf(st);
    const byId = new Map(infos.map((s) => [s.id, s]));
    const grps = groups(infos);
    const work = path.join(DIR, "lesen", st.key);
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true });
    if (!grps.length) return { entries: [], ignored: [] };
    const font = loadFont();
    const pages = [...new Set(grps.map((g) => g.page))].sort((a, b) => a - b);
    const files = [];
    for (const p of pages) {
      const frame = { y: pageTop(p), h: A4H };
      const strokes = infos.filter((s) => s.page === p).map((s) => W.compactStroke(st.strokes[s.id])).filter(Boolean);
      for (const g of grps.filter((g) => g.page === p)) {
        const lab = lineStrokes(font, String(g.n), { x: g.x0, baseline: Math.max(frame.y + 8, g.y0 - 1.5), size: 13, pen: 1.1,
          color: [0.85, 0.08, 0.1, 1], jitter: 0, seed: g.n });
        for (const w of lab.strokes) {
          const cs = W.compactStroke(JSON.stringify(w));
          if (cs) strokes.push(cs);
        }
      }
      const name = `seite-${p + 1}.pdf`;
      fs.writeFileSync(path.join(work, name), W.pagePDF({ frame, strokes, label: `Seite ${p + 1}` }));
      files.push(name);
    }
    const before = st.entries.filter((e) => e.text).map((e) => `${e.done ? "[x]" : "[ ]"} ${e.text}`);
    const prompt = [
      `Liste „${title}“: ${files.join(", ")} (Nummern 1 bis ${grps.length}).`,
      before.length ? `Zuletzt gelesen (zum Vergleich der Schreibweise; inzwischen kann sich etwas geändert haben):\n${before.join("\n")}` : "",
    ].filter(Boolean).join("\n\n");
    const caps = claudeCaps ? await claudeCaps(bin) : {};
    const args = ["-p", prompt, "--output-format", "json", "--tools", "Read", "--allowedTools", "Read",
      ...(caps.dontAsk ? ["--permission-mode", "dontAsk"] : []), "--strict-mcp-config",
      "--append-system-prompt", LESEN_SYSTEM(title), "--max-turns", "10", "--session-id", randomUUID(),
      ...(c.effort ? ["--effort", c.effort] : []), ...(c.model ? ["--model", c.model] : [])];
    const res = parseResult(await runClaude(bin, args, work, c.minuten, null, null, null, false));
    if (!res.ok) throw new Error(res.error || "Claude hat nicht geantwortet");
    const reading = parseReading(res.text);
    if (!reading) throw new Error("Antwort ohne JSON");
    return buildEntries(reading, grps, byId, st.entries);
  }

  async function publish(st, title) {
    const entries = st.entries.map((e) => ({ id: e.id, text: e.text, done: !!e.done, page: e.page, box: e.box }));
    await api("PUT", `/api/listen/${st.key}`, { json: { title, doc: st.doc, entries, read: st.read || null, error: st.error || null } });
    st.published = true;
  }

  async function step(why) {
    const c = cfg();
    const lists = await configured(why === "Start");
    const all = (await api("GET", "/api/listen")).data;
    let next = Infinity;
    for (const [key, L] of Object.entries(lists)) {
      let st = state.lists[key];
      if (!st || st.doc !== L.doc) {
        st = state.lists[key] = { key, doc: L.doc, cursor: 0, strokes: {}, entries: [], ignored: [], mine: {}, pageCount: 1 };
        log(`Listen: „${L.title}“ ist die Liste ${key}`);
      }
      st.key = key;
      let dirty = !all.listen[key] || all.listen[key].doc !== L.doc || !st.published;
      await pull(st);
      // Aufträge
      for (const op of all.ops.filter((o) => o.liste === key)) {
        try {
          if (op.kind === "add") {
            const e = await addEntry(st, op.text, L.meta);
            log(`Listen: ${key} + „${op.text}“${e ? "" : " (nichts zu schreiben)"}`);
          } else {
            const e = st.entries.find((x) => x.id === op.entry);
            if (e) {
              await setDone(st, e, op.kind === "check");
              log(`Listen: ${key} „${e.text}“ ${op.kind === "check" ? "abgehakt" : "wieder offen"}`);
            }
          }
        } catch (e) {
          log(`Listen: Auftrag ${op.kind} in ${key} gescheitert:`, e.message);
          if (e.status && e.status < 500) {
            // Etwa die Liste am Server weg: den Auftrag verwerfen
          } else {
            save();
            next = Math.min(next, now() + 60000);
            continue;
          }
        }
        await api("DELETE", `/api/listen/ops/${op.id}`);
        dirty = true;
      }
      // Lesen, wenn er etwas geschrieben oder weggenommen hat und seither Ruhe ist
      const { unknown, lost } = unknownStrokes(st);
      if (unknown.length || lost.length) {
        const quietUntil = (st.foreignAt || 0) + c.ruheSekunden * 1000;
        const pauseUntil = st.failedAt ? st.failedAt + c.fehlerPauseSekunden * 1000 : 0;
        const at = Math.max(quietUntil, pauseUntil);
        if (at > now()) {
          next = Math.min(next, at);
        } else {
          const t0 = now();
          try {
            const r = await read(st, L.title);
            st.entries = r.entries;
            st.ignored = r.ignored;
            st.read = now() / 1000;
            st.error = null;
            st.failedAt = 0;
            log(`Listen: ${key} gelesen in ${Math.round((now() - t0) / 1000)} s: ${r.entries.length} Einträge, ` +
              `${r.entries.filter((e) => e.done).length} erledigt`);
          } catch (e) {
            st.error = String(e.message || e).slice(0, 200);
            st.failedAt = now();
            log(`Listen: ${key} lesen gescheitert:`, st.error);
            next = Math.min(next, now() + c.fehlerPauseSekunden * 1000);
          }
          dirty = true;
          // Während des Lesens Geschriebenes: gleich noch einmal ansehen
          again = true;
        }
      }
      if (dirty) await publish(st, L.title);
      save();
    }
    if (next < Infinity) wakeIn(next - now());
  }

  return { wake, state: () => state };
}

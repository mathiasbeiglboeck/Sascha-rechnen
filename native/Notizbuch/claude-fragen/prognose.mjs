// BetterNotes – Prognose: wie lange Claude noch braucht, bis die letzte offene Frage beantwortet ist (Mathias' Wunsch
// 19.12.: „a small countdown on the side of the menu, which is displaying the expected time until the last question is
// resolved“).
//
// Claude selbst sagt vorher nicht, wie lange es nachdenken wird; die Schätzung kommt aus der Erfahrung. Der Helfer
// merkt sich, wie lange jede beantwortete Frage dauerte (dauer.json, je Art: Ask, Edit, Annotate …, Stufe, Ort und ob
// nebenher), und schätzt daraus:
// - eine Frage, die noch wartet: die übliche Dauer (Median) ihrer Art;
// - eine Frage, an der Claude schon arbeitet: der Median dessen, was Fragen ihrer Art, die schon so lange liefen, noch
//   brauchten (bedingter Median der Restdauer). Läuft sie länger als fast alle bisher, ein Drittel der bisherigen
//   Laufzeit (mindestens 20 s, höchstens bis zur Frist des Helfers).
// Die Warteschlange spielt planen() nach den Regeln des Helfers durch (eine Spur der Reihe nach, höchstens `parallel`
// gleichzeitig, Fragen nebenher), so ergibt sich je offener Frage, wann sie voraussichtlich fertig ist. Das schickt der
// Helfer an den Server (PUT /api/asks/prognose), die App zählt bis zur spätesten herunter.
//
// Am Anfang, ohne eigene Messungen, liest der Helfer seine Protokolle (helfer.log, helfer.log.1) ein: Dort steht zu jeder
// beantworteten Frage, wie lange sie dauerte (ausProtokoll). Fehlt auch das, gelten die Vorgaben unten.
//
// Auswertung von Hand (etwa am Mac): node prognose.mjs ~/Library/Application\ Support/BetterNotes-Helfer/helfer.log.1 \
//   ~/Library/Application\ Support/BetterNotes-Helfer/helfer.log
// gibt je Art und Stufe Anzahl, Median und Quartile aus (nur Zahlen, keine Titel).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/// Arten von Fragen und Aufträgen: ask (Ask, ∞), edit (Edit in LaTeX: ändert die Quelle), notes (Annotate in anderen
/// Dokumenten: Notizen ins Dokument), annotate (Annotate in LaTeX), suggest (Suggestion), typeset (Typeset), fotos (Text
/// bzw. Vortrag aus Fotos), undo (Undo Edit), neu (neues LaTeX-Dokument aus Fotos), approve/discard (ältere Apps)
export const ARTEN = ["ask", "edit", "notes", "annotate", "suggest", "typeset", "fotos", "undo", "neu", "approve", "discard"];
export const STUFEN = ["quick", "thorough", "fast"];

/// Vorgaben in Sekunden, solange es zu einer Art und Stufe keine drei Messungen gibt. Gemessen am Protokoll des Pro
/// (396 Antworten, 12.–19.12.2026, Mediane): Ask schnell 26 / gründlich 65 / eilig 18, Edit 28 / 155 / 23, Typeset 34,
/// Text aus Fotos 55, Undo 7, Suggestion gründlich 138. Die übrigen (Notizen, Annotate, neues Dokument) geschätzt
export const VORGABEN = {
  ask: { quick: 30, thorough: 90, fast: 20 },
  edit: { quick: 30, thorough: 160, fast: 25 },
  notes: { quick: 40, thorough: 150, fast: 25 },
  annotate: { quick: 45, thorough: 160, fast: 30 },
  suggest: { quick: 45, thorough: 140, fast: 30 },
  typeset: { quick: 35, thorough: 60, fast: 25 },
  fotos: { quick: 55, thorough: 120, fast: 40 },
  undo: { quick: 10, thorough: 10, fast: 10 },
  neu: { quick: 150, thorough: 300, fast: 100 },
  approve: { quick: 30, thorough: 60, fast: 25 },
  discard: { quick: 15, thorough: 30, fast: 15 },
};

/// So viele Messungen behält der Helfer je Schlüssel (die jüngsten), so viele braucht ein Median mindestens
const BEHALTEN = 40, MINDESTENS = 3;
/// Untergrenze der Restdauer einer laufenden Frage (Sekunden): Solange sie läuft, ist sie nicht schon fertig
const REST_MIN = 5;

/// Median (bei gerader Anzahl das Mittel der beiden mittleren); null bei leerer Liste
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/// Quantil q (0…1) mit linearer Interpolation; null bei leerer Liste
export function quantil(xs, q) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

const stufeVon = (effort) => (effort === "thorough" || effort === "fast" ? effort : "quick");

/// Die Merkmale einer offenen Frage, aus denen sich ihre Dauer schätzen lässt: {art, stufe, ort, nebenher}.
/// ask: wie in /api/asks/open ({mode, effort, undo, doc}); route: aus routeOf ({lx, topic}); ort: latex (Dokument eines
/// LaTeX-Projekts), thema (übriges Dokument eines Projekt-Ordners), dok (eigener Chat des Dokuments)
export function merkmale(ask, route = {}, nebenher = false, neuDoc = "neu-aus-fotos") {
  const ort = route?.lx ? "latex" : route?.topic ? "thema" : "dok";
  let art;
  if (ask?.undo) art = "undo";
  else if (ask?.doc === neuDoc || ask?.mode === "neu") art = "neu";
  else if (!ask?.mode) art = "ask";
  else if (ask.mode === "write") art = ort === "latex" ? "edit" : "notes";
  else art = ARTEN.includes(ask.mode) ? ask.mode : "edit";
  return { art, stufe: stufeVon(ask?.effort), ort, nebenher: Boolean(nebenher) };
}

const schluessel = (m) => `${m.art}|${m.stufe}|${m.ort}|${m.nebenher ? "n" : "h"}`;

/// Schätzer aus Messungen: proben = {Schlüssel: [[t, Sekunden], …]} (t: ms seit 1970, die jüngsten zuletzt)
export function schaetzer(proben, vorgaben = VORGABEN) {
  const teile = (k) => {
    const [art, stufe, ort, n] = k.split("|");
    return { art, stufe, ort, nebenher: n === "n" };
  };
  const eintraege = Object.entries(proben || {}).map(([k, v]) => ({ m: teile(k), v: Array.isArray(v) ? v : [] }));
  /// Messungen der Stufen von genau bis grob: dieselbe Art, Stufe, Ort und nebenher; dann gleich ob nebenher; dann gleich
  /// wo (auch „?“: aus dem Protokoll, Ort unbekannt). Je Stufe die jüngsten BEHALTEN·2
  const stufen = (m) => [
    (e) => e.m.art === m.art && e.m.stufe === m.stufe && e.m.ort === m.ort && e.m.nebenher === m.nebenher,
    (e) => e.m.art === m.art && e.m.stufe === m.stufe && e.m.ort === m.ort,
    (e) => e.m.art === m.art && e.m.stufe === m.stufe,
  ].map((passt) => eintraege.filter(passt).flatMap((e) => e.v)
    .sort((a, b) => a[0] - b[0]).slice(-BEHALTEN * 2).map((p) => p[1]));
  const vorgabe = (m) => vorgaben[m.art]?.[m.stufe] ?? vorgaben.ask[m.stufe] ?? 60;
  /// Übliche Dauer (Sekunden) einer Frage mit diesen Merkmalen
  const dauer = (m) => {
    for (const xs of stufen(m)) if (xs.length >= MINDESTENS) return median(xs);
    return vorgabe(m);
  };
  /// Wie lange eine Frage, die schon `seit` Sekunden läuft, voraussichtlich noch braucht. frist: ab wann der Helfer sie
  /// abbricht (Sekunden ab Beginn), oder null
  const rest = (m, seit, frist = null) => {
    let r = null;
    for (const xs of stufen(m)) {
      const laenger = xs.filter((d) => d > seit);
      if (laenger.length >= MINDESTENS) {
        r = median(laenger) - seit;
        break;
      }
    }
    if (r === null) {
      const d = dauer(m);
      r = seit < d ? d - seit : Math.max(20, seit / 3);
    }
    if (frist) r = Math.min(r, Math.max(20, frist - seit));
    return Math.max(REST_MIN, r);
  };
  return { dauer, rest };
}

/// Die Warteschlange durchspielen, nach den Regeln von scan() im Helfer. Zeiten in ms seit 1970.
/// laufend: [{id, lanes, lane, side, ende}] die Aufträge in Arbeit (lanes: die Spuren, die er belegt; nebenher keine),
///   ende: wann er voraussichtlich fertig ist
/// warten: [{id, created, ab, lanes, lane, frage, dauer}] die offenen Fragen (ohne Lernwörter und Vokabelfotos): ab: ab
///   wann der Helfer sie nehmen darf (zurückgestellte später); frage: eine Frage ohne Auftrag (darf nebenher laufen);
///   dauer(nebenher): geschätzte Dauer in Sekunden
/// Ergebnis: Map Kennung → voraussichtliches Ende (auch für die laufenden)
export function planen({ jetzt, laufend = [], warten = [], pauseBis = 0, parallel = 3, nebenherMax = 2 }) {
  const ende = new Map();
  const sim = laufend.map((j) => ({ ...j, lanes: j.side ? [] : j.lanes || [] }));
  for (const j of sim) ende.set(j.id, j.ende);
  // Reihenfolge wie am Server: die älteste zuerst
  const rest = [...warten].sort((a, b) => a.created - b.created || String(a.id).localeCompare(String(b.id)));
  let T = jetzt;
  for (let runde = 0; rest.length && runde < 2000; runde++) {
    if (T >= pauseBis) {
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a.ab > T) continue;
        if (sim.length >= parallel) break;
        const halter = sim.find((j) => !j.side && j.lanes.some((l) => a.lanes.includes(l)));
        let side = false;
        if (halter) {
          // Eine Frage wartet nicht auf einen beschäftigten Claude: Ein zweiter beantwortet sie nebenher
          const daneben = sim.filter((j) => j.side && j.lane === a.lane).length;
          if (!a.frage || daneben >= nebenherMax) continue;
          side = true;
        }
        const e = T + Math.max(1, a.dauer(side)) * 1000;
        sim.push({ id: a.id, lanes: side ? [] : a.lanes, lane: a.lane, side, ende: e });
        ende.set(a.id, e);
        rest.splice(i--, 1);
      }
    }
    if (!rest.length) break;
    // Weiter zum nächsten Ereignis: ein Auftrag wird fertig, eine zurückgestellte Frage wird fällig, die Pause endet
    const naechste = [...sim.map((j) => j.ende), ...rest.map((a) => a.ab), pauseBis].filter((t) => t > T);
    if (!naechste.length) break;
    T = Math.min(...naechste);
    for (let i = sim.length - 1; i >= 0; i--) if (sim[i].ende <= T) sim.splice(i, 1);
  }
  return ende;
}

/// Messungen aus dem Protokoll des Helfers (Text von helfer.log): je beantworteter Frage {t, art, stufe, ort, nebenher,
/// sek}. Was sich nicht sicher einordnen lässt (Annotate in LaTeX ohne Änderung, unbekannte Zeilen), fehlt; ort ist "?",
/// wenn das Protokoll es nicht sagt (dann zählt die Messung nur, wo der Ort gleich ist)
export function ausProtokoll(text) {
  const fragen = new Map();
  const aus = [];
  const zeile = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([0-9A-Fa-f-]{36}) (.*)$/;
  for (const z of String(text).split("\n")) {
    const m = zeile.exec(z);
    if (!m) continue;
    const [, zeit, id, rest] = m;
    const t = Date.parse(zeit);
    if (rest.startsWith("übernommen: ")) {
      const was = rest.slice(12);
      let f;
      if (/^(Vokabelfoto|Lernwort)/.test(was)) f = null;
      else if (was.startsWith("neues LaTeX-Dokument")) f = { art: "neu", stufe: "quick" };
      else if (was.startsWith("Rückgängig in")) f = { art: "undo", stufe: "quick" };
      else {
        const stufe = /, gründlich(,|$)/.test(was) ? "thorough" : /, eilig \(−\)(,|$)/.test(was) ? "fast"
          : /, schnell(,|$)/.test(was) ? "quick" : null;
        f = stufe ? {
          stufe, schreibt: /, schreibt ins Dokument(,|$)/.test(was), fotos: /, (ein Foto|\d+ Fotos)( |,|$)/.test(was),
          nebenher: /, nebenher \(/.test(was),
        } : null;
      }
      if (f) fragen.set(id, { ...f, t0: t, ort: "?" });
      else fragen.delete(id);
      continue;
    }
    const f = fragen.get(id);
    if (!f) continue;
    if (rest.startsWith("LaTeX-Auftrag umgesetzt")) {
      f.ort = "latex";
      f.geaendert = true;
    } else if (rest.startsWith("LaTeX-Vorschlag geschrieben")) {
      f.ort = "latex";
      f.vorschlag = true;
    } else if (rest.startsWith("Themenordner ")) {
      f.ort = "thema";
    } else {
      const fertig = /^(beantwortet|rückgängig gemacht) nach (\d+) s\b/.exec(rest);
      if (!fertig) continue;
      fragen.delete(id);
      let art = f.art;
      if (!art) {
        if (f.fotos) art = "fotos";
        else if (f.vorschlag) art = "suggest";
        else if (f.geaendert) art = f.schreibt ? "edit" : "typeset";
        // Schreibt ins Dokument, ohne die Quelle zu ändern: Notizen (anderes Dokument) oder Annotate in LaTeX; nicht
        // sicher zu trennen
        else if (f.schreibt) art = null;
        else art = "ask";
      }
      if (!art) continue;
      aus.push({ t, art, stufe: f.stufe, ort: f.ort, nebenher: Boolean(f.nebenher), sek: Number(fertig[2]) });
    }
  }
  return aus;
}

/// Messungen in der Form von dauer.json: {Schlüssel: [[t, Sekunden], …]}
export function alsProben(liste) {
  const proben = {};
  for (const p of liste) {
    const k = schluessel(p);
    (proben[k] = proben[k] || []).push([p.t, p.sek]);
  }
  for (const k of Object.keys(proben)) proben[k] = proben[k].sort((a, b) => a[0] - b[0]).slice(-BEHALTEN);
  return proben;
}

/// Für den Helfer: Messungen in HOME/dauer.json (beim ersten Mal aus den Protokollen), Schätzen, Merken
export function create({ HOME, log = () => {}, now = Date.now }) {
  const DATEI = path.join(HOME, "dauer.json");
  let proben = null;
  const laden = () => {
    if (proben) return proben;
    try {
      const d = JSON.parse(fs.readFileSync(DATEI, "utf8"));
      proben = d && typeof d.proben === "object" && d.proben ? d.proben : {};
    } catch {
      // Noch keine eigenen Messungen: aus den Protokollen (ältere zuerst)
      const liste = [];
      for (const name of ["helfer.log.1", "helfer.log"]) {
        try {
          liste.push(...ausProtokoll(fs.readFileSync(path.join(HOME, name), "utf8")));
        } catch {}
      }
      proben = alsProben(liste);
      speichern();
      log(`Prognose: ${liste.length} Antwortzeiten aus dem Protokoll übernommen`);
    }
    return proben;
  };
  const speichern = () => {
    try {
      const tmp = DATEI + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, proben }));
      fs.renameSync(tmp, DATEI);
    } catch (e) {
      log("Prognose: dauer.json nicht geschrieben:", e.message);
    }
  };
  let s = null;
  const sch = () => (s = s || schaetzer(laden()));
  return {
    /// Eine Frage ist beantwortet: m (merkmale), sek ihre Dauer
    merken(m, sek) {
      if (!Number.isFinite(sek) || sek <= 0) return;
      const k = schluessel(m);
      const p = laden();
      p[k] = [...(p[k] || []), [now(), Math.round(sek)]].slice(-BEHALTEN);
      s = null;
      speichern();
    },
    dauer: (m) => sch().dauer(m),
    rest: (m, seit, frist) => sch().rest(m, seit, frist),
  };
}

// Von Hand: Auswertung der Protokolle (nur Zahlen)
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const liste = process.argv.slice(2).flatMap((f) => ausProtokoll(fs.readFileSync(f, "utf8")));
  const gruppen = new Map();
  for (const p of liste) {
    for (const k of [`${p.art} ${p.stufe}`, `${p.art} ${p.stufe} ${p.ort}${p.nebenher ? " nebenher" : ""}`]) {
      gruppen.set(k, [...(gruppen.get(k) || []), p.sek]);
    }
  }
  const tage = liste.length ? Math.round((liste.at(-1).t - liste[0].t) / 86400000) : 0;
  console.log(`${liste.length} beantwortete Fragen über ${tage} Tage`);
  console.log("Art Stufe [Ort]".padEnd(36), "n".padStart(4), "p25".padStart(6), "Median".padStart(7), "p75".padStart(6),
    "p90".padStart(6), "max".padStart(6), "(Sekunden)");
  for (const [k, xs] of [...gruppen].sort()) {
    const r = (x) => String(Math.round(x)).padStart(6);
    console.log(k.padEnd(36), String(xs.length).padStart(4), r(quantil(xs, 0.25)), r(median(xs)).padStart(7),
      r(quantil(xs, 0.75)), r(quantil(xs, 0.9)), r(Math.max(...xs)));
  }
}

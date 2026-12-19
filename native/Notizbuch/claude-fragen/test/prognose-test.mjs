// Prognose (prognose.mjs, Wunsch 19.12.): Schätzen aus Messungen, bedingte Restdauer, Durchspielen der Warteschlange,
// Messungen aus dem Protokoll. Ohne Server und ohne Claude:
//   node native/Notizbuch/claude-fragen/test/prognose-test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const P = await import(path.join(S, "..", "prognose.mjs"));
let passes = 0, failures = 0;
const ok = (c, m, x) => { if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x) : ""); } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

console.log("Median und Quantile");
ok(P.median([]) === null, "leer: null");
ok(P.median([5]) === 5, "eins");
ok(P.median([3, 1, 2]) === 2, "ungerade");
ok(P.median([4, 1, 3, 2]) === 2.5, "gerade: Mittel der beiden mittleren");
ok(near(P.quantil([10, 20, 30, 40, 50], 0.25), 20), "p25");
ok(near(P.quantil([10, 20, 30, 40], 0.5), 25), "p50 interpoliert");

console.log("Merkmale");
const m = (ask, route, side) => P.merkmale(ask, route, side);
ok(JSON.stringify(m({ mode: null, effort: "quick" }, {})) === JSON.stringify({ art: "ask", stufe: "quick", ort: "dok", nebenher: false }), "Ask im Dokument");
ok(m({ mode: "write", effort: "thorough" }, { lx: {} }).art === "edit", "write in LaTeX = edit");
ok(m({ mode: "write", effort: "thorough" }, { lx: {} }).stufe === "thorough", "Stufe gründlich");
ok(m({ mode: "write" }, { topic: {} }).art === "notes" && m({ mode: "write" }, { topic: {} }).ort === "thema", "write anderswo = notes, Ort thema");
ok(m({ mode: "annotate", effort: "fast" }, { lx: {} }).art === "annotate", "annotate");
ok(m({ mode: "suggest" }, { lx: {} }).art === "suggest", "suggest");
ok(m({ mode: "write", undo: true }, { lx: {} }).art === "undo", "Rückgängig");
ok(m({ doc: "neu-aus-fotos", mode: null }, {}).art === "neu", "neues Dokument aus Fotos");
ok(m({ mode: "unbekannt" }, {}).art === "edit", "unbekannte Art: wie ein Auftrag");
ok(m({ mode: null, effort: "seltsam" }, {}, true).stufe === "quick" && m({ mode: null }, {}, true).nebenher, "unbekannte Stufe = quick, nebenher");

console.log("Schätzen");
const t = (i) => 1_800_000_000_000 + i * 1000;
const proben = {
  "ask|quick|latex|h": [[t(1), 20], [t(2), 30], [t(3), 40], [t(4), 50], [t(5), 300]],
  "ask|quick|dok|h": [[t(6), 10]],
  "ask|thorough|?|h": [[t(7), 400], [t(8), 500], [t(9), 600]],
  "edit|quick|latex|h": [[t(10), 100], [t(11), 200]],
};
const s = P.schaetzer(proben);
ok(s.dauer({ art: "ask", stufe: "quick", ort: "latex", nebenher: false }) === 40, "genau: Median 40", s.dauer({ art: "ask", stufe: "quick", ort: "latex", nebenher: false }));
ok(s.dauer({ art: "ask", stufe: "quick", ort: "latex", nebenher: true }) === 40, "nebenher ohne eigene: wie ohne");
ok(s.dauer({ art: "ask", stufe: "quick", ort: "dok", nebenher: false }) === 35, "zu wenige im Dokument: alle Orte (Median 35)", s.dauer({ art: "ask", stufe: "quick", ort: "dok", nebenher: false }));
ok(s.dauer({ art: "ask", stufe: "thorough", ort: "latex", nebenher: false }) === 500, "Ort aus dem Protokoll unbekannt: zählt bei allen Orten");
ok(s.dauer({ art: "edit", stufe: "quick", ort: "latex", nebenher: false }) === P.VORGABEN.edit.quick, "zwei Messungen: Vorgabe");
ok(s.dauer({ art: "typeset", stufe: "fast", ort: "latex", nebenher: false }) === P.VORGABEN.typeset.fast, "nichts: Vorgabe");
const aq = { art: "ask", stufe: "quick", ort: "latex", nebenher: false };
ok(s.rest(aq, 0) === 40, "Rest am Anfang = Median");
ok(s.rest(aq, 25) === 20, "nach 25 s: Median von 30, 40, 50, 300 = 45, Rest 20", s.rest(aq, 25));
ok(s.rest(aq, 45) === 20, "nach 45 s: nur zwei längere (50, 300), Rückfall: ein Drittel der Laufzeit, mindestens 20 s", s.rest(aq, 45));
const s2 = P.schaetzer({ ...proben, "ask|quick|dok|h": [[t(6), 10], [t(12), 120], [t(13), 200]] });
ok(s2.rest(aq, 45) === 115, "mit Messungen anderer Orte: Median der längeren (50, 120, 200, 300) = 160, Rest 115", s2.rest(aq, 45));
const lang = s.rest(aq, 900);
ok(lang === 300, "länger als alle: ein Drittel der Laufzeit", lang);
ok(s.rest(aq, 900, 960) === 60, "höchstens bis zur Frist", s.rest(aq, 900, 960));
ok(s.rest(aq, 990, 960) === 20, "Frist schon um: 20 s", s.rest(aq, 990, 960));
ok(s.rest({ art: "typeset", stufe: "quick", ort: "latex", nebenher: false }, 59) >= 5, "nie unter 5 s");
// Jüngste Messungen zählen: alte fallen bei vielen neuen heraus
const viele = { "ask|fast|dok|h": [...Array(100)].map((_, i) => [t(i), i < 30 ? 1000 : 10]) };
ok(P.schaetzer(viele).dauer({ art: "ask", stufe: "fast", ort: "dok", nebenher: false }) === 10, "nur die jüngsten 80 zählen");

console.log("Warteschlange durchspielen");
const J = 1_800_000_000_000;
const frage = (id, created, lanes, { frage: f = true, dauer = 60, dauerNebenher = dauer, ab = J } = {}) =>
  ({ id, created, ab, lanes, lane: lanes[0], frage: f, dauer: (side) => (side ? dauerNebenher : dauer) });
{
  // Leer
  ok(P.planen({ jetzt: J }).size === 0, "nichts offen: nichts");
  // Eine Frage, Spur frei: startet jetzt
  const e = P.planen({ jetzt: J, warten: [frage("a", 1, ["dokument:A"], { dauer: 30 })] });
  ok(e.get("a") === J + 30000, "freie Spur: jetzt + Dauer");
}
{
  // Ein Edit läuft im Projekt (noch 100 s), dahinter ein zweites Edit derselben Spur und eine Frage (nebenher)
  const laufend = [{ id: "e1", lanes: ["projekt:P", "dokument:X"], lane: "projekt:P", side: false, ende: J + 100000 }];
  const warten = [
    frage("e2", 1, ["projekt:P", "dokument:X"], { frage: false, dauer: 200 }),
    frage("q1", 2, ["projekt:P", "dokument:X"], { frage: true, dauer: 50, dauerNebenher: 40 }),
  ];
  const e = P.planen({ jetzt: J, laufend, warten });
  ok(e.get("e1") === J + 100000, "laufendes Edit: sein Ende");
  ok(e.get("q1") === J + 40000, "Frage nebenher: gleich, mit der Dauer nebenher", e.get("q1"));
  ok(e.get("e2") === J + 300000, "zweites Edit: nach dem ersten", e.get("e2"));
}
{
  // Aufträge derselben Spur der Reihe nach, verschiedene Spuren gleichzeitig, höchstens 3
  const warten = [
    frage("a1", 1, ["dokument:A"], { frage: false, dauer: 100 }),
    frage("a2", 2, ["dokument:A"], { frage: false, dauer: 100 }),
    frage("b", 3, ["dokument:B"], { dauer: 100 }),
    frage("c", 4, ["dokument:C"], { dauer: 100 }),
    frage("d", 5, ["dokument:D"], { dauer: 10 }),
  ];
  const e = P.planen({ jetzt: J, warten, parallel: 3 });
  ok(e.get("a1") === J + 100000 && e.get("b") === J + 100000 && e.get("c") === J + 100000, "drei gleichzeitig");
  ok(e.get("a2") === J + 200000, "a2 nach a1 (dieselbe Spur)", e.get("a2"));
  ok(e.get("d") === J + 110000, "d wartet auf einen freien Platz (vor a2, ist älter? nein: a2 ist älter, kommt aber erst an seine Spur)", e.get("d"));
}
{
  // Älteste zuerst: Werden zwei Plätze frei, nimmt der Helfer die älteste wartende Frage
  const laufend = [
    { id: "x", lanes: ["dokument:X"], lane: "dokument:X", side: false, ende: J + 10000 },
  ];
  const warten = [frage("neu", 9, ["dokument:N"], { dauer: 5 }), frage("alt", 1, ["dokument:O"], { dauer: 5 })];
  const e = P.planen({ jetzt: J, laufend, warten, parallel: 1 });
  ok(e.get("alt") === J + 15000 && e.get("neu") === J + 20000, "nach Alter, nicht nach Reihenfolge der Liste", [e.get("alt"), e.get("neu")]);
}
{
  // Zurückgestellt (Nutzungslimit) und Pause
  const warten = [frage("p", 1, ["dokument:P"], { dauer: 60, ab: J + 3600000 })];
  const e = P.planen({ jetzt: J, warten });
  ok(e.get("p") === J + 3660000, "zurückgestellte Frage: ab ihrer Zeit", e.get("p"));
  const e2 = P.planen({ jetzt: J, warten: [frage("q", 1, ["dokument:Q"], { dauer: 60 })], pauseBis: J + 600000 });
  ok(e2.get("q") === J + 660000, "Pause am Nutzungslimit: nach der Pause", e2.get("q"));
}
{
  // Nebenher höchstens nebenherMax je Spur; Nebenher-Fragen zählen bei parallel mit
  const laufend = [{ id: "e", lanes: ["projekt:P"], lane: "projekt:P", side: false, ende: J + 500000 }];
  const warten = [
    frage("q1", 1, ["projekt:P"], { dauer: 30 }),
    frage("q2", 2, ["projekt:P"], { dauer: 30 }),
    frage("q3", 3, ["projekt:P"], { dauer: 30 }),
  ];
  const e = P.planen({ jetzt: J, laufend, warten, parallel: 5, nebenherMax: 2 });
  ok(e.get("q1") === J + 30000 && e.get("q2") === J + 30000, "zwei nebenher gleich");
  ok(e.get("q3") === J + 60000, "die dritte, sobald einer der zweiten frei ist", e.get("q3"));
  const e2 = P.planen({ jetzt: J, laufend, warten, parallel: 2, nebenherMax: 2 });
  ok(e2.get("q2") === J + 60000, "parallel 2: nur einer nebenher, der nächste danach", e2.get("q2"));
  const e3 = P.planen({ jetzt: J, laufend, warten, parallel: 5, nebenherMax: 0 });
  ok(e3.get("q1") === J + 530000, "nebenher aus: Fragen warten auf die Spur", e3.get("q1"));
}
{
  // Die Dokument-Spur allein hält auch: eine Frage zum selben Dokument über einen anderen Weg wartet
  const laufend = [{ id: "e", lanes: ["projekt:P", "dokument:X"], lane: "projekt:P", side: false, ende: J + 100000 }];
  const warten = [frage("a", 1, ["dokument:X"], { frage: false, dauer: 10 })];
  ok(P.planen({ jetzt: J, laufend, warten }).get("a") === J + 110000, "dasselbe Dokument: der Reihe nach");
}

console.log("Aus dem Protokoll");
const id = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`.toUpperCase();
const log = [
  `2026-12-19T13:41:00.000Z ${id(1)} übernommen: „bass as max entropy“, Seite 40, gründlich, gleichzeitig mit einem anderen Auftrag`,
  `2026-12-19T13:41:01.000Z ${id(1)} Unterlagen: Frage, Seite, PDF`,
  `2026-12-19T13:50:00.000Z ${id(1)} beantwortet nach 540 s (1200 Zeichen)`,
  `2026-12-19T13:42:00.000Z ${id(2)} übernommen: „Paper“, Seite 3, schnell, schreibt ins Dokument`,
  `2026-12-19T13:43:00.000Z ${id(2)} LaTeX-Auftrag umgesetzt in Exciting Games (git abc1234), 3 Striche weggeräumt`,
  `2026-12-19T13:44:00.000Z ${id(2)} beantwortet nach 120 s (300 Zeichen)`,
  `2026-12-19T13:45:00.000Z ${id(3)} übernommen: „Paper“, Seite 3, eilig (−), nebenher (zweiter Claude, der Claude von „Paper“ arbeitet noch)`,
  `2026-12-19T13:45:20.000Z ${id(3)} beantwortet nach 20 s (100 Zeichen), nebenher`,
  `2026-12-19T13:46:00.000Z ${id(4)} übernommen: Lernwort, lesen, 1. Versuch`,
  `2026-12-19T13:46:05.000Z ${id(4)} beantwortet nach 5 s (10 Zeichen)`,
  `2026-12-19T13:47:00.000Z ${id(5)} übernommen: „me“, Seite 1, schnell`,
  `2026-12-19T13:47:01.000Z ${id(5)} Themenordner me (Notizbuch-Ordner „me“)`,
  `2026-12-19T13:47:30.000Z ${id(5)} beantwortet nach 29 s (500 Zeichen)`,
  `2026-12-19T13:48:00.000Z ${id(6)} übernommen: „Paper“, Seite 2, schnell`,
  `2026-12-19T13:48:10.000Z ${id(6)} LaTeX-Vorschlag geschrieben in Paper (git def5678)`,
  `2026-12-19T13:49:00.000Z ${id(6)} beantwortet nach 60 s (200 Zeichen)`,
  `2026-12-19T13:50:00.000Z ${id(7)} übernommen: „Notizen“, Seite 5, schnell, schreibt ins Dokument`,
  `2026-12-19T13:51:00.000Z ${id(7)} beantwortet nach 60 s (200 Zeichen), 3 Notizen ins Dokument`,
  `2026-12-19T13:52:00.000Z ${id(8)} übernommen: Rückgängig in „Paper“ (write)`,
  `2026-12-19T13:52:09.000Z ${id(8)} rückgängig gemacht nach 9 s: git abc1234 zurück in paper.tex`,
  `2026-12-19T13:53:00.000Z ${id(9)} übernommen: „Paper“, Seite 4, schnell, 2 Fotos vom Vortrag, ans Ende`,
  `2026-12-19T13:54:00.000Z ${id(9)} LaTeX-Auftrag umgesetzt in Paper (git 0000000), 0 Striche weggeräumt`,
  `2026-12-19T13:55:00.000Z ${id(9)} beantwortet nach 120 s (200 Zeichen)`,
  `2026-12-19T13:56:00.000Z ${id(10)} übernommen: „Paper“, Seite 4, schnell`,
  `2026-12-19T13:56:10.000Z ${id(10)} PDF am Server noch vor der letzten Seitenänderung, neuer Versuch in 5 s`,
  `2026-12-19T13:56:16.000Z ${id(10)} übernommen: „Paper“, Seite 4, gründlich`,
  `2026-12-19T13:58:16.000Z ${id(10)} beantwortet nach 120 s (200 Zeichen)`,
  `2026-12-19T13:59:00.000Z ${id(11)} übernommen: „Paper“, Seite 4, schnell`,
  `2026-12-19T13:59:30.000Z ${id(11)} gescheitert: irgendwas`,
  `kaputte Zeile ohne Zeit`,
  `2026-12-19T14:00:00.000Z gestartet (Node 22)`,
  `2026-12-19T14:01:00.000Z ${id(12)} übernommen: „Paper“, Seite 2, schnell`,
  `2026-12-19T14:02:00.000Z ${id(12)} LaTeX-Auftrag umgesetzt in Paper (git 1111111), 0 Striche weggeräumt`,
  `2026-12-19T14:02:30.000Z ${id(12)} beantwortet nach 90 s (200 Zeichen)`,
].join("\n");
const aus = P.ausProtokoll(log);
const by = (n) => aus.find((p) => p.t === Date.parse(log.split("\n").find((z) => z.includes(id(n)) && /(beantwortet|rückgängig gemacht) nach/.test(z)).slice(0, 24)));
ok(aus.length === 9, "neun Messungen (ohne Lernwort, Gescheitertes, Notizen ohne sichere Art)", aus.length);
ok(by(1)?.art === "ask" && by(1).stufe === "thorough" && by(1).sek === 540 && by(1).ort === "?", "Ask+ (Ort unbekannt)", by(1));
ok(by(2)?.art === "edit" && by(2).ort === "latex" && by(2).sek === 120, "Edit in LaTeX", by(2));
ok(by(3)?.art === "ask" && by(3).stufe === "fast" && by(3).nebenher, "Ask− nebenher", by(3));
ok(by(5)?.ort === "thema", "Themenordner", by(5));
ok(by(6)?.art === "suggest", "Suggestion", by(6));
ok(!aus.some((p) => p.sek === 60 && p.art !== "suggest"), "Notizen ohne LaTeX-Zeile: weggelassen (Annotate oder notes)");
ok(by(8)?.art === "undo" && by(8).sek === 9, "Rückgängig", by(8));
ok(by(9)?.art === "fotos" && by(9).ort === "latex", "Fotos vom Vortrag", by(9));
ok(by(10)?.stufe === "thorough" && by(10).sek === 120, "neu übernommen: die letzte Übernahme zählt", by(10));
ok(by(12)?.art === "typeset", "LaTeX-Änderung ohne schreibt ins Dokument: Typeset", by(12));
const pr = P.alsProben(aus);
ok(pr["ask|thorough|?|h"]?.[0]?.[1] === 540 && pr["ask|fast|?|n"]?.length === 1, "als Proben je Schlüssel", Object.keys(pr));

console.log("Im Helfer: dauer.json, beim ersten Mal aus dem Protokoll");
{
  const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bn-prognose-"));
  fs.writeFileSync(path.join(HOME, "helfer.log.1"), log.split("\n").slice(0, 10).join("\n"));
  fs.writeFileSync(path.join(HOME, "helfer.log"), log.split("\n").slice(10).join("\n"));
  const zeilen = [];
  let jetzt = J;
  const pg = P.create({ HOME, log: (...a) => zeilen.push(a.join(" ")), now: () => jetzt });
  const edit = { art: "edit", stufe: "quick", ort: "latex", nebenher: false };
  ok(pg.dauer(edit) === P.VORGABEN.edit.quick, "ein Edit gemessen: noch die Vorgabe");
  ok(zeilen.some((z) => z.includes("Antwortzeiten aus dem Protokoll")), "Protokoll eingelesen", zeilen);
  ok(fs.existsSync(path.join(HOME, "dauer.json")), "dauer.json angelegt");
  pg.merken(edit, 100);
  jetzt += 1000;
  pg.merken(edit, 140);
  ok(pg.dauer(edit) === 120, "drei Edits: Median 120", pg.dauer(edit));
  const pg2 = P.create({ HOME, now: () => jetzt });
  ok(pg2.dauer(edit) === 120, "nach einem Neustart aus dauer.json");
  fs.writeFileSync(path.join(HOME, "dauer.json"), "kaputt");
  const pg3 = P.create({ HOME, now: () => jetzt });
  ok(pg3.dauer(edit) === P.VORGABEN.edit.quick, "dauer.json kaputt: wieder aus dem Protokoll");
  pg3.merken(edit, NaN);
  pg3.merken(edit, -1);
  ok(JSON.parse(fs.readFileSync(path.join(HOME, "dauer.json"), "utf8")).proben["edit|quick|latex|h"].length === 1, "ungültige Dauern nicht gemerkt");
  for (let i = 0; i < 60; i++) pg3.merken(edit, 10 + i);
  ok(JSON.parse(fs.readFileSync(path.join(HOME, "dauer.json"), "utf8")).proben["edit|quick|latex|h"].length === 40, "höchstens 40 je Schlüssel");
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(`\n${passes} ok, ${failures} FAIL`);
process.exit(failures ? 1 : 0);

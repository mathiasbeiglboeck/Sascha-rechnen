// Test der Bausteine für Sati in der Claude-App (Wunsch 24.12.) ohne Server: wohin eine Notiz vom Connector in ein
// Notizbuch kommt (annotate.mjs placeInNotebook), was Claude darüber erfährt (noteReport), wie Text unten an eine Datei
// kommt (projekte.mjs appendText).
//   node native/Notizbuch/claude-fragen/test/notiz-test.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const A = await import(path.join(S, "..", "annotate.mjs"));
const P = await import(path.join(S, "..", "projekte.mjs"));
const T = await import(path.join(S, "..", "tinte.mjs"));
let passes = 0, failures = 0;
const ok = (c, m, x) => {
  if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ""); }
};
const near = (a, b, eps = 0.01) => Math.abs(a - b) < eps;
const { A4_H, GAP, PAGE_W } = A;
const top = (i) => GAP + i * (A4_H + GAP);
const G = PAGE_W / 30;
const box = (page, y0, y1, x0 = 60, x1 = 500) => ({ x0, x1, y0: top(page) + y0, y1: top(page) + y1 });
const h = (n) => () => n;

console.log("== placeInNotebook: leeres Notizbuch");
let r = A.placeInNotebook({ boxes: [], pageCount: 1, height: h(100) });
ok(r.page === 0 && !r.below && near(r.x, 2 * G) && near(r.y, top(0) + 2 * G) && near(r.width, PAGE_W - 3 * G) && r.flow && r.pages === 1,
  "oben auf Seite 1, zwei Karos eingerückt", r);

console.log("== Ohne seite: unter das zuletzt Geschriebene des Dokuments");
r = A.placeInNotebook({ boxes: [box(0, 100, 300, 40), box(1, 50, 200, 70)], pageCount: 2, height: h(100) });
ok(r.page === 1 && r.below && near(r.y, top(1) + 200 + 0.6 * G) && near(r.x, 70) && r.flow, "letzte beschriebene Seite, links bündig mit seiner Schrift", r);
r = A.placeInNotebook({ boxes: [box(0, 100, 300, 5)], pageCount: 1, height: h(100) });
ok(near(r.x, G), "nie näher als ein Karo am Rand", r);
r = A.placeInNotebook({ boxes: [box(0, 100, 300, 300)], pageCount: 1, height: h(100) });
ok(near(r.x, 3 * G) && near(r.width, PAGE_W - 4 * G), "höchstens drei Karos eingerückt", r);
r = A.placeInNotebook({ boxes: [box(0, 100, 300)], pageCount: 4, height: h(100) });
ok(r.page === 0 && r.below && r.pages === 4, "leere Seiten danach zählen nicht als beschrieben", r);
r = A.placeInNotebook({ boxes: [box(0, 100, 200), { x0: 10, x1: 20, y0: NaN, y1: 5 }, null], pageCount: 1, height: h(10) });
ok(r.page === 0 && near(r.y, top(0) + 200 + 0.6 * G), "kaputte Rahmen werden übergangen", r);

console.log("== Mit seite");
const three = [box(0, 100, 300), box(1, 100, 900), box(2, 50, 100)];
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: 0, height: h(200) });
ok(r.page === 0 && r.below && near(r.y, top(0) + 300 + 0.6 * G) && !r.flow, "Seite 1: darunter, darf nicht weiterlaufen", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: 1, height: h(400), line: 18 });
ok(r.error && /Seite 2/.test(r.error) && /Platz für etwa 8 Zeilen/.test(r.error) && /braucht etwa 23 Zeilen/.test(r.error) && /neue_seite/.test(r.error),
  "zu wenig Platz auf einer Seite mitten im Dokument: Fehler mit Zahlen", r);
r = A.placeInNotebook({ boxes: [box(0, 100, A4_H - 10), box(1, 50, 60)], pageCount: 2, page: 0, height: h(18), line: 18 });
ok(r.error && /kein Platz mehr, die Notiz braucht etwa 1 Zeile,/.test(r.error), "Seite ganz voll: kein Platz mehr", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: 2, height: h(2000), line: 18 });
ok(r.page === 2 && r.flow && !r.error, "letzte beschriebene Seite: darf auf die nächsten weiterlaufen", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: 3, height: h(100) });
ok(r.page === 3 && !r.below && r.flow && near(r.y, top(3) + 2 * G), "seite = Seitenzahl + 1: die leere danach", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: 4, height: h(100) });
ok(r.error && /höchstens 4/.test(r.error), "weiter hinten: Fehler", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, page: -1, height: h(100) });
ok(r.error && /ab 1/.test(r.error), "keine Seite 0", r);
r = A.placeInNotebook({ boxes: [box(0, 100, 300), box(2, 100, 300)], pageCount: 3, page: 1, height: h(100) });
ok(r.page === 1 && !r.below && near(r.y, top(1) + 2 * G) && !r.flow, "leere Seite zwischen beschriebenen: oben", r);

console.log("== neue_seite");
r = A.placeInNotebook({ boxes: three, pageCount: 5, fresh: true, height: h(100) });
ok(r.page === 3 && !r.below && near(r.y, top(3) + 2 * G), "nach der letzten beschriebenen (die gibt es schon, leer)", r);
r = A.placeInNotebook({ boxes: three, pageCount: 3, fresh: true, height: h(100) });
ok(r.page === 3 && r.pages === 3 && r.flow, "eine Seite mehr als das Dokument hat (kommt beim Zeichnen dazu)", r);
r = A.placeInNotebook({ boxes: [], pageCount: 1, fresh: true, height: h(100) });
ok(r.page === 0, "leeres Dokument: Seite 1", r);

console.log("== Unten nur ein Rest frei");
const bottom = A4_H * (1 - 0.02);
r = A.placeInNotebook({ boxes: [box(0, 100, bottom - 40)], pageCount: 1, height: h(300), line: 18 });
ok(r.page === 1 && !r.below && near(r.y, top(1) + 2 * G), "weniger als drei Zeilen frei: oben auf der nächsten Seite", r);
r = A.placeInNotebook({ boxes: [box(0, 100, bottom - 40)], pageCount: 1, height: h(20), line: 18 });
ok(r.page === 0 && r.below, "eine kurze Notiz passt noch", r);
r = A.placeInNotebook({ boxes: [box(0, 100, bottom - 200)], pageCount: 1, height: h(300), line: 18 });
ok(r.page === 0 && r.below && r.flow, "genug für den Anfang: beginnt hier und läuft weiter", r);

console.log("== Strich über die Seitengrenze");
r = A.placeInNotebook({ boxes: [{ x0: 50, x1: 400, y0: top(0) + 900, y1: top(1) + 80 }], pageCount: 2, height: h(50) });
ok(r.page === 1 && r.below && near(r.y, top(1) + 80 + 0.6 * G), "zählt auf beiden Seiten, unten auf der zweiten", r);

console.log("== Mit echter Schrift gemessen");
const font = T.loadTextFont(T.DEFAULT_TEXT_FONT);
const math = await T.loadMath();
const em = T.NOTE_EM.normal;
const height = (text) => (width) => T.layoutNote(text, { width, em, font, math }).height;
const long = Array.from({ length: 90 }, (_, i) => `Zeile ${i + 1}: $x_${i}$`).join("\n\n");
r = A.placeInNotebook({ boxes: [box(0, 100, 300)], pageCount: 1, height: height(long), line: 1.42 * em });
ok(r.page === 0 && r.flow && r.below, "lange Notiz am Ende: beginnt unter der Schrift", r);
const note = { page: r.page, x: r.x / PAGE_W, y: (r.y - top(r.page)) / A4_H, w: r.width / PAGE_W, text: long, color: "blue", size: "normal", em };
const wires = A.notesToWires([note], { heights: Array(r.pages).fill(A4_H), grow: r.flow, font, math, seed: 7 });
const pages = [...new Set(wires.wires.map((w) => A.strokePage(w)))].sort((a, b) => a - b);
ok(wires.pages >= 2 && pages[0] === 1 && pages.at(-1) === wires.pages && wires.wires.every((w) => w.by === "claude"),
  `läuft über ${wires.pages} Seiten, alle Striche gekennzeichnet`, { pages, n: wires.pages });
const firstY = Math.min(...wires.wires.flatMap((w) => w.p.map((q) => q[1])));
ok(firstY > top(0) + 300, "nichts über seiner Schrift", firstY);

console.log("== noteReport");
let t = A.noteReport({ title: "Notizen", first: 3, last: 3, below: true, grow: false, pages: 3 }, 12);
ok(t === "Steht in „Notizen“ auf Seite 3, unter dem Geschriebenen, als Claudes Tinte (12 Striche).", "eine Seite, darunter", t);
t = A.noteReport({ title: "Notizen", first: 4, last: 4, below: false, grow: true, pages: 4 }, 5);
ok(t === "Steht in „Notizen“ oben auf Seite 4 (die war leer), als Claudes Tinte (5 Striche). Das Dokument hat jetzt 4 Seiten.",
  "neue Seite", t);
t = A.noteReport({ title: "N", first: 2, last: 3, below: true, pages: 3, problems: ["Notiz 1: \\foo unbekannt"] }, 40);
ok(/auf Seite 2 und 3 \(beginnt unter dem Geschriebenen auf Seite 2\)/.test(t) && /Hinweis: \\foo unbekannt\.$/.test(t), "zwei Seiten, Hinweis", t);
t = A.noteReport({ title: "N", first: 1, last: 4, below: false, pages: 4 }, 40);
ok(/auf Seite 1 bis 4 \(beginnt oben auf Seite 1\)/.test(t), "mehrere Seiten", t);

console.log("== appendText");
ok(P.appendText("a", null) === "a\n", "neue oder leere Datei: mit Zeilenende");
ok(P.appendText("a\n", 0x0a) === "a\n", "endet die Datei mit Zeilenende: direkt dahinter");
ok(P.appendText("a", 0x41) === "\na\n", "endet sie ohne: erst eine neue Zeile");
ok(P.appendText("\n## 24.12.\nb", 0x0a) === "\n## 24.12.\nb\n", "Leerzeile davor schreibt Claude selbst");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

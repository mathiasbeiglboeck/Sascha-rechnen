// Test von tinte.mjs und annotate.mjs (Claudes Notizen als Tinte) ohne Server:
//   node native/Notizbuch/claude-fragen/test/tinte-test.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const T = await import(path.join(S, "..", "tinte.mjs"));
const A = await import(path.join(S, "..", "annotate.mjs"));
let passes = 0, failures = 0;
const ok = (c, m, x) => {
  if (c) { passes++; console.log("  ok  ", m); } else { failures++; console.log("  FAIL", m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ""); }
};
const bbox = (paths) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of paths) for (const [x, y] of p) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};

console.log("== MathJax gebündelt");
const t0 = Date.now();
const math = await T.loadMath();
ok(math && typeof math.convert === "function", `geladen (${Date.now() - t0} ms)`);

console.log("== Formeln: jedes Zeichen hat eine Form");
const FORMULAS = String.raw`x^2 + y^2 = r^2
\frac{a+b}{c-d} \le \sqrt{x^2+1}
\int_0^1 f(x)\,dx = \sum_{n=1}^{\infty} \frac{1}{n^2}
\alpha\beta\gamma\delta\epsilon\varepsilon\zeta\eta\theta\vartheta\iota\kappa\lambda\mu\nu\xi\pi\rho\sigma\tau\upsilon\phi\varphi\chi\psi\omega
\Gamma\Delta\Theta\Lambda\Xi\Pi\Sigma\Upsilon\Phi\Psi\Omega
\mathbb{R}^n \to \mathbb{C},\ \mathcal{F}, \mathbf{v}, \mathrm{d}x, \mathfrak{g}, \mathscr{L}
f: X \to Y,\ x \mapsto f(x) \implies A \subseteq B \cup C
\left( \frac{1}{2} \right)^{n} \left[ \frac{a}{b} \right] \left\{ x \in \mathbb{N} : x > 0 \right\}
\lim_{n\to\infty} \left(1+\frac{1}{n}\right)^n = e,\ \sup_{x \in K} |f(x)|,\ \inf, \max, \min, \log \sin x
\begin{pmatrix} a & b \\ c & d \end{pmatrix} \begin{bmatrix} 1 \\ 0 \end{bmatrix}
\hat{x} + \tilde{y} + \bar{z} + \vec{v} + \dot{a} + \ddot{b} + \check{x} + \breve{y} + \acute{a} + \grave{b} + \mathring{A}
\overbrace{a+b+c}^{3} = \underbrace{x+y}_{2},\ \overparen{AB}\ \underparen{CD}
\forall \varepsilon > 0\ \exists \delta > 0: |x-y| < \delta \Rightarrow |f(x)-f(y)| < \varepsilon
\mathbb{E}[X] = \int_\Omega X\, d\mathbb{P},\quad \operatorname{Var}(X) \geq 0
\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0},\ \partial_t u = \Delta u
\|x\|_2 \leq \langle x, y \rangle \cdot \lfloor z \rfloor \lceil w \rceil
a \equiv b \pmod{n},\ x \approx y,\ A \cong B,\ p \neq q
\sqrt[3]{8} = 2,\ \binom{n}{k} = \frac{n!}{k!(n-k)!}
\prod_{i=1}^n x_i \bigcup_{k} A_k \bigcap_j B_j \bigoplus V
\text{für alle } x \text{ gilt } \ldots \cdots \vdots \ddots
\overline{AB} \underline{cd} \overrightarrow{PQ} \xrightarrow{f} \longrightarrow \Longleftrightarrow
\iint \oint \sum\nolimits_{i} \textstyle\sum_{i=1}^n a_i
f'(x) + g''(y) = h^{(3)},\ a^\prime
\{ 1, 2 \} \setminus A,\ \emptyset \neq \varnothing,\ x \perp y \parallel z,\ \pm \mp \times \div \circ \bullet \star
\aleph_0 \hbar \ell \wp \Re \Im \infty \partial \nabla \triangle \square \top \bot \vdash \models
\sqrt{\frac{a^2+b^2}{c^2}} + \sqrt{\sqrt{x}}
\begin{cases} 1 & x > 0 \\ 0 & \text{sonst} \end{cases}
\left| \frac{x}{y} \right| \Bigg( \bigg[ \Big\{ \big\langle x \big\rangle \Big\} \bigg] \Bigg)`.split("\n");
const missing = [];
let slow = 0;
for (const tex of FORMULAS) {
  const t1 = Date.now();
  const lay = T.layoutMath(math, tex, true);
  const res = T.mathPaths(lay);
  slow = Math.max(slow, Date.now() - t1);
  if (res.unknown) missing.push(`${tex.slice(0, 30)}: ${res.missing.map((c) => c.toString(16)).join(" ")}`);
  const b = bbox(res.paths);
  // Alles in der Formel: zwischen ihrer Tiefe und Höhe (mit etwas Spiel für Striche am Rand)
  if (!(b[1] >= -lay.depth - 0.15 && b[3] <= lay.height + 0.15 && b[0] >= lay.x0 - 0.15 && b[2] <= lay.x0 + lay.width + 0.15)) {
    missing.push(`${tex.slice(0, 30)}: außerhalb ${b.map((v) => v.toFixed(2))} vs h ${lay.height.toFixed(2)} d ${lay.depth.toFixed(2)} w ${lay.width.toFixed(2)}`);
  }
}
ok(!missing.length, `${FORMULAS.length} Formeln, keine Zeichen ohne Form, alles im Rahmen der Formel (langsamste ${slow} ms)`, missing);

console.log("== Formeln: Lage");
{
  const lay = T.layoutMath(math, String.raw`\frac{a}{b}`, true);
  const { paths } = T.mathPaths(lay);
  const rule = paths.find((p) => p.length === 2 && Math.abs(p[0][1] - p[1][1]) < 1e-9 && Math.abs(p[0][0] - p[1][0]) > 0.3);
  ok(rule && Math.abs(rule[0][1] - 0.25) < 0.05, "Bruchstrich auf der Mathe-Achse (y nach oben, 0,25 em)", rule);
  const above = paths.filter((p) => p !== rule && Math.min(...p.map((q) => q[1])) > rule[0][1]);
  const below = paths.filter((p) => p !== rule && Math.max(...p.map((q) => q[1])) < rule[0][1]);
  ok(above.length && below.length, "Zähler darüber, Nenner darunter", { above: above.length, below: below.length });
  const sup = T.mathPaths(T.layoutMath(math, "x^2", false));
  const b = bbox(sup.paths);
  ok(b[3] > 0.6 && b[1] > -0.1, "x²: Hochzahl oben, nichts unter der Grundlinie", b);
  const p = T.mathPaths(T.layoutMath(math, String.raw`\left( \frac{1}{2} \right)`, true));
  const tall = p.paths.filter((q) => { const bb = bbox([q]); return bb[3] - bb[1] > 1.5; });
  ok(tall.length === 2, "große Klammern um den Bruch: zwei hohe Striche", tall.length);
}

console.log("== Notiz in Handschrift");
const font = T.loadTextFont();
ok(font.name === "tech" && font.cap > 0.5, "Vorgabe: EMS Tech", font.name);
{
  const lay = T.layoutNote("Hallo **Welt**, $x^2$ und „Zitat“ … – fertig", { width: 400, em: 13, font, math });
  ok(lay.strokes.length > 20 && !lay.problems.length, "eine Zeile mit Fett, Formel, Anführungszeichen und Auslassung", lay.problems);
  ok(lay.strokes.some((s) => s.bold) && lay.strokes.some((s) => !s.bold), "fette und normale Striche");
  ok(lay.height > 13 && lay.height < 13 * 2.2, "eine Zeile hoch", lay.height);
  const b = bbox(lay.strokes.map((s) => s.pts));
  ok(b[0] >= -0.5 && b[2] <= 400 && b[1] >= -1, "innerhalb der Breite, beginnt oben", b);
  const long = T.layoutNote("Ein langer Satz, der umbrechen muss, weil die Notiz nur schmal ist. ".repeat(3), { width: 120, em: 13, font, math });
  ok(long.height > 6 * 13 && bbox(long.strokes.map((s) => s.pts))[2] <= 121, "schmale Notiz bricht um", long.height);
  const blocks = T.layoutNote("Absatz\n\n- eins\n- zwei\n\n$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$\n\n> Zitat\n\n```\ncode()\n```", { width: 300, em: 13, font, math });
  ok(!blocks.problems.length && blocks.height > 6 * 13, "Aufzählung, abgesetzte Formel, Zitat, Code", blocks.problems);
  const noMath = T.layoutNote("Mit $x^2$", { width: 300, em: 13, font, math: null });
  ok(noMath.problems.some((p) => /MathJax fehlt/.test(p)) && noMath.strokes.length > 5, "ohne MathJax: TeX als Text, mit Hinweis", noMath.problems);
  const bad = T.layoutNote("Kaputt: $\\frac{1}{$", { width: 300, em: 13, font, math });
  ok(bad.strokes.length > 5, "kaputte Formel: steht als Text da", bad.problems);
  const felix = T.layoutNote("Schreibschrift", { width: 300, em: 13, font: T.loadTextFont("felix"), math });
  ok(felix.strokes.length > 3 && !felix.problems.length, "Schreibschrift Felix wählbar");
}

console.log("== Farben und Striche");
ok(JSON.stringify(T.inkColor("rot")) === "[0.46,0.008,0,1]" && JSON.stringify(T.inkColor("purple")) === JSON.stringify(T.inkColor("blue")) && JSON.stringify(T.inkColor("quatsch")) === "[0.021,0.275,0.56,1]", "Farben der Leiste, lila und Unbekanntes blau");
{
  const w = T.toWires([{ pts: [[1, 2], [1, 2], [3, 4]], bold: false }, { pts: [[5, 5]], bold: true }], { pen: 1, color: T.inkColor("green") });
  ok(w.length === 2 && w[0].p.length === 2 && w[0].p.every((q) => q.length === 9) && w[0].p[0][3] === 1 && w[1].p.length === 2 && w[1].p[0][3] === 1.7, "Punkte doppelt weg, ein Punkt wird ein kurzer Strich, fett ×1,7", w);
  ok(w[0].ink === "com.apple.ink.pen" && w[0].c[1] === 0.398, "Stift und Farbe wie aus dem Browser", w[0]);
}

console.log("== Notizen auf die Seiten");
{
  const A4 = A.A4_H;
  const fr = A.frames([A4, A4, 500]);
  ok(fr[0].top === 6 && Math.abs(fr[1].top - (12 + A4)) < 1e-9 && Math.abs(fr[2].top - (18 + 2 * A4)) < 1e-9, "Seitenrahmen wie PageLayout (Abstand 6)", fr);
  const notes = [
    { page: 0, x: 0.1, y: 0.5, w: 0.8, text: "Unter dem Auftrag: $a^2+b^2=c^2$", color: "blue" },
    { page: 1, x: 0.84, y: 0.3, w: 0.14, text: "Vorzeichen", color: "red", size: "small", box: [0.1, 0.29, 0.6, 0.32] },
    { page: 1, x: 0.1, y: 0.96, w: 0.8, text: "Lang. ".repeat(200) },
    { page: 7, x: 0.1, y: 0.1, w: 0.5, text: "zu weit" },
  ];
  const r = A.notesToWires(notes, { heights: [A4, A4], grow: true, math });
  ok(r.drawn === 3 && r.skipped === 1 && r.pages === 3, "Notizbuch: lange Notiz geht auf einer neuen Seite weiter, Seite 8 fehlt", { drawn: r.drawn, skipped: r.skipped, pages: r.pages });
  const f3 = A.frames([A4, A4, A4]);
  const on = (i) => r.wires.filter((w) => w.p.every((q) => q[1] >= f3[i].top - 2 && q[1] <= f3[i].top + f3[i].h + 2));
  ok(on(0).length + on(1).length + on(2).length === r.wires.length, "jeder Strich auf einer Seite, keiner im Spalt", r.wires.length);
  ok(on(2).length > 0 && Math.min(...on(2).flatMap((w) => w.p.map((q) => q[1]))) >= f3[2].top + 0.03 * A4, "Fortsetzung oben auf der neuen Seite mit Rand");
  const red = r.wires.filter((w) => w.c[0] === 0.46);
  ok(red.length > 3 && red.every((w) => w.p[0][3] === A.penFor(10)), "rote Randnotiz klein, mit ihrer Strichbreite", red.length);
  const pdf = A.notesToWires([{ page: 0, x: 0.1, y: 0.95, w: 0.8, text: "Lang. ".repeat(200) }], { heights: [A4], grow: false, math });
  ok(pdf.pages === 1, "PDF: keine neuen Seiten", pdf.pages);
}

console.log("== Seitenhöhen aus dem PDF (wie PageLayout.height)");
{
  // Ein kleines PDF von Hand: A4 hoch, A4 gedreht (Rotate 90), CropBox kleiner als die MediaBox
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 /MediaBox [0 0 595.28 841.89] >>",
    "<< /Type /Page /Parent 2 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Rotate 90 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /CropBox [100 100 500 400] >>",
  ];
  let body = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => { offs.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const h = A.pdfHeights(Buffer.from(body, "latin1"));
  ok(h.length === 3 && Math.abs(h[0] - 768 * 841.89 / 595.28) < 0.01 && Math.abs(h[1] - 768 * 595.28 / 841.89) < 0.01 && Math.abs(h[2] - 576) < 0.01, "A4, gedreht, CropBox", h);
}

console.log("== LaTeX-Dokumente: Anmerkungen im Rand neben ihrer Quellzeile (latexNotes)");
{
  const W = 595.276, H = 2000, L0 = 125.8, TW = 343.7, R0 = L0 + TW;
  const sc = 768 / W, fh = H * sc, top0 = 6;
  // Eine hohe Seite: main.tex Zeilen 10…70 je eine gesetzte Zeile (Zeile 30 fehlt: Kommentar), dazu eine Fußnote aus
  // Zeile 15 unten auf der Seite; sections/two.tex Zeilen 1…20 weiter unten
  const rows = [];
  for (let i = 0; i <= 60; i++) {
    if (10 + i === 30) continue;
    rows.push({ page: 1, v: 38 + i * 12, top: 30 + i * 12, bottom: 39.5 + i * 12, x: L0, w: TW, tag: 1, line: 10 + i, n: 40 });
  }
  rows.push({ page: 1, v: 1908, top: 1900, bottom: 1910, x: L0, w: TW, tag: 1, line: 15, n: 20 });
  for (let i = 0; i < 20; i++) rows.push({ page: 1, v: 1008 + i * 12, top: 1000 + i * 12, bottom: 1009.5 + i * 12, x: L0, w: TW, tag: 2, line: 1 + i, n: 40 });
  rows.push({ page: 1, v: 20, top: 12, bottom: 22, x: 10, w: 35, tag: 3, line: 5, n: 3 }); // „p. 1“ aus nb-lang.tex: zählt nicht
  rows.sort((a, b) => a.page - b.page || a.v - b.v);
  const files = new Map([[1, "main.tex"], [2, "sections/two.tex"]]);
  const info = { pages: [{ width: W, height: H }], rows, files, a4rows: null };
  const rowTop = (line) => rows.find((r) => r.tag === 1 && r.line === line).top;
  const yApp = (n) => top0 + n.y * fh;
  const xRight = (R0 + 7) * sc;

  const b = A.textBlock(rows.filter((r) => files.has(r.tag)), W);
  ok(!b.guessed && Math.abs(b.L - L0) < 0.01 && Math.abs(b.R - R0) < 0.01, "Satzspiegel aus den Zeilen", b);

  let r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "sign: $-\\tfrac12$", farbe: "rot" }], { info, file: "main.tex" });
  let n = r.notes[0];
  ok(r.notes.length === 1 && !r.missing.length, "eine Anmerkung", r);
  ok(n.page === 0 && Math.abs(n.x * 768 - xRight) < 0.01, "rechts neben dem Text, mit Abstand", n);
  ok(Math.abs(yApp(n) - (top0 + rowTop(20) * sc - 1)) < 0.01, "auf der Höhe ihrer Zeile", [yApp(n), rowTop(20)]);
  ok(Math.abs(n.w * 768 - (W - 7 - (R0 + 7)) * sc) < 0.01 && n.em === 10 && n.size === "small" && n.color === "red", "Breite bis kurz vor die Kante, klein, rot", n);

  // Seine Schrift im Rand genau dort: Die Anmerkung weicht aus, an den nächsten freien Platz (darüber zählt 1,5-fach)
  const his = { x0: xRight + 10, y0: top0 + (rowTop(20) - 60) * sc, x1: xRight + 60, y1: top0 + (rowTop(20) + 20) * sc };
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "gap" }], { info, file: "main.tex", occupied: [his] });
  ok(Math.abs(yApp(r.notes[0]) - (his.y1 + 3)) < 0.01, "weicht vorhandener Tinte nach unten aus", [yApp(r.notes[0]), his.y1]);
  const his2 = { ...his, y0: top0 + (rowTop(20) - 2) * sc, y1: top0 + (rowTop(20) + 40) * sc };
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "gap" }], { info, file: "main.tex", occupied: [his2] });
  const hGap = A.estimateSize("gap", r.notes[0].w * 768, 10).height;
  ok(Math.abs(yApp(r.notes[0]) + hGap - (his2.y0 - 3)) < 0.01, "knapp darüber, wenn das viel näher ist", [yApp(r.notes[0]) + hGap, his2.y0]);
  // Kein Platz im Rand weit und breit (seine Schrift füllt ihn): bleibt bei der Zeile, im Protokoll vermerkt
  const full = { x0: xRight - 5, y0: top0, x1: 768, y1: top0 + fh };
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "gap" }], { info, file: "main.tex", occupied: [full] });
  ok(Math.abs(yApp(r.notes[0]) - (top0 + rowTop(20) * sc - 1)) < 0.01 && /kein freier Platz/.test(r.problems[0] || ""), "voller Rand: an der Zeile, vermerkt", r.problems);
  // Zwei Anmerkungen zur selben Zeile: die zweite unter der ersten
  r = A.latexNotes([{ datei: "main.tex", zeile: 25, text: "one" }, { datei: "main.tex", zeile: 25, text: "two" }], { info, file: "main.tex" });
  const h1 = A.estimateSize("one", r.notes[0].w * 768, 10).height;
  ok(Math.abs(yApp(r.notes[1]) - (yApp(r.notes[0]) + h1 + 3)) < 0.01, "zweite Anmerkung darunter, nicht darüber", r.notes.map(yApp));

  // Fußnote derselben Zeile unten auf der Seite gehört nicht dazu; ein Kasten umrandet die gesetzten Zeilen
  r = A.latexNotes([{ datei: "main.tex", zeile: 15, bis: 17, text: "x", kasten: true }], { info, file: "main.tex" });
  n = r.notes[0];
  ok(Math.abs(yApp(n) - (top0 + rowTop(15) * sc - 1)) < 0.01, "Fußnote derselben Zeile zählt nicht", yApp(n));
  ok(n.box && Math.abs(n.box[0] - (L0 - 3) / W) < 1e-9 && Math.abs(n.box[1] - (rowTop(15) - 2) / H) < 1e-9 &&
    Math.abs(n.box[2] - (R0 + 3) / W) < 1e-9 && Math.abs(n.box[3] - (rowTop(17) + 9.5 + 2) / H) < 1e-9, "Kasten um die Zeilen 15 bis 17", n.box);

  // Zeile ohne eigene gesetzte Zeile: die davor; jenseits des Endes: die letzte
  r = A.latexNotes([{ datei: "main.tex", zeile: 30, text: "c" }, { datei: "main.tex", zeile: 75, text: "d" }, { datei: "main.tex", zeile: 3, text: "e" }],
    { info, file: "main.tex" });
  ok(Math.abs(yApp(r.notes[0]) - (top0 + rowTop(29) * sc - 1)) < 0.01, "Kommentarzeile: an die Zeile davor", yApp(r.notes[0]));
  ok(Math.abs(yApp(r.notes[1]) - (top0 + rowTop(70) * sc - 1)) < 0.01 && Math.abs(yApp(r.notes[2]) - (top0 + rowTop(10) * sc - 1)) < 0.01,
    "nach dem Ende: an die letzte Zeile; vor dem Anfang: an die erste", r.notes.map(yApp));

  // Dateinamen: ohne Unterordner, mit ./, absolut, ohne Endung; unbekannte fehlen und stehen in missing
  r = A.latexNotes([{ datei: "two.tex", zeile: 3, text: "a" }, { datei: "./sections/two.tex", zeile: 4, text: "b" },
    { datei: "/Users/m/Documents/ClaudeCode/X/sections/two.tex", zeile: 5, text: "c" }, { datei: "sections/two", zeile: 6, text: "d" },
    { datei: "fehlt.tex", zeile: 1, text: "e" }, { zeile: 12, text: "f" }], { info, file: "main.tex" });
  ok(r.notes.length === 5 && r.missing.length === 1 && /fehlt\.tex/.test(r.missing[0].why), "Dateinamen in allen Schreibweisen", r.missing);
  ok(Math.abs(yApp(r.notes[0]) - (top0 + 1024 * sc - 1)) < 0.01, "sections/two.tex, Zeile 3", yApp(r.notes[0]));
  ok(Math.abs(yApp(r.notes[4]) - (top0 + rowTop(12) * sc - 1)) < 0.01, "ohne datei: die Haupt-.tex des Dokuments", yApp(r.notes[4]));

  // Die markierte Stelle: über die Quellzeilen darunter (sourceSpot), sonst die Lage der Frage
  r = A.latexNotes([{ stelle: "markiert", text: "here" }, { text: "auch ohne Angabe" }], { info, spot: { file: "main.tex", from: 40, to: 42 } });
  ok(r.notes.length === 2 && Math.abs(yApp(r.notes[0]) - (top0 + rowTop(40) * sc - 1)) < 0.01, "markierte Stelle über ihre Quellzeilen", r.notes.map(yApp));
  r = A.latexNotes([{ stelle: "markiert", text: "here", kasten: true }], { info, anchor: { page: 0, x: 200, y: 700, w: 150, h: 40 } });
  ok(Math.abs(yApp(r.notes[0]) - (top0 + 700 - 1)) < 0.01 && Math.abs(r.notes[0].box[1] - (700 / sc - 2) / H) < 1e-9, "ohne Quellzeile: an der Lage der Frage", r.notes[0]);

  // Nur ein Kasten (ohne Text): x, y an seiner Ecke
  r = A.latexNotes([{ datei: "main.tex", zeile: 50, kasten: true }], { info, file: "main.tex" });
  ok(r.notes[0].text === "" && Math.abs(r.notes[0].x - r.notes[0].box[0]) < 1e-9 && Math.abs(yApp(r.notes[0]) - (top0 + r.notes[0].box[1] * fh)) < 1e-6,
    "nur ein Kasten", r.notes[0]);
  // Grenzen: höchstens maxNotes, der Rest steht in missing
  r = A.latexNotes([1, 2, 3].map((k) => ({ datei: "main.tex", zeile: 40 + k, text: "n" + k })), { info, maxNotes: 2 });
  ok(r.notes.length === 2 && r.missing.length === 1 && r.missing[0].why === "zu viele Notizen", "höchstens maxNotes", r.missing);
  // Unten auf der Seite: bleibt auf der Seite (rückt nach oben)
  r = A.latexNotes([{ datei: "sections/two.tex", zeile: 20, text: "Lang. ".repeat(400) }], { info, file: "main.tex" });
  const m = A.estimateSize("Lang. ".repeat(400), r.notes[0].w * 768, 10);
  ok(yApp(r.notes[0]) + m.height <= top0 + fh - 2 + 0.01, "bleibt auf der Seite", [yApp(r.notes[0]) + m.height, top0 + fh]);

  // Zweispaltig: linke Spalte links, rechte rechts; schmaler Rand: kleinere Schrift
  const rows2 = [];
  for (let i = 0; i < 30; i++) {
    rows2.push({ page: 1, v: 38 + i * 12, top: 30 + i * 12, bottom: 39.5 + i * 12, x: 50, w: 240, tag: 1, line: 10 + i, n: 30 });
    rows2.push({ page: 1, v: 38 + i * 12, top: 30 + i * 12, bottom: 39.5 + i * 12, x: 305, w: 240, tag: 1, line: 100 + i, n: 30 });
  }
  const info2 = { pages: [{ width: W, height: H }], rows: rows2, files: new Map([[1, "main.tex"]]) };
  r = A.latexNotes([{ datei: "main.tex", zeile: 12, text: "L" }, { datei: "main.tex", zeile: 105, text: "R" }], { info: info2 });
  ok(Math.abs(r.notes[0].x * 768 - 7 * sc) < 0.01 && Math.abs(r.notes[1].x * 768 - (545 + 7) * sc) < 0.01, "zweispaltig: Rand der eigenen Spalte", r.notes.map((q) => q.x * 768));
  ok(r.notes.every((q) => q.em === 8), "schmaler Rand: kleinere Schrift", r.notes.map((q) => q.em));
  r = A.latexNotes([{ datei: "main.tex", zeile: 105, text: "R", rand: "links" }], { info: info2 });
  ok(Math.abs(r.notes[0].x * 768 - 7 * sc) < 0.01, "rand: links wie gewünscht", r.notes[0].x * 768);

  // Stand von vor 6.12. (Zeilen ohne waagrechte Lage): Satzspiegel aus dem A4-Lauf, sonst geschätzt
  const bare = rows.map(({ x, w, ...rest }) => rest);
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "a" }], { info: { ...info, rows: bare, a4rows: rows.map((q) => ({ ...q, page: 1 })) } });
  ok(Math.abs(r.notes[0].x * 768 - xRight) < 0.01, "alter Stand: Ränder aus dem A4-Lauf", r.notes[0].x * 768);
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "a" }], { info: { ...info, rows: bare, a4rows: null } });
  ok(Math.abs(r.notes[0].x * 768 - (0.88 * W + 7) * sc) < 0.01, "ohne jede waagrechte Lage: geschätzt", r.notes[0].x * 768);

  // Abgesetzte Formeln: SyncTeX nennt die Zeile ihres Endes; jede Zeile darin meint die ganze Formel
  const srcLines = ["intro", "\\begin{equation}", "  a = b", "\\end{equation}", "x \\[ y", "z \\]", "$$", "q", "$$",
    "% \\begin{align}", "\\begin{align*} a \\end{align*}", "\\begin{align}", "a &= b \\\\ % \\end{align}", "c &= d", "\\end{align}"];
  const ms = (a, z) => JSON.stringify(A.mathSpan(srcLines, a, z));
  ok(ms(3, 3) === "[2,4]" && ms(1, 1) === "[1,1]" && ms(6, 6) === "[5,6]" && ms(8, 8) === "[7,9]" && ms(10, 11) === "[10,11]" &&
    ms(13, 13) === "[12,15]" && ms(1, 3) === "[1,4]", "Formel-Umgebungen: equation, \\[ \\], $$, Kommentare, align",
    [ms(3, 3), ms(6, 6), ms(8, 8), ms(10, 11), ms(13, 13), ms(1, 3)]);
  const src3 = ["x", "x", "x", "x", "x", "x", "x", "x", "x", "Para one", "Para two", "\\begin{equation}", "  a = b", "\\end{equation}",
    "\\begin{lemma}", "Lemma text", "\\end{lemma}", "", "More text"].join("\n");
  const r3 = [[10, 100, 125.8, 343.7], [11, 112, 125.8, 343.7], [14, 130, 205, 278], [16, 150, 125.8, 343.7], [19, 170, 125.8, 343.7]]
    .map(([line, t, x, w]) => ({ page: 1, v: t + 8, top: t, bottom: t + 9.5, x, w, tag: 1, line, n: 30 }));
  const info3 = { pages: [{ width: W, height: H }], rows: r3, files: new Map([[1, "main.tex"]]), source: (f) => (f === "main.tex" ? src3 : null) };
  const at = (inf, line) => { const q = A.latexNotes([{ datei: "main.tex", zeile: line, text: "t" }], { info: inf }).notes[0]; return Math.round((yApp(q) + 1 - top0) / sc); };
  ok(at(info3, 12) === 130 && at(info3, 13) === 130, "Zeile in einer Formel: neben die Formel", [at(info3, 12), at(info3, 13)]);
  ok(at({ ...info3, source: undefined }, 12) === 112, "ohne Quelle: \\begin{equation} bei der Zeile davor", at({ ...info3, source: undefined }, 12));
  ok(at(info3, 15) === 150, "\\begin{lemma}: die Zeile danach", at(info3, 15));
  const k3 = A.latexNotes([{ datei: "main.tex", zeile: 13, text: "t", kasten: true }], { info: info3 }).notes[0].box;
  ok(Math.abs(k3[0] - 202 / W) < 1e-9 && Math.abs(k3[2] - 486 / W) < 1e-9, "Kasten nur um die Formel", k3);

  // Bis zur Tinte: die Striche liegen im Rand, auf der Höhe der Zeile, mit der kleineren Schrift
  r = A.latexNotes([{ datei: "main.tex", zeile: 20, text: "sign: $-\\tfrac12$", farbe: "rot", kasten: true }],
    { info, file: "main.tex", measure: (t, w, em) => { const l = T.layoutNote(t, { width: w, em, math }); return { height: l.height, width: l.width }; } });
  const ink = A.notesToWires(r.notes, { heights: [fh], grow: false, math });
  const xs = ink.wires.flatMap((w) => w.p.map((q) => q[0])), ys = ink.wires.flatMap((w) => w.p.map((q) => q[1]));
  const textInk = ink.wires.filter((w) => Math.min(...w.p.map((q) => q[0])) >= xRight - 2);
  ok(ink.wires.length > 5 && textInk.length > 3 && Math.max(...textInk.flatMap((w) => w.p.map((q) => q[0]))) <= (W - 7) * sc + 1,
    "Text im rechten Rand", [Math.min(...xs), Math.max(...xs)]);
  ok(Math.min(...ys) >= top0 + (rowTop(20) - 3) * sc && Math.max(...ys) <= top0 + (rowTop(20) + 40) * sc, "auf der Höhe der Zeile", [Math.min(...ys), Math.max(...ys)]);
  ok(textInk.every((w) => w.p[0][3] === A.penFor(10)) && Math.min(...xs) < (L0 - 2) * sc, "Strichbreite der kleinen Schrift, Kasten links um den Text", [textInk[0].p[0][3], Math.min(...xs)]);
  const em8 = A.notesToWires([{ page: 0, x: 0.8, y: 0.1, w: 0.06, text: "abc", em: 8 }], { heights: [fh], grow: false });
  ok(em8.wires.every((w) => w.p[0][3] === A.penFor(8)), "em einer Notiz gilt (Randnotizen)", em8.wires[0]?.p[0][3]);
}

console.log("== Claudes Tinte: Kennzeichen und Entfernen (Wunsch 9.12.)");
{
  const { strokeID } = await import(path.join(S, "..", "latex.mjs"));
  const A4 = A.A4_H;
  const r = A.notesToWires([{ page: 0, x: 0.1, y: 0.2, w: 0.5, text: "Hallo $x^2$" }], { heights: [A4], grow: false, math });
  ok(r.wires.length > 3 && r.wires.every((w) => w.by === "claude"), "jeder Strich von Claude trägt by: claude", r.wires[0]);
  const { by, ...plain } = r.wires[0];
  ok(by === A.CLAUDE_BY && strokeID(r.wires[0]) === strokeID(plain), "die ID hängt nicht am Kennzeichen");

  const tr = (x) => A.takeRemoval(x);
  let t = tr("Ich entferne sie.\n\n```entfernen\n{\"alle\": true}\n```");
  ok(t.text === "Ich entferne sie." && t.request?.all === true, "Block mit alle: weg aus dem Text, alles", t);
  t = tr("Seite 3 und 4.\n```entfernen\n{\"seiten\": [4, 3, 3]}\n```");
  ok(t.text === "Seite 3 und 4." && !t.request.all && JSON.stringify(t.request.pages) === "[3,4]", "Seiten sortiert, ohne Doppelte", t);
  t = tr("Gut.\n```entfernen {\"seite\": 2}```");
  ok(t.text === "Gut." && JSON.stringify(t.request.pages) === "[2]", "JSON in der Zeile des Blockanfangs, eine Seite", t);
  t = tr("```entfernen\n{\"pages\": \"3-5, 8\"}\n```");
  ok(JSON.stringify(t.request.pages) === "[3,4,5,8]", "Seiten als Text mit Bereich", t);
  t = tr("Text\n```Entfernen\n{\"alle\": true}");
  ok(t.text === "Text" && t.request.all, "nicht geschlossen, groß geschrieben", t);
  ok(tr("nur Text").request === null && tr("nur Text").text === "nur Text", "ohne Block: nichts");
  t = tr("```entfernen\n{\"seiten\": [\"x\"]}\n```");
  ok(t.request && !t.request.all && t.request.pages.length === 0, "unklare Seiten: nichts (nicht alles)", t);
  ok(tr("```entfernen\n{\"alle\": false}\n```").request === null, "alle: false heißt nichts");
  t = tr("Satz.\n```entfernen\n{\"alle\":true}\n```\n```notizen\n[]\n```");
  ok(t.request.all && t.text.includes("```notizen"), "Block mit Notizen bleibt im Text", t);

  // Seite eines Strichs: Notizbuch (A4 ohne Ende) und PDF (Seitenhöhen)
  const at = (y) => ({ p: [[10, y - 5], [20, y + 5]] });
  ok([at(100), at(A4 + 20), at(2 * A4 + 100)].map((w) => A.strokePage(w)).join() === "1,2,3", "Notizbuch: Seite nach der Mitte des Strichs");
  ok([at(100), at(600), at(900)].map((w) => A.strokePage(w, [500, 300])).join() === "1,2,3", "PDF: nach den Seitenhöhen, danach eine Seite mehr");

  ok(A.removalNote({ removed: 12, total: 12 }, { all: true, pages: [] }).includes("entfernt: 12 Striche"), "Hinweis: wie viel");
  ok(A.removalNote({ removed: 1, total: 3 }, { all: false, pages: [2] }).includes("auf Seite 2 entfernt: 1 Strich"), "Hinweis: Seite, Einzahl");
  ok(A.removalNote({ removed: 0, total: 0 }, { all: true, pages: [] }).includes("nicht gekennzeichnet"), "Hinweis: nichts gekennzeichnet, ältere Notizen");
  ok(A.removalNote({ removed: 0, total: 4 }, { all: false, pages: [3, 5] }).includes("Auf den Seiten 3 und 5 steht keine"), "Hinweis: auf diesen Seiten nichts",
    A.removalNote({ removed: 0, total: 4 }, { all: false, pages: [3, 5] }));
  ok(A.removalNote({ removed: 0, total: 0 }, { all: false, pages: [] }).includes("nicht klar"), "Hinweis: Seiten unklar");
  ok(A.removalNote({ error: "offline" }, { all: true, pages: [] }).includes("offline"), "Hinweis: Fehler");

  // removeInk gegen einen nachgebauten Server: Seiten in Stücken, gelöschte Striche, Sicherung
  const fs = await import("node:fs");
  const os = await import("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tinte-entfernen-"));
  const mk = (y, mine) => JSON.stringify({ ink: "com.apple.ink.pen", c: [0, 0, 0, 1], p: at(y).p, ...(mine ? { by: "claude" } : {}) });
  const server = new Map([["c1", mk(100, true)], ["c2", mk(300, true)], ["c3", mk(A4 + 50, true)], ["m1", mk(120, false)], ["m2", mk(A4 + 60, false)]]);
  const calls = [];
  const api = async (method, url, opts = {}) => {
    calls.push([method, url]);
    if (method === "GET") {
      const since = Number(new URL(url, "http://x").searchParams.get("since"));
      const list = [...server].map(([id, data], i) => ({ seq: i + 1, id, data }));
      if (since === 0) list.unshift({ seq: 0.5, id: "gone", data: null });
      const page = list.filter((c) => c.seq > since).slice(0, 2);
      return { data: { changes: page, more: page.length === 2, last: page.at(-1)?.seq ?? since, top: list.length } };
    }
    for (const id of opts.json.remove) server.delete(id);
    return { data: { changes: [] } };
  };
  const ink = A.create({ api, log: () => {}, getConfig: () => ({}) });
  const job = { doc: { id: "doc1", hasPDF: false } };
  let res = await ink.removeInk(job, {}, { all: false, pages: [2] }, dir);
  ok(res.removed === 1 && res.total === 3 && !server.has("c3") && server.has("m2") && server.has("c1"), "nur Seite 2, nur Claudes Strich", { res, left: [...server.keys()] });
  res = await ink.removeInk(job, {}, { all: true, pages: [] }, dir);
  ok(res.removed === 2 && [...server.keys()].join() === "m1,m2", "alles von Claude weg, seine Striche bleiben", [...server.keys()]);
  const backups = fs.readdirSync(path.join(dir, "claude-tinte-entfernt"));
  const saved = backups.flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, "claude-tinte-entfernt", f), "utf8")));
  ok(backups.length === 2 && saved.length === 3 && saved.every((x) => JSON.parse(x.data).by === "claude"), "Sicherung je Mal, mit id und Daten", backups);
  res = await ink.removeInk(job, {}, { all: true, pages: [] }, dir);
  ok(res.removed === 0 && res.total === 0, "danach nichts mehr", res);
  res = await ink.removeInk({ doc: { id: "doc1", hasPDF: true } }, { pdf: "dokument.pdf", pdfOld: true }, { all: false, pages: [1] }, dir);
  ok(res.pagesUnknown === true, "PDF vom Stand vor der Seitenänderung: Seiten unbekannt", res);
  const n = calls.length;
  res = await ink.removeInk(job, {}, { all: false, pages: [] }, dir);
  ok(res.removed === 0 && calls.length === n, "unklare Seiten: fragt den Server gar nicht");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

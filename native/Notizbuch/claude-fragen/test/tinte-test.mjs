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

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

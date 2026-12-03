// Test für latex.mjs: Schreib-Budget und Mindestabstand zwischen Setzläufen (ohne LaTeX, ohne Server)
// node test/latex-budget-test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "../latex.mjs";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "budget-"));
process.env.BETTERNOTES_HELFER_HOME = home;
let t = Date.parse("2026-12-03T10:00:00Z");
const logs = [];
const X = L.create({ api: async () => ({}), upload: async () => {}, log: (...a) => logs.push(a.join(" ")),
  getConfig: () => ({ latex: { wurzeln: [home] } }), now: () => t });
let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) ok++; else { bad++; console.log("FEHLER:", name); } };

check("Start: 60 s", X.gapMs() === 60000);
X.spend(1000, 0); // 5.002 Zeilen
check("Zeilen gezählt", X.budget().zeilen === 5002 && X.budget().striche === 1000);
check("gespeichert", JSON.parse(fs.readFileSync(path.join(home, "schreib-budget.json"), "utf8")).zeilen === 5002);
X.spend(4000, 0);
check("ab 25.000: 10 min", X.gapMs() === 600000);
X.spend(5000, 500);
check("ab 50.000: 1 h", X.gapMs() === 3600000);
check("im Protokoll", logs.some((l) => l.includes("stündlich")));
X.spend(0, 0);
check("nichts geschrieben: unverändert", X.budget().striche === 10500);
t = Date.parse("2026-12-04T00:00:01Z"); // neuer Tag (UTC)
check("neuer Tag: zurück auf 0", X.budget().zeilen === 0 && X.gapMs() === 60000);
fs.rmSync(home, { recursive: true, force: true });
console.log(`${ok} bestanden, ${bad} fehlgeschlagen`);
process.exit(bad ? 1 : 0);

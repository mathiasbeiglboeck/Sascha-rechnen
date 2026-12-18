#!/usr/bin/env node
// Jedes Modul, das der Helfer neben sich lädt (auch über andere Module), muss einrichten.sh in den Ordner des Helfers
// kopieren: Der Helfer läuft dort, nicht im Repo, und ein fehlendes Modul fällt still aus (18.12.: markierung.mjs fehlte,
// die Erkennung des Durchgestrichenen wäre am Mac ohne Meldung weggeblieben). Liest nur Dateien, braucht keinen Server.
//   node native/Notizbuch/claude-fragen/test/einrichten-test.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sh = fs.readFileSync(path.join(DIR, "einrichten.sh"), "utf8");
const copied = new Set([...sh.matchAll(/"\$HERE\/([\w./-]+)"/g)].map((m) => m[1]));

// Alle relativen Importe: import … from "./x.mjs", import("./x.mjs"), import(new URL("./x.mjs", import.meta.url))
const IMPORT = /(?:from\s+|import\(\s*(?:new URL\(\s*)?)["']\.\/([\w./-]+\.mjs)["']/g;
const seen = new Set();
const queue = ["helfer.mjs"];
while (queue.length) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  const src = fs.readFileSync(path.join(DIR, file), "utf8");
  for (const m of src.matchAll(IMPORT)) queue.push(path.posix.join(path.posix.dirname(file), m[1]));
}

let ok = 0, failed = 0;
for (const file of [...seen].sort()) {
  if (file === "helfer.mjs" || copied.has(file)) {
    ok++;
    console.log(`ok   einrichten.sh kopiert ${file}`);
  } else {
    failed++;
    console.log(`FAIL einrichten.sh kopiert ${file} nicht (der Helfer lädt es neben sich)`);
  }
}
if (!seen.has("markierung.mjs")) {
  failed++;
  console.log("FAIL der Helfer lädt markierung.mjs nicht mehr (Test anpassen?)");
} else ok++;
console.log(`${ok} ok, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);

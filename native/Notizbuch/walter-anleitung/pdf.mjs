// Druckfassung der Walter-Anleitung: anleitung.html -> Notizbuch-Anleitung-Walter.pdf (A4, Seitenzahlen unten).
//   node native/Notizbuch/walter-anleitung/pdf.mjs [Ausgabe.pdf]
// Braucht Playwright mit Chromium (in der Cloud vorhanden; am Mac nicht nötig, dort nur das fertige PDF holen).
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// require statt import: so findet node Playwright auch über NODE_PATH (globale Installation)
const { chromium } = createRequire(import.meta.url)("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || path.join(here, "Notizbuch-Anleitung-Walter.pdf");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("file://" + path.join(here, "anleitung.html"));
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: out,
    format: "A4",
    preferCSSPageSize: true,
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate:
      '<div style="width:100%;font-family:Inter,Arial,sans-serif;font-size:8pt;color:#8e8e93;text-align:center;">' +
      'Notizbuch – Anleitung für Walter · Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>',
  });
  console.log(out);
} finally {
  await browser.close();
}

// Eingang für das Bündel tinte/mathjax.mjs (siehe tools/tinte-bauen.mjs): MathJax 3 (TeX → SVG) ohne Browser.
// Gebraucht wird nur die Lage jedes Zeichens, nicht seine Form: tinte.mjs zeichnet an diese Stellen eigene Striche.
// Darum enthält das Bündel keine Umrisse der Schrift (beim Bauen entfernt), nur ihre Maße.

import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/braket/BraketConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js";
import "mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js";
import "mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js";

export const PACKAGES = ["base", "ams", "newcommand", "noundefined", "boldsymbol", "braket", "cancel", "color",
  "mathtools", "textmacros", "upgreek", "configmacros"];

/// Ein Umsetzer: convert(tex, display) gibt den SVG-Baum als einfache Objekte zurück ({t: Tag, a: Attribute, c: Kinder}
/// bzw. {v: Text}), metrics(Kennung, Zeichen) die Maße [Höhe, Tiefe, Breite] eines Zeichens in em (Kennung wie in
/// xlink:href, etwa "I" für kursiv). Ein Fehler im TeX wirft (statt rot gesetzt zu werden)
export function createMath({ macros = {} } = {}) {
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    packages: PACKAGES, macros,
    formatError: (jax, err) => { throw err; },
  });
  const svg = new SVG({ fontCache: "global" });
  const doc = mathjax.document("", { InputJax: tex, OutputJax: svg });
  const font = svg.font;
  const byId = {};
  for (const [name, v] of Object.entries(font.variant)) {
    const id = String(v.cacheID || "").replace(/^TEX-/, "");
    if (id) byId[id] = name;
  }
  const plain = (node) => {
    const kind = adaptor.kind(node);
    if (kind === "#text") return { v: adaptor.value(node) };
    if (kind === "#comment") return null;
    const a = {};
    for (const { name, value } of adaptor.allAttributes(node)) a[name] = value;
    return { t: kind, a, c: adaptor.childNodes(node).map(plain).filter(Boolean) };
  };
  let count = 0;
  return {
    convert(src, display = false) {
      const node = doc.convert(src, { display });
      // Der gemeinsame Speicher der Zeichen wächst sonst mit jeder Formel
      if (++count % 50 === 0 && svg.fontCache?.clearCache) svg.fontCache.clearCache();
      return plain(node);
    },
    metrics(id, code) {
      const name = byId[id];
      if (!name) return null;
      const c = font.getChar(name, code);
      return c ? [c[0], c[1], c[2]] : null;
    },
    variants: byId,
  };
}

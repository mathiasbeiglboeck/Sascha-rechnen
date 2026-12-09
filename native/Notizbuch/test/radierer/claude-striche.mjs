// Für die RC-Runde „Radierergröße und Claudes Notizen löschen“ (rc-runde.md): Striche wie Claudes Tinte ("by":"claude",
// wie der Helfer sie schickt) und gewöhnliche an einen LOKALEN Testserver schicken, und nachsehen, was der Server hat.
//   BASE=http://127.0.0.1:8795 KEY=testkey node claude-striche.mjs add <doc> [N]   N Striche von Claude + N gewöhnliche
//   BASE=http://127.0.0.1:8795 KEY=testkey node claude-striche.mjs check <doc>     {"total","claude","plain","box"}
// IDs wie im Browser und beim Helfer (strokeID aus claude-fragen/latex.mjs)
import path from "node:path";
import { fileURLToPath } from "node:url";

const S = path.dirname(fileURLToPath(import.meta.url));
const { strokeID } = await import(path.join(S, "..", "..", "claude-fragen", "latex.mjs"));
const BASE = process.env.BASE || "http://127.0.0.1:8795";
const KEY = process.env.KEY || "testkey";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
const [cmd, doc, nArg] = process.argv.slice(2);
if (!doc || !/^[0-9A-Fa-f-]{36}$/.test(doc)) {
  console.error("Aufruf: claude-striche.mjs add|check <doc-id> [N]");
  process.exit(2);
}
async function api(method, p, json) {
  const headers = { Authorization: `Bearer ${KEY}` };
  if (json !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status}`);
  return r.json();
}
async function strokes() {
  const out = new Map();
  for (let since = 0, k = 0; k < 100; k++) {
    const r = await api("GET", `/api/doc/${doc}/strokes?since=${since}&limit=1000`);
    for (const ch of r.changes || []) { if (ch.data) out.set(ch.id, JSON.parse(ch.data)); else out.delete(ch.id); }
    since = r.last;
    if (!r.more) break;
  }
  return out;
}

if (cmd === "add") {
  const n = Math.min(Math.max(Number(nArg) || 3, 1), 50);
  const add = [];
  for (let i = 0; i < n; i++) {
    for (const claude of [true, false]) {
      const x0 = claude ? 420 : 120, y = 206 + 200 + i * 24 + (claude ? 0 : 6);
      // Blau wie Claudes Notizen, gewöhnliche schwarz; neun Werte je Punkt wie aus dem Browser
      const p = Array.from({ length: 11 }, (_, j) => [x0 + j * 12, y + (j % 2) * 3, j * 0.01, 2, 2, 1, 1, 0, 1.571]);
      const w = { ink: "com.apple.ink.pen", c: claude ? [0.021, 0.275, 0.56, 1] : [0.1, 0.1, 0.11, 1], p, ...(claude ? { by: "claude" } : {}) };
      add.push({ id: strokeID(w), data: JSON.stringify(w) });
    }
  }
  await api("POST", `/api/doc/${doc}/sync`, { since: 9e15, add, remove: [] });
  console.log(JSON.stringify({ added: add.length, claude: n, plain: n }));
} else if (cmd === "check") {
  const all = [...(await strokes()).values()];
  const claude = all.filter((w) => w.by === "claude");
  const xs = claude.flatMap((w) => w.p.map((q) => q[0]));
  console.log(JSON.stringify({ total: all.length, claude: claude.length, plain: all.length - claude.length,
    claudeX: xs.length ? [Math.round(Math.min(...xs)), Math.round(Math.max(...xs))] : null,
    pk: claude.filter((w) => w.pk).length }));
} else {
  console.error("add oder check");
  process.exit(2);
}

// Für die RC-Runde test/marken/rc-runde.md („Remove Claude's Marks“, Wunsch 18.12.): spielt am lokalen Test-Server den
// Helfer am Mac, ohne Claude, und zeigt, welche Fragen der Server noch hat. Nie gegen den echten Server.
//
//   BASE=http://127.0.0.1:8795 KEY=testkey node antworten.mjs once      alle offenen Fragen jetzt beantworten
//   BASE=… KEY=… node antworten.mjs list <doc>                             die Fragen eines Dokuments, älteste zuerst
//
// once: übernimmt jede offene Frage (POST /api/asks/<id>/claim) und antwortet mit „Test answer N (marks round)“
// (PUT /api/asks/<id>/answer); gibt je Frage „answered <id>“ aus und am Ende „answered N“.
// list: je Frage „<id> | <status> | <erste Zeile der Antwort>“, am Ende „total N“.

const base = process.env.BASE, key = process.env.KEY;
if (!base || !key) {
  console.error("BASE und KEY fehlen");
  process.exit(2);
}
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base)) {
  console.error("Nur gegen einen lokalen Test-Server (http://127.0.0.1:…)");
  process.exit(2);
}

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

const [what, doc] = process.argv.slice(2);
if (what === "once") {
  const open = await call("GET", "/api/asks/open");
  let n = 0;
  for (const a of open.asks) {
    const claimed = await call("POST", `/api/asks/${a.id}/claim`, { lease: 120 });
    n += 1;
    await call("PUT", `/api/asks/${a.id}/answer`, { claim: claimed.claim, markdown: `Test answer ${n} (marks round)` });
    console.log(`answered ${a.id}`);
  }
  console.log(`answered ${n}`);
} else if (what === "list" && doc) {
  const list = await call("GET", `/api/doc/${doc}/asks`);
  const asks = list.asks.sort((x, y) => x.created - y.created);
  for (const a of asks) console.log([a.id, a.status, (a.answer || "").split("\n")[0].slice(0, 80)].join(" | "));
  console.log(`total ${asks.length}`);
} else {
  console.error("node antworten.mjs once | list <doc>");
  process.exit(2);
}

// Test des GitHub-Wegs für große Dateien (src/github.js, Connector: notizbuch_hochlade_link Weg 2 und
// notizbuch_github_abholen) gegen einen lokalen Server mit Wegwerf-Schlüssel und einen nachgebauten GitHub, nie gegen
// den echten. Der Test startet den Nachbau selbst (Port GH_PORT, Vorgabe 8793); der Server muss auf ihn zeigen:
//   cd native/Notizbuch/server && npx wrangler dev --ip 127.0.0.1 --port 8792 --var SECRET:testkey \
//     --var GITHUB_API:http://127.0.0.1:8793 --var GITHUB_WEB:http://127.0.0.1:8793/web --persist-to <leerer Ordner>
//   BASE=http://127.0.0.1:8792 KEY=testkey node test/github.mjs
import { createHmac, createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const BASE = process.env.BASE || "http://127.0.0.1:8792";
const KEY = process.env.KEY || "testkey";
const GH_PORT = Number(process.env.GH_PORT || 8793);
const GH = `http://127.0.0.1:${GH_PORT}`;
const WEB = `${GH}/web`;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  console.error("Nur gegen einen lokalen Server (BASE=http://127.0.0.1:…), nie gegen den echten");
  process.exit(2);
}
let failures = 0, passes = 0;
const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log("  ok  ", msg); }
  else { failures++; console.log("  FAIL", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""); }
};
const H = { Authorization: `Bearer ${KEY}` };
const mcpKey = createHmac("sha256", KEY).update("mcp-connector").digest("base64url").slice(0, 32);
const MCP = `${BASE}/mcp/${mcpKey}`;
let nextId = 1;
async function call(name, args) {
  const r = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }) });
  return (await r.json()).result;
}
const txt = (res) => res?.content?.find((c) => c.type === "text")?.text || "";
const api = async (method, p, { json, body, headers, key = KEY } = {}) => {
  const h = { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(headers || {}) };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h["content-type"] = "application/json"; }
  const r = await fetch(BASE + p, { method, headers: h, body: b, redirect: "manual" });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, headers: r.headers, data: ct.includes("json") ? await r.json() : await r.text() };
};
const lib = async () => (await api("GET", "/api/library")).data.docs;

// ---------- Nachgebautes GitHub ----------
const { privateKey: PEM, publicKey: PUB } = generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});
const OWNER = "Tester", REPO = "notizbuch-eingang", TOKEN = "ghs_nachbau" + randomBytes(6).toString("hex");
const HOOK_SECRET = "whsec_" + randomBytes(8).toString("hex");
const gh = {
  installations: [{ id: 77, account: { login: "tester" } }], // GitHub schreibt den Namen, wie er angelegt wurde
  repoAllowed: true, conversions: 0, jwts: [], tokenBodies: [], branches: new Map(), deleted: [], blobFails: 0, blobDelay: 0, blobGets: 0,
  defaultBranch: null, contentPuts: 0, // leeres Repo, wie es „Create repository“ ohne README anlegt
};
const b64urlDecode = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
function checkJWT(auth) {
  const m = String(auth || "").match(/^Bearer ([^.]+)\.([^.]+)\.([^.]+)$/);
  if (!m) return false;
  const v = createVerify("RSA-SHA256");
  v.update(`${m[1]}.${m[2]}`);
  if (!v.verify(PUB, b64urlDecode(m[3]))) return false;
  const head = JSON.parse(b64urlDecode(m[1]));
  const p = JSON.parse(b64urlDecode(m[2]));
  gh.jwts.push({ head, p });
  const now = Date.now() / 1000;
  return head.alg === "RS256" && p.iss === "Iv1.nachbau" && p.iat <= now && p.exp > now && p.exp - p.iat <= 600;
}
const sha = (buf) => createHmac("sha1", "x").update(buf).digest("hex");
const send = (res, status, data, type = "application/json") => {
  res.writeHead(status, { "content-type": type });
  res.end(type === "application/json" ? JSON.stringify(data) : data);
};
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, GH);
  const p = url.pathname;
  const auth = req.headers.authorization;
  const repoAuth = auth === `Bearer ${TOKEN}`;
  let m;
  if (!req.headers["user-agent"]) return send(res, 403, { message: "User-Agent fehlt" });
  if (req.method === "POST" && (m = p.match(/^\/app-manifests\/([^/]+)\/conversions$/))) {
    gh.conversions++;
    if (m[1] === "gutercode123") return send(res, 201, { id: 4711, client_id: "Iv1.nachbau", slug: "notizbuch-eingang-nachbau", owner: { login: OWNER }, pem: PEM, webhook_secret: HOOK_SECRET });
    if (m[1] === "fremdercode123") return send(res, 201, { id: 4712, client_id: "Iv1.fremd", slug: "fremd", owner: { login: "jemand" }, pem: PEM });
    return send(res, 404, { message: "Not Found" });
  }
  if (req.method === "GET" && p === "/app/installations") {
    if (!checkJWT(auth)) return send(res, 401, { message: "Bad credentials" });
    return send(res, 200, gh.installations);
  }
  if (req.method === "POST" && (m = p.match(/^\/app\/installations\/(\d+)\/access_tokens$/))) {
    if (!checkJWT(auth)) return send(res, 401, { message: "Bad credentials" });
    if (!gh.installations.some((i) => String(i.id) === m[1])) return send(res, 404, { message: "Not Found" });
    const b = JSON.parse(body.toString() || "{}");
    gh.tokenBodies.push(b);
    if (!gh.repoAllowed) return send(res, 422, { message: "There is at least one repository that does not exist or is not accessible" });
    return send(res, 201, { token: TOKEN, expires_at: new Date(Date.now() + 3600e3).toISOString() });
  }
  const repoPath = `/repos/${OWNER}/${REPO}`;
  if (p.startsWith(repoPath)) {
    if (!repoAuth) return send(res, 401, { message: "Bad credentials" });
    const rest = p.slice(repoPath.length);
    if (req.method === "GET" && (m = rest.match(/^\/git\/trees\/([^/]+)$/))) {
      const files = gh.branches.get(m[1]);
      if (!files) return send(res, 404, { message: "Not Found" });
      return send(res, 200, { sha: "baum", truncated: false,
        tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", sha: sha(f.data), size: f.data.length })) });
    }
    if (req.method === "GET" && (m = rest.match(/^\/git\/blobs\/([0-9a-f]+)$/))) {
      gh.blobGets++;
      if (gh.blobDelay) await new Promise((r) => setTimeout(r, gh.blobDelay));
      if (gh.blobFails > 0) { gh.blobFails--; return send(res, 502, { message: "Server Error" }); }
      if (req.headers.accept !== "application/vnd.github.raw+json") return send(res, 415, { message: "raw erwartet" });
      for (const files of gh.branches.values()) {
        const f = files.find((x) => sha(x.data) === m[1]);
        if (f) return send(res, 200, f.data, "application/vnd.github.raw");
      }
      return send(res, 404, { message: "Not Found" });
    }
    // Wie GitHub: Zweige eines leeren Repos gibt es keine; die Inhalte-API legt dort den ersten Commit an (Zweig main,
    // der Hauptzweig), und den Hauptzweig lässt GitHub nicht löschen
    if (req.method === "GET" && rest === "/branches") {
      return send(res, 200, [...gh.branches.keys()].map((name) => ({ name })));
    }
    if (req.method === "PUT" && rest === "/contents/README.md") {
      gh.contentPuts++;
      const b = JSON.parse(body.toString() || "{}");
      if (!b.message || typeof b.content !== "string") return send(res, 422, { message: "Invalid request" });
      const file = { path: "README.md", data: Buffer.from(b.content, "base64") };
      if (!gh.branches.size) { gh.branches.set("main", [file]); gh.defaultBranch = "main"; }
      else gh.branches.get(gh.defaultBranch)?.push(file);
      return send(res, 201, { content: { path: "README.md" }, commit: { sha: sha(file.data) } });
    }
    if (req.method === "DELETE" && (m = rest.match(/^\/git\/refs\/heads\/([^/]+)$/))) {
      if (m[1] === gh.defaultBranch) return send(res, 422, { message: "Cannot delete the default branch" });
      if (!gh.branches.delete(m[1])) return send(res, 422, { message: "Reference does not exist" });
      gh.deleted.push(m[1]);
      res.writeHead(204);
      return res.end();
    }
    if (req.method === "GET" && (m = rest.match(/^\/git\/matching-refs\/heads\/(.*)$/))) {
      return send(res, 200, [...gh.branches.keys()].filter((b) => b.startsWith(m[1])).map((b) => ({ ref: `refs/heads/${b}` })));
    }
  }
  send(res, 404, { message: "Not Found (Nachbau)" });
});
await new Promise((r) => server.listen(GH_PORT, "127.0.0.1", r));

const pdfBytes = (s, n = 0) => Buffer.concat([Buffer.from(`%PDF-1.4\n${s}\n`), randomBytes(n), Buffer.from("\n%%EOF")]);
// Was der Chat mit git push hochlädt: hier direkt in den Nachbau. Wie bei GitHub wird der erste Zweig eines leeren Repos
// sein Hauptzweig
const push = (ticket, files) => {
  if (!gh.branches.size) gh.defaultBranch = `eingang-${ticket}`;
  gh.branches.set(`eingang-${ticket}`, files.map(([path, data]) => ({ path, data: Buffer.from(data) })));
};
const ticketOf = (t) => (t.match(/ticket "([a-z0-9]+-[a-z0-9]+)"/) || [])[1];

try {
  console.log("Noch nicht eingerichtet");
  let r = await api("GET", "/api/github");
  ok(r.status === 200 && r.data.eingerichtet === false && r.data.bereit === false, "Stand: nicht eingerichtet", r.data);
  let res = await call("notizbuch_hochlade_link", {});
  ok(/\/up\/\d+\//.test(txt(res)) && /noch nicht eingerichtet/.test(txt(res)) && /Teilen → Notizbuch/.test(txt(res)),
    "Hochlade-Link: curl-Weg, GitHub-Weg mit Hinweis, was statt dessen geht", txt(res));
  res = await call("notizbuch_github_abholen", { ticket: "abcdef-abcdefgh" });
  ok(res.isError && /nicht eingerichtet/.test(txt(res)), "Abholen ohne Einrichtung → Fehler", txt(res));
  ok(gh.conversions === 0 && gh.jwts.length === 0, "dabei keine Anfrage an GitHub");

  console.log("Einrichtungs-Link");
  r = await api("GET", "/api/github/link?owner=Tester", { key: null });
  ok(r.status === 401, "ohne Schlüssel → 401");
  r = await api("GET", "/api/github/link");
  ok(r.status === 400 && /owner/.test(r.data.error), "ohne owner → Fehler", r.data);
  r = await api("GET", "/api/github/link?owner=Tester");
  const link = r.data.link;
  ok(r.status === 200 && new RegExp(`^${BASE}/gh/einrichten/\\d+/Tester/[A-Za-z0-9_-]{32}$`).test(link), "Link mit Ablauf, Konto, Signatur", r.data);
  const [, exp, , sig] = link.match(/\/gh\/einrichten\/(\d+)\/([^/]+)\/([^/]+)$/);
  ok(Number(exp) - Date.now() / 1000 > 23 * 3600 && Number(exp) - Date.now() / 1000 <= 24 * 3600 + 5, "gilt 24 Stunden");
  r = await api("GET", link.slice(BASE.length), { key: null });
  ok(r.status === 200 && /GitHub-App anlegen/.test(r.data), "Einrichtungsseite ohne Schlüssel erreichbar", r.status);
  const page = r.data;
  const action = (page.match(/<form action="([^"]+)"/) || [])[1]?.replace(/&amp;/g, "&");
  ok(action === `${WEB}/settings/apps/new?state=${encodeURIComponent(`${exp}.Tester.${sig}`)}`, "Formular geht an GitHub, state = Link", action);
  const manifest = JSON.parse((page.match(/name="manifest" value="([^"]+)"/) || [])[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  ok(manifest.redirect_url === `${BASE}/gh/fertig` && manifest.public === false, "Manifest: Rückweg, privat", manifest);
  ok(JSON.stringify(manifest.default_permissions) === JSON.stringify({ contents: "write" }), "Manifest: nur contents: write", manifest.default_permissions);
  ok(manifest.hook_attributes?.active === true && new RegExp(`^${BASE}/gh/hook/[A-Za-z0-9_-]{32}$`).test(manifest.hook_attributes.url) &&
    JSON.stringify(manifest.default_events) === JSON.stringify(["push"]), "Manifest: Webhook für push an eine signierte Adresse", manifest.hook_attributes);
  ok(/^Notizbuch-Eingang-[a-z0-9]{4}$/.test(manifest.name) && manifest.name.length <= 34, "App-Name eindeutig und kurz genug", manifest.name);
  const setupUrl = manifest.setup_url;
  ok(new RegExp(`^${BASE}/gh/installiert/Tester/[A-Za-z0-9_-]{32}$`).test(setupUrl), "Nach der Installation zurück auf eine signierte Seite", setupUrl);
  ok(page.includes(`${WEB}/new?name=notizbuch-eingang&amp;visibility=private`), "Knopf für das private Repo", page.match(/href="([^"]+)"/)?.[1]);
  ok((await api("GET", link.slice(BASE.length).replace(/.$/, (c) => (c === "A" ? "B" : "A")), { key: null })).status === 404, "falsche Signatur → 404");
  ok((await api("GET", link.slice(BASE.length).replace("/Tester/", "/Jemand/"), { key: null })).status === 404, "anderes Konto → 404");
  const old = Math.floor(Date.now() / 1000) - 10;
  const oldSig = createHmac("sha256", KEY).update(`github-setup:${old}:tester`).digest("base64url").slice(0, 32);
  ok((await api("GET", `/gh/einrichten/${old}/Tester/${oldSig}`, { key: null })).status === 410, "abgelaufener Link → 410");

  console.log("App anlegen (GitHub kommt mit code zurück)");
  const state = encodeURIComponent(`${exp}.Tester.${sig}`);
  r = await api("GET", `/gh/fertig?code=gutercode123&state=${state.replace(/.$/, "A")}`, { key: null });
  ok(r.status === 404 && gh.conversions === 0, "falscher state → 404, kein Tausch", r.status);
  r = await api("GET", `/gh/fertig?code=fremdercode123&state=${state}`, { key: null });
  ok(r.status === 502 && /jemand/.test(r.data), "App eines anderen Kontos → abgelehnt", r.data.slice?.(0, 300));
  r = await api("GET", "/api/github");
  ok(r.data.eingerichtet === false, "fremde App nicht gespeichert", r.data);
  r = await api("GET", `/gh/fertig?code=gutercode123&state=${state}`, { key: null });
  ok(r.status === 302 && r.headers.get("location") === `${WEB}/apps/notizbuch-eingang-nachbau/installations/new`,
    "Tausch geklappt → weiter zur Installation", { status: r.status, location: r.headers.get("location") });
  ok(gh.jwts.length === 0, "noch kein JWT nötig");

  console.log("Nach der Installation");
  r = await api("GET", setupUrl.slice(BASE.length), { key: null });
  ok(r.status === 200 && /Fertig/.test(r.data), "Seite nach der Installation: fertig", r.data.slice?.(0, 300));
  ok(gh.jwts.length >= 2 && gh.jwts.every((j) => j.p.iss === "Iv1.nachbau"), "JWT mit dem Schlüssel aus dem Tausch signiert (PKCS#1 → PKCS#8)", gh.jwts.length);
  const tb = gh.tokenBodies.at(-1);
  ok(JSON.stringify(tb) === JSON.stringify({ repositories: [REPO], permissions: { contents: "write" } }), "Schlüssel nur für das Repo, nur contents", tb);
  ok((await api("GET", setupUrl.slice(BASE.length).replace(/.$/, (c) => (c === "A" ? "B" : "A")), { key: null })).status === 404, "Seite mit falscher Signatur → 404");
  r = await api("GET", "/api/github");
  ok(r.data.bereit === true && r.data.repo === `${OWNER}/${REPO}` && !JSON.stringify(r.data).includes("PRIVATE") && !("key" in r.data),
    "Stand: bereit, ohne Schlüssel", r.data);
  ok(gh.defaultBranch === "main" && gh.branches.get("main")?.[0]?.path === "README.md" &&
    /Notizbuch-Eingang/.test(gh.branches.get("main")[0].data.toString()) && gh.contentPuts === 1 && r.data.vorbereitet === true,
    "leeres Repo bekommt bei der Installation eine README auf main (Hauptzweig), einmal", { def: gh.defaultBranch, puts: gh.contentPuts, s: r.data });

  console.log("Konten dürfen nicht");
  const W = "gh" + Math.random().toString(36).slice(2, 6);
  await api("PUT", `/api/konten/${W}`, { json: { name: "Gast", wurzel: "Gast" + W } });
  const WK = (await api("POST", `/api/konten/${W}/schluessel`)).data.schluessel;
  ok((await api("POST", "/api/github/schluessel", { key: WK })).status === 403, "Konto bekommt keinen GitHub-Schlüssel");
  ok((await api("GET", "/api/github/link?owner=Tester", { key: WK })).status === 403, "Konto bekommt keinen Einrichtungs-Link");

  console.log("Hochladen und abholen");
  res = await call("notizbuch_hochlade_link", {});
  let t = txt(res);
  let ticket = ticketOf(t);
  ok(/\/up\/\d+\//.test(t) && ticket && t.includes(`git push -q "http://x-access-token:${TOKEN}@127.0.0.1:${GH_PORT}/web/${OWNER}/${REPO}.git" HEAD:refs/heads/eingang-${ticket}`),
    "beide Wege, git-Befehl mit Schlüssel, Repo und Zweig", t);
  ok(/git init -q && git add -A && git -c user.name=Claude/.test(t) && /echo hochgeladen/.test(t), "git-Befehl vollständig");
  res = await call("notizbuch_github_abholen", { ticket });
  ok(res.isError && /noch nichts angekommen/.test(txt(res)), "vor dem Push: noch nichts da", txt(res));
  const before = (await lib()).length;
  const big = pdfBytes("gross", 3 * 1024 * 1024 + 12345);
  push(ticket, [["Python Kurs.pdf", big], ["notizen.md", "# Schleifen in Python\n\n`for i in range(3):`\n"]]);
  res = await call("notizbuch_github_abholen", { ticket });
  t = txt(res);
  ok(!res.isError && /„Python Kurs“ \(3\d{3} KB\)/.test(t) && /„Schleifen in Python“/.test(t) && /temp/.test(t), "PDF (3 MB) und Markdown angekommen", t);
  let docs = await lib();
  const pdfDoc = docs.find((d) => d.title === "Python Kurs");
  const mdDoc = docs.find((d) => d.title === "Schleifen in Python");
  ok(docs.length === before + 2 && pdfDoc?.folder === "temp" && mdDoc?.source === "md", "zwei neue Dokumente im Ordner temp", { pdfDoc, mdDoc });
  const back = Buffer.from(await (await fetch(`${BASE}/api/pdf/${pdfDoc?.id}`, { headers: H })).arrayBuffer());
  ok(back.equals(big), "PDF unverändert (über 1-MB-Stücke)", back.length);
  ok(!gh.branches.has(`eingang-${ticket}`) && gh.deleted.includes(`eingang-${ticket}`), "Zweig auf GitHub gelöscht");
  res = await call("notizbuch_github_abholen", { ticket });
  ok(!res.isError && /„Python Kurs“/.test(txt(res)) && (await lib()).length === before + 2, "zweites Abholen: dasselbe Ergebnis, nichts doppelt", txt(res));

  console.log("Titel, Projekt, Unsinn");
  ticket = ticketOf(txt(await call("notizbuch_hochlade_link", {})));
  push(ticket, [["out.pdf", pdfBytes("eins")]]);
  res = await call("notizbuch_github_abholen", { ticket, title: "Übungsblatt 3" });
  ok(!res.isError && (await lib()).some((d) => d.title === "Übungsblatt 3"), "eine Datei mit eigenem Titel", txt(res));
  const ORD = "Python" + Math.random().toString(36).slice(2, 6);
  await api("PUT", "/api/projekte", { json: { projekte: [{ ordner: ORD, name: "python" }] } });
  ticket = ticketOf(txt(await call("notizbuch_hochlade_link", {})));
  push(ticket, [["kurs.pdf", pdfBytes("projekt")]]);
  res = await call("notizbuch_github_abholen", { ticket, projekt: ORD, title: "Kurs" });
  ok(!res.isError && (await lib()).some((d) => d.title === "Kurs" && d.folder === ORD) && txt(res).includes(ORD), "in einen Projekt-Ordner", txt(res));
  ticket = ticketOf(txt(await call("notizbuch_hochlade_link", {})));
  push(ticket, [["bild.png", Buffer.from([0x89, 0x50, 0x4e, 0x47])], ["falsch.pdf", Buffer.from("kein pdf")]]);
  res = await call("notizbuch_github_abholen", { ticket });
  ok(res.isError && /nur PDF oder Markdown/.test(txt(res)) && /kein PDF/.test(txt(res)), "Bild und Nicht-PDF → nichts angekommen, mit Grund", txt(res));
  ok(!gh.branches.has(`eingang-${ticket}`), "auch dann aufgeräumt (ein zweiter Versuch brächte nichts)");
  res = await call("notizbuch_github_abholen", { ticket: "../../x" });
  ok(res.isError && /ticket/.test(txt(res)), "ungültiges Ticket → Fehler");

  console.log("GitHub hakt");
  ticket = ticketOf(txt(await call("notizbuch_hochlade_link", {})));
  push(ticket, [["a.pdf", pdfBytes("a")]]);
  gh.blobFails = 1;
  res = await call("notizbuch_github_abholen", { ticket });
  ok(res.isError && /noch einmal/.test(txt(res)) && gh.branches.has(`eingang-${ticket}`), "kurzer Fehler: Zweig bleibt für den zweiten Versuch", txt(res));
  res = await call("notizbuch_github_abholen", { ticket });
  ok(!res.isError && !gh.branches.has(`eingang-${ticket}`), "zweiter Versuch klappt");

  console.log("Aufräumen alter Zweige");
  const stale = `${(Math.floor(Date.now() / 1000) - 2 * 86400).toString(36)}-altaltal`;
  const fresh = `${(Math.floor(Date.now() / 1000) - 600).toString(36)}-neuneune`;
  push(stale, [["x.pdf", pdfBytes("alt")]]);
  push(fresh, [["y.pdf", pdfBytes("neu")]]);
  ticket = ticketOf(txt(await call("notizbuch_hochlade_link", {})));
  push(ticket, [["z.pdf", pdfBytes("z")]]);
  await call("notizbuch_github_abholen", { ticket });
  ok(!gh.branches.has(`eingang-${stale}`) && gh.branches.has(`eingang-${fresh}`), "nie abgeholter Zweig nach einem Tag weg, frischer bleibt",
    [...gh.branches.keys()]);

  console.log("Meldung von GitHub (Webhook): der Server holt selbst ab");
  const HOOK = manifest.hook_attributes.url.slice(BASE.length);
  const hook = async (payload, { event = "push", secret = HOOK_SECRET, path = HOOK } = {}) => {
    const body = JSON.stringify(payload);
    const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
    return api("POST", path, { key: null, body, headers: { "content-type": "application/json", "x-github-event": event, "x-hub-signature-256": sig } });
  };
  const pushPayload = (t, extra = {}) => ({ ref: `refs/heads/eingang-${t}`, deleted: false, created: true,
    repository: { full_name: `${OWNER}/${REPO}` }, ...extra });
  const waitFor = async (pred, ms = 10000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 250))) if (pred(await lib())) return true;
    return false;
  };
  res = await call("notizbuch_hochlade_link", { title: "Variablen und Schleifen" });
  t = txt(res);
  ticket = ticketOf(t);
  ok(ticket && /holt sie\s+dann von selbst/.test(t.replace(/\n/g, " ")), "Hochlade-Link sagt, dass der Server selbst abholt", t);
  push(ticket, [["kurs.pdf", pdfBytes("webhook")]]);
  let n0 = (await lib()).length;
  r = await hook(pushPayload(ticket));
  ok(r.status === 202 && r.data.ticket === ticket, "Meldung angenommen", r);
  ok(await waitFor((L) => L.some((d) => d.title === "Variablen und Schleifen")), "PDF kommt ohne Abholen an, mit dem Titel aus dem Hochlade-Link");
  ok(!gh.branches.has(`eingang-${ticket}`), "Zweig gelöscht");
  res = await call("notizbuch_github_abholen", { ticket });
  ok(!res.isError && /Variablen und Schleifen/.test(txt(res)) && (await lib()).length === n0 + 1, "Abholen bestätigt nur, nichts doppelt", txt(res));
  r = await hook(pushPayload(ticket), { secret: "falsch" });
  ok(r.status === 401, "falsche Signatur → 401", r);
  ok((await hook(pushPayload(ticket), { path: HOOK.replace(/.$/, (c) => (c === "A" ? "B" : "A")) })).status === 404, "falsche Hook-Adresse → 404");
  ok((await api("GET", HOOK, { key: null })).status === 404, "GET auf die Hook-Adresse → 404");
  r = await hook({ zen: "Keep it simple" }, { event: "ping" });
  ok(r.status === 200 && r.data.ignoriert === "ping", "ping wird übergangen", r);
  ok((await hook(pushPayload(ticket, { deleted: true }))).data.ignoriert === "zweig", "gelöschter Zweig wird übergangen");
  ok((await hook({ ...pushPayload(ticket), ref: "refs/heads/main" })).data.ignoriert === "zweig", "anderer Zweig wird übergangen");
  ok((await hook(pushPayload(ticket, { repository: { full_name: "Jemand/anders" } }))).data.ignoriert === "repo", "anderes Repo wird übergangen");

  console.log("Meldung und Abholen gleichzeitig");
  res = await call("notizbuch_hochlade_link", { projekt: ORD });
  ticket = ticketOf(txt(res));
  push(ticket, [["Lösungen.pdf", pdfBytes("gleichzeitig")]]);
  n0 = (await lib()).length;
  gh.blobDelay = 2500;
  const gets0 = gh.blobGets;
  r = await hook(pushPayload(ticket));
  ok(r.status === 202, "Meldung angenommen (holt langsam)");
  res = await call("notizbuch_github_abholen", { ticket });
  gh.blobDelay = 0;
  ok(!res.isError && /Lösungen/.test(txt(res)) && txt(res).includes(ORD), "Abholen wartet auf die laufende Meldung und meldet ihr Ergebnis", txt(res));
  const L2 = await lib();
  ok(L2.length === n0 + 1 && L2.some((d) => d.title === "Lösungen" && d.folder === ORD) && gh.blobGets === gets0 + 1,
    "genau einmal geholt, im Projekt-Ordner aus dem Hochlade-Link", { n: L2.length - n0, gets: gh.blobGets - gets0 });
  ok(gh.contentPuts === 1 && gh.branches.has("main") && [...gh.branches.keys()].every((b) => b === "main" || b.includes("neuneune")),
    "README nur einmal angelegt, main bleibt, abgeholte Zweige alle weg", [...gh.branches.keys()]);

  console.log("Repo nicht freigegeben, App neu installiert");
  gh.repoAllowed = false;
  res = await call("notizbuch_hochlade_link", {});
  ok(/\/up\/\d+\//.test(txt(res)) && /nicht beschreiben/.test(txt(res)) && !/git push/.test(txt(res)), "Repo nicht ausgewählt: Hinweis statt git-Befehl", txt(res));
  r = await api("GET", setupUrl.slice(BASE.length), { key: null });
  ok(/Fast fertig/.test(r.data) && /ausgewählt/.test(r.data), "Seite nach der Installation nennt das Problem", r.data.slice?.(0, 400));
  gh.repoAllowed = true;
  gh.installations = [{ id: 99, account: { login: "Tester" } }];
  res = await call("notizbuch_hochlade_link", {});
  ok(/git push/.test(txt(res)), "neue Installationsnummer wird selbst gefunden", txt(res));
  gh.installations = [];
  res = await call("notizbuch_hochlade_link", {});
  ok(/nicht installiert/.test(txt(res)), "App deinstalliert → Hinweis", txt(res));
} finally {
  server.close();
}

console.log(`\n${passes} ok, ${failures} fehlgeschlagen`);
process.exit(failures ? 1 : 0);

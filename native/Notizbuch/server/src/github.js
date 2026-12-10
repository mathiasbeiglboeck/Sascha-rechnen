// GitHub-Weg für große Dateien (Mathias' Wunsch 10.12.: „können wir auch etwas größere PDF erlauben?“).
//
// Ein claude.ai-Chat kann dem Connector keine Datei übergeben: pdf_base64 müsste Claude Zeichen für Zeichen schreiben
// (ein PDF von 684 KB sind rund 900.000 Zeichen), und die Sandbox des Chats erreicht nur eine feste Liste von Adressen
// (GitHub, PyPI, npm …), diesen Server nicht. Darum der Umweg über GitHub, das sie erreicht:
//   1. notizbuch_hochlade_link gibt dem Chat ein Ticket und einen GitHub-Schlüssel, der eine Stunde gilt und nur das
//      private Übergabe-Repo beschreiben darf (Mathias' „notizbuch-eingang“).
//   2. Der Chat lädt seine Datei mit git push als Zweig eingang-<Ticket> dorthin.
//   3. GitHub meldet den Upload sofort an /gh/hook/… (Webhook der App), der Server holt die Datei ins Notizbuch und
//      löscht den Zweig wieder. notizbuch_github_abholen bestätigt das dem Chat (oder holt selbst ab, falls die Meldung
//      ausblieb); jedes Ticket kommt nur einmal an (Tabelle gh_tickets: neu → holt → fertig).
//
// Den Schlüssel gibt eine GitHub-App, die Mathias einmal anlegt (GitHub „App-Manifest“): /gh/einrichten/… zeigt eine
// Seite mit Knöpfen, GitHub legt die App an und gibt ihren privaten Schlüssel nur diesem Server (/gh/fertig), danach
// installiert er sie für das Repo (/gh/installiert/… zeigt, ob alles passt). Der private Schlüssel liegt im Durable
// Object (kv „github“) und verlässt es nie: nach außen gehen nur Schlüssel, die eine Stunde gelten und nur für das eine
// Repo (contents: write). Den Einrichtungs-Link gibt GET /api/github/link?owner=<GitHub-Name> (Hauptschlüssel); er gilt
// 24 Stunden und nur für eine App dieses GitHub-Kontos.
//
// Für Tests: GITHUB_API und GITHUB_WEB (Variablen) zeigen auf einen nachgebauten GitHub-Server statt api.github.com.

export const GH_REPO = "notizbuch-eingang";
export const GH_BRANCH = "eingang-";
const SETUP_TTL = 24 * 3600;
// Zweige, die nie abgeholt wurden, räumt das nächste Abholen nach so langer Zeit weg (Sekunden)
const STALE_BRANCH = 24 * 3600;
// Erste Datei im leeren Repo (siehe githubPrepareRepo)
const README = `# Notizbuch-Eingang

Übergabe großer Dateien aus Claude-Chats ans Notizbuch. Ein Chat lädt eine Datei als Zweig \`${GH_BRANCH}<Ticket>\` hoch,
der Notizbuch-Server holt sie ab und löscht den Zweig wieder. Hier bitte nichts anderes ablegen.
`;

export function setupGitHub(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS gh_tickets (ticket TEXT PRIMARY KEY, data TEXT NOT NULL, status TEXT NOT NULL,
    created REAL NOT NULL, updated REAL NOT NULL)`);
}

// Ein Abholen, das so lange (Sekunden) ohne Ergebnis läuft, gilt als abgebrochen und darf neu beginnen (die Meldung von
// GitHub holt im Hintergrund, und der läuft höchstens 30 s nach der Antwort; notizbuch_github_abholen wartet 45 s)
const CLAIM_TIMEOUT = 40;
// Tickets merkt sich der Server so lange (Sekunden), dann fallen sie weg
const TICKET_TTL = 7 * 86400;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (error, code, status) => json({ error, code }, status);
const html = (body, status = 200) =>
  new Response(page(body), { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

export const ghApi = (env) => (env.GITHUB_API || "https://api.github.com").replace(/\/+$/, "");
export const ghWeb = (env) => (env.GITHUB_WEB || "https://github.com").replace(/\/+$/, "");
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/// Eine Anfrage an die GitHub-API. auth: App-JWT oder Installations-Schlüssel; raw: Inhalt als Bytes statt JSON
export async function ghFetch(env, method, path, auth, { body, raw = false } = {}) {
  const headers = {
    accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
    "user-agent": "notizbuch-server",
    "x-github-api-version": "2022-11-28",
  };
  if (auth) headers.authorization = `Bearer ${auth}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  let res;
  try {
    // Hängt GitHub, soll der Connector trotzdem antworten (Weg 1 von notizbuch_hochlade_link braucht GitHub nicht)
    res = await fetch(`${ghApi(env)}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(raw ? 60000 : 15000) });
  } catch (e) {
    if (e?.name === "TimeoutError" || e?.name === "AbortError") return { status: 504, ok: false, data: { message: "GitHub antwortet nicht" } };
    return { status: 502, ok: false, data: { message: `GitHub nicht erreichbar (${e?.message || e})` } };
  }
  if (raw && res.ok) return { status: res.status, ok: true, bytes: new Uint8Array(await res.arrayBuffer()) };
  let data = null;
  try {
    data = res.status === 204 ? null : await res.json();
  } catch {}
  return { status: res.status, ok: res.ok, data };
}

const ghError = (what, r) => new Error(`${what}: GitHub antwortet ${r.status}${r.data?.message ? ` (${r.data.message})` : ""}`);

// ---------- Schlüssel ----------

async function hmac(secret, text, len) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text)));
  return b64url(mac).slice(0, len);
}

function b64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
}
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmacHex(secret, bytes) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", k, bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/// projekt und title eines Tickets (aus notizbuch_hochlade_link oder notizbuch_github_abholen), gekürzt
function ticketOpts(body) {
  const s = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  return { projekt: s(body?.projekt, 200), title: s(body?.title, 200) };
}

function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/// Länge im DER-Format (ASN.1)
function derLen(n) {
  if (n < 0x80) return [n];
  const out = [];
  for (; n > 0; n = Math.floor(n / 256)) out.unshift(n & 0xff);
  return [0x80 | out.length, ...out];
}

/// Der private Schlüssel der App als PKCS#8 (DER), wie ihn WebCrypto braucht. GitHub gibt ihn als PKCS#1
/// („BEGIN RSA PRIVATE KEY“): der kommt in die PKCS#8-Hülle (Version 0, rsaEncryption, OCTET STRING)
export function pkcs8FromPem(pem) {
  const body = String(pem || "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  if (!body) throw new Error("Kein Schlüssel");
  const der = fromB64(body);
  if (/BEGIN PRIVATE KEY/.test(pem)) return der;
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) throw new Error("Unbekanntes Schlüsselformat");
  const head = [0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
    0x04, ...derLen(der.length)];
  const outer = [0x30, ...derLen(head.length + der.length)];
  const out = new Uint8Array(outer.length + head.length + der.length);
  out.set(outer, 0);
  out.set(head, outer.length);
  out.set(der, outer.length + head.length);
  return out;
}

/// Das JWT, mit dem sich die App bei GitHub ausweist (RS256, 9 Minuten gültig, iat eine Minute zurück wegen Uhren)
export async function appJWT(app) {
  const key = await crypto.subtle.importKey("pkcs8", fromB64(app.key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const data = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: app.client_id || app.id })}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data)));
  return `${data}.${b64url(sig)}`;
}

// ---------- Einrichten (Links und Seiten) ----------

const setupSig = (env, exp, owner) => hmac(env.SECRET, `github-setup:${exp}:${owner.toLowerCase()}`, 32);
const installedSig = (env, owner) => hmac(env.SECRET, `github-installiert:${owner.toLowerCase()}`, 32);
const hookSig = (env) => hmac(env.SECRET, "github-hook", 32);

/// Der Link zur Einrichtungsseite: 24 Stunden gültig, nur für eine App des GitHub-Kontos owner
export async function githubSetupLink(env, origin, owner) {
  if (!env.SECRET) throw new Error("Kein SECRET");
  if (!OWNER_RE.test(String(owner || ""))) throw new Error("owner (GitHub-Name) fehlt oder ist ungültig");
  const exp = Math.floor(Date.now() / 1000) + SETUP_TTL;
  return `${origin}/gh/einrichten/${exp}/${owner}/${await setupSig(env, exp, owner)}`;
}

async function checkSetup(env, exp, owner, sig) {
  const t = Number(exp);
  if (!env.SECRET || !Number.isInteger(t) || !OWNER_RE.test(owner) || !sameText(sig, await setupSig(env, exp, owner))) return "falsch";
  if (t < Date.now() / 1000) return "abgelaufen";
  return null;
}

/// /gh/…: die Seiten zum Einrichten und die Meldungen von GitHub (/gh/hook/<Signatur>: ein Upload ist da, onTicket holt
/// ihn im Hintergrund ab). Was nicht passt, bekommt 404 (wie ein falscher Connector-Schlüssel)
export async function handleGitHubPage(request, env, store, url, onTicket) {
  let m = url.pathname.match(/^\/gh\/hook\/([A-Za-z0-9_-]{16,64})\/?$/);
  if (m) {
    if (request.method !== "POST" || !env.SECRET || !sameText(m[1], await hookSig(env))) return notFound();
    // Nur die zwei Kopfzeilen von GitHub weiter, nie etwas, das ein Konto vorgäbe (x-nb-schluessel)
    const res = await store.fetch(new Request("https://notizbuch.intern/api/github/hook", {
      method: "POST", body: await request.arrayBuffer(),
      headers: { "x-github-event": request.headers.get("x-github-event") || "",
        "x-hub-signature-256": request.headers.get("x-hub-signature-256") || "" },
    }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return json(data, res.status);
    if (data.ticket && onTicket) onTicket(data.ticket);
    return json(data, data.ticket ? 202 : 200);
  }
  if (request.method !== "GET") return notFound();
  m = url.pathname.match(/^\/gh\/einrichten\/(\d{1,12})\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_-]{16,64})\/?$/);
  if (m) {
    const bad = await checkSetup(env, m[1], m[2], m[3]);
    if (bad === "falsch") return notFound();
    if (bad) return html(`<h1>Link abgelaufen</h1><p>Bitte Claude um einen neuen Einrichtungs-Link.</p>`, 410);
    return html(await setupPage(env, url.origin, m[1], m[2], m[3]));
  }
  // GitHub kommt nach „Create GitHub App“ hierher zurück: code gegen die App tauschen, dann zur Installation
  if (url.pathname === "/gh/fertig" || url.pathname === "/gh/fertig/") {
    const [exp, owner, sig] = String(url.searchParams.get("state") || "").split(".");
    const bad = await checkSetup(env, exp || "", owner || "", sig || "");
    if (bad === "falsch") return notFound();
    if (bad) return html(`<h1>Link abgelaufen</h1><p>Bitte Claude um einen neuen Einrichtungs-Link.</p>`, 410);
    const code = url.searchParams.get("code") || "";
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(code)) return html(`<h1>Etwas fehlt</h1><p>GitHub hat keinen Code mitgeschickt.</p>`, 400);
    const res = await store.fetch(new Request("https://notizbuch.intern/api/github/einrichten", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, owner }),
    }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return html(`<h1>Das hat nicht geklappt</h1><p>${esc(data.error || `Fehler ${res.status}`)}</p>`, 502);
    return Response.redirect(`${ghWeb(env)}/apps/${encodeURIComponent(data.slug)}/installations/new`, 302);
  }
  // GitHub kommt nach der Installation hierher (setup_url der App)
  m = url.pathname.match(/^\/gh\/installiert\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_-]{16,64})\/?$/);
  if (m) {
    if (!env.SECRET || !sameText(m[2], await installedSig(env, m[1]))) return notFound();
    const res = await store.fetch(new Request("https://notizbuch.intern/api/github", { method: "GET" }));
    const s = await res.json().catch(() => ({}));
    if (s.bereit) {
      return html(`<h1>Fertig ✓</h1><p>Chats können jetzt große PDFs über GitHub ins Notizbuch schicken. Dieses Fenster ` +
        `kann zu.</p>`);
    }
    return html(`<h1>Fast fertig</h1><p>${esc(s.problem || "Die App ist noch nicht für das Repo installiert.")}</p>`);
  }
  return notFound();
}

async function setupPage(env, origin, exp, owner, sig) {
  const rand = b64url(crypto.getRandomValues(new Uint8Array(3))).toLowerCase().replace(/[^a-z0-9]/g, "x");
  const manifest = {
    name: `Notizbuch-Eingang-${rand}`,
    url: origin,
    description: "Bringt große Dateien aus Claude-Chats ins Notizbuch (nur das Repo notizbuch-eingang).",
    hook_attributes: { url: `${origin}/gh/hook/${await hookSig(env)}`, active: true },
    redirect_url: `${origin}/gh/fertig`,
    setup_url: `${origin}/gh/installiert/${owner}/${await installedSig(env, owner)}`,
    setup_on_update: true,
    public: false,
    default_permissions: { contents: "write" },
    default_events: ["push"],
  };
  const web = ghWeb(env);
  const newRepo = `${web}/new?${new URLSearchParams({ name: GH_REPO, visibility: "private",
    description: "Übergabe großer Dateien aus Claude-Chats ans Notizbuch (leert sich selbst)" })}`;
  const state = `${exp}.${owner}.${sig}`;
  return `<h1>Notizbuch: GitHub-Weg einrichten</h1>
<p>Damit können Claude-Chats große PDFs ins Notizbuch schicken. Zwei Schritte, beide bei GitHub (angemeldet als
<b>${esc(owner)}</b>):</p>
<ol>
<li><p><b>Privates Repo anlegen.</b> <a class="btn" href="${esc(newRepo)}" target="_blank" rel="noopener">Repo „${GH_REPO}“
anlegen</a><br>Dort nur unten auf „Create repository“ tippen (Name und „Private“ sind schon eingetragen). Gibt es das Repo
schon, diesen Schritt überspringen.</p></li>
<li><p><b>App anlegen und installieren.</b></p>
<form action="${esc(`${web}/settings/apps/new?state=${encodeURIComponent(state)}`)}" method="post">
<input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}">
<button class="btn" type="submit">GitHub-App anlegen</button></form>
<p>Bei GitHub „Create GitHub App“ tippen. Danach fragt GitHub, wo die App hin soll: „Only select repositories“, dann
„${GH_REPO}“ auswählen und „Install“. Zum Schluss kommst du hierher zurück und siehst, ob alles passt.</p></li>
</ol>
<p class="klein">Die App darf nur Dateien im Repo „${GH_REPO}“ schreiben und lesen und meldet dem Notizbuch-Server
jeden Upload. Ihr Schlüssel bleibt im Server; Chats bekommen je Datei einen, der eine Stunde gilt.</p>`;
}

function page(body) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Notizbuch: GitHub-Weg</title><style>
body{font:17px/1.5 -apple-system,system-ui,sans-serif;max-width:40em;margin:2em auto;padding:0 1em;color:#222}
h1{font-size:1.4em}.btn{display:inline-block;margin:.4em 0;padding:.5em 1em;border-radius:8px;border:0;background:#1f6feb;
color:#fff;font:inherit;text-decoration:none;cursor:pointer}.klein{color:#666;font-size:.9em}li{margin-bottom:1em}
</style></head><body>${body}</body></html>`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const notFound = () => new Response("Nicht gefunden\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

// ---------- Im Durable Object ----------

/// /api/github…  (nur mit dem Hauptschlüssel und vom Worker selbst; Konten dürfen es nicht, siehe kontoDenied)
export const githubMethods = {
  async githubRoute(request, url, id, sub) {
    const method = request.method;
    try {
      if (!id && method === "GET") return json(await this.githubStatus());
      if (id === "link" && method === "GET") {
        return json({ link: await githubSetupLink(this.env, url.origin, url.searchParams.get("owner")) });
      }
      if (id === "einrichten" && method === "POST") return json(await this.githubSetup(await request.json().catch(() => null)));
      if (id === "schluessel" && method === "POST") return json(await this.githubToken());
      if (id === "ticket" && method === "POST") return json(await this.githubNewTicket(await request.json().catch(() => null)));
      if (id === "ticket" && sub && method === "GET") return json(this.githubTicketState(sub));
      if (id === "holen" && method === "POST") return json(this.githubClaim(await request.json().catch(() => null)));
      if (id === "ergebnis" && method === "POST") return json(this.githubResult(await request.json().catch(() => null)));
      if (id === "hook" && method === "POST") return await this.githubHook(request);
    } catch (e) {
      return fail(String(e?.message || e), "github", 400);
    }
    return fail("Unbekannte Adresse", "route", 404);
  },

  githubConfig() {
    const row = this.sql.exec("SELECT v FROM kv WHERE k = 'github'").toArray()[0];
    try {
      return row ? JSON.parse(row.v) : null;
    } catch {
      return null;
    }
  },

  saveGithubConfig(cfg) {
    this.sql.exec("INSERT INTO kv (k, v, t) VALUES ('github', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t",
      JSON.stringify(cfg), Date.now() / 1000);
  },

  /// Nach „Create GitHub App“: den Code gegen App-Nummer und privaten Schlüssel tauschen (geht nur einmal, binnen einer
  /// Stunde) und merken. Die App muss dem GitHub-Konto gehören, für das der Einrichtungs-Link galt
  async githubSetup(body) {
    const code = String(body?.code || "");
    const owner = String(body?.owner || "");
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(code) || !OWNER_RE.test(owner)) throw new Error("code und owner fehlen");
    const r = await ghFetch(this.env, "POST", `/app-manifests/${encodeURIComponent(code)}/conversions`);
    if (r.status !== 201 || !r.data?.pem || !r.data?.id) throw ghError("App anlegen", r);
    const login = String(r.data.owner?.login || "");
    if (login.toLowerCase() !== owner.toLowerCase()) {
      throw new Error(`Die App gehört ${login || "einem anderen Konto"}, nicht ${owner}. Bitte bei GitHub als ${owner} anmelden.`);
    }
    const app = { id: r.data.id, client_id: r.data.client_id || null, slug: r.data.slug, owner: login,
      key: b64(pkcs8FromPem(r.data.pem)), webhook_secret: r.data.webhook_secret || null };
    await appJWT(app); // Schlüssel taugt (sonst lieber gleich hier scheitern)
    this.saveGithubConfig({ app, repo: GH_REPO, installation: null, created: Date.now() / 1000 });
    return { slug: app.slug };
  },

  /// Ein Schlüssel für das Übergabe-Repo: eine Stunde gültig, nur dieses Repo, nur Dateien (contents: write)
  async githubToken() {
    const cfg = this.githubConfig();
    if (!cfg?.app) throw new Error("Der GitHub-Weg ist noch nicht eingerichtet");
    const jwt = await appJWT(cfg.app);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!cfg.installation) {
        const r = await ghFetch(this.env, "GET", "/app/installations?per_page=100", jwt);
        if (!r.ok || !Array.isArray(r.data)) throw ghError("Installation suchen", r);
        const inst = r.data.find((i) => String(i.account?.login || "").toLowerCase() === cfg.app.owner.toLowerCase());
        if (!inst) throw new Error(`Die GitHub-App ist noch nicht installiert (bei GitHub für das Repo ${cfg.repo} installieren)`);
        cfg.installation = inst.id;
        this.saveGithubConfig(cfg);
      }
      const r = await ghFetch(this.env, "POST", `/app/installations/${cfg.installation}/access_tokens`, jwt,
        { body: { repositories: [cfg.repo], permissions: { contents: "write" } } });
      if (r.status === 201 && r.data?.token) {
        return { token: r.data.token, expires_at: r.data.expires_at, repo: `${cfg.app.owner}/${cfg.repo}` };
      }
      // Deinstalliert und neu installiert: neue Nummer suchen
      if (r.status === 404 && attempt === 0) {
        cfg.installation = null;
        continue;
      }
      if (r.status === 422) {
        throw new Error(`Die GitHub-App darf das Repo ${cfg.app.owner}/${cfg.repo} nicht beschreiben: Gibt es das Repo, und ist ` +
          "es bei der Installation ausgewählt?");
      }
      throw ghError("Schlüssel holen", r);
    }
    throw new Error("Die GitHub-App ist nicht mehr installiert");
  },

  /// Ein leeres Repo bekommt zuerst eine README (Zweig main). Sonst machte GitHub den ersten hochgeladenen Zweig
  /// eingang-… zum Hauptzweig, und den ließe es nach dem Abholen nicht löschen (die Datei bliebe liegen). Geht nur mit
  /// der Inhalte-API (die Git-API antwortet bei leeren Repos 409). Einmal geklappt, merkt es sich kv „github“
  async githubPrepareRepo(tok) {
    if (this.githubConfig()?.vorbereitet) return;
    const r = await ghFetch(this.env, "GET", `/repos/${tok.repo}/branches?per_page=100`, tok.token);
    if (!r.ok || !Array.isArray(r.data)) return; // beim nächsten Ticket wieder
    if (!r.data.length) {
      const put = await ghFetch(this.env, "PUT", `/repos/${tok.repo}/contents/README.md`, tok.token,
        { body: { message: "Notizbuch-Eingang", content: b64(new TextEncoder().encode(README)) } });
      if (put.status !== 201 && put.status !== 200) return;
    }
    // Gibt es schon Zweige, ist nichts zu tun (oder nichts mehr zu machen, falls nur eingang-Zweige da sind)
    const cfg = this.githubConfig();
    if (cfg) this.saveGithubConfig({ ...cfg, vorbereitet: true });
  },

  /// Ein Ticket für Weg 2 von notizbuch_hochlade_link, samt Schlüssel; projekt und title gelten für das Abholen
  async githubNewTicket(body) {
    const tok = await this.githubToken();
    await this.githubPrepareRepo(tok).catch(() => {});
    const ticket = newTicket();
    const now = Date.now() / 1000;
    this.sql.exec("DELETE FROM gh_tickets WHERE created < ?", now - TICKET_TTL);
    this.sql.exec("INSERT INTO gh_tickets (ticket, data, status, created, updated) VALUES (?, ?, 'neu', ?, ?)",
      ticket, JSON.stringify(ticketOpts(body)), now, now);
    return { ticket, ...tok };
  },

  githubTicketState(ticket) {
    const row = this.sql.exec("SELECT data, status FROM gh_tickets WHERE ticket = ?", String(ticket)).toArray()[0];
    if (!row) return { status: "unbekannt" };
    const data = JSON.parse(row.data);
    return { status: row.status, ...(row.status === "fertig" ? { ok: data.ok, ergebnis: data.ergebnis } : {}) };
  },

  /// Wer abholen will (die Meldung von GitHub oder notizbuch_github_abholen), fragt hier: los (dann holt er, mit projekt
  /// und title), laeuft (ein anderer holt gerade) oder fertig (mit dem Ergebnis). So kommt nichts doppelt an
  githubClaim(body) {
    const ticket = String(body?.ticket || "");
    if (!TICKET_RE.test(ticket)) throw new Error("ticket ungültig");
    const now = Date.now() / 1000;
    const row = this.sql.exec("SELECT data, status, updated FROM gh_tickets WHERE ticket = ?", ticket).toArray()[0];
    const extra = ticketOpts(body);
    if (!row) {
      this.sql.exec("INSERT INTO gh_tickets (ticket, data, status, created, updated) VALUES (?, ?, 'holt', ?, ?)",
        ticket, JSON.stringify(extra), now, now);
      return { state: "los", ...extra };
    }
    const data = JSON.parse(row.data);
    if (row.status === "fertig") return { state: "fertig", ok: data.ok, ergebnis: data.ergebnis };
    if (row.status === "holt" && now - row.updated < CLAIM_TIMEOUT) return { state: "laeuft" };
    const merged = { projekt: extra.projekt || data.projekt, title: extra.title || data.title };
    this.sql.exec("UPDATE gh_tickets SET status = 'holt', data = ?, updated = ? WHERE ticket = ?", JSON.stringify(merged), now, ticket);
    return { state: "los", ...merged };
  },

  /// Ergebnis eines Abholens: fertig (angekommen oder endgültig nicht) oder neu (gleich noch einmal versuchen)
  githubResult(body) {
    const ticket = String(body?.ticket || "");
    const row = this.sql.exec("SELECT data FROM gh_tickets WHERE ticket = ?", ticket).toArray()[0];
    if (!row) throw new Error("ticket unbekannt");
    const data = JSON.parse(row.data);
    const status = body?.status === "fertig" ? "fertig" : "neu";
    const out = status === "fertig" ? { ...data, ok: !!body.ok, ergebnis: String(body.ergebnis || "").slice(0, 4000) } : data;
    this.sql.exec("UPDATE gh_tickets SET status = ?, data = ?, updated = ? WHERE ticket = ?", status, JSON.stringify(out),
      Date.now() / 1000, ticket);
    return { ok: true };
  },

  /// Meldung von GitHub (Webhook der App): signiert mit dem Webhook-Geheimnis aus der Einrichtung. Ein push auf einen
  /// Zweig eingang-<Ticket> im Übergabe-Repo gibt das Ticket zurück, alles andere wird übergangen
  async githubHook(request) {
    const cfg = this.githubConfig();
    if (!cfg?.app) return fail("Nicht eingerichtet", "github", 404);
    const body = new Uint8Array(await request.arrayBuffer());
    if (cfg.app.webhook_secret) {
      const want = `sha256=${await hmacHex(cfg.app.webhook_secret, body)}`;
      if (!sameText(request.headers.get("x-hub-signature-256") || "", want)) return fail("Signatur falsch", "signatur", 401);
    }
    const event = request.headers.get("x-github-event") || "";
    if (event !== "push") return json({ ignoriert: event || "?" });
    let p;
    try {
      p = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return fail("Kein JSON", "json", 400);
    }
    const prefix = `refs/heads/${GH_BRANCH}`;
    if (p?.deleted || typeof p?.ref !== "string" || !p.ref.startsWith(prefix)) return json({ ignoriert: "zweig" });
    if (String(p.repository?.full_name || "").toLowerCase() !== `${cfg.app.owner}/${cfg.repo}`.toLowerCase()) {
      return json({ ignoriert: "repo" });
    }
    const ticket = p.ref.slice(prefix.length);
    return TICKET_RE.test(ticket) ? json({ ticket }) : json({ ignoriert: "ticket" });
  },

  /// Stand für die Seite nach der Installation (und GET /api/github): ohne Schlüssel. Bereitet ein leeres Repo gleich vor,
  /// also schon bei der Installation, bevor ein Chat etwas hochlädt
  async githubStatus() {
    const cfg = this.githubConfig();
    if (!cfg?.app) return { eingerichtet: false, bereit: false, problem: "Der GitHub-Weg ist noch nicht eingerichtet." };
    const out = { eingerichtet: true, app: cfg.app.slug, repo: `${cfg.app.owner}/${cfg.repo}` };
    try {
      await this.githubPrepareRepo(await this.githubToken()).catch(() => {});
      return { ...out, bereit: true, vorbereitet: !!this.githubConfig()?.vorbereitet };
    } catch (e) {
      return { ...out, bereit: false, problem: String(e?.message || e) };
    }
  },
};

// ---------- Für den Connector ----------

/// Ein neues Ticket: Sekunden (base36) und Zufall, so sieht das Aufräumen am Zweignamen, wie alt er ist
export function newTicket() {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  return `${Math.floor(Date.now() / 1000).toString(36)}-${rand}`;
}

export const TICKET_RE = /^[a-z0-9]{4,10}-[a-z0-9]{8}$/;

/// Zweige von Tickets, die nie abgeholt wurden, nach einem Tag löschen (höchstens 20 je Aufruf, Fehler egal)
export async function cleanupBranches(env, gh) {
  const r = await ghFetch(env, "GET", `/repos/${gh.repo}/git/matching-refs/heads/${GH_BRANCH}`, gh.token);
  if (!r.ok || !Array.isArray(r.data)) return 0;
  const now = Date.now() / 1000;
  let n = 0;
  for (const ref of r.data) {
    const ticket = String(ref.ref || "").slice(`refs/heads/${GH_BRANCH}`.length);
    const t = parseInt(ticket.split("-")[0], 36);
    if (!Number.isFinite(t) || now - t < STALE_BRANCH) continue;
    await ghFetch(env, "DELETE", `/repos/${gh.repo}/git/refs/heads/${GH_BRANCH}${ticket}`, gh.token);
    if (++n >= 20) break;
  }
  return n;
}

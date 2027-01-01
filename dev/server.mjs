// Local development server: the whole site, without Cloudflare or GitHub.
//
//   python build.py            # builds example/ into dist/
//   node dev/server.mjs        # http://localhost:8788
//
// It stands in for everything the site runs on:
//   - Cloudflare Pages: serves dist/ and runs functions/ (the middleware and /api/*) like Pages does.
//   - D1: an in-memory SQLite database (node:sqlite, Node 22.5 or newer) with db/schema.sql and a dev family.
//   - Cloudflare Access: signs a real Access-style JWT for whoever you are, so the login check runs for real.
//     Switch people with /__as?email=someone@example.com (anyone not in a family sees the "not on the list" page).
//   - GitHub: recipe edits, new recipes and Kitchen Notes are written into a scratch copy of the content folder
//     (printed at startup), and each "commit" is listed at /__commits. Rebuild to see them as pages:
//     python build.py <scratch copy>.
//
// Options: --port 8788, --content example (the folder build.py built), --dist dist
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : dflt; };
const PORT = Number(arg("port", 8788));
const CONTENT = path.resolve(arg("content", path.join(REPO, "example")));
const DIST = path.resolve(arg("dist", path.join(REPO, "dist")));
if (!fs.existsSync(DIST)) { console.error(`No ${DIST}. Run: python build.py`); process.exit(1); }

// ---- D1 stand-in ----
class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.db, this.sql, a); }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
  async run() { const r = this.db.prepare(this.sql).run(...this.args); return { meta: { changes: r.changes } }; }
}
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(fs.readFileSync(path.join(REPO, "db/schema.sql"), "utf8"));
// one family per folder in the content, each with an owner dev+<folder>@example.com
const families = fs.existsSync(path.join(CONTENT, "recipes"))
  ? fs.readdirSync(path.join(CONTENT, "recipes")).filter((d) => fs.statSync(path.join(CONTENT, "recipes", d)).isDirectory()) : [];
for (const slug of families.length ? families : ["sample-family"]) {
  const yml = path.join(CONTENT, "recipes", slug, "_space.yml");
  const title = fs.existsSync(yml) ? (fs.readFileSync(yml, "utf8").match(/^title:\s*"?(.*?)"?\s*$/m) || [, slug])[1] : slug;
  const { id } = sqlite.prepare("INSERT INTO households (name, slug) VALUES (?, ?) RETURNING id").get(title, slug);
  const email = `dev+${slug}@example.com`;
  sqlite.prepare("INSERT INTO users (email, name, named, current_household) VALUES (?, ?, 1, ?)").run(email, "Dev " + slug, id);
  sqlite.prepare("INSERT INTO members (household_id, email, role) VALUES (?, ?, 'owner')").run(id, email);
}
const DEFAULT_USER = `dev+${families[0] || "sample-family"}@example.com`;
const DB = {
  prepare: (sql) => new Stmt(sqlite, sql),
  batch: async (stmts) => {
    sqlite.exec("BEGIN");
    try { const out = []; for (const s of stmts) out.push(await s.run()); sqlite.exec("COMMIT"); return out; }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
  },
};

// ---- Cloudflare Access stand-in ----
const TEAM = "devteam", AUD = "devaud";
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "dev" };
const b64u = (b) => Buffer.from(b).toString("base64url");
async function jwt(email) {
  const h = b64u(JSON.stringify({ alg: "RS256", kid: "dev" }));
  const p = b64u(JSON.stringify({ iss: `https://${TEAM}.cloudflareaccess.com`, aud: [AUD], email, exp: Math.floor(Date.now() / 1000) + 3600 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

// ---- GitHub contents API stand-in, over a scratch copy of the content ----
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "recipes-content-"));
fs.cpSync(CONTENT, SCRATCH, { recursive: true, filter: (src) => !src.includes(`${path.sep}dist`) });
const commits = [];
const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
async function fakeGitHub(url, init = {}) {
  const m = String(url).match(/^https:\/\/api\.github\.com\/repos\/dev\/content\/contents\/(.+)$/);
  if (!m) return new Response("{}", { status: 404 });
  const file = path.join(SCRATCH, decodeURIComponent(m[1]));
  if (!file.startsWith(SCRATCH)) return new Response("{}", { status: 400 });
  if (!init.method || init.method === "GET") {
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response("{}", { status: 404 });
    const b = fs.readFileSync(file);
    return new Response(JSON.stringify({ sha: sha1(b), content: b.toString("base64") }));
  }
  const body = JSON.parse(init.body);
  const exists = fs.existsSync(file);
  if (exists && !body.sha) return new Response("{}", { status: 422 });
  if ((exists && body.sha !== sha1(fs.readFileSync(file))) || (!exists && body.sha)) return new Response("{}", { status: 409 });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const b = Buffer.from(body.content, "base64");
  fs.writeFileSync(file, b);
  commits.push({ at: new Date().toISOString(), author: body.author && body.author.email, message: body.message, path: m[1] });
  return new Response(JSON.stringify({ content: { sha: sha1(b) } }), { status: 201 });
}
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const u = String(url);
  if (u === `https://${TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`) return Promise.resolve(new Response(JSON.stringify({ keys: [jwk] })));
  if (u.startsWith("https://api.github.com/")) return fakeGitHub(u, init);
  return realFetch(url, init);   // recipe imports and photos still reach the real web
};

// ---- Pages stand-in ----
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".svg": "image/svg+xml" };
function asset(url) {
  let f = path.join(DIST, decodeURIComponent(url.pathname));
  if (!f.startsWith(DIST)) return new Response("no", { status: 403 });
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) return new Response("Not found", { status: 404 });
  return new Response(fs.readFileSync(f), { headers: { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" } });
}
const env = {
  DB, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, GITHUB_REPO: "dev/content", GITHUB_TOKEN: "dev", SITE_NAME: "Family Recipes (dev)",
  ASSETS: { fetch: async (u) => asset(new URL(String(u))) },
};
const middleware = await import(pathToFileURL(path.join(REPO, "functions/_middleware.js")));
const api = {};
for (const f of fs.readdirSync(path.join(REPO, "functions/api"))) {
  if (f.endsWith(".js")) api[f.slice(0, -3)] = await import(pathToFileURL(path.join(REPO, "functions/api", f)));
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === "/__as") {
      const email = (url.searchParams.get("email") || DEFAULT_USER).toLowerCase();
      res.writeHead(302, { "Set-Cookie": `dev_as=${encodeURIComponent(email)}; Path=/`, Location: "/" });
      return res.end();
    }
    if (url.pathname === "/__commits") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ scratch: SCRATCH, commits }, null, 2));
    }
    const who = decodeURIComponent((req.headers.cookie || "").match(/dev_as=([^;]+)/)?.[1] || DEFAULT_USER);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers({ "Content-Type": req.headers["content-type"] || "application/json" });
    if (who !== "nobody") headers.set("Cf-Access-Jwt-Assertion", await jwt(who));
    const request = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const data = {};
    const next = async () => {
      const m = url.pathname.match(/^\/api\/([a-z-]+)$/);
      if (!m) return asset(url);
      const handler = api[m[1]] && api[m[1]]["onRequest" + req.method[0] + req.method.slice(1).toLowerCase()];
      return handler ? handler({ request, env, data }) : new Response("Method not allowed", { status: 405 });
    };
    const r = await middleware.onRequest({ request, env, data, next });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end("dev server error");
  }
}).listen(PORT, () => {
  console.log(`http://localhost:${PORT}  signed in as ${DEFAULT_USER}  (switch: /__as?email=...)`);
  console.log(`edits are written to ${SCRATCH}`);
});

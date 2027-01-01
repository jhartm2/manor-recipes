// End-to-end checks against the dev server (dev/server.mjs): the sign-in gate, households, invites, and
// who may edit which family's recipes. Needs a built site: python build.py
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const PORT = 8799, BASE = `http://localhost:${PORT}`;
const OWNER = "dev+sample-family@example.com";
let server;

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL("../dev/server.mjs", import.meta.url)), "--port", String(PORT)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ok, fail) => { server.stdout.once("data", ok); server.once("exit", () => fail(new Error("dev server exited"))); });
});
after(() => server.kill());

async function call(method, path, body, as = OWNER) {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", Cookie: `dev_as=${encodeURIComponent(as)}` },
    body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") || "";
  return { status: r.status, location: r.headers.get("location"), body: type.includes("json") ? await r.json() : await r.text() };
}
const recipe = (title) => `---\ntitle: ${title}\ncategory: Main Dishes\n---\n\n## Ingredients\n\n- 1 lb beans\n`;

test("home goes to your family; strangers are turned away", async () => {
  assert.match((await call("GET", "/")).location, /\/sample-family\/$/);
  const stranger = await call("GET", "/sample-family/", null, "stranger@example.com");
  assert.equal(stranger.status, 403);
  assert.match(stranger.body, /not on the list/);
  assert.equal((await call("GET", "/style.css", null, "stranger@example.com")).status, 403);   // files too
});

test("an invite lets someone in; households keep their lists apart", async () => {
  await call("POST", "/api/household", { action: "invite", email: "Pat@Example.com" });
  const pat = await call("GET", "/api/household", null, "pat@example.com");
  assert.equal(pat.status, 200);
  assert.equal(pat.body.current.slug, "sample-family");
  const own = await call("POST", "/api/household", { action: "create", name: "The Pats" }, "pat@example.com");
  assert.equal(own.body.current.slug, "pats");
  await call("POST", "/api/grocery", { items: [{ text: "2 lemons" }] }, "pat@example.com");
  const mine = await call("GET", "/api/grocery");
  assert.equal(mine.body.items.some((i) => i.text === "2 lemons"), false);
  await call("POST", "/api/household", { action: "switch", id: pat.body.current.id }, "pat@example.com");
  const member = await call("POST", "/api/household", { action: "remove", email: OWNER }, "pat@example.com");
  assert.equal(member.status, 400);   // Pat is only a member of the sample family, not an owner
  assert.match(member.body.error, /owner/);
});

test("only a family's members edit or add its recipes", async () => {
  const other = "sam@example.com";
  await call("POST", "/api/household", { action: "invite", email: other });
  await call("POST", "/api/household", { action: "create", name: "The Sams" }, other);
  await call("POST", "/api/household", { action: "remove", email: other });
  const cur = await call("GET", "/api/recipe?r=sample-family/tomato-soup", null, other);
  assert.equal(cur.status, 200);                                  // anyone can read (for copying)
  const edit = await call("PUT", "/api/recipe", { recipe: "sample-family/tomato-soup", sha: cur.body.sha, content: recipe("Soup") }, other);
  assert.equal(edit.status, 403);
  const add = await call("POST", "/api/recipe", { space: "sample-family", slug: "beans", content: recipe("Beans") }, other);
  assert.equal(add.status, 403);
  const ownAdd = await call("POST", "/api/recipe", { space: "sams", slug: "beans", content: recipe("Beans") }, other);
  assert.equal(ownAdd.status, 200);
  assert.equal(ownAdd.body.recipe, "sams/beans");
  const ok = await call("PUT", "/api/recipe", { recipe: "sample-family/tomato-soup", sha: cur.body.sha, content: recipe("Soup") });
  assert.equal(ok.status, 200);
  const note = await call("POST", "/api/notes", { recipe: "sample-family/tomato-soup", text: "Lovely." }, other);
  assert.equal(note.status, 200);                                 // Kitchen Notes are open to everyone signed in
});

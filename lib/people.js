// Who may use the site, and which household they're working in.
// Cloudflare Access proves the email address; this decides whether that address is a member.
// Someone is let in once they belong to at least one household. A pending invite is accepted
// automatically the first time the invited address signs in.
import { displayName } from "./github-access.js";

const TTL = 30_000;            // per-isolate cache, so assets on one page load don't each hit D1
const cache = new Map();

// Top-level site pages; a family's folder (its slug) can't use these names. build.py RESERVED matches.
export const RESERVED = new Set(["edit", "browse", "plan", "grocery", "account", "images", "api", "cdn-cgi"]);

// A family's address name, from its household name: "The Smiths" -> "smiths". taken(slug) -> bool
export async function newSlug(name, taken) {
  let base = String(name).toLowerCase().replace(/['’]/g, "").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  if (!base || RESERVED.has(base)) base = "family" + (base ? "-" + base : "");
  for (let i = 1; i < 500; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!(await taken(s))) return s;
  }
  throw new Error("no slug");
}

// recipes/<family>/_space.yml
export function spaceYaml(title, main = "Recipes") {
  return `title: ${JSON.stringify(String(title))}\nmain: ${JSON.stringify(String(main))}\n`;
}

// May this person change recipes in this family's space (recipes/<slug>/)?
export const memberOf = (user, slug) => !!user && user.households.some((h) => h.slug === slug);

export function forget(email) {
  if (email) cache.delete(String(email).toLowerCase());
  else cache.clear();
}

export async function loadUser(db, email, env, now = Date.now()) {
  email = String(email).toLowerCase();
  const hit = cache.get(email);
  if (hit && hit.at > now - TTL) return hit.user;

  // accept pending invites
  const invites = (await db.prepare("SELECT household_id FROM invites WHERE email = ?").bind(email).all()).results;
  let user = await db.prepare("SELECT email, name, named, current_household FROM users WHERE email = ?").bind(email).first();
  if (invites.length) {
    const stmts = [];
    if (!user) stmts.push(db.prepare("INSERT OR IGNORE INTO users (email, name, current_household) VALUES (?, ?, ?)")
      .bind(email, displayName(email, env), invites[0].household_id));
    for (const i of invites) {
      stmts.push(db.prepare("INSERT OR IGNORE INTO members (household_id, email, role) VALUES (?, ?, 'member')").bind(i.household_id, email));
    }
    stmts.push(db.prepare("DELETE FROM invites WHERE email = ?").bind(email));
    await db.batch(stmts);
    user = await db.prepare("SELECT email, name, named, current_household FROM users WHERE email = ?").bind(email).first();
  }

  const households = (await db.prepare(
    "SELECT h.id, h.name, h.slug, m.role FROM members m JOIN households h ON h.id = m.household_id WHERE m.email = ? ORDER BY h.id")
    .bind(email).all()).results;
  let result = null;
  if (user && households.length) {
    let current = households.find((h) => h.id === user.current_household);
    if (!current) {
      current = households[0];
      await db.prepare("UPDATE users SET current_household = ? WHERE email = ?").bind(current.id, email).run();
    }
    result = { email, name: user.name, named: !!user.named, households, household: current.id, householdName: current.name,
               slug: current.slug, role: current.role };
    // last_seen at most once per cache period
    await db.prepare("UPDATE users SET last_seen = datetime('now') WHERE email = ?").bind(email).run();
  }
  cache.set(email, { at: now, user: result });
  return result;
}

// Your account and households.
// GET  /api/household  -> { me, households, current: { id, name, role, members, invites }, open }
// POST /api/household  { action, ... }
//   name    { name }            your display name (shown on notes, edits, lists and plans)
//   switch  { id }              work in another of your households
//   create  { name }            start a new household; you're its owner
//   rename  { name }            owners: rename the current household
//   invite  { email }           any member: invite someone to the current household
//   uninvite { email }          any member: cancel a pending invite
//   remove  { email }           owners: take someone out of the current household
//   role    { email, role }     owners: make someone an owner or a member
//   leave   { id }              leave a household (the last one out deletes it and its list and plan)
import { handler, json, line, BadRequest } from "../../lib/kitchen.js";
import { forget, newSlug, spaceYaml } from "../../lib/people.js";
import { gh, encodePath, b64decode, b64encode } from "../../lib/github-access.js";

const EMAIL = /^[^\s@<>"]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/;
const MAX_HOUSEHOLDS = 10, MAX_MEMBERS = 40;

async function state(db, email) {
  const me = await db.prepare("SELECT email, name, named, current_household FROM users WHERE email = ?").bind(email).first();
  const households = (await db.prepare(
    `SELECT h.id, h.name, h.slug, m.role, (SELECT COUNT(*) FROM members x WHERE x.household_id = h.id) AS size
     FROM members m JOIN households h ON h.id = m.household_id WHERE m.email = ? ORDER BY h.id`).bind(email).all()).results;
  const cur = households.find((h) => h.id === me.current_household) || households[0];
  const members = (await db.prepare(
    `SELECT m.email, u.name, m.role, u.last_seen FROM members m LEFT JOIN users u ON u.email = m.email
     WHERE m.household_id = ? ORDER BY m.role DESC, u.name`).bind(cur.id).all()).results;
  const invites = (await db.prepare(
    "SELECT email, invited_by, created_at FROM invites WHERE household_id = ? ORDER BY created_at").bind(cur.id).all()).results;
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM grocery WHERE household_id = ? AND checked = 0").bind(cur.id).first();
  return json({ me: { email: me.email, name: me.name, named: !!me.named }, households,
    current: { id: cur.id, name: cur.name, slug: cur.slug, role: cur.role, members, invites }, open: n });
}

export const onRequestGet = handler(({ db, user }) => state(db, user.email));

export const onRequestPost = handler(async ({ db, body, user, env }) => {
  const h = user.household, owner = user.role === "owner";
  const mustOwn = () => { if (!owner) throw new BadRequest("Only an owner of the household can do that."); };
  const emailOf = (raw) => {
    const e = String(raw || "").trim().toLowerCase();
    if (!EMAIL.test(e)) throw new BadRequest("That doesn't look like an email address.");
    return e;
  };

  switch (body.action) {
    case "name": {
      const name = line(body.name, 40);
      if (!name) throw new BadRequest("Pick a name.");
      await db.prepare("UPDATE users SET name = ?, named = 1 WHERE email = ?").bind(name, user.email).run();
      break;
    }
    case "switch": {
      const id = Number(body.id);
      if (!user.households.some((x) => x.id === id)) throw new BadRequest("You're not in that household.");
      await db.prepare("UPDATE users SET current_household = ? WHERE email = ?").bind(id, user.email).run();
      break;
    }
    case "create": {
      const name = line(body.name, 60);
      if (!name) throw new BadRequest("Give the household a name.");
      if (user.households.length >= MAX_HOUSEHOLDS) throw new BadRequest(`You can be in up to ${MAX_HOUSEHOLDS} households.`);
      const slug = await newSlug(name, async (s) => !!(await db.prepare("SELECT 1 FROM households WHERE slug = ?").bind(s).first()));
      const r = await db.prepare("INSERT INTO households (name, slug) VALUES (?, ?) RETURNING id").bind(name, slug).first();
      await db.batch([
        db.prepare("INSERT INTO members (household_id, email, role) VALUES (?, ?, 'owner')").bind(r.id, user.email),
        db.prepare("UPDATE users SET current_household = ? WHERE email = ?").bind(r.id, user.email)]);
      break;
    }
    case "rename": {
      mustOwn();
      const name = line(body.name, 60);
      if (!name) throw new BadRequest("Give the household a name.");
      await db.prepare("UPDATE households SET name = ? WHERE id = ?").bind(name, h).run();
      forget();
      await renameSpace(env, user, name);
      break;
    }
    case "invite": {
      const email = emailOf(body.email);
      if (await db.prepare("SELECT 1 FROM members WHERE household_id = ? AND email = ?").bind(h, email).first())
        throw new BadRequest("They're already in this household.");
      const { n } = await db.prepare("SELECT (SELECT COUNT(*) FROM members WHERE household_id = ?) + (SELECT COUNT(*) FROM invites WHERE household_id = ?) AS n").bind(h, h).first();
      if (n >= MAX_MEMBERS) throw new BadRequest("This household is full.");
      await db.prepare("INSERT OR REPLACE INTO invites (household_id, email, invited_by) VALUES (?, ?, ?)").bind(h, email, user.name).run();
      forget(email);
      break;
    }
    case "uninvite": {
      await db.prepare("DELETE FROM invites WHERE household_id = ? AND email = ?").bind(h, emailOf(body.email)).run();
      break;
    }
    case "remove": {
      mustOwn();
      const email = emailOf(body.email);
      if (email === user.email) throw new BadRequest("To take yourself out, use Leave.");
      await db.prepare("DELETE FROM members WHERE household_id = ? AND email = ?").bind(h, email).run();
      forget(email);
      break;
    }
    case "role": {
      mustOwn();
      const email = emailOf(body.email), role = body.role === "owner" ? "owner" : "member";
      if (role === "member") {
        const { n } = await db.prepare("SELECT COUNT(*) AS n FROM members WHERE household_id = ? AND role = 'owner' AND email != ?").bind(h, email).first();
        if (!n) throw new BadRequest("A household needs at least one owner.");
      }
      await db.prepare("UPDATE members SET role = ? WHERE household_id = ? AND email = ?").bind(role, h, email).run();
      forget(email);
      break;
    }
    case "leave": {
      const id = Number(body.id);
      const mine = user.households.find((x) => x.id === id);
      if (!mine) throw new BadRequest("You're not in that household.");
      if (user.households.length === 1) throw new BadRequest("This is your only household. You'd lose access to the site.");
      const { others, owners } = await db.prepare(
        "SELECT COUNT(*) AS others, SUM(role = 'owner') AS owners FROM members WHERE household_id = ? AND email != ?").bind(id, user.email).first();
      if (others && mine.role === "owner" && !owners) throw new BadRequest("Make someone else an owner before you leave.");
      const stmts = [db.prepare("DELETE FROM members WHERE household_id = ? AND email = ?").bind(id, user.email)];
      if (!others) for (const t of ["grocery", "plan", "invites"]) stmts.push(db.prepare(`DELETE FROM ${t} WHERE household_id = ?`).bind(id));
      // the family's recipes stay on the site (in the repo) even if its last member leaves
      if (!others) stmts.push(db.prepare("DELETE FROM households WHERE id = ?").bind(id));
      await db.batch(stmts);
      break;
    }
    default:
      throw new BadRequest("Unknown action.");
  }
  forget(user.email);
  return state(db, user.email);
});

// Keep the family's name on its recipe pages in step (recipes/<slug>/_space.yml), if it has recipes yet.
async function renameSpace(env, user, title) {
  if (!env.GITHUB_TOKEN || !user.slug) return;
  const path = `recipes/${user.slug}/_space.yml`;
  const cur = await gh(env, `contents/${encodePath(path)}`);
  if (!cur.ok) return;
  const { sha, content } = await cur.json();
  const main = (b64decode(content).match(/^main:\s*"?(.*?)"?\s*$/m) || [, "Recipes"])[1];
  await gh(env, `contents/${encodePath(path)}`, { method: "PUT", body: JSON.stringify({
    message: `Rename ${user.slug} to ${title} (by ${user.name})`, content: b64encode(spaceYaml(title, main)), sha,
    author: { name: user.name, email: user.email } }) });
}

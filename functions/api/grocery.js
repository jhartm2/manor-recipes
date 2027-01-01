// The family's shared grocery list.
// GET    /api/grocery                                   -> { items: [...] }
// POST   /api/grocery { items: [{ text, recipe_path?, recipe_title? }] }   add lines
// PATCH  /api/grocery { ids: [..], checked: bool }      check / uncheck
// DELETE /api/grocery { ids: [..] } | { checked: true } | { all: true }
import { handler, json, line, recipePath, ids, marks, BadRequest } from "../../lib/kitchen.js";

const MAX_ITEMS = 600;

// every query is limited to the signed-in person's current household (user.household)
const list = async (db, user) =>
  json({ household: user.householdName, items: (await db.prepare(
    "SELECT id, text, recipe_path, recipe_title, checked, added_by, added_at FROM grocery WHERE household_id = ? ORDER BY id").bind(user.household).all()).results });

export const onRequestGet = handler(({ db, user }) => list(db, user));

export const onRequestPost = handler(async ({ db, body, user }) => {
  const raw = Array.isArray(body.items) ? body.items : [];
  if (!raw.length || raw.length > 150) throw new BadRequest("Nothing to add.");
  const rows = raw.map((it) => ({ text: line(it && it.text, 200), path: recipePath(it && it.recipe_path), title: line(it && it.recipe_title, 120) || null }))
    .filter((r) => r.text);
  if (!rows.length) throw new BadRequest("Nothing to add.");
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM grocery WHERE household_id = ?").bind(user.household).first();
  if (n + rows.length > MAX_ITEMS) throw new BadRequest("The list is full. Clear the checked items first.");
  const stmt = db.prepare("INSERT INTO grocery (text, recipe_path, recipe_title, added_by, household_id) VALUES (?, ?, ?, ?, ?)");
  await db.batch(rows.map((r) => stmt.bind(r.text, r.path, r.path ? r.title : null, user.name, user.household)));
  return list(db, user);
});

export const onRequestPatch = handler(async ({ db, body, user }) => {
  const sel = ids(body.ids);
  await db.prepare(`UPDATE grocery SET checked = ? WHERE household_id = ? AND id IN (${marks(sel.length)})`)
    .bind(body.checked ? 1 : 0, user.household, ...sel).run();
  return list(db, user);
});

export const onRequestDelete = handler(async ({ db, body, user }) => {
  const h = user.household;
  if (body.all === true) await db.prepare("DELETE FROM grocery WHERE household_id = ?").bind(h).run();
  else if (body.checked === true) await db.prepare("DELETE FROM grocery WHERE household_id = ? AND checked = 1").bind(h).run();
  else {
    const sel = ids(body.ids);
    await db.prepare(`DELETE FROM grocery WHERE household_id = ? AND id IN (${marks(sel.length)})`).bind(h, ...sel).run();
  }
  return list(db, user);
});

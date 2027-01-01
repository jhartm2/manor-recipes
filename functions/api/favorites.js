// GET  /api/favorites                 -> { mine: [path], all: { path: [name, ...] } }
// POST /api/favorites { path, on }    -> heart (on: true) or un-heart a recipe for the signed-in person
import { handler, json, recipePath, BadRequest } from "../../lib/kitchen.js";

// "all" names only people who share a household with you
export const onRequestGet = handler(async ({ db, user }) => {
  const { results } = await db.prepare(
    `SELECT f.email, f.path, u.name FROM favorites f JOIN users u ON u.email = f.email
     WHERE f.email IN (SELECT m2.email FROM members m1 JOIN members m2 ON m2.household_id = m1.household_id WHERE m1.email = ?)
     ORDER BY f.added_at`).bind(user.email).all();
  const mine = [], all = {};
  for (const r of results) {
    if (r.email === user.email) mine.push(r.path);
    (all[r.path] ||= []).push(r.name);
  }
  return json({ mine, all, me: user.name });
});

export const onRequestPost = handler(async ({ db, body, user }) => {
  const path = recipePath(body.path);
  if (!path) throw new BadRequest("Unknown recipe.");
  if (body.on) await db.prepare("INSERT OR IGNORE INTO favorites (email, path) VALUES (?, ?)").bind(user.email, path).run();
  else await db.prepare("DELETE FROM favorites WHERE email = ? AND path = ?").bind(user.email, path).run();
  return json({ ok: true, path, on: !!body.on });
});

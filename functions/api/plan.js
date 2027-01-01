// The family's shared meal plan.
// GET    /api/plan?from=YYYY-MM-DD&days=7               -> { entries: [...] }
// POST   /api/plan { day, path?, title, servings? }     add a recipe (or a free-text entry) to a day
// PATCH  /api/plan { id, day?, servings? }              move to another day / change servings
// DELETE /api/plan { id }
import { handler, json, line, recipePath, isoDay, BadRequest } from "../../lib/kitchen.js";

const servingsOf = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!(n > 0 && n <= 500)) throw new BadRequest("Servings should be between 1 and 500.");
  return n;
};

// every query is limited to the signed-in person's current household (user.household)
export const onRequestGet = handler(async ({ db, url, user }) => {
  const from = isoDay(url.searchParams.get("from"));
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "7", 10) || 7, 1), 42);
  const to = new Date(Date.parse(from + "T00:00:00Z") + (days - 1) * 86400000).toISOString().slice(0, 10);
  const { results } = await db.prepare(
    "SELECT id, day, path, title, servings, added_by FROM plan WHERE household_id = ? AND day BETWEEN ? AND ? ORDER BY day, id")
    .bind(user.household, from, to).all();
  return json({ household: user.householdName, from, to, entries: results });
});

export const onRequestPost = handler(async ({ db, body, user }) => {
  const day = isoDay(body.day), path = recipePath(body.path), title = line(body.title, 120);
  if (!title) throw new BadRequest("What's for dinner?");
  const r = await db.prepare("INSERT INTO plan (day, path, title, servings, added_by, household_id) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(day, path, title, path ? servingsOf(body.servings) : null, user.name, user.household).first();
  return json({ ok: true, id: r.id });
});

export const onRequestPatch = handler(async ({ db, body, user }) => {
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new BadRequest("Bad entry.");
  const sets = [], vals = [];
  if ("day" in body) { sets.push("day = ?"); vals.push(isoDay(body.day)); }
  if ("servings" in body) { sets.push("servings = ?"); vals.push(servingsOf(body.servings)); }
  if (!sets.length) throw new BadRequest("Nothing to change.");
  await db.prepare(`UPDATE plan SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...vals, id, user.household).run();
  return json({ ok: true });
});

export const onRequestDelete = handler(async ({ db, body, user }) => {
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new BadRequest("Bad entry.");
  await db.prepare("DELETE FROM plan WHERE id = ? AND household_id = ?").bind(id, user.household).run();
  return json({ ok: true });
});

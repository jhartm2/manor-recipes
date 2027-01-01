// Shared helpers for the kitchen-state functions (favorites, grocery list, meal plan, households),
// which keep their data in the D1 database bound as env.DB. See db/schema.sql and db/002-households.sql.
// functions/_middleware.js has already checked the login and membership and put the person in data.user:
// { email, name, household (current household id), householdName, role, households: [...] }.
import { json, RECIPE_PATH } from "./github-access.js";
export { json, RECIPE_PATH };

// Wrap a handler: require an Access login and the DB binding, parse JSON bodies, map errors to JSON.
export function handler(fn) {
  return async ({ request, env, data }) => {
    try {
      const user = data && data.user;
      if (!user) return json({ error: "Not signed in." }, 401);
      if (!env.DB) return json({ error: "The kitchen database isn't set up yet." }, 503);
      let body = {};
      if (request.method !== "GET") {
        try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
        if (!body || typeof body !== "object") return json({ error: "Bad request." }, 400);
      }
      return await fn({ request, env, db: env.DB, body, user, url: new URL(request.url) });
    } catch (e) {
      if (e instanceof BadRequest) return json({ error: e.message }, 400);
      return json({ error: "Something went wrong." }, 500);
    }
  };
}

export class BadRequest extends Error {}

// Plain one-line text, trimmed to max characters; empty string when nothing is left.
export function line(raw, max) {
  return String(raw ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

export function recipePath(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const p = String(raw);
  if (!RECIPE_PATH.test(p)) throw new BadRequest("Unknown recipe.");
  return p;
}

export function ids(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw new BadRequest("Nothing selected.");
  const out = raw.map(Number);
  if (!out.every((n) => Number.isInteger(n) && n > 0)) throw new BadRequest("Bad item.");
  return out;
}

export function isoDay(raw) {
  const s = String(raw || "");
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + "T00:00:00Z") : NaN;
  if (isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) throw new BadRequest("Pick a day.");   // no Feb 30
  return s;
}

export const marks = (n) => Array(n).fill("?").join(",");

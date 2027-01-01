// POST /api/import { url } -> { draft: { front, body } }
// Fetches a recipe page and builds an editor draft from its schema.org Recipe data.
import { verifyAccess, json } from "../../lib/github-access.js";
import { extractRecipe } from "../../lib/recipe-import.js";

const MAX_BYTES = 4_000_000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export async function onRequestPost({ request, env }) {
  try {
    if (!(await verifyAccess(request, env))) return json({ error: "Not signed in." }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
    let url;
    try { url = new URL(String(body.url || "").trim()); } catch { return json({ error: "That doesn't look like a web address." }, 400); }
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return json({ error: "That doesn't look like a web address." }, 400);

    let res;
    try {
      res = await fetch(url.toString(), {
        redirect: "follow",
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      return json({ error: "Couldn't reach that site.", blocked: true }, 502);
    }
    const html = await readCapped(res, MAX_BYTES);
    const draft = extractRecipe(html, res.url || url.toString());
    if (draft) return json({ draft });
    if (!res.ok || /<title>\s*(Just a moment|Simple Page|Access Denied|Attention Required)/i.test(html))
      return json({ error: "That site blocks automatic imports.", blocked: true }, 422);
    return json({ error: "Couldn't find a recipe on that page.", blocked: false }, 422);
  } catch (e) {
    return json({ error: "Something went wrong." }, 500);
  }
}

async function readCapped(res, max) {
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
  }
  try { reader.cancel(); } catch {}
  const all = new Uint8Array(Math.min(n, max));
  let o = 0;
  for (const c of chunks) { const take = Math.min(c.length, all.length - o); all.set(c.subarray(0, take), o); o += take; if (o >= all.length) break; }
  return new TextDecoder().decode(all);
}

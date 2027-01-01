// GET /api/recipe?r=<path>   -> { path, sha, content }   current Markdown straight from GitHub
// PUT /api/recipe            { recipe, sha, content, summary } -> commits the edited file
//
// Anyone signed in can read a recipe (the editor's "Copy to my family" uses that). Only members of the
// family a recipe belongs to (recipes/<family>/...) can change it or add recipes there. The save only goes
// through if the file is still at the version the editor loaded (sha), so nobody silently overwrites someone else.
import { displayName, verifyAccess, gh, encodePath, json, b64decode, b64encode, RECIPE_PATH, SLUG } from "../../lib/github-access.js";
import { memberOf, spaceYaml } from "../../lib/people.js";

const NOT_YOURS = "Only members of the family this recipe belongs to can change it. Use Copy to my family to make your own version.";

const MAX_BYTES = 100_000;

export async function onRequestGet({ request, env, data }) {
  try {
    if (!(await verifyAccess(request, env))) return json({ error: "Not signed in." }, 401);
    const recipe = new URL(request.url).searchParams.get("r") || "";
    if (!RECIPE_PATH.test(recipe)) return json({ error: "Unknown recipe." }, 400);
    const r = await gh(env, `contents/${encodePath(`recipes/${recipe}.md`)}`);
    if (r.status === 404) return json({ error: "Unknown recipe." }, 404);
    if (!r.ok) return json({ error: "Could not load the recipe." }, 502);
    const { sha, content } = await r.json();
    return json({ path: recipe, sha, content: b64decode(content) });
  } catch (e) {
    return json({ error: "Something went wrong." }, 500);
  }
}

export async function onRequestPut({ request, env, data }) {
  try {
    const email = await verifyAccess(request, env);
    if (!email) return json({ error: "Not signed in." }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
    const recipe = String(body.recipe || "");
    if (!RECIPE_PATH.test(recipe)) return json({ error: "Unknown recipe." }, 400);
    if (!memberOf(data && data.user, recipe.split("/")[0])) return json({ error: NOT_YOURS }, 403);
    if (!/^[0-9a-f]{40}$/.test(String(body.sha || ""))) return json({ error: "Reload the recipe and try again." }, 400);
    const problem = checkContent(body.content);
    if (problem) return json({ error: problem }, 400);
    let content = normalize(body.content);
    const title = (content.match(/^title:\s*["']?(.*?)["']?\s*$/m) || [, recipe])[1];
    const name = (data && data.user && data.user.name) || displayName(email, env);
    const summary = String(body.summary || "").replace(/\s+/g, " ").trim().slice(0, 200);

    // refuse early if the recipe changed meanwhile, so we never commit a photo for a stale edit
    const cur = await gh(env, `contents/${encodePath(`recipes/${recipe}.md`)}`);
    if (cur.status === 404) return json({ error: "Unknown recipe." }, 404);
    if (cur.ok && (await cur.json()).sha !== body.sha)
      return json({ error: "Someone else changed this recipe while you were editing. Copy your changes, reload, and try again.", conflict: true }, 409);
    const photo = await localizeImage(env, content, recipe, title, name, email);
    content = photo.content;

    const put = await gh(env, `contents/${encodePath(`recipes/${recipe}.md`)}`, {
      method: "PUT",
      body: JSON.stringify({
        message: `Edit ${title} (by ${name})` + (summary ? `\n\n${summary}` : ""),
        content: b64encode(content),
        sha: body.sha,
        author: { name, email },
      }),
    });
    if (put.ok) {
      const d = await put.json();
      return json({ ok: true, sha: d.content && d.content.sha, name, content, photoWarning: photo.warning });
    }
    if (put.status === 409 || put.status === 422)
      return json({ error: "Someone else changed this recipe while you were editing. Copy your changes, reload, and try again.", conflict: true }, 409);
    if (put.status === 404) return json({ error: "Unknown recipe." }, 404);
    return json({ error: "Could not save the recipe." }, 502);
  } catch (e) {
    return json({ error: "Something went wrong." }, 500);
  }
}

// POST /api/recipe { space, section, slug, content, summary } -> creates a new recipe file.
// space is the family's folder (one of your families); section is "" for the family's main collection
// or one of its collection folders.
export async function onRequestPost({ request, env, data }) {
  try {
    const email = await verifyAccess(request, env);
    if (!email) return json({ error: "Not signed in." }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
    const user = data && data.user;
    const space = String(body.space || (user && user.slug) || "");
    const section = String(body.section || "");
    const slug = String(body.slug || "");
    if (!SLUG.test(space) || !memberOf(user, space)) return json({ error: "You can only add recipes to your own family." }, 403);
    if (section && !SLUG.test(section)) return json({ error: "Unknown collection." }, 400);
    if (!SLUG.test(slug) || slug.length > 80) return json({ error: "The title needs some letters or numbers." }, 400);
    const problem = checkContent(body.content);
    if (problem) return json({ error: problem }, 400);
    if (section) {
      const c = await gh(env, `contents/${encodePath(`recipes/${space}/${section}/_collection.yml`)}`);
      if (!c.ok) return json({ error: "Unknown collection." }, 400);
    } else {
      // a recipe can't take the name of one of the family's collections
      const c = await gh(env, `contents/${encodePath(`recipes/${space}/${slug}/_collection.yml`)}`);
      if (c.ok) return json({ error: "That's the name of one of your collections. Change the title a little.", exists: true }, 409);
    }
    const recipe = section ? `${space}/${section}/${slug}` : `${space}/${slug}`;
    let content = normalize(body.content);
    const title = (content.match(/^title:\s*["']?(.*?)["']?\s*$/m) || [, slug])[1];
    const name = (data && data.user && data.user.name) || displayName(email, env);
    const summary = String(body.summary || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const existing = await gh(env, `contents/${encodePath(`recipes/${recipe}.md`)}`);
    if (existing.ok) return json({ error: "There's already a recipe with that name. Change the title a little.", exists: true }, 409);
    await ensureSpace(env, space, user, name, email);
    const photo = await localizeImage(env, content, recipe, title, name, email);
    content = photo.content;
    const put = await gh(env, `contents/${encodePath(`recipes/${recipe}.md`)}`, {
      method: "PUT",
      body: JSON.stringify({
        message: `Add ${title} (by ${name})` + (summary ? `\n\n${summary}` : ""),
        content: b64encode(content),
        author: { name, email },
      }),
    });
    if (put.ok) {
      const d = await put.json();
      return json({ ok: true, recipe, sha: d.content && d.content.sha, name, content, photoWarning: photo.warning });
    }
    // Without a sha GitHub refuses to overwrite an existing file (422)
    if (put.status === 422 || put.status === 409)
      return json({ error: "There's already a recipe with that name. Change the title a little.", exists: true }, 409);
    return json({ error: "Could not save the recipe." }, 502);
  } catch (e) {
    return json({ error: "Something went wrong." }, 500);
  }
}

// A family's first recipe also creates recipes/<family>/_space.yml, which gives the build the family's name.
async function ensureSpace(env, space, user, name, email) {
  const path = `recipes/${space}/_space.yml`;
  if ((await gh(env, `contents/${encodePath(path)}`)).ok) return;
  const h = user.households.find((x) => x.slug === space);
  await gh(env, `contents/${encodePath(path)}`, { method: "PUT", body: JSON.stringify({
    message: `Start the recipe space for ${h ? h.name : space} (by ${name})`,
    content: b64encode(spaceYaml(h ? h.name : space)), author: { name, email } }) });
}

// ---------- photos ----------
// If the front matter's `image:` is an outside web address, download the picture into
// images/<recipe>.<ext> in the repo and point the recipe at the local copy, so the site
// never depends on another site keeping its image online.
const MAX_IMAGE = 6_000_000;
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };
const IMAGE_LINE = /^image:\s*["']?(https?:\/\/[^"'\s]+)["']?\s*$/m;

export async function localizeImage(env, content, recipe, title, name, email) {
  const m = content.match(IMAGE_LINE);
  if (!m) return { content };
  const drop = (warning) => ({ content: content.replace(IMAGE_LINE, "").replace(/\n{3,}/g, "\n\n"), warning });
  let res;
  try {
    res = await fetch(m[1], {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
                 Accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8" },
      redirect: "follow", signal: AbortSignal.timeout(15000),
    });
  } catch { return drop("Couldn't download the photo, so the recipe was saved without it."); }
  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!res.ok || !IMAGE_TYPES[type]) return drop("That photo link isn't a picture I can use, so the recipe was saved without it.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_IMAGE) return drop("That photo is too large (over 6 MB), so the recipe was saved without it.");
  const path = `images/${recipe}.${IMAGE_TYPES[type]}`;
  const prev = await gh(env, `contents/${encodePath(path)}`);
  const prevSha = prev.ok ? (await prev.json()).sha : undefined;
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const put = await gh(env, `contents/${encodePath(path)}`, {
    method: "PUT",
    body: JSON.stringify({ message: `Photo for ${title} (by ${name})`, content: btoa(bin), author: { name, email },
                           ...(prevSha ? { sha: prevSha } : {}) }),
  });
  if (!put.ok) return drop("Couldn't store the photo, so the recipe was saved without it.");
  return { content: content.replace(IMAGE_LINE, `image: /${path}`) };
}

// The editor builds the front matter with a YAML library; this is a last line of defense so a
// bad save can't produce a file the site build rejects.
export function checkContent(raw) {
  if (typeof raw !== "string") return "Bad request.";
  if (new TextEncoder().encode(raw).length > MAX_BYTES) return "That recipe is too long.";
  const s = raw.replace(/\r\n?/g, "\n");
  const m = s.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return "The recipe details are missing.";
  if (!/^title:\s*\S/m.test(m[1])) return "The recipe needs a title.";
  if (/\t/.test(m[1])) return "The recipe details contain a tab character.";
  return null;
}

export function normalize(raw) {
  return raw.replace(/\r\n?/g, "\n").replace(/\s+$/, "") + "\n";
}

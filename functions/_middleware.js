// Runs before every request to the site, pages and files included.
// Cloudflare Access handles the sign-in (Google) and proves the email address.
// This lets in only people who belong to a household (or have an invite waiting), and hands the
// signed-in person to the functions as context.data.user.
import { verifyAccess } from "../lib/github-access.js";
import { loadUser } from "../lib/people.js";

// Optional settings (Pages environment variables):
//   SITE_NAME       shown on the "not on the list" page (default "Family Recipes")
//   LEGACY_FAMILY   a family folder that old, pre-family addresses (/<recipe>/) redirect into

export async function onRequest(context) {
  const { request, env, data, next } = context;
  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/api/");
  try {
    const email = await verifyAccess(request, env);
    if (!email) return deny(isApi, 401, "Please sign in", "Your sign-in has expired or didn't come through. Reload the page to sign in again.", null, env.SITE_NAME);
    if (!env.DB) return deny(isApi, 503, "Not set up yet", "The site's database isn't connected.", null, env.SITE_NAME);
    const user = await loadUser(env.DB, email, env);
    if (!user) return deny(isApi, 403, "You're not on the list yet",
      `You're signed in as ${email}, but that address hasn't been invited to a household. ` +
      "Ask someone in your family to invite this address from their Account page, then reload this page.", email, env.SITE_NAME);
    data.user = user;
    // the home page is your own family's recipes (or Browse, until your family has any)
    if (url.pathname === "/" && request.method === "GET") {
      const mine = env.ASSETS && user.slug ? await env.ASSETS.fetch(new URL(`/${user.slug}/`, url).toString()) : null;
      return Response.redirect(new URL(mine && mine.ok ? `/${user.slug}/` + url.search : "/browse/", url).toString(), 302);
    }
    const res = await next();
    if (isApi) return res;
    // Before family spaces, every recipe lived at /<recipe>/ or /<collection>/<recipe>/; they're all The Hartmans' now.
    const legacy = env.LEGACY_FAMILY;
    if (legacy && res.status === 404 && request.method === "GET" && env.ASSETS && !url.pathname.startsWith(`/${legacy}/`)) {
      const moved = new URL(`/${legacy}${url.pathname}`, url);
      const alt = await env.ASSETS.fetch(moved.toString());
      if (alt.ok) return Response.redirect(new URL(moved.pathname + url.search, url).toString(), 301);
    }
    // _headers isn't applied to responses that pass through Functions, so set caching here:
    // fingerprinted files (style.<hash>.css, kitchen.<hash>.js) are kept forever; everything else is re-checked.
    const out = new Response(res.body, res);
    if (/\.[0-9a-f]{10}\.(css|js)$/.test(url.pathname) && res.ok) out.headers.set("Cache-Control", "private, max-age=31536000, immutable");
    else out.headers.set("Cache-Control", "private, no-cache");
    return out;
  } catch (e) {
    return deny(isApi, 500, "Something went wrong", "Please try again in a minute.", null, env.SITE_NAME);
  }
}

function deny(isApi, status, title, text, email, site = "Family Recipes") {
  if (isApi) return new Response(JSON.stringify({ error: text }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · ${esc(site)}</title>
<style>body{margin:0;background:#fff;color:#3a3a3a;font:18px/1.6 "Source Sans 3",Arial,sans-serif}
main{max-width:560px;margin:12vh auto;padding:0 20px}h1{font:700 34px/1.15 Georgia,serif;color:#1f1f1f;margin:0 0 14px}
.mark{display:inline-block;width:12px;height:12px;border-radius:50%;background:#c8372d;margin-right:8px}
.brand{font:700 20px Georgia,serif;color:#1f1f1f;margin-bottom:28px}a{color:#c8372d;font-weight:700}</style></head>
<body><main><div class="brand"><span class="mark"></span>${esc(site)}</div><h1>${esc(title)}</h1><p>${esc(text)}</p>
${email ? `<p><a href="/cdn-cgi/access/logout">Sign in with a different account</a></p>` : ""}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

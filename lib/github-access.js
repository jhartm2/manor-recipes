// Shared helpers for the Pages Functions: Cloudflare Access login check and GitHub contents API.

export function displayName(email, env) {
  try {
    const names = JSON.parse(env.NOTE_NAMES || "{}");
    if (names[email]) return names[email];
  } catch {}
  const local = email.split("@")[0].replace(/[._-]+/g, " ");
  return local.replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---- Cloudflare Access JWT verification ----
let certCache = { at: 0, keys: [] };

export async function verifyAccess(request, env, now = Date.now()) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = JSON.parse(b64urlText(parts[0]));
  const payload = JSON.parse(b64urlText(parts[1]));
  const issuer = `https://${env.ACCESS_TEAM}.cloudflareaccess.com`;
  if (payload.iss !== issuer) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (!payload.exp || payload.exp * 1000 < now) return null;
  if (!payload.email) return null;

  if (now - certCache.at > 3600_000 || !certCache.keys.length) {
    const r = await fetch(`${issuer}/cdn-cgi/access/certs`);
    certCache = { at: now, keys: (await r.json()).keys || [] };
  }
  const jwk = certCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  return ok ? String(payload.email).toLowerCase() : null;
}

// ---- helpers ----
export function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "manor-recipes-notes",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
}
export function encodePath(p) { return p.split("/").map(encodeURIComponent).join("/"); }
export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function b64urlText(s) { return new TextDecoder().decode(b64urlBytes(s)); }
export function b64decode(s) { return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0))); }
export function b64encode(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Recipe paths look like "family/slug" or "family/collection/slug".
export const RECIPE_PATH = /^[a-z0-9-]+\/([a-z0-9-]+\/)?[a-z0-9-]+$/;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// POST /api/notes  { recipe: "smiths/baking/apple-cake", text: "..." }
//
// Adds a Kitchen Note to a recipe by committing it to the recipe's Markdown file on GitHub.
// The site sits behind Cloudflare Access; the Access JWT identifies who wrote the note.
//
// Environment (Pages project settings):
//   GITHUB_TOKEN   secret: fine-grained token, Contents read/write on your content repository only
//   GITHUB_REPO    e.g. "you/family-recipes-content"
//   ACCESS_TEAM    your Zero Trust team name, e.g. "myteam"
//   ACCESS_AUD     the Access application's audience tag
//   NOTE_NAMES     optional JSON map of email -> display name, e.g. {"pat@example.com": "Pat"} (a fallback; names normally come from the Account page)

import { displayName, verifyAccess, gh, encodePath, json, b64decode, b64encode, RECIPE_PATH } from "../../lib/github-access.js";
export { displayName, verifyAccess };

const MAX_LEN = 1500;
const SECTION = "## Kitchen Notes";

export async function onRequestPost({ request, env, data }) {
  try {
    const email = await verifyAccess(request, env);
    if (!email) return json({ error: "Not signed in." }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
    const recipe = String(body.recipe || "");
    if (!RECIPE_PATH.test(recipe)) return json({ error: "Unknown recipe." }, 400);
    const text = cleanText(body.text);
    if (!text) return json({ error: "The note is empty." }, 400);
    if (text.length > MAX_LEN) return json({ error: `Notes can be up to ${MAX_LEN} characters.` }, 400);

    const name = (data && data.user && data.user.name) || displayName(email, env);
    const date = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric", month: "short", day: "numeric" });
    const line = `- **${mdEscape(name)}** · ${date}: ${text}`;
    const path = `recipes/${recipe}.md`;

    for (let attempt = 0; attempt < 3; attempt++) {
      const file = await gh(env, `contents/${encodePath(path)}`);
      if (file.status === 404) return json({ error: "Unknown recipe." }, 404);
      if (!file.ok) return json({ error: "Could not read the recipe." }, 502);
      const { sha, content } = await file.json();
      const md = b64decode(content);
      const title = (md.match(/^title:\s*"?(.*?)"?\s*$/m) || [, recipe])[1];
      const updated = addNote(md, line);
      const put = await gh(env, `contents/${encodePath(path)}`, {
        method: "PUT",
        body: JSON.stringify({
          message: `Kitchen note on ${title} from ${name}`,
          content: b64encode(updated),
          sha,
          author: { name, email },
        }),
      });
      if (put.ok) return json({ ok: true, name, date, text });
      if (put.status !== 409 && put.status !== 422) return json({ error: "Could not save the note." }, 502);
      // someone else changed the file at the same moment; re-read and try again
    }
    return json({ error: "The recipe was busy; please try again." }, 503);
  } catch (e) {
    return json({ error: "Something went wrong." }, 500);
  }
}

export function addNote(md, line) {
  const lines = md.replace(/\s+$/, "").split("\n");
  const start = lines.findIndex((l) => l.trim() === SECTION);
  if (start === -1) return lines.join("\n") + `\n\n${SECTION}\n\n${line}\n`;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^## /.test(lines[i])) { end = i; break; }
  let insert = end;
  while (insert > start + 1 && lines[insert - 1].trim() === "") insert--;
  lines.splice(insert, 0, line);
  return lines.join("\n") + "\n";
}

// One paragraph of plain text: no HTML, no Markdown structure that could break the file.
export function cleanText(raw) {
  return String(raw || "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/^([#>*+\-]|\d+\.)/, "\\$1");
}

function mdEscape(s) { return s.replace(/[\\`*_[\]<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] || "\\" + c)); }


// Turn a recipe web page into a draft for the editor, using the schema.org Recipe data
// (JSON-LD) that nearly every recipe site embeds for search engines.

export function extractRecipe(html, pageUrl) {
  const recipe = findRecipe(jsonLdBlocks(html));
  if (!recipe) return null;

  const title = clean(recipe.name) || clean(metaContent(html, "og:title")) || "Untitled recipe";
  const description = clean(recipe.description);
  const site = clean(metaContent(html, "og:site_name")) || hostName(pageUrl);
  const author = authorName(recipe.author);

  const meta = {};
  const prep = duration(recipe.prepTime), cook = duration(recipe.cookTime), total = duration(recipe.totalTime);
  if (prep) meta["Prep"] = prep;
  if (cook) meta["Cook"] = cook;
  if (total) meta["Total"] = total;

  const front = { title };
  if (description) front.subtitle = shorten(description, 220);
  const yld = yieldText(recipe.recipeYield);
  const makes = yld.match(/^(?:makes|yields?|yield:)\s*:?\s*(.+)$/i);
  if (makes) meta["Makes"] = makes[1];
  else if (yld) front.serves = yld.replace(/^serves\s*:?\s*/i, "");
  if (Object.keys(meta).length) front.meta = meta;
  front.source = author && site && !site.toLowerCase().includes(author.toLowerCase()) ? `${site} (${author})` : (site || author || "");
  if (!front.source) delete front.source;
  front.source_url = pageUrl;
  const image = pickImage(recipe.image, pageUrl) || absUrl(metaContent(html, "og:image"), pageUrl);
  if (image) front.image = image;
  const category = first(recipe.recipeCategory);
  if (category) front.category_hint = clean(category);

  const body = [];
  const ingredients = asList(recipe.recipeIngredient || recipe.ingredients).map(clean).filter(Boolean);
  body.push("## Ingredients", "");
  if (ingredients.length) body.push(...ingredients.map((i) => `- ${mdLine(i)}`));
  else body.push("- ");

  const sections = instructionSections(recipe.recipeInstructions);
  if (sections.length === 1 && !sections[0].name) {
    body.push("", "## Method", "", ...sections[0].steps.map((s, i) => `${i + 1}. ${mdLine(s)}`));
  } else if (sections.length) {
    for (const sec of sections) {
      body.push("", `## ${mdLine(sec.name || "Method")}`, "", ...sec.steps.map((s, i) => `${i + 1}. ${mdLine(s)}`));
    }
  } else {
    body.push("", "## Method", "", "1. ");
  }
  return { front, body: body.join("\n") + "\n" };
}

// ---------- JSON-LD discovery ----------
function jsonLdBlocks(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, "");
    try { out.push(JSON.parse(raw)); } catch {
      try { out.push(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " "))); } catch {}
    }
  }
  return out;
}

function findRecipe(node, depth = 0) {
  if (!node || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const n of node) { const r = findRecipe(n, depth + 1); if (r) return r; }
    return null;
  }
  if (typeof node !== "object") return null;
  const type = [].concat(node["@type"] || []).map(String);
  if (type.some((t) => t.toLowerCase() === "recipe" || t.toLowerCase().endsWith("/recipe"))) return node;
  for (const key of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item"]) {
    const r = findRecipe(node[key], depth + 1);
    if (r) return r;
  }
  return null;
}

// ---------- field helpers ----------
// schema.org image may be a URL, an ImageObject, or a list of either (often several crops).
// Prefer the widest ImageObject, then a 4:3 / 16:9 crop, then the first.
export function pickImage(img, pageUrl) {
  const list = asList(img)
    .map((i) => (typeof i === "string" ? { url: i } : i && { url: i.url || i.contentUrl, width: +i.width || 0 }))
    .filter((i) => i && i.url);
  if (!list.length) return "";
  const wide = list.filter((i) => i.width).sort((a, b) => b.width - a.width)[0];
  const crop = list.find((i) => /(4x3|16x9|4_3|16_9|1200)/.test(i.url));
  return absUrl((wide || crop || list[0]).url, pageUrl);
}
function absUrl(u, base) {
  if (!u) return "";
  try { const x = new URL(clean(u), base); return /^https?:$/.test(x.protocol) ? x.toString() : ""; } catch { return ""; }
}

function instructionSections(ins) {
  const sections = [];
  let loose = null;
  const pushStep = (text) => {
    if (!loose) { loose = { name: "", steps: [] }; sections.push(loose); }
    loose.steps.push(text);
  };
  const walk = (node, into) => {
    if (node == null) return;
    if (typeof node === "string") {
      // a single string may hold several paragraphs or an HTML list
      const parts = node.split(/<\/?(?:li|p|br)\b[^>]*>|\n{1,}/i).map(clean).filter(Boolean);
      parts.forEach((p) => (into ? into.steps.push(p) : pushStep(p)));
      return;
    }
    if (Array.isArray(node)) { node.forEach((n) => walk(n, into)); return; }
    const type = [].concat(node["@type"] || []).join(" ");
    if (/HowToSection/i.test(type) || (node.itemListElement && !node.text)) {
      const sec = { name: clean(node.name), steps: [] };
      sections.push(sec);
      loose = null;
      walk(node.itemListElement, sec);
      return;
    }
    const text = clean(node.text || node.name || node.description);
    if (text) (into ? into.steps.push(text) : pushStep(text));
  };
  walk(ins, null);
  return sections.filter((s) => s.steps.length);
}

export function duration(v) {
  const s = String(first(v) || "");
  const m = s.match(/^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:\d+(?:\.\d+)?S)?)?$/i);
  if (!m) return clean(s);
  let mins = (+m[1] || 0) * 1440 + Math.round((+m[2] || 0) * 60 + (+m[3] || 0));
  if (!mins) return "";
  const h = Math.floor(mins / 60), mm = mins % 60;
  return [h ? `${h} hr` : "", mm ? `${mm} min` : ""].filter(Boolean).join(" ");
}

function yieldText(y) {
  const vals = asList(y).map((v) => clean(String(v))).filter(Boolean);
  if (!vals.length) return "";
  const words = vals.find((v) => /[a-z]/i.test(v));
  return words || vals[0];
}

function authorName(a) {
  const x = first(a);
  if (!x) return "";
  return clean(typeof x === "string" ? x : x.name);
}

function metaContent(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i");
  const tag = (html.match(re) || [])[0];
  if (!tag) return "";
  return ((tag.match(/content=["']([^"']*)["']/i) || [])[1]) || "";
}

function hostName(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } }
function first(v) { return Array.isArray(v) ? v[0] : v; }
function asList(v) { return v == null ? [] : Array.isArray(v) ? v : [v]; }
function shorten(s, n) { return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…"; }

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", deg: "°",
  frac12: "½", frac14: "¼", frac34: "¾", frac13: "⅓", frac23: "⅔", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  eacute: "é", egrave: "è", ntilde: "ñ", reg: "®", trade: "™", times: "×", frasl: "⁄" };
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
export function clean(v) {
  if (v == null) return "";
  let s = String(v);
  for (let i = 0; i < 2; i++) s = decodeEntities(s);   // some sites double-encode
  return s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
// Text for a single Markdown list line: no HTML, no leading block syntax.
function mdLine(s) {
  return s.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/^([#>]|\d+\.\s)/, "\\$1");
}

#!/usr/bin/env python3
"""Build the recipe site from a content folder into dist/.

    python build.py [CONTENT] [--out DIR]

CONTENT holds recipes/<family>/..., optional images/ and an optional site.yml (name, tagline, quiet_tags).
It defaults to $RECIPES_CONTENT, or to example/ in this repository. DIR defaults to ./dist.
"""
import os
import sys
import hashlib
import json
import html
import re
import shutil
from collections import defaultdict
from pathlib import Path

import markdown
import yaml

ROOT = Path(__file__).parent
STATIC = ROOT / "static"
_args = [a for a in sys.argv[1:] if not a.startswith("--")]
_out = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None
if _out:
    _args.remove(_out)
CONTENT = Path(_args[0] if _args else os.environ.get("RECIPES_CONTENT") or ROOT / "example").resolve()
SRC, OUT = CONTENT / "recipes", Path(_out or "dist").resolve()
CONFIG = (yaml.safe_load((CONTENT / "site.yml").read_text(encoding="utf-8")) or {}) if (CONTENT / "site.yml").exists() else {}
SITE = CONFIG.get("name") or "Family Recipes"
TAGLINE = CONFIG.get("tagline") or "from our kitchen to yours"

FONTS = ('<link rel="preconnect" href="https://fonts.googleapis.com">'
         '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
         '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?'
         'family=Playfair+Display:wght@600;700&family=Source+Sans+3:wght@400;600;700&display=swap">')

PRINT_ICON = ('<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" '
              'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/>'
              '<rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg>')


EDIT_ICON = ('<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" '
             'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/>'
             '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>')

def icon(paths):
    return ('<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{paths}</svg>')


HEART_ICON = icon('<path class="heart" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.7 1.2 5.4 3.2 1.7-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/>')
COOK_ICON = icon('<path d="M6 13.9A4 4 0 0 1 7.5 6.2a5 5 0 0 1 9 0A4 4 0 0 1 18 13.9V20H6z"/><path d="M6 17h12"/>')
CART_ICON = icon('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h3l2.4 12.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.5-1.1L22 7.5H6.3"/>')
CAL_ICON = icon('<rect x="3" y="4.5" width="18" height="17" rx="2"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/>')
USER_ICON = icon('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.3-4 4.4-6 8-6s6.7 2 8 6"/>')
SEARCH_ICON = icon('<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.2-4.2"/>')

# tags that only say where a recipe came from; not useful as browse filters
RESERVED = {"edit", "browse", "plan", "grocery", "account", "images", "api"}  # top-level pages; functions/api/recipe.js matches
QUIET_TAGS = {"imported"} | {str(t) for t in CONFIG.get("quiet_tags") or []}

JSYAML = "https://cdnjs.cloudflare.com/ajax/libs/js-yaml/4.1.0/js-yaml.min.js"
MARKED = "https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js"


def render_editor(css_name, spaces, categories):
    opts = "".join(f'<option value="{html.escape(c)}">' for c in categories)
    # every family's collections; the editor shows only the ones of the family the new recipe goes to
    sections = json.dumps([{"space": sp["slug"], "slug": "", "title": sp["main"]} for sp in spaces] +
                          [{"space": sp["slug"], "slug": c["slug"], "title": c["title"]} for sp in spaces for c in sp["collections"]])
    body = f"""<main class="editor"><div class="wrap">
<p class="crumbs"><a id="ed-back" href="/">← Back to the recipe</a></p>
<h1 id="ed-heading">Edit recipe</h1>
<p id="ed-status" class="ed-status" role="status"></p>
<script type="application/json" id="ed-sections">{html.escape(sections, quote=False)}</script>
<form id="ed-form" hidden autocomplete="off">
<section class="ed-newbox">
<div class="ed-import">
<label class="ed-wide0">Import from a website <small>paste the link to a recipe page</small>
<span class="ed-urlrow"><input id="ed-url" type="url" inputmode="url" placeholder="https://…"><button type="button" id="ed-import" class="btn">Import</button></span></label>
<p class="ed-tip">Some big sites block this. For those, drag this button to your bookmarks bar: <a id="ed-bookmarklet" class="ed-bm" href="#" onclick="return false">Save to {html.escape(SITE)}</a>. Then click it while you're looking at any recipe.</p>
</div>
<div class="ed-grid ed-where">
<label>Collection <small id="ed-space-note"></small><select id="ed-section"></select></label>
<p class="ed-slugline">Address: <span id="ed-slug"></span></p>
</div>
</section>
<div class="ed-grid">
<label>Title<input id="ed-title" required></label>
<label>Subtitle <small>optional</small><input id="ed-subtitle"></label>
<label>Category <small>pick one or type a new one</small><input id="ed-category" list="ed-cats" required><datalist id="ed-cats">{opts}</datalist></label>
<label>From <small>who the recipe came from</small><input id="ed-from"></label>
<label>Serves<input id="ed-serves"></label>
<label>Tags <small>comma separated</small><input id="ed-tags"></label>
<label>Source <small>where it came from, e.g. a website or cookbook</small><input id="ed-source"></label>
<label>Source link <small>optional</small><input id="ed-source_url" type="url" placeholder="https://…"></label>
<div class="ed-wide ed-photofield"><label>Photo <small>a web address of a picture; it's copied to the site when you save</small>
<input id="ed-image" type="text" inputmode="url" spellcheck="false" placeholder="https://…"></label>
<div id="ed-photo" class="ed-photo" hidden><img id="ed-photo-img" alt="Recipe photo">
<div><button type="button" id="ed-photo-remove" class="btn btn-ghost">Remove photo</button><p id="ed-photo-note"></p></div></div></div>
<label class="ed-wide">Details <small>one per line, like <code>Oven: 350°F</code> or <code>Makes: 3 dozen</code></small>
<textarea id="ed-meta" rows="3"></textarea></label>
</div>
<div class="ed-tabs"><button type="button" id="ed-tab-edit">Write</button><button type="button" id="ed-tab-preview">Preview</button></div>
<div class="ed-split">
<label class="ed-bodywrap">Recipe <small>ingredients, steps and notes</small>
<textarea id="ed-body" rows="26" spellcheck="true"></textarea></label>
<div class="ed-side">
<div class="ed-previewwrap"><p class="ed-label">Preview</p><div id="ed-preview" class="ed-preview"></div></div>
<details class="ed-help" open><summary>How to format</summary>
<pre>## Ingredients
### Frosting        (optional group)
- 1 cup sugar

## Method
1. First step
2. Next step

## Notes
- A tip

**bold**   *italic*</pre></details>
</div>
</div>
<label class="ed-wide">What did you change? <small>optional, saved with the edit</small><input id="ed-summary" maxlength="200"></label>
<div class="ed-actions"><button type="submit" id="ed-save" class="btn">Save changes</button></div>
</form>
<dialog id="ed-done" class="ed-dialog" aria-labelledby="ed-done-title">
<p class="ed-done-icon" aria-hidden="true">✓</p>
<h2 id="ed-done-title">Saved</h2>
<div id="ed-done-msg"></div>
<div class="ed-dialog-actions"><a id="ed-done-view" class="btn" href="/">View recipe</a>
<button type="button" id="ed-done-close" class="btn btn-ghost">Keep editing</button></div>
</dialog>
</div></main>
<script src="{JSYAML}" crossorigin="anonymous"></script>
<script src="{MARKED}" crossorigin="anonymous"></script>"""
    return page("Edit recipe", body, css_name, ("editor.js",))


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def parse(path):
    text = path.read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", text, re.S)
    if not m:
        raise SystemExit(f"{path.name}: missing front matter")
    meta = yaml.safe_load(m.group(1)) or {}
    if "title" not in meta:
        raise SystemExit(f"{path.name}: front matter needs a title")
    meta.setdefault("category", "Other")
    meta["slug"] = path.stem
    return meta, m.group(2)


def render_md(text):
    """Markdown -> HTML with raw HTML disabled, so edits from the site can't inject markup."""
    md = markdown.Markdown(extensions=["extra", "sane_lists"])
    md.preprocessors.deregister("html_block")
    md.inlinePatterns.deregister("html")
    return md.convert(text)


def split_sections(body_html):
    """Return (intro_html, ingredients_html, instruction_sections, note_sections, kitchen_notes_html)."""
    intro, ingredients, steps, notes, kitchen = "", "", [], [], ""
    for part in re.split(r"(?=<h2>)", body_html):
        h = re.match(r"<h2>(.*?)</h2>", part)
        if not h:
            intro += part
            continue
        title = re.sub("<.*?>", "", h.group(1))
        slug = slugify(title)
        content = part[h.end():]
        if slug == "ingredients":
            ingredients = content
        elif slug == "kitchen-notes":
            kitchen = content
        elif slug in ("tips", "notes"):
            notes.append((title, content))
        else:
            steps.append((title, content))
    return intro.strip(), ingredients, steps, notes, kitchen


MAIN = "Our Recipes"


def plain(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment)).replace("\n", " ").strip()


def ingredient_lines(ingredients_html):
    """Each ingredient bullet as plain text (subgroup headings dropped)."""
    return [t for t in (plain(li) for li in re.findall(r"<li>(.*?)</li>", ingredients_html, re.S)) if t]


def shown_tags(meta):
    return [str(t) for t in (meta.get("tags") or []) if str(t) not in QUIET_TAGS]


# Scripts get a content hash in their name (kitchen.js -> kitchen.1a2b3c4d5e.js), like the stylesheet,
# so a browser can never pair a new page with an old script. Filled in by main() before any page renders.
ASSETS = {}


def fingerprint(html_text):
    return re.sub(r'<script src="/([a-z0-9-]+\.js)">', lambda m: f'<script src="/{ASSETS.get(m.group(1), m.group(1))}">', html_text)


def page(title, body, css_name, scripts=()):
    extra_js = "".join(f'\n<script src="/{n}"></script>' for n in scripts)
    up = "/"
    nav = ""   # kitchen.js adds a link to your family's recipes
    tools = (f'<a href="/browse/">{SEARCH_ICON}Browse</a><a href="/plan/">{CAL_ICON}<span class="lbl-l">Meal plan</span><span class="lbl-s">Plan</span></a>'
             f'<a href="/grocery/">{CART_ICON}<span class="lbl-l">Grocery list</span><span class="lbl-s">List</span><span class="gl-count" hidden></span></a>'
             f'<a href="/account/" class="acct-link">{USER_ICON}<span class="acct-name">Account</span></a>')
    out = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{html.escape(title)}</title>
{FONTS}
<link rel="stylesheet" href="{up}{css_name}">
</head><body data-site="{html.escape(SITE)}">
<header class="site"><div class="wrap">
<a class="brand" href="{up}"><span class="mark" aria-hidden="true"></span>{html.escape(SITE)}</a>
<nav class="sections">{nav}</nav>
<nav class="tools" aria-label="Kitchen tools">{tools}</nav>
</div></header>
{body}
<footer class="site"><div class="wrap">{html.escape(SITE)} · {html.escape(TAGLINE)}</div></footer>
<script src="/kitchen.js"></script>{extra_js}
</body></html>
"""
    return fingerprint(out)


def photo_src(meta):
    """Recipe photo: a site path under /images/ or an outside http(s) address."""
    src = str(meta.get("image") or "")
    return src if re.match(r"^(/images/[a-z0-9/_-]+\.(jpg|png|webp|gif|avif)|https?://\S+)$", src) else ""


def base_servings(meta):
    """First number in 'serves' (e.g. 15, "6–8", "4 to 6"), or 0 when there isn't one."""
    m = re.search(r"\d+(?:\.\d+)?", str(meta.get("serves") or ""))
    return float(m.group()) if m and float(m.group()) > 0 else 0


def scaler_html(meta):
    base = base_servings(meta)
    if base:
        b = f"{base:g}"
        return (f'<div class="scaler" data-base="{b}"><span class="sc-label">Servings</span>'
                '<button type="button" class="sc-minus" aria-label="Fewer servings">−</button>'
                f'<input type="number" min="1" max="500" value="{b}" inputmode="numeric" aria-label="Servings">'
                '<button type="button" class="sc-plus" aria-label="More servings">+</button>'
                f'<button type="button" class="sc-reset">Reset to {html.escape(str(meta.get("serves")))}</button></div>')
    return ('<div class="scaler"><span class="sc-label">Scale</span>'
            + "".join(f'<button type="button" data-x="{x}" aria-pressed="false">{label}</button>'
                      for x, label in (("0.5", "½×"), ("1", "1×"), ("2", "2×"), ("3", "3×"))) + '</div>')


def facts_of(meta):
    facts = list((meta.get("meta") or {}).items())
    if meta.get("serves"):
        facts.append(("Serves", meta["serves"]))
    return facts


def crumbs(meta):
    out = [f'<a href="/{meta["space"]}/">{html.escape(meta["space_title"])}</a>']
    if meta["collection"]:
        out.append(f'<a href="/{meta["space"]}/{meta["collection"]}/">{html.escape(meta["collection_title"])}</a>')
    out.append(f'<a href="{meta["home"]}#{slugify(meta["category"])}">{html.escape(meta["category"])}</a>')
    return " <span>›</span> ".join(out)


def render_recipe(meta, md_body, css_name):
    body_html = render_md(md_body)
    intro, ingredients, steps, notes, kitchen = split_sections(body_html)
    meta["ingredients"] = ingredient_lines(ingredients)
    cat = meta["category"]
    facts = "".join(f'<div><dt>{html.escape(str(k))}</dt><dd>{html.escape(str(v))}</dd></div>'
                    for k, v in facts_of(meta))
    sub = f'<p class="dek">{html.escape(meta["subtitle"])}</p>' if meta.get("subtitle") else ""
    byline = []
    if meta.get("from"):
        byline.append(f'From <strong>{html.escape(meta["from"])}</strong>')
    src_url = str(meta.get("source_url") or "")
    if src_url and re.match(r"^https?://", src_url):
        label = meta.get("source") or re.sub(r"^https?://(www\.)?([^/]+).*$", r"\2", src_url)
        byline.append(f'Adapted from <a href="{html.escape(src_url)}" rel="noopener" target="_blank">{html.escape(str(label))}</a>')
    elif meta.get("source"):
        byline.append(f'<em>{html.escape(str(meta["source"]))}</em>')
    if byline:
        sub += f'<p class="byline">{" · ".join(byline)}</p>'
    intro_html = f'<div class="intro">{intro}</div>' if intro else ""

    if len(steps) == 1 and steps[0][0].lower() in ("method", "instructions", "directions"):
        step_html = steps[0][1]
    else:
        step_html = "".join(f'<h3 class="phase">{html.escape(t)}</h3>{c}' for t, c in steps)
    note_html = "".join(f'<section class="notes"><h2>{html.escape(t)}</h2>{c}</section>' for t, c in notes)
    kitchen_html = f"""<section class="kitchen" id="kitchen-notes">
<h2>Kitchen Notes</h2>
<p class="kn-help">Made this? Leave a tip, a tweak or a memory. Everyone can see Kitchen Notes.</p>
<div class="kn-list">{kitchen or ''}</div>
<form class="kn-form" data-recipe="{html.escape(meta['path'])}">
<label for="kn-text" class="sr">Your note</label>
<textarea id="kn-text" name="text" rows="3" maxlength="1500" placeholder="Add a note…" required></textarea>
<div class="kn-row"><button type="submit" class="btn">Add note</button><span class="kn-status" role="status"></span></div>
</form>
</section>"""

    img = photo_src(meta)
    photo = (f'<figure class="photo"><img src="{html.escape(img)}" alt="{html.escape(meta["title"])}" '
             f'loading="eager"></figure>') if img else ""
    tags = "".join(f'<a href="/browse/?tag={html.escape(t)}">{html.escape(t.replace("-", " "))}</a>' for t in shown_tags(meta))
    base = base_servings(meta)
    body = f"""<main class="recipe" data-path="{html.escape(meta['path'])}" data-space="{meta['space']}" data-family="{html.escape(meta['space_title'])}" data-title="{html.escape(meta['title'])}" data-base="{f'{base:g}' if base else ''}">
<div class="wrap{' recipe-top' if img else ''}">
<header class="recipe-head">
<p class="crumbs">{crumbs(meta)}</p>
<h1>{html.escape(meta["title"])}</h1>
{sub}
{f'<dl class="facts">{facts}</dl>' if facts else ''}
{scaler_html(meta)}
<div class="actions"><button type="button" class="btn" id="cook-open">{COOK_ICON}Cook mode</button>
<button type="button" class="btn btn-ghost fav-btn" aria-pressed="false" hidden>{HEART_ICON}<span>Favorite</span></button>
<button type="button" class="btn btn-ghost" id="add-to-list">{CART_ICON}Grocery list</button>
<button type="button" class="btn btn-ghost" id="plan-it">{CAL_ICON}Plan it</button>
<button type="button" class="btn btn-ghost" onclick="window.print()">{PRINT_ICON}Print</button>
<a class="btn btn-ghost edit-btn" href="/edit/?r={html.escape(meta['path'])}" hidden>{EDIT_ICON}Edit</a>
<a class="btn btn-ghost copy-btn" href="/edit/?new=1&amp;copy={html.escape(meta['path'])}" hidden>{EDIT_ICON}Copy to my family</a></div>
<p class="fav-by" hidden></p>
{f'<p class="tags">{tags}</p>' if tags else ''}
{intro_html}
</header>
{photo}
</div>
<div class="band"><div class="wrap grid">
<section class="panel ingredients"><h2>Ingredients</h2><p class="scale-note" hidden>Scaled for <b></b>. Amounts in the steps aren't changed.</p>{ingredients}</section>
<section class="panel steps"><h2>Instructions</h2>{step_html}{note_html}{kitchen_html}</section>
</div></div>
</main>
<script>
document.querySelectorAll('.ingredients li').forEach(function (li) {{
  var box = document.createElement('input');
  box.type = 'checkbox';
  box.setAttribute('aria-label', 'Got it: ' + li.textContent.trim());
  box.addEventListener('change', function () {{ li.classList.toggle('done', box.checked); }});
  var text = document.createElement('span');
  while (li.firstChild) text.appendChild(li.firstChild);
  li.append(box, text);
}});
(function () {{
  var form = document.querySelector('.kn-form');
  if (!form) return;
  var status = form.querySelector('.kn-status'), btn = form.querySelector('button'), ta = form.querySelector('textarea');
  form.addEventListener('submit', function (e) {{
    e.preventDefault();
    var text = ta.value.trim();
    if (!text) return;
    btn.disabled = true; status.textContent = 'Saving…';
    fetch('/api/notes', {{ method: 'POST', headers: {{ 'Content-Type': 'application/json' }}, credentials: 'same-origin',
      body: JSON.stringify({{ recipe: form.dataset.recipe, text: text }}) }})
      .then(function (r) {{ return r.json().then(function (d) {{ return {{ ok: r.ok, d: d }}; }}); }})
      .then(function (res) {{
        if (!res.ok) throw new Error(res.d.error || 'Could not save the note.');
        var list = document.querySelector('.kn-list'), ul = list.querySelector('ul');
        if (!ul) {{ ul = document.createElement('ul'); list.appendChild(ul); }}
        var li = document.createElement('li'), b = document.createElement('strong');
        b.textContent = res.d.name; li.appendChild(b);
        li.appendChild(document.createTextNode(' · ' + res.d.date + ': '));
        var span = document.createElement('span'); span.innerHTML = res.d.text; li.appendChild(span);
        ul.appendChild(li);
        ta.value = ''; status.textContent = 'Saved. Everyone will see it in about a minute.';
      }})
      .catch(function (err) {{ status.textContent = err.message; }})
      .finally(function () {{ btn.disabled = false; }});
  }});
}})();
</script>
<script src="/scale.js"></script>"""
    return page(meta["title"], body, css_name, ("grocery-lib.js", "cook.js"))


def render_index(recipes, css_name, title, dek, space, section="", extra="", eyebrow=""):
    nav_cats = sorted({m["category"] for m, _ in recipes})
    groups = defaultdict(list)
    for meta, _ in recipes:
        groups[meta["category"]].append(meta)
    sections = []
    for cat in nav_cats:
        rows = []
        for m in sorted(groups[cat], key=lambda m: m["title"]):
            sub = f'<p>{html.escape(m["subtitle"])}</p>' if m.get("subtitle") else ""
            bits = [f"Serves {m['serves']}"] if m.get("serves") else []
            for k, v in list((m.get("meta") or {}).items())[:1]:
                bits.append(f"Makes {v}" if k == "Makes" else str(v))
            if m.get("from"):
                bits.append(f"From {m['from']}")
            info = f'<p class="info">{html.escape(" · ".join(bits))}</p>' if bits else ""
            img = photo_src(m)
            thumb = f'<img class="thumb" src="{html.escape(img)}" alt="" loading="lazy">' if img else ""
            rows.append(f'<a class="item{" has-thumb" if img else ""}" data-q="{html.escape((m["title"] + " " + m.get("from", "")).lower())}" '
                        f'href="/{m["path"]}/">{thumb}<div><h3>{html.escape(m["title"])}</h3>{sub}{info}</div></a>')
        sections.append(f'<section class="cat" id="{slugify(cat)}"><h2>{html.escape(cat)}</h2>'
                        f'<div class="items">{"".join(rows)}</div></section>')
    new = f'/edit/?new=1&amp;space={space["slug"]}' + (f"&amp;section={section}" if section else "")
    body = (f'<main class="home" data-space="{space["slug"]}"><div class="wrap"><header class="home-head">'
            f'{eyebrow}<h1>{html.escape(title)}</h1>'
            f'<p class="dek">{html.escape(dek)}</p>'
            f'<p class="actions new-recipe" hidden><a class="btn" href="{new}">+ New recipe</a></p>{extra}'
            '<input class="search" type="search" placeholder="Search recipes" aria-label="Search recipes">'
            '<nav class="jump" aria-label="Sections">' + "".join(
                f'<a href="#{slugify(c)}">{html.escape(c)} <span>{len(groups[c])}</span></a>' for c in nav_cats) + '</nav></header>'
            f'{"".join(sections)}<p class="none" hidden>No recipes match.</p></div></main>'
            '<script>(function(){var q=document.querySelector(".search");if(!q)return;'
            'q.addEventListener("input",function(){var v=q.value.trim().toLowerCase(),any=false;'
            'document.querySelectorAll(".cat").forEach(function(s){var n=0;'
            's.querySelectorAll(".item").forEach(function(a){var ok=!v||a.dataset.q.indexOf(v)>-1;a.hidden=!ok;if(ok)n++;});'
            's.hidden=!n;if(n)any=true;});document.querySelector(".none").hidden=any;});})();</script>')
    return page(title, body, css_name)


def family_cards(spaces):
    cards = []
    for sp in spaces:
        n = len(sp["recipes"]) + sum(len(c["recipes"]) for c in sp["collections"])
        cols = [sp["main"]] * bool(sp["recipes"]) + [c["title"] for c in sp["collections"]]
        cards.append(f'<a class="fam-card" href="/{sp["slug"]}/" data-space="{sp["slug"]}"><strong>{html.escape(sp["title"])}</strong>'
                     f'<span class="fam-n">{n} recipe{"s" if n != 1 else ""}</span>'
                     f'<span class="fam-cols">{html.escape(" · ".join(cols))}</span></a>')
    return f'<section class="families"><h2>Families</h2><div class="fam-grid">{"".join(cards)}</div></section>'


def render_browse(everything, css_name, spaces):
    """Families first (the top of the browse tree), then every recipe, filtered in the browser (static/browse.js)."""
    cats = sorted({m["category"] for m in everything})
    tag_count = defaultdict(int)
    for m in everything:
        for t in shown_tags(m):
            tag_count[t] += 1
    rows = []
    for m in sorted(everything, key=lambda m: m["title"].lower()):
        img = photo_src(m)
        thumb = f'<img class="thumb" src="{html.escape(img)}" alt="" loading="lazy">' if img else ""
        bits = [m["space_title"]] + ([m["collection_title"]] if m["collection"] else []) + [m["category"]] + ([f"From {m['from']}"] if m.get("from") else [])
        q = " ".join([m["title"], m.get("subtitle") or "", m.get("from") or "", " ".join(shown_tags(m)), " ".join(m["ingredients"])]).lower()
        rows.append(f'<a class="item{" has-thumb" if img else ""}" href="/{m["path"]}/" data-path="{html.escape(m["path"])}" '
                    f'data-cat="{html.escape(m["category"])}" data-space="{m["space"]}" data-tags="{html.escape(" ".join(shown_tags(m)))}" '
                    f'data-title="{html.escape(m["title"].lower())}" data-q="{html.escape(q)}">{thumb}<div>'
                    f'<h3>{html.escape(m["title"])}<span class="fav-mark" hidden aria-label="Favorite">♥</span></h3>'
                    f'<p class="info">{html.escape(" · ".join(bits))}</p></div></a>')
    chips = lambda kind, vals: "".join(
        f'<button type="button" class="chip" data-{kind}="{html.escape(v)}" aria-pressed="false">{html.escape(label)}</button>'
        for v, label in vals)
    fams = chips("space", [(sp["slug"], sp["title"]) for sp in spaces]) if len(spaces) > 1 else ""
    body = f"""<main class="home browse"><div class="wrap"><header class="home-head"><h1>Browse</h1>
<p class="dek">Every family's recipes, {len(everything)} in all. Open a family to see its collections, or search everything by name or by an ingredient you have on hand.</p>
{family_cards(spaces)}
<h2 class="br-all">All recipes</h2>
<div class="br-bar"><input class="search" id="br-q" type="search" placeholder="Search recipes or ingredients" aria-label="Search recipes or ingredients">
<button type="button" class="chip chip-fav" id="br-fav" aria-pressed="false">{HEART_ICON}My favorites</button>
<button type="button" class="chip chip-fav" id="br-famfav" aria-pressed="false">{HEART_ICON}Family favorites</button></div>
{f'<div class="br-filters"><span class="br-label">Family</span>{fams}</div>' if fams else ''}
<div class="br-filters"><span class="br-label">Category</span>{chips("cat", [(c, c) for c in cats])}</div>
{f'<div class="br-filters"><span class="br-label">Tags</span>{chips("tag", [(t, t.replace("-", " ")) for t in sorted(tag_count)])}</div>' if tag_count else ''}
<p class="br-count" role="status"></p></header>
<div class="items">{"".join(rows)}</div><p class="none" hidden>No recipes match. <button type="button" class="linkish" id="br-clear">Clear the filters</button></p></div></main>"""
    return page("Browse recipes", body, css_name, ("browse.js",))


def render_plan(css_name):
    body = """<main class="home planner"><div class="wrap"><header class="home-head"><h1>Meal plan</h1>
<p class="dek">What's for dinner this week. Everyone in your household sees the same plan.</p></header>
<div class="pl-bar"><button type="button" class="btn btn-ghost" id="pl-prev" aria-label="Previous week">‹</button>
<h2 id="pl-range"></h2><button type="button" class="btn btn-ghost" id="pl-next" aria-label="Next week">›</button>
<button type="button" class="btn btn-ghost" id="pl-today">This week</button>
<button type="button" class="btn" id="pl-shop">Add the week to the grocery list</button></div>
<p class="pl-status" role="status"></p>
<div class="pl-week" id="pl-week"></div></div></main>
<dialog class="ed-dialog kd" id="pl-add"><form method="dialog" class="kd-form">
<h2>Add to <span id="pl-add-day"></span></h2>
<input class="search" type="search" id="pl-add-q" placeholder="Search recipes" aria-label="Search recipes" autocomplete="off">
<div class="pl-pick" id="pl-pick"></div>
<p class="kd-or">Or write something in: <span class="pl-free"><input type="text" id="pl-free" placeholder="Leftovers, eating out…" maxlength="120" aria-label="Something else">
<button type="button" class="btn btn-ghost" id="pl-free-add">Add</button></span></p>
<div class="ed-dialog-actions"><button class="btn btn-ghost" value="cancel">Cancel</button></div></form></dialog>"""
    return page("Meal plan", body, css_name, ("grocery-lib.js", "plan.js"))


def render_grocery(css_name):
    body = """<main class="home grocery"><div class="wrap"><header class="home-head"><h1>Grocery list</h1>
<p class="dek">One list for your household, sorted by aisle. Check things off at the store, and everyone's phone updates.</p></header>
<form class="gl-add" id="gl-add"><input type="text" id="gl-new" placeholder="Add an item, like 2 lemons" maxlength="200" aria-label="Add an item" autocomplete="off">
<button class="btn" type="submit">Add</button></form>
<p class="gl-status" role="status"></p>
<div class="gl-recipes" id="gl-recipes"></div>
<div id="gl-list" class="gl-list"></div>
<div class="gl-foot"><button type="button" class="btn btn-ghost" id="gl-clear-checked" hidden>Clear checked items</button>
<button type="button" class="btn btn-ghost" id="gl-clear-all" hidden>Clear the whole list</button></div>
</div></main>"""
    return page("Grocery list", body, css_name, ("grocery-lib.js", "grocery.js"))


def render_account(css_name):
    body = """<main class="home account"><div class="wrap"><header class="home-head"><h1>Your account</h1>
<p class="dek">Every recipe belongs to a family, and everyone can browse them all. Each family has its own members, grocery list and meal plan.</p></header>
<p class="ac-status" role="status"></p>
<div class="ac-grid">
<section class="ac-card"><h2>Your name</h2><p class="ac-help">Shown on your notes, edits, list items and plans.</p>
<form id="ac-name" class="ac-row"><input type="text" maxlength="40" required aria-label="Your name"><button class="btn">Save</button></form>
<p class="ac-help" id="ac-email"></p><p><a href="/cdn-cgi/access/logout">Sign out</a></p></section>
<section class="ac-card"><h2>Your households</h2><ul class="ac-list" id="ac-households"></ul>
<details class="ac-new"><summary>Start a new household</summary><form id="ac-create" class="ac-row">
<input type="text" maxlength="60" required placeholder="The Smiths" aria-label="New household name"><button class="btn">Create</button></form>
<p class="ac-help">You'll be its owner, with its own grocery list and meal plan.</p></details></section>
<section class="ac-card ac-wide"><h2 id="ac-hh-title">Household</h2>
<form id="ac-rename" class="ac-row" hidden><input type="text" maxlength="60" required aria-label="Household name"><button class="btn btn-ghost">Rename</button></form>
<h3>Members</h3><ul class="ac-list" id="ac-members"></ul>
<h3>Invite someone</h3><form id="ac-invite" class="ac-row"><input type="email" required placeholder="name@gmail.com" aria-label="Email to invite" autocomplete="off"><button class="btn">Invite</button></form>
<p class="ac-help">They sign in at <strong class="site-host">this site</strong> with the Google account for that address and join this household automatically. There's no invite email, so let them know.</p>
<ul class="ac-list" id="ac-invites"></ul></section>
</div></div></main>"""
    return page("Your account", body, css_name, ("account.js",))


def main():
    if not SRC.is_dir():
        raise SystemExit(f"No recipes folder in {CONTENT}")
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    # Fingerprint the stylesheet so browsers never keep a stale copy.
    css = (STATIC / "style.css").read_bytes()
    css_name = f"style.{hashlib.sha256(css).hexdigest()[:10]}.css"
    (OUT / css_name).write_bytes(css)
    for f in STATIC.iterdir():
        if f.name != "style.css":
            shutil.copy(f, OUT / f.name)   # plain names stay too, for the bookmarklet and old open tabs
        if f.suffix == ".js":
            hashed = f"{f.stem}.{hashlib.sha256(f.read_bytes()).hexdigest()[:10]}.js"
            shutil.copy(f, OUT / hashed)
            ASSETS[f.name] = hashed
    # the browser-side importer (bookmarklet path) shares its parser with the import function
    shutil.copy(ROOT / "lib" / "recipe-import.js", OUT / "recipe-import.js")
    if (CONTENT / "images").is_dir():
        shutil.copytree(CONTENT / "images", OUT / "images")

    # recipes/<family>/ is one family's space (its _space.yml gives the title). Recipes directly in it are the
    # family's main collection; each subfolder with a _collection.yml is another collection.
    loose = sorted(p.name for p in SRC.glob("*.md"))
    if loose:
        raise SystemExit(f"Recipes must be inside a family folder (recipes/<family>/): {', '.join(loose)}")
    spaces = []
    for sd in sorted(p for p in SRC.iterdir() if p.is_dir()):
        info = yaml.safe_load((sd / "_space.yml").read_text(encoding="utf-8")) if (sd / "_space.yml").exists() else {}
        sp = {"slug": sd.name, "title": info.get("title") or sd.name.replace("-", " ").title(), "main": info.get("main") or "Recipes",
              "recipes": [parse(p) for p in sorted(sd.glob("*.md"))], "collections": []}
        for d in sorted(p for p in sd.iterdir() if p.is_dir()):
            cinfo = yaml.safe_load((d / "_collection.yml").read_text(encoding="utf-8")) if (d / "_collection.yml").exists() else {}
            sp["collections"].append({"slug": d.name, "title": cinfo.get("title", d.name), "description": cinfo.get("description", ""),
                                      "recipes": [parse(p) for p in sorted(d.glob("*.md"))]})
        clash = {m["slug"] for m, _ in sp["recipes"]} & {c["slug"] for c in sp["collections"]}
        if clash:
            raise SystemExit(f"{sd.name}: a recipe and a collection share a name: {', '.join(sorted(clash))}")
        spaces.append(sp)
    clash = RESERVED & {sp["slug"] for sp in spaces}
    if clash:
        raise SystemExit(f"These family folder names are site pages, rename them: {', '.join(sorted(clash))}")

    def emit(recipes, sp, coll):
        home = f'/{sp["slug"]}/' + (f'{coll["slug"]}/' if coll else "")
        for meta, md_body in recipes:
            meta.update(space=sp["slug"], space_title=sp["title"], collection=coll["slug"] if coll else "",
                        collection_title=coll["title"] if coll else sp["main"], home=home)
            meta["path"] = home.strip("/") + "/" + meta["slug"]
            d = OUT / meta["path"]
            d.mkdir(parents=True)
            (d / "index.html").write_text(render_recipe(meta, md_body, css_name), encoding="utf-8")

    everything = []
    for sp in spaces:
        emit(sp["recipes"], sp, None)
        for c in sp["collections"]:
            emit(c["recipes"], sp, c)
            n = len(c["recipes"])
            (OUT / sp["slug"] / c["slug"] / "index.html").write_text(
                render_index(c["recipes"], css_name, c["title"], c["description"] or f"{n} recipes.", sp, section=c["slug"],
                             eyebrow=f'<p class="crumbs"><a href="/{sp["slug"]}/">{html.escape(sp["title"])}</a></p>'), encoding="utf-8")
        features = "".join(
            f'<a class="feature" href="/{sp["slug"]}/{c["slug"]}/"><span class="eyebrow">Collection · {len(c["recipes"])} recipes</span>'
            f'<strong>{html.escape(c["title"])}</strong><span class="desc">{html.escape(c["description"])}</span>'
            f'<span class="go">Browse the collection →</span></a>' for c in sp["collections"])
        n = len(sp["recipes"])
        total_sp = n + sum(len(c["recipes"]) for c in sp["collections"])
        (OUT / sp["slug"]).mkdir(exist_ok=True)
        (OUT / sp["slug"] / "index.html").write_text(
            render_index(sp["recipes"], css_name, sp["title"], f"{total_sp} recipe{'s' if total_sp != 1 else ''}"
                         + (f", including {n} in {sp['main']}." if sp["collections"] and n else "."), sp, extra=features,
                         eyebrow=f'<p class="crumbs"><a href="/browse/">Families</a></p>'), encoding="utf-8")
        everything += [m for m, _ in sp["recipes"]] + [m for c in sp["collections"] for m, _ in c["recipes"]]

    for name, html_text in (("browse", render_browse(everything, css_name, spaces)),
                            ("plan", render_plan(css_name)),
                            ("grocery", render_grocery(css_name)),
                            ("account", render_account(css_name))):
        (OUT / name).mkdir()
        (OUT / name / "index.html").write_text(html_text, encoding="utf-8")
    # the index the kitchen pages (plan, grocery, favorites) work from
    index = [{"p": m["path"], "t": m["title"], "c": m["collection_title"], "f": m["space_title"], "fs": m["space"],
              "cat": m["category"], "img": photo_src(m), "s": str(m.get("serves") or ""), "b": base_servings(m),
              "ing": m["ingredients"]} for m in everything]
    (OUT / "recipes.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "spaces.json").write_text(json.dumps({sp["slug"]: sp["title"] for sp in spaces}, ensure_ascii=False), encoding="utf-8")

    all_cats = sorted({m["category"] for m in everything})
    (OUT / "edit").mkdir()
    (OUT / "edit" / "index.html").write_text(render_editor(css_name, spaces, all_cats), encoding="utf-8")
    # "/" sends each person to their own family's page (functions/_middleware.js); without the middleware, go to Browse
    (OUT / "index.html").write_text('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=/browse/">'
                                    '<title>' + html.escape(SITE) + '</title><a href="/browse/">' + html.escape(SITE) + '</a>\n', encoding="utf-8")
    total = len(everything)
    print(f"Built {total} recipe(s) in {len(spaces)} family space(s) into {OUT} ({css_name})")


if __name__ == "__main__":
    main()

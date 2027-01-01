# Manor Recipes

A private recipe site for families, built on Cloudflare. Each family has its own space of recipes and collections, and everyone who signs in can browse every family's recipes. The site also has a cook mode, favorites, a shared grocery list and a weekly meal plan for each household.

The recipes are plain Markdown files in a Git repository that you own, so your recipes never depend on this code or on any service staying around.

## What it does

- **Families and collections.** Each family's recipes live at `/<family>/`, grouped into collections such as "Weeknight Dinners" or a scanned family cookbook. **Browse** starts with the families, then lists every recipe, with search (names and ingredients) and filters for family, category, tag and favorites.
- **Recipe pages** show the ingredients beside the steps, print on one letter-size page, and scale by servings (or ½×, 2×, 3×).
- **Cook mode** is a big-text, full-screen view for the kitchen. It keeps the screen awake and checks off steps and ingredients, and times in the steps ("simmer 15 minutes") become tap-to-start timers.
- **Editing on the site.** Family members edit their recipes or add new ones in the browser, and each save is a Git commit authored by that person. New recipes can be imported from most recipe websites (schema.org data), including through a bookmarklet for sites that block servers. Other families can **Copy to my family**.
- **Kitchen Notes** on every recipe: tips and memories from anyone signed in, committed into the recipe file.
- **Households.** Each family has members (owners and members), email invites, its own **grocery list** and its own **meal plan**.
  - The grocery list combines ingredients across recipes, adds up amounts when the units convert, sorts items by store aisle, and updates live on everyone's phone.
  - The meal plan is a shared week; you can send the rest of the week's ingredients to the grocery list.
- **Favorites** for each person.

## How it works

| Piece | Where |
|---|---|
| Recipes, photos, family and collection names | A **content repository** of your own: `recipes/<family>/...` as Markdown, see [Content](#content) |
| Site build | `build.py` (Python) turns the content into static pages in `dist/` |
| Hosting and API | **Cloudflare Pages**, with Pages Functions in `functions/` |
| Sign-in | **Cloudflare Access** (for example, Google sign-in). The site trusts only Access's signed login token. |
| Who may come in | `functions/_middleware.js` runs before every request and admits only members of a household |
| Households, lists, plans, favorites | **Cloudflare D1** (SQLite), see `db/schema.sql` |
| Saving edits and notes | The Functions commit to the content repository through the GitHub API |

There's no framework or bundler. The browser code in `static/` is plain JavaScript.

## Run it on your computer

You need Python 3.10+ and Node 22.5+.

```sh
pip install -r requirements.txt
python build.py              # builds the example content in example/ into dist/
npm run dev                  # http://localhost:8788
npm test
```

The dev server (`dev/server.mjs`) stands in for Cloudflare and GitHub:

- an in-memory SQLite database, with one family for each folder in the content;
- a fake Access login, so the real login check runs;
- a scratch copy of the content, where edits, new recipes and Kitchen Notes are written.

You're signed in as `dev+<family>@example.com`, the owner of the first family. To be someone else, visit `/__as?email=someone@example.com`; anyone who isn't in a family sees the "not on the list" page. The commits the site would have made are listed at `/__commits`.

To try your own content, run `python build.py ../my-content` and then `node dev/server.mjs --content ../my-content`.

## Set up your own site

1. **Content repository.** Make a private GitHub repository for your recipes, using `example/` as a model (`site.yml` plus `recipes/<family>/`). Add this repository to it as a submodule in `app/`:

   ```sh
   git submodule add https://github.com/jhartm2/manor-recipes.git app
   ```

2. **Cloudflare Pages.** Create a Pages project connected to the content repository, with these settings:

   | Setting | Value |
   |---|---|
   | Build command | `bash app/deploy/pages-build.sh` |
   | Build output directory | `dist` |

   The script copies `functions/` and `lib/` from `app/` to the top of the content repository, then builds the site from the content.

3. **D1.** Create a database, bind it to the Pages project as `DB` (production and preview), and run `db/schema.sql` on it. Then edit and run `db/first-family.sql` to create your family, with you as its owner.

4. **Cloudflare Access.** Create a self-hosted Access application for the site's domain, including `<project>.pages.dev` and `*.<project>.pages.dev`.
   - Give it a policy that allows **Everyone**, because the site itself decides who gets in.
   - Add Google (or another identity provider) as the login method.

5. **GitHub token.** Create a fine-grained token with **Contents: read and write** on the content repository only.

6. **Pages variables and secrets.** Set these, then redeploy:

   | Name | Value |
   |---|---|
   | `GITHUB_TOKEN` | secret: the token from step 5 |
   | `GITHUB_REPO` | the content repository, e.g. `you/family-recipes` |
   | `ACCESS_TEAM` | your Zero Trust team name (the `<team>` in `<team>.cloudflareaccess.com`) |
   | `ACCESS_AUD` | the Access application's audience (AUD) tag |
   | `SITE_NAME` | optional: shown on the "not on the list" page |
   | `LEGACY_FAMILY` | optional: a family folder that older `/<recipe>/` addresses redirect into |
   | `NOTE_NAMES` | optional: JSON of email to display name, used until people pick a name on the Account page |

Everyone else joins by invitation from the **Account** page: they sign in with that email and join the household automatically.

## Content

```
site.yml                       name, tagline, quiet_tags
images/                        recipe photos (the site adds them when you save a recipe with a photo link)
recipes/<family>/_space.yml    title, and main: the name for the recipes directly in this folder
recipes/<family>/<recipe>.md
recipes/<family>/<collection>/_collection.yml    title, description
recipes/<family>/<collection>/<recipe>.md
```

A recipe is Markdown with YAML front matter:

```markdown
---
title: Lemon Garlic Roast Chicken     # required
subtitle: A whole chicken over potatoes.
category: Main Dishes                 # groups the index pages
serves: 4                             # a number turns on the Servings control
meta: {Prep: 15 min, Cook: 1 hr}      # the facts strip
tags: [chicken, one-pan]
from: Grandma                         # who the recipe came from
source: A website or cookbook
source_url: https://…
image: /images/smiths/roast-chicken.jpg
---

## Ingredients
### Optional group
- 1 whole chicken

## Method
1. First step.

## Tips
- Shown in a box.

## Kitchen Notes
- Added from the site.
```

Any other `##` heading becomes its own group of steps. Raw HTML in recipe text is shown as plain text.

## Project layout

```
build.py            content -> dist/
static/             browser code and the stylesheet (fingerprinted at build time)
functions/          Cloudflare Pages Functions: _middleware.js (the gate) and api/
lib/                code shared by the functions (Access check, GitHub, households, D1 helpers, recipe import)
db/                 schema.sql and first-family.sql
deploy/             the Pages build script for a content repository
dev/server.mjs      the local dev server
tests/              node --test (the grocery parser, and end-to-end checks through the dev server)
example/            sample content
```

## Contributing

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

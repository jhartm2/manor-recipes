-- D1 database (binding DB on the Pages project): the state that changes too often to commit to Git.
-- Recipes themselves live as Markdown in the content repository.
-- Fresh install:  wrangler d1 execute <db> --remote --file db/schema.sql   (or: cf d1 query <id> --sql "$(cat db/schema.sql)")
-- Then create the first family with db/first-family.sql.

CREATE TABLE IF NOT EXISTS users (
  email             TEXT PRIMARY KEY,            -- lowercase, from the Cloudflare Access login
  name              TEXT NOT NULL,
  named             INTEGER NOT NULL DEFAULT 0,  -- 1 once the person has chosen their display name
  current_household INTEGER,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen         TEXT
);

-- A household is a family: its members share a grocery list and a meal plan, and its recipes live in
-- recipes/<slug>/ in the content repository.
CREATE TABLE IF NOT EXISTS households (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  slug       TEXT,                               -- folder and address name; set once, kept on rename
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS households_slug ON households (slug);

CREATE TABLE IF NOT EXISTS members (
  household_id INTEGER NOT NULL,
  email        TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'member',   -- 'owner' or 'member'
  joined_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (household_id, email)
);
CREATE INDEX IF NOT EXISTS members_email ON members (email);

CREATE TABLE IF NOT EXISTS invites (
  household_id INTEGER NOT NULL,
  email        TEXT NOT NULL,                    -- accepted automatically the first time this address signs in
  invited_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (household_id, email)
);
CREATE INDEX IF NOT EXISTS invites_email ON invites (email);

CREATE TABLE IF NOT EXISTS favorites (
  email    TEXT NOT NULL,
  path     TEXT NOT NULL,                        -- recipe path, e.g. "smiths/lemon-chicken" or "smiths/baking/apple-cake"
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (email, path)
);

CREATE TABLE IF NOT EXISTS grocery (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id INTEGER NOT NULL,
  text         TEXT NOT NULL,                    -- one ingredient line as shown, already scaled
  recipe_path  TEXT,                             -- NULL for items typed in by hand
  recipe_title TEXT,
  checked      INTEGER NOT NULL DEFAULT 0,
  added_by     TEXT NOT NULL,
  added_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS grocery_household ON grocery (household_id);

CREATE TABLE IF NOT EXISTS plan (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id INTEGER NOT NULL,
  day          TEXT NOT NULL,                    -- YYYY-MM-DD
  path         TEXT,                             -- recipe path, or NULL for a free-text entry ("Leftovers")
  title        TEXT NOT NULL,
  servings     REAL,
  added_by     TEXT NOT NULL,
  added_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS plan_household_day ON plan (household_id, day);

-- Create the first family and its owner, so someone can get in (everyone after that is invited from the
-- Account page). Replace the three values, then run it like schema.sql.
--   'Our Family'        the family's name, shown on the site (renamable later)
--   'our-family'        its folder name: recipes/our-family/ in the content repo, and /our-family/ on the site
--   'you@example.com'   the owner's sign-in email, lowercase
INSERT INTO households (name, slug) VALUES ('Our Family', 'our-family');
INSERT INTO users (email, name, current_household) VALUES ('you@example.com', 'You', last_insert_rowid());
INSERT INTO members (household_id, email, role) SELECT current_household, email, 'owner' FROM users WHERE email = 'you@example.com';

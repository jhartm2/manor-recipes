# Contributing

Thanks for helping. Bug reports, fixes and new features are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Keep it simple: plain JavaScript in the browser, no framework or bundler, and no new runtime dependencies without a good reason.
- The site must keep working for families who never touch the code. Recipes are Markdown in the family's own repository, so don't change the content format in ways that break existing recipes.

## Working on it

```sh
pip install -r requirements.txt
python build.py
npm run dev        # http://localhost:8788 (see the README for switching people)
npm test
```

Check your change in the browser at desktop and phone widths (no sideways scrolling at 390px), and in print preview if it touches recipe pages (a recipe should still fit one letter-size page).

## Pull requests

- One topic per pull request, with a short description of what changed and why.
- Add or update tests in `tests/` when you change behavior, especially anything about who may see or change what (`functions/_middleware.js`, `functions/api/`, `lib/people.js`).
- CI builds the example site, checks every script and runs `npm test`.
- Never include real recipes, emails, tokens or other personal data. Use `example/` and `@example.com` addresses.

## Security

If you find a way to get past the sign-in check, see another household's list or plan, or change another family's recipes, please don't open a public issue. Report it privately through GitHub's "Report a vulnerability" on this repository.

By contributing, you agree that your contributions are licensed under the MIT License.

# Legal text

The website and the phone apps show `privacy.md`, `terms.md` and `support.md` from this folder. The website also shows `delete-account.md`.

- To change the date on the Privacy Policy and the Terms of Use, edit `effective-date.json`.
- To change the text, edit the `.md` file. A change to the Privacy Policy or the Terms of Use needs the owner's approval first.
- Then run `pnpm generate:legal-pages` and commit the generated files with it. `pnpm check` fails when they do not match.
- `apps/web/test/legal-pages.test.tsx` holds a checksum of each file, so a change to the text is never an accident. Update it with `shasum -a 256 legal/<page>.md`.

A phone app shows the text of its own build and links to the live page.

# 0030. Lint runs on Oxlint, with type-aware rules and a forgiving suppression check

- Status: Accepted
- Date: 2026-12-04

## Context

ADR 0001 picks a short list of bug-catching rules. Half of them need type information: `no-floating-promises`, `no-misused-promises`, `await-thenable`, the `no-unsafe-*` family, `switch-exhaustiveness-check`, `unbound-method` and the rest of `typedRules`. They gate real async bugs in the SFU. ESLint with typescript-eslint ran them in about 20 seconds per run (two runs per `pnpm lint`) and kept the TypeScript 6 JavaScript API in the tree.

By December 2026, Oxlint 1.96 runs typescript-eslint's type-aware rules through tsgolint 7 (typescript-go), and it loads ESLint-API rules as JS plugins. On this tree it reports the same 4,068 findings on the same lines as ESLint. Each lint run takes about 1.5 seconds instead of 18 to 22.

Two gaps needed code of our own:

- Oxlint has no `no-restricted-syntax`. The web app's telemetry and media-capture guards are selector rules.
- Oxlint's bulk suppressions (`--suppress-all`, `--prune-suppressions`, `oxlint-suppressions.json` in ESLint's format) fail when an entry no longer occurs. There is no `--pass-on-unpruned-suppressions` (oxc-project/oxc#20991). PR #301 chose to pass on unpruned entries so that parallel PRs that delete comments neither fail lint nor conflict on the suppression files. The comment ratchet already stops a stale count from being refilled.

## Decision

Oxlint is the only JS/TS linter. `oxlint.config.mts` covers the workspace with `options.typeAware`, and `apps/web/oxlint.config.mts` covers the web app, whose lint script passes `--type-aware` because Oxlint's language server rejects that option in a nested config. The local JS plugin `scripts/quality/oxlint-plugin.mjs` provides `conclave/no-comments`, `conclave/no-restricted-syntax`, a selector rule with ESLint's option shape, and `conclave/no-restricted-loads`, which applies the import-boundary patterns to `import()` of a constant string expression and to `require()`. Lint runs through `scripts/quality/oxlint.mjs`, which reads Oxlint's JSON report and forgives only the stale-suppression summary.

## Consequences

- `pnpm lint` spends about 3 seconds linting instead of about 40.
- Custom rules use the ESLint rule API, so a rule written for ESLint ports as is.
- JS plugins are still alpha, and the suppression flags are hidden. `oxlint` and `oxlint-tsgolint` are pinned to exact versions. The plugin, wrapper and config tests run the real binary, so an upgrade that changes behavior fails `pnpm check`.
- The wrapper finds the stale summary by its message. `lint-suppressions.test.mjs` pins that, so a reworded message fails the tests rather than the policy.
- Both lint scripts pass `--disable-nested-config`. Otherwise the root run picks up `apps/web/oxlint.config.mts` and lints the web app against the root suppression file. Config discovery also follows workspace symlinks in `node_modules`.
- tsgolint lints a type-aware file that no tsconfig includes with an inferred project. ESLint's project service failed on such a file. Keep the tsconfig `include` globs in step with the type-aware globs, or `tsc` stops checking the file.
- Revisit when Oxlint ships `--pass-on-unpruned-suppressions` (delete the wrapper) or a native `no-restricted-syntax` (drop the plugin rule), and when tsrs, Oxlint's faster type-aware backend, is stable.

## Alternatives considered

- **Biome 2.6:** its type inference covers only `noFloatingPromises` and `noMisusedPromises`, nothing like the `no-unsafe-*` rules, `switch-exhaustiveness-check`, `unbound-method`, `await-thenable`, `only-throw-error` or `prefer-promise-reject-errors`. Its GritQL plugins cannot reuse `policy.mjs`, which `no-comments` shares with the comment extractor. Switching would drop most of `typedRules`.
- **Keep ESLint:** about ten times slower, and it keeps the TypeScript 6 JavaScript API around for linting.
- **Oxlint for syntax rules, ESLint for typed rules:** two linters and two configs, and it would still pay ESLint's type-aware cost.
- **Oxlint's default strict pruning:** every PR that deletes a comment would edit the suppression files, and parallel PRs would conflict on them. #301 rejected this.
- **`oxlint-plugin-eslint` for `no-restricted-syntax`:** this bundles every ESLint core rule to use one. The local rule needs ten lines.

## Code

- `oxlint.config.mts`: `baseRules`, `typedRules`
- `apps/web/oxlint.config.mts`: `callSafetyRestrictions`, `mediaOwnershipRestrictions`
- `scripts/quality/oxlint-plugin.mjs`: `noComments`, `noRestrictedSyntax`
- `scripts/quality/oxlint.mjs`: `verdict`, `STALE_SUPPRESSIONS`
- `scripts/quality/comments/lint-suppressions.test.mjs`
- `scripts/quality/oxlint-fixtures.mjs`: `lintFixtures`
- `scripts/quality/oxlint-config.test.mjs`
- `apps/web/test/oxlint-config.test.ts`

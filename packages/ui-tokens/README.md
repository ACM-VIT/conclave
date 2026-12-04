# @conclave/ui-tokens

One flat token source for web, email and native. The design rules are in [ADR 0006](../../docs/adr/0006-one-flat-design-token-source.md).

- No gradients anywhere: solid surfaces, borders and the one coral accent. The repo-root `scripts/lint-native.mjs` checks native code only; web has no check.
- React primitives live in `src/web` and import from `@conclave/ui-tokens/web`. Keep the root entry (`src/index.ts`) free of React.
- `src/tokens.css` mirrors `src/tokens.ts` by hand. Change both together.
- Native outputs come from `scripts/gen-native-tokens.mjs` and `scripts/gen-native-icons.py` (icon inputs in [`icons/`](./icons/README.md)). Check drift with `pnpm run check:native-tokens` and `pnpm run check:native-icons` from the repo root.

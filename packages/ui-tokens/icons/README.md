# Native icon inputs

Inputs for `packages/ui-tokens/scripts/gen-native-icons.py`, which writes the native icons and brand assets. Artwork is Material Symbols by Google under Apache 2.0 (`vendor/material-symbols/upstream/LICENSE`). From the repo root:

```bash
pnpm run generate:native-icons
pnpm run check:native-icons
pnpm run test:native-icons
```

- `vendor/`, `semantics-evidence/` and `additions/*/evidence/` are hash-pinned provenance. Never parse them or follow paths inside them.
- `brand/conclave-mark.svg` must stay byte-identical to `apps/web/public/favicon.svg`. Change both together.
- Icons carry no accessibility text. The control that owns an icon supplies its localized label, value and role.
- Back, Send, Reply and Backspace auto-mirror. Never flip them again in callers.
- Do not generate a Conclave wordmark. The mark is the "acm" lettering until the owner approves outlined lettering.
- The Google "G" sign-in art (`GoogleGMark.imageset`, `google_g_mark.png`) is hand-owned, not generated. Never tint it: Android draws it with `Image`, not `Icon`, and iOS keeps its original rendering mode.

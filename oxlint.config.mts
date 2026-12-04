import { defineConfig } from "oxlint";

const baseRules = {
  eqeqeq: ["error", "smart"],
  "no-var": "error",
  "prefer-const": ["error", { destructuring: "all" }],
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-debugger": "error",
  "typescript/no-explicit-any": "error",
  "typescript/ban-ts-comment": "error",
  "no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
      ignoreRestSiblings: true,
    },
  ],
} as const;

const typedRules = {
  "typescript/no-floating-promises": ["error", { ignoreVoid: true }],
  "typescript/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
  "typescript/await-thenable": "error",
  "typescript/only-throw-error": "error",
  "typescript/prefer-promise-reject-errors": "error",
  "typescript/no-unnecessary-type-assertion": "error",
  "typescript/no-for-in-array": "error",
  "typescript/switch-exhaustiveness-check": "error",
  "typescript/unbound-method": ["error", { ignoreStatic: true }],
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-member-access": "error",
  "typescript/no-unsafe-call": "error",
  "typescript/no-unsafe-argument": "error",
  "typescript/no-unsafe-return": "error",
} as const;

const sdkMessage = "Only packages/ai constructs AI SDK clients; add or reuse a helper there. Type-only imports are fine.";

export const sdkImportPatterns = [
  { regex: "^(openai|@anthropic-ai/sdk)(/|$)", message: sdkMessage, allowTypeImports: true },
];

const rootTokensMessage =
  "The root @conclave/ui-tokens entry stays platform-agnostic, so only src/web uses React. Put React code in src/web and import it from @conclave/ui-tokens/web.";

const rootTokensPatterns = [
  { regex: "^(react|react-dom|lucide-react|facehash)(/|$)", message: rootTokensMessage },
  { regex: "^(\\.\\.?/(.*/)?|@conclave/ui-tokens/(.*/)?)web(/|$)", message: rootTokensMessage },
];

export default defineConfig({
  options: { typeAware: true },
  plugins: ["typescript"],
  jsPlugins: ["./scripts/quality/oxlint-plugin.mjs"],
  categories: { correctness: "off" },
  ignorePatterns: [
    "**/dist/**",
    "**/node_modules/**",
    "**/.build/**",
    "artifacts/**",
    "coverage/**",
    "apps/*",
    "!apps/conclave-skip/",
    "apps/conclave-skip/*",
    "!apps/conclave-skip/Tests/",
    "apps/conclave-skip/Tests/*",
    "!apps/conclave-skip/Tests/Rig/",
  ],
  rules: {
    "conclave/no-comments": "error",
    "no-restricted-imports": ["error", { patterns: sdkImportPatterns }],
    "conclave/no-restricted-loads": ["error", ...sdkImportPatterns],
  },
  overrides: [
    {
      files: [
        "packages/sfu/**/*.{ts,tsx}",
        "packages/ai/**/*.ts",
        "packages/meeting-core/src/**/*.ts",
        "packages/meeting-core/test/**/*.ts",
        "packages/apps-sdk/src/**/*.{ts,tsx}",
        "packages/shared-browser/src/**/*.ts",
      ],
      rules: { ...baseRules, ...typedRules },
    },
    {
      files: ["packages/sfu/server/games/modules/**/*.ts"],
      rules: {
        "no-restricted-properties": [
          "error",
          { object: "Math", property: "random", message: "Game modules take randomness from ctx.rng, so one seed replays a game." },
        ],
      },
    },
    {
      files: ["packages/ui-tokens/src/**/*.{ts,tsx}"],
      rules: baseRules,
    },
    {
      files: ["packages/ai/**"],
      rules: { "no-restricted-imports": "off", "conclave/no-restricted-loads": "off" },
    },
    {
      files: ["packages/ui-tokens/src/**"],
      rules: {
        "no-restricted-imports": ["error", { patterns: [...sdkImportPatterns, ...rootTokensPatterns] }],
        "conclave/no-restricted-loads": ["error", ...sdkImportPatterns, ...rootTokensPatterns],
      },
    },
    {
      files: ["packages/ui-tokens/src/web/**"],
      rules: {
        "no-restricted-imports": ["error", { patterns: sdkImportPatterns }],
        "conclave/no-restricted-loads": ["error", ...sdkImportPatterns],
      },
    },
  ],
});

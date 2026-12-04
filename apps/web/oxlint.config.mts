import { defineConfig } from "oxlint";
import { sdkImportPatterns } from "../../oxlint.config.mts";
import { vendoredIgnores } from "../../scripts/quality/oxlint-plugin.mjs";

export const callSafetyRestrictions = [
  {
    selector:
      "NewExpression[callee.name='Error']:matches([arguments.0.property.name='error'], [arguments.0.expression.property.name='error'], [arguments.0.left.property.name='error'], [arguments.0.left.expression.property.name='error'])",
    message:
      "Wrap server error text in ServerError (lib/server-error.ts) so telemetry drops it.",
  },
  {
    selector:
      "CallExpression[callee.object.name='console'][callee.property.name='error']:matches([arguments.0.value=/^\\[Meets\\]/], [arguments.0.quasis.0.value.raw=/^\\[Meets\\]/])",
    message:
      "Log call failures with logCallError (lib/call-error-capture.ts) and a label from lib/call-log-labels.ts, so they reach telemetry.",
  },
];

export const mediaOwnershipRestrictions = [
  {
    selector:
      "CallExpression[callee.property.name=/^(getUserMedia|getDisplayMedia)$/]",
    message:
      "Capture media with captureUserMedia or captureDisplayMedia from lib/media-captures, so ending the call releases it.",
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(createMediaStreamDestination|captureStream)$/]",
    message:
      "Create derived tracks with createHeldDestination or captureHeldCanvas from lib/media-captures, so ending the call stops them.",
  },
  {
    selector: "NewExpression[callee.name=/^(GeneratorCtor|MediaStreamTrackGenerator)$/]",
    message:
      "Create track generators with createHeldTrackGenerator from lib/media-captures, so ending the call stops them.",
  },
  {
    selector: "CallExpression[callee.property.name='clone'][arguments.length=0]",
    message:
      "Clone media tracks with holdClone from lib/media-captures, so ending the call stops the clone.",
  },
];

const serverEntryMessage =
  "Client code must not import @conclave/ai/server or @conclave/ai/room-server; call an API route instead.";

export const clientServerImportRestrictions = [
  {
    selector:
      "Program:has(> ExpressionStatement[directive='use client']) :matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=/^@conclave\\/ai\\/(room-)?server$/]",
    message: serverEntryMessage,
  },
];

const serverEntryLoads = [{ regex: "^@conclave/ai/(room-)?server$", message: serverEntryMessage }];

const clientFolders = ["src/app/components/**", "src/app/hooks/**"];
const TS = "{ts,tsx,mts,cts}";
const JS = "{js,jsx,mjs,cjs}";

export default defineConfig({
  options: { typeAware: true },
  plugins: ["typescript", "react"],
  jsPlugins: ["../../scripts/quality/oxlint-plugin.mjs"],
  categories: { correctness: "off" },
  ignorePatterns: [
    ".next/**",
    ".open-next/**",
    ".wrangler/**",
    "out/**",
    "next-env.d.ts",
    ...vendoredIgnores("apps/web/"),
  ],
  rules: {
    "conclave/no-comments": "error",
    "no-restricted-imports": ["error", { patterns: sdkImportPatterns }],
    "conclave/no-restricted-loads": [
      "error",
      ...sdkImportPatterns,
      ...serverEntryLoads.map((load) => ({ ...load, clientOnly: true })),
    ],
  },
  overrides: [
    {
      files: [`src/**/*.${TS}`, `src/**/*.${JS}`],
      rules: { "react/rules-of-hooks": "error" },
    },
    {
      files: [`src/**/*.${TS}`],
      rules: {
        eqeqeq: ["error", "smart"],
        "no-var": "error",
        "no-empty": ["error", { allowEmptyCatch: true }],
        "no-debugger": "error",
        "typescript/no-explicit-any": "error",
        "typescript/ban-ts-comment": "error",
        "typescript/await-thenable": "error",
        "typescript/only-throw-error": "error",
        "typescript/no-for-in-array": "error",
        "no-console": ["error", { allow: ["warn", "error", "info", "debug"] }],
        "conclave/no-restricted-syntax": [
          "error",
          ...callSafetyRestrictions,
          ...mediaOwnershipRestrictions,
          ...clientServerImportRestrictions,
        ],
        "prefer-const": ["error", { destructuring: "all" }],
        "no-unused-vars": [
          "error",
          {
            argsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
            caughtErrorsIgnorePattern: "^_",
            ignoreRestSiblings: true,
          },
        ],
        "typescript/no-floating-promises": ["error", { ignoreVoid: true }],
        "typescript/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
        "typescript/prefer-promise-reject-errors": "error",
        "typescript/no-unnecessary-type-assertion": "warn",
        "typescript/switch-exhaustiveness-check": "error",
        "typescript/unbound-method": ["error", { ignoreStatic: true }],
        "typescript/no-unsafe-assignment": "error",
        "typescript/no-unsafe-member-access": "error",
        "typescript/no-unsafe-call": "error",
        "typescript/no-unsafe-argument": "error",
        "typescript/no-unsafe-return": "error",
      },
    },
    {
      files: ["src/app/lib/media-captures.ts"],
      rules: { "conclave/no-restricted-syntax": ["error", ...callSafetyRestrictions, ...clientServerImportRestrictions] },
    },
    {
      files: [`src/**/*.${JS}`],
      rules: { "conclave/no-restricted-syntax": ["error", ...mediaOwnershipRestrictions, ...clientServerImportRestrictions] },
    },
    {
      files: clientFolders,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              { name: "@conclave/ai/server", message: serverEntryMessage },
              { name: "@conclave/ai/room-server", message: serverEntryMessage },
            ],
            patterns: sdkImportPatterns,
          },
        ],
        "conclave/no-restricted-loads": ["error", ...sdkImportPatterns, ...serverEntryLoads],
      },
    },
    {
      files: clientFolders.map((folder) => `${folder}/*.${TS}`),
      rules: { "conclave/no-restricted-syntax": ["error", ...callSafetyRestrictions, ...mediaOwnershipRestrictions] },
    },
    {
      files: clientFolders.map((folder) => `${folder}/*.${JS}`),
      rules: { "conclave/no-restricted-syntax": ["error", ...mediaOwnershipRestrictions] },
    },
  ],
});

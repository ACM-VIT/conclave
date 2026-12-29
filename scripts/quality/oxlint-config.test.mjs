import assert from "node:assert/strict";
import test from "node:test";
import config from "../../oxlint.config.mts";
import { lintFixtures } from "./oxlint-fixtures.mjs";

const sdkImports = `import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";
import type { ModerationCreateParams } from "openai/resources/moderations";
import { APIError } from "@anthropic-ai/sdk/error";
export const load = () => import("openai");
export const used = [OpenAI, APIError];
export type Used = [Anthropic, ModerationCreateParams];
`;

const reactImports = `import { useState } from "react";
import type { CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { MicOff } from "lucide-react";
import Facehash from "facehash";
export * from "../web/index.js";
import { color } from "../tokens.js";
export const used = [useState, createRoot, color, MicOff, Facehash];
export type Used = CSSProperties;
`;

const sdkLoads = `export const a = () => import(\`openai\`);
export const b = () => require("@anthropic-ai/sdk/error");
export const c = () => require(\`openai\`);
export const d = (name) => import(\`openai/\${name}\`);
export const e = (name) => require(name);
export const f = () => import("./openai.js");
export const g = () => import("open" + "ai");
export const h = () => require("@anthropic-ai/" + \`sdk\`);
export const i = () => import(\`\${"open"}ai/resources\`);
export const j = (name) => import("open" + name);
`;

const reactLoads = `export const a = () => import(\`react\`);
export const b = () => import(\`./web/index.js\`);
export const c = () => require("react-dom/client");
export const d = () => require(\`openai\`);
`;

const sdk = "Only packages/ai constructs AI SDK clients";
const rootTokens = "The root @conclave/ui-tokens entry stays platform-agnostic";

const cases = [
  ["packages/sfu/server/assistant.ts", sdkImports, [1, 4, 5], sdk],
  ["packages/ai/src/openai.ts", sdkImports, [], ""],
  ["packages/ui-tokens/src/index.ts", `export * from "./tokens.js";\nexport * from "./web/index.js";\n`, [2], rootTokens],
  ["packages/ui-tokens/src/tokens.js", `import React from "react";\nexport const used = React;\n`, [1], rootTokens],
  ["packages/ui-tokens/src/core/index.ts", reactImports, [1, 2, 3, 4, 5, 6], rootTokens],
  ["packages/ui-tokens/src/core/assistant.ts", sdkImports, [1, 4, 5], sdk],
  ["packages/ui-tokens/src/web/tile.tsx", `import { useState } from "react";\nexport const used = useState;\n`, [], ""],
  ["packages/ui-tokens/src/icon-metadata.ts", `import { Mic } from "lucide-react";\nexport const icons = { mic: Mic };\n`, [1], rootTokens],
  ["packages/ui-tokens/src/web/icons/mic.tsx", `import { Mic } from "lucide-react";\nimport { color } from "../../tokens.js";\nexport const used = [Mic, color];\n`, [], ""],
  [
    "packages/ui-tokens/src/core/paths.ts",
    `export * from "../core/../web/index.js";\nexport * from "./web-colors.js";\nexport * from "@conclave/ui-tokens/web";\nexport const load = () => import(\`./../web/tile.js\`);\n`,
    [1, 3, 4],
    rootTokens,
  ],
  ["packages/sfu/server/loads.ts", sdkLoads, [1, 2, 3, 7, 8, 9], sdk],
  ["packages/ai/src/loads.ts", sdkLoads, [], ""],
  ["packages/ui-tokens/src/core/loads.js", reactLoads, [1, 2, 3, 4], ""],
  ["packages/ui-tokens/src/web/loads.tsx", reactLoads, [4], sdk],
];

const diagnostics = lintFixtures(config, Object.fromEntries(cases.map(([file, code]) => [file, code])));

for (const [file, , lines, reason] of cases) {
  test(`import boundaries in ${file}`, () => {
    const found = diagnostics.filter(({ filename }) => filename === file);
    assert.deepEqual(found.map(({ labels: [{ span }] }) => span.line).sort((a, b) => a - b), lines);
    for (const { help, message } of found) assert.match(help ?? message, new RegExp(`^${reason}`));
  });
}

test("game modules take randomness from ctx.rng, not Math.random", () => {
  const code = "export const pick = (n: number) => Math.floor(Math.random() * n);\nexport const { random } = Math;\n";
  const files = { "packages/sfu/server/games/modules/probe.ts": code, "packages/sfu/server/games/zipProbe.ts": code };
  const found = lintFixtures(config, files).filter(({ code: rule }) => rule === "eslint(no-restricted-properties)");
  assert.deepEqual(found.map(({ filename, labels: [{ span }] }) => `${filename}:${span.line}`).sort(), [
    "packages/sfu/server/games/modules/probe.ts:1",
    "packages/sfu/server/games/modules/probe.ts:2",
  ]);
  for (const { help, message } of found) assert.match(help ?? message, /ctx\.rng/);
});

for (const file of ["packages/sfu/server/typed.ts", "packages/ui-tokens/src/web/typed.tsx"]) {
  test(`type-aware rules report unawaited promises and awaited non-promises in ${file}`, () => {
    const code = "const work = async () => 1;\nwork();\nvoid work();\nexport const value = await 1;\n";
    const found = lintFixtures(config, { [file]: code }, { typeAware: true })
      .filter(({ filename }) => filename === file)
      .map(({ code: rule, labels: [{ span }] }) => `${span.line} ${rule}`)
      .sort();
    assert.deepEqual(found, ["2 typescript(no-floating-promises)", "4 typescript(await-thenable)"]);
  });
}

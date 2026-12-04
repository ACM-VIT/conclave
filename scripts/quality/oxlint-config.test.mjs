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
export * from "../web/index.js";
import { color } from "../tokens.js";
export const used = [useState, createRoot, color];
export type Used = CSSProperties;
`;

const sdk = "Only packages/ai constructs AI SDK clients";
const rootTokens = "The root @conclave/ui-tokens entry stays platform-agnostic";

const cases = [
  ["packages/sfu/server/assistant.ts", sdkImports, [1, 4, 5], sdk],
  ["packages/ai/src/openai.ts", sdkImports, [], ""],
  ["packages/ui-tokens/src/index.ts", `export * from "./tokens.js";\nexport * from "./web/index.js";\n`, [2], rootTokens],
  ["packages/ui-tokens/src/tokens.js", `import React from "react";\nexport const used = React;\n`, [1], rootTokens],
  ["packages/ui-tokens/src/core/index.ts", reactImports, [1, 2, 3, 4], rootTokens],
  ["packages/ui-tokens/src/core/assistant.ts", sdkImports, [1, 4, 5], sdk],
  ["packages/ui-tokens/src/web/tile.tsx", `import { useState } from "react";\nexport const used = useState;\n`, [], ""],
];

const diagnostics = lintFixtures(config, Object.fromEntries(cases.map(([file, code]) => [file, code])));

for (const [file, , lines, reason] of cases) {
  test(`import boundaries in ${file}`, () => {
    const found = diagnostics.filter(({ filename }) => filename === file);
    assert.deepEqual(found.map(({ labels: [{ span }] }) => span.line).sort((a, b) => a - b), lines);
    for (const { help } of found) assert.match(help, new RegExp(`^${reason}`));
  });
}

test("type-aware rules report unawaited promises and awaited non-promises", () => {
  const file = "packages/sfu/server/typed.ts";
  const code = "const work = async () => 1;\nwork();\nvoid work();\nexport const value = await 1;\n";
  const found = lintFixtures(config, { [file]: code }, { typeAware: true })
    .filter(({ filename }) => filename === file)
    .map(({ code: rule, labels: [{ span }] }) => `${span.line} ${rule}`)
    .sort();
  assert.deepEqual(found, ["2 typescript(no-floating-promises)", "4 typescript(await-thenable)"]);
});

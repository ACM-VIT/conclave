import { describe, expect, it } from "vitest";
import config from "../oxlint.config.mts";
import { lintFixtures } from "../../../scripts/quality/oxlint-fixtures.mjs";

type Diagnostic = {
  code?: string;
  message: string;
  help?: string;
  severity: string;
  filename: string;
  labels: { span: { line: number } }[];
};

const lint = (files: Record<string, string>) => lintFixtures(config, files) as Diagnostic[];

const linesIn = (diagnostics: Diagnostic[], file: string) =>
  diagnostics
    .filter(({ filename }) => filename === file)
    .map(({ labels: [{ span }] }) => span.line)
    .sort((a, b) => a - b);

describe("capture safeguards", () => {
  const captures = "src/app/lib/media-captures.ts";
  const socket = "src/app/hooks/useMeetSocket.ts";
  const ui = "src/app/components/JoinScreen.tsx";
  const js = "src/app/fixture.js";
  const jsx = "src/app/fixture.jsx";
  const fixture = `
  const output = new Error(answer.error);
  console.error("[Meets] A call failed");
  navigator.mediaDevices.getUserMedia({ audio: true });
  navigator.mediaDevices.getDisplayMedia({ video: true });
  context.createMediaStreamDestination();
  canvas.captureStream();
  new MediaStreamTrackGenerator();
  track.clone();
`;
  const diagnostics = lint(Object.fromEntries([captures, socket, ui, js, jsx].map((file) => [file, fixture])));

  it("parses every fixture", () => {
    expect(diagnostics.filter(({ code }) => code === undefined)).toEqual([]);
  });

  it.each([
    [socket, [2, 3, 4, 5, 6, 7, 8, 9]],
    [ui, [2, 3, 4, 5, 6, 7, 8, 9]],
    [captures, [2, 3]],
    [js, [4, 5, 6, 7, 8, 9]],
    [jsx, [4, 5, 6, 7, 8, 9]],
  ] as const)("reports the right errors in %s", (file, lines) => {
    const violations = diagnostics.filter(({ code }) => code === "conclave(no-restricted-syntax)");
    expect(linesIn(violations, file)).toEqual(lines);
    expect(violations.every(({ severity }) => severity === "error")).toBe(true);
  });
});

describe("import boundaries", () => {
  const serverImports = `import { generateAiText } from "@conclave/ai/server";
export { fetchRoomAiEnvironment } from "@conclave/ai/room-server";
import { AI_FEATURES } from "@conclave/ai/models";
export const load = () => import("@conclave/ai/server");
export const used = [generateAiText, AI_FEATURES];
`;
  const clientServerImports = `"use client";\n${serverImports}`;
  const sdkImports = `import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";
import type { ModerationCreateParams } from "openai/resources/moderations";
import { APIError } from "@anthropic-ai/sdk/error";
export const load = () => import("openai");
export const used = [OpenAI, APIError];
export type Used = [Anthropic, ModerationCreateParams];
`;
  const diagnostics = lint({
    "src/app/components/AssistantPanel.tsx": serverImports,
    "src/app/hooks/useAssistant.ts": clientServerImports,
    "src/app/meeting/page.tsx": clientServerImports,
    "src/app/api/assistant/route.ts": serverImports,
    "src/lib/assistant.ts": sdkImports,
    "transcript-worker/src/ai.ts": sdkImports,
  });

  it.each([
    ["src/app/components/AssistantPanel.tsx", [1, 2, 4], "call an API route"],
    ["src/app/hooks/useAssistant.ts", [2, 3, 5], "call an API route"],
    ["src/app/meeting/page.tsx", [2, 3, 5], "call an API route"],
    ["src/app/api/assistant/route.ts", [], ""],
    ["src/lib/assistant.ts", [1, 4, 5], "Only packages/ai constructs AI SDK clients"],
    ["transcript-worker/src/ai.ts", [1, 4, 5], "Only packages/ai constructs AI SDK clients"],
  ] as const)("reports each forbidden import in %s once", (file, lines, reason) => {
    expect(linesIn(diagnostics, file)).toEqual(lines);
    const found = diagnostics.filter(({ filename }) => filename === file);
    expect(found.every(({ help, message }) => (help ?? message).includes(reason))).toBe(true);
  });

  const loads = `export const a = () => import(\`@conclave/ai/server\`);
export const b = () => require("@conclave/ai/room-server");
export const c = () => require(\`@conclave/ai/models\`);
export const d = () => import(\`openai\`);
export const e = () => require("@anthropic-ai/sdk");
`;
  const clientLoads = `"use client";\n${loads}`;
  const loadDiagnostics = lint({
    "src/app/components/Loads.tsx": loads,
    "src/app/meeting/loads.tsx": clientLoads,
    "src/app/fixture-loads.js": clientLoads,
    "src/app/api/loads/route.ts": loads,
  });
  const server = "call an API route";
  const sdk = "Only packages/ai constructs AI SDK clients";

  const clientStatic = `"use client";
import { generateAiText } from "@conclave/ai/server";
export const load = () => import("@conclave/ai/room-server");
export const used = generateAiText;
`;
  const staticDiagnostics = lint({
    "src/app/meeting/static.mjs": clientStatic,
    "src/lib/static.mts": clientStatic,
    "src/app/components/Static.mts": clientStatic,
    "src/app/hooks/useStatic.mjs": clientStatic,
    "src/lib/static.cjs": `"use client";\nmodule.exports = () => require("@conclave/ai/server");\n`,
  });

  it.each(["src/app/meeting/static.mjs", "src/lib/static.mts", "src/app/components/Static.mts", "src/app/hooks/useStatic.mjs"])(
    "reports static and string import() server entries once in the client module %s",
    (file) => {
      expect(linesIn(staticDiagnostics, file)).toEqual([2, 3]);
      const found = staticDiagnostics.filter(({ filename }) => filename === file);
      expect(found.every(({ help, message }) => (help ?? message).includes("call an API route"))).toBe(true);
    },
  );

  const relativeServer = `"use client";
import { fetchRoomAiEnvironment } from "../../../../packages/ai/src/room-server";
export { generateAiText } from "../../../../packages/ai/src/server.ts";
export const load = () => import(\`../../../../packages/ai/src/server\`);
export const loadOther = () => import("../../../../packages/ai/src/" + "room-server.js");
export const models = () => import("../../../../packages/ai/src/models");
export const used = fetchRoomAiEnvironment;
`;
  const relativeDiagnostics = lint({
    "src/app/components/Relative.tsx": relativeServer,
    "src/app/meeting/relative.tsx": relativeServer,
  });

  it.each(["src/app/components/Relative.tsx", "src/app/meeting/relative.tsx"])(
    "reports relative paths to the AI server entries once in %s",
    (file) => {
      expect(linesIn(relativeDiagnostics, file)).toEqual([2, 3, 4, 5]);
    },
  );

  const helper = `import { describeAiError } from "@conclave/ai/server";
export const describe = describeAiError;
`;
  const helperDiagnostics = lint({
    "src/app/lib/conclave-assistant.ts": helper,
    "src/lib/room-ai-access.ts": helper,
    "src/app/api/notes/route.ts": helper,
  });

  it.each([
    ["src/app/lib/conclave-assistant.ts", [1]],
    ["src/lib/room-ai-access.ts", []],
    ["src/app/api/notes/route.ts", []],
  ] as const)("allows AI server entries only in API routes and serverAiFiles: %s", (file, lines) => {
    expect(linesIn(helperDiagnostics, file)).toEqual(lines);
  });

  const helperImports = `"use client";
import { roomAiAccess } from "@/lib/room-ai-access";
export { roomAiAccess as access } from "../../lib/room-ai-access";
export const load = () => import("./room-ai-access.ts");
export const used = roomAiAccess;
`;
  const helperImportDiagnostics = lint({
    "src/app/hooks/useRoomAi.ts": helperImports,
    "src/lib/room-ai-client.ts": helperImports,
    "src/app/api/voice/route.ts": helperImports,
  });

  it.each([
    ["src/app/hooks/useRoomAi.ts", [2, 3, 4]],
    ["src/lib/room-ai-client.ts", [2, 3, 4]],
    ["src/app/api/voice/route.ts", []],
  ] as const)("lets only API routes import the serverAiFiles: %s", (file, lines) => {
    expect(linesIn(helperImportDiagnostics, file)).toEqual(lines);
  });

  it("reports require() of a server entry in a CommonJS client module", () => {
    expect(linesIn(staticDiagnostics, "src/lib/static.cjs")).toEqual([2]);
  });

  it.each([
    ["src/app/components/Loads.tsx", [[1, server], [2, server], [4, sdk], [5, sdk]]],
    ["src/app/meeting/loads.tsx", [[2, server], [3, server], [5, sdk], [6, sdk]]],
    ["src/app/fixture-loads.js", [[2, server], [3, server], [5, sdk], [6, sdk]]],
    ["src/app/api/loads/route.ts", [[4, sdk], [5, sdk]]],
  ] as const)("reports template import() and require() loads in %s once", (file, expected) => {
    const found = loadDiagnostics
      .filter(({ filename }) => filename === file)
      .map(({ help, message, labels: [{ span }] }) => [span.line, help ?? message] as const)
      .sort(([a], [b]) => a - b);
    expect(found.map(([line]) => line)).toEqual(expected.map(([line]) => line));
    found.forEach(([, text], index) => expect(text).toContain(expected[index][1]));
  });
});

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
});

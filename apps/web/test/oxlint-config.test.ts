import { describe, expect, it } from "vitest";
import config from "../oxlint.config.mts";
import { lintFixtures } from "../../../scripts/quality/oxlint-fixtures.mjs";

type Diagnostic = {
  code?: string;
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


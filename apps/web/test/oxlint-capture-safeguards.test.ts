import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import config from "../oxlint.config.mts";
import { runOxlint } from "../../../scripts/quality/oxlint.mjs";

type Diagnostic = {
  code?: string;
  severity: string;
  filename: string;
  labels: { span: { line: number } }[];
};

const plugin = fileURLToPath(new URL("../../../scripts/quality/oxlint-plugin.mjs", import.meta.url));
const captures = "src/app/lib/media-captures.ts";
const socket = "src/app/hooks/useMeetSocket.ts";
const ui = "src/app/components/JoinScreen.tsx";
const js = "src/app/fixture.js";
const jsx = "src/app/fixture.jsx";
const files = [captures, socket, ui, js, jsx];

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

const root = mkdtempSync(path.join(tmpdir(), "capture-safeguards-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const { options: _typeAware, ...syntaxOnly } = config;
writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify({ ...syntaxOnly, jsPlugins: [plugin] }));
for (const file of files) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), fixture);
}
const result = runOxlint(["--format=json", "--disable-nested-config", ...files], { cwd: root });
const diagnostics = (JSON.parse(result.stdout) as { diagnostics: Diagnostic[] }).diagnostics;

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
  const violations = diagnostics.filter(
    ({ filename, code }) => filename.replace(/^\.\//, "") === file && code === "conclave(no-restricted-syntax)",
  );
  expect(violations.map(({ labels: [{ span }] }) => span.line).sort((a, b) => a - b)).toEqual(lines);
  expect(violations.every(({ severity }) => severity === "error")).toBe(true);
});

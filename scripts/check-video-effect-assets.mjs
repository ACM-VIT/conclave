import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const repoRoot = process.cwd();
const webPublicDir = path.join(repoRoot, "apps/web/public");
const fail = (message, details = undefined) => {
  console.error(`video effect asset check failed: ${message}`);
  if (details) console.error(JSON.stringify(details, null, 2));
  process.exitCode = 1;
};

const visionPackage = path.join(repoRoot, "node_modules/@mediapipe/tasks-vision");
const { version } = JSON.parse(fs.readFileSync(path.join(visionPackage, "package.json"), "utf8"));
const visionAssets = fs.readFileSync(path.join(repoRoot, "apps/web/src/app/lib/tasks-vision-assets.ts"), "utf8");
if (!visionAssets.includes(`TASKS_VISION_VERSION = "${version}"`)) {
  fail("TASKS_VISION_VERSION must match the installed SDK", version);
}
const wasmDir = path.join(visionPackage, "wasm");
for (const file of fs.readdirSync(wasmDir).filter((name) => name.startsWith("vision_wasm_"))) {
  const asset = path.join(webPublicDir, "mediapipe/tasks-vision", version, "wasm", file);
  if (!fs.existsSync(asset) || !fs.readFileSync(asset).equals(fs.readFileSync(path.join(wasmDir, file)))) {
    fail("run pnpm -C apps/web sync:mediapipe to update the vision runtime", asset);
  }
}

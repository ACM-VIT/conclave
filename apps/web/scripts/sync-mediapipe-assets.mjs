import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageRoot = dirname(fileURLToPath(import.meta.resolve("@mediapipe/tasks-vision")));
const { version } = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
);
const outputRoot = join(webRoot, "public", "mediapipe", "tasks-vision", version);

mkdirSync(outputRoot, { recursive: true });
const wasmDir = join(packageRoot, "wasm");
for (const file of readdirSync(wasmDir).filter((name) => name.startsWith("vision_wasm_"))) {
  const target = join(outputRoot, "wasm", file);
  cpSync(join(wasmDir, file), target);
  chmodSync(target, 0o644);
}
console.log(`Synced Tasks Vision WASM assets to public/mediapipe/tasks-vision/${version}/`);

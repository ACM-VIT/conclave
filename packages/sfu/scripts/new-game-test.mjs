import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { scaffoldGame } from "./new-game.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const copied = [
  "packages/sfu/server/games/registry.ts",
  "apps/web/src/app/components/games/registry.tsx",
  "apps/web/src/app/components/games/moves.ts",
  "packages/sfu/scripts/gen-source-manifest.mjs",
];
const roots = [];

const fakeRepo = () => {
  const root = mkdtempSync(path.join(tmpdir(), "new-game-"));
  roots.push(root);
  for (const file of copied) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    copyFileSync(path.join(repo, file), path.join(root, file));
  }
  mkdirSync(path.join(root, "packages/sfu/server/games/modules"), { recursive: true });
  mkdirSync(path.join(root, "packages/sfu/server/analytics"), { recursive: true });
  return root;
};

const read = (root, file) => readFileSync(path.join(root, file), "utf8");

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("scaffolds a module, a renderer and every registry entry", () => {
  const root = fakeRepo();
  scaffoldGame({ root, id: "scaffold-probe", name: "Scaffold Probe" });

  const module = read(root, "packages/sfu/server/games/modules/scaffoldProbe.ts");
  assert.match(module, /export const scaffoldProbeModule: GameModule<ScaffoldProbeState>/);
  assert.match(module, /export type ScaffoldProbeMove = \{ type: "start" \} \| \{ type: "finish" \};/);
  assert.match(module, /id: "scaffold-probe",/);
  assert.doesNotMatch(module, /\/\/|\/\*/);

  const renderer = read(root, "apps/web/src/app/components/games/ScaffoldProbeGame.tsx");
  assert.match(renderer, /export default function ScaffoldProbeGame\(/);
  assert.match(renderer, /import type \{ ScaffoldProbeMove \} from "\.\/moves";/);

  const server = read(root, "packages/sfu/server/games/registry.ts");
  assert.match(server, /import \{ scaffoldProbeModule \} from "\.\/modules\/scaffoldProbe\.js";\nimport type \{ GameCatalogEntry/);
  assert.match(server, /\n {2}scaffoldProbeModule,\n\];\n\nconst REGISTRY/);

  const web = read(root, "apps/web/src/app/components/games/registry.tsx");
  assert.match(web, /import ScaffoldProbeGame from "\.\/ScaffoldProbeGame";\n/);
  assert.ok(web.indexOf('import ScaffoldProbeGame') < web.indexOf("const GAME_RENDERERS"));
  assert.match(web, /\n {2}"scaffold-probe": ScaffoldProbeGame as React\.ComponentType<GameViewProps>,\n\};\n\nexport const getGameRenderer/);

  assert.match(read(root, "apps/web/src/app/components/games/moves.ts"), /\nexport type ScaffoldProbeMove = \{ type: "start" \} \| \{ type: "finish" \};\n$/);

  const manifest = JSON.parse(read(root, "packages/sfu/server/analytics/source-manifest.json"));
  assert.ok(manifest.includes("server/games/modules/scaffoldProbe.ts"));
});

test("writes nothing when a registry anchor is missing", () => {
  const root = fakeRepo();
  const webRegistry = path.join(root, "apps/web/src/app/components/games/registry.tsx");
  writeFileSync(webRegistry, read(root, "apps/web/src/app/components/games/registry.tsx").replace("export const getGameRenderer", "export const findGameRenderer"));
  const serverBefore = read(root, "packages/sfu/server/games/registry.ts");

  assert.throws(() => scaffoldGame({ root, id: "scaffold-probe", name: "Scaffold Probe" }), /registry\.tsx: cannot find/);
  assert.equal(existsSync(path.join(root, "packages/sfu/server/games/modules/scaffoldProbe.ts")), false);
  assert.equal(read(root, "packages/sfu/server/games/registry.ts"), serverBefore);
});

test("refuses an id that is not kebab case or is already registered", () => {
  const root = fakeRepo();
  assert.throws(() => scaffoldGame({ root, id: "Sample_Game" }), /Usage/);
  assert.throws(() => scaffoldGame({ root, id: "trivia" }), /already registers triviaModule/);
});

test("an id whose module name sits inside a registered one still scaffolds", () => {
  const root = fakeRepo();
  assert.match(read(root, "packages/sfu/server/games/registry.ts"), /reactionModule/);
  scaffoldGame({ root, id: "action" });
  assert.match(read(root, "packages/sfu/server/games/registry.ts"), /\n {2}actionModule,\n\];/);
});

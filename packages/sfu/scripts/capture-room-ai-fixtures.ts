#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AiEnvironment } from "@conclave/ai/models";
import { RoomAiCredentials } from "../server/roomAiCredentials.js";

const OUTPUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../apps/conclave-skip/Tests/ConclaveTests/Resources/RoomAIFixtures.json",
);

const settings = (env: AiEnvironment, prepare: (room: RoomAiCredentials) => void = () => {}) => {
  const room = new RoomAiCredentials();
  prepare(room);
  const { features = {}, ...state } = room.status(env);
  const { games: _games, images: _images, ...notes } = features;
  return { ...state, ...(Object.keys(notes).length ? { features: notes } : {}) };
};

const states = {
  deploymentKeys: settings({ OPENAI_API_KEY: "sk-fixture", SARVAM_API_KEY: "fixture" }),
  noKeys: settings({}),
  hostKey: settings({}, (room) => room.set("openai", `sk-${"f".repeat(40)}`, "host", true)),
  sarvamCaptions: settings({ SARVAM_API_KEY: "fixture" }, (room) =>
    room.configureFeature("transcription", { model: "saaras:v3" }, "host", true),
  ),
  sarvamCaptionsWithoutKeys: settings({}, (room) => room.configureFeature("transcription", { model: "saaras:v3" }, "host", true)),
  onlySarvamKey: settings({ SARVAM_API_KEY: "fixture" }, (room) => {
    room.configureFeature("minutes", { enabled: false }, "host", true);
    room.configureFeature("questions", { enabled: false }, "host", true);
  }),
  captionsOnly: settings({ SARVAM_API_KEY: "fixture" }, (room) => {
    room.configureFeature("transcription", { model: "saaras:v3" }, "host", true);
    room.configureFeature("minutes", { enabled: false }, "host", true);
    room.configureFeature("questions", { enabled: false }, "host", true);
  }),
};
const fixture = `${JSON.stringify({ generatedBy: "packages/sfu/scripts/capture-room-ai-fixtures.ts", states }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(OUTPUT, "utf8") !== fixture) {
    console.error(`${path.relative(process.cwd(), OUTPUT)} is stale; rerun without --check`);
    process.exit(1);
  }
  console.log(`room AI fixtures match the server (${Object.keys(states).length} rooms)`);
} else {
  writeFileSync(OUTPUT, fixture);
  console.log(`wrote ${Object.keys(states).length} rooms to ${path.relative(process.cwd(), OUTPUT)}`);
}

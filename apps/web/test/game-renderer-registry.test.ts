import { expect, it } from "vitest";
import { getGameCatalog } from "../../../packages/sfu/server/games/registry.js";
import { getGameRenderer } from "../src/app/components/games/registry";

it.each(getGameCatalog().map((entry) => entry.id))("game %s has a web renderer", (id) => {
  expect(getGameRenderer(id)).toBeDefined();
});

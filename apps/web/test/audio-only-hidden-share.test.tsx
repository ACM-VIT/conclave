// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PRODUCER_SYNC_INTERVAL_MS } from "../src/app/lib/constants";
import { createInCallRig, installMediaWorld, World, type InCallRig } from "./in-call-rig";

let world: World;
let rig: InCallRig;

beforeEach(async () => {
  world = new World();
  installMediaWorld(world);
  rig = await createInCallRig(world, { audioOnly: true });
  await act(async () => rig.rig().socket.joinRoom());
  await rig.settle();
  await act(async () =>
    rig.dispatch("newProducer", {
      producerId: "priya-screen",
      producerUserId: "priya",
      kind: "video",
      type: "screen",
      roomId: "test-room",
    }),
  );
  await rig.settle();
});

afterEach(() => {
  world.releaseAll();
  rig.unmount();
  vi.unstubAllGlobals();
});

it("stops naming a presenter whose share the server no longer lists", async () => {
  expect(rig.rig().socket.hiddenPresenterId).toBe("priya");

  await rig.tick(PRODUCER_SYNC_INTERVAL_MS);

  expect(rig.rig().socket.hiddenPresenterId).toBeNull();
});

it("stops naming a presenter who has left", async () => {
  expect(rig.rig().socket.hiddenPresenterId).toBe("priya");

  await act(async () => rig.dispatch("userLeft", { userId: "priya", roomId: "test-room" }));

  expect(rig.rig().socket.hiddenPresenterId).toBeNull();
});

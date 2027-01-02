// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cameraOffButLive,
  createInCallRig,
  installMediaWorld,
  notLive,
  unwanted,
  World,
  type FakeTrack,
  type InCallRig,
} from "./in-call-rig";

let world: World;
let rig: InCallRig;

const call = () => rig.rig();
const camera = () => call().refs.localStreamRef.current?.getVideoTracks()[0] as unknown as FakeTrack | undefined;
const openedCameras = () => world.tracks.filter(({ kind, source }) => kind === "video" && source === "device");
const sentCameras = () => world.producers.filter(({ kind, closed }) => kind === "video" && !closed);
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 500) await rig.tick(500);
};
const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 2_500) await rig.tick(2_500);
};
const closedForOthers = () => world.socketEvents.filter(({ event }) => event === "closeProducer").length;

beforeEach(async () => {
  world = new World();
  const { enumerateDevices } = installMediaWorld(world);
  rig = await createInCallRig(world, {});
  await act(async () => call().refs.deviceIntents.dispatch({ type: "set", audio: false, video: true }));
  await act(async () => call().socket.joinRoom());
  await rig.settle();
  await pass(2_000);
  expect(sentCameras()).toHaveLength(1);
  enumerateDevices.mockClear();
});

afterEach(() => {
  world.releaseAll();
  rig.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a camera that stops giving pictures in a call", () => {
  it.each(["none", "bandwidth", "cpu"])(
    "goes dark for the others and is told to its owner, whatever the sender says holds it back (%s)",
    async (limit) => {
      world.senderLimit = limit;
      const first = camera();
      world.deadCameras.add("default");
      await pass(5_500);
      expect(first?.readyState).toBe("ended");
      expect(camera()).toBeUndefined();
      expect([sentCameras().length, closedForOthers()]).toEqual([0, 1]);
      expect(call().media.stoppedCamera).toMatchObject({ isStopped: true, isShown: false });
      await pass(5_000);
      expect(call().media.stoppedCamera).toMatchObject({ isStopped: true, isShown: true, hasOtherCamera: true });
      expect(call().state.isCameraOff).toBe(false);
      expect(call().state.mediaError).toBeNull();
    },
  );

  it("is sent again without a click when its pictures are back", async () => {
    world.deadCameras.add("default");
    await wait(100_000);
    world.deadCameras.clear();
    await pass(500);
    expect(call().media.stoppedCamera).toMatchObject({ isStopped: false, isShown: false });
    expect(sentCameras().map(({ track }) => track)).toEqual([camera()]);
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("stays closed for its owner once they closed the notice, until it stops another time", async () => {
    world.deadCameras.add("default");
    await pass(11_000);
    await act(async () => call().media.stoppedCamera.dismiss());
    await wait(60_000);
    expect(call().media.stoppedCamera).toMatchObject({ isStopped: true, isShown: false });
    world.deadCameras.clear();
    await pass(15_000);
    world.deadCameras.add("default");
    await pass(11_000);
    expect(call().media.stoppedCamera.isShown).toBe(true);
  });

  it("gives way to another camera at once although its own driver still hangs", async () => {
    world.deadCameras.add("default");
    world.holds.add("capture");
    await wait(20_000);
    world.holds.clear();
    await act(async () => {
      await call().media.handleVideoInputDeviceChange("cam-2");
    });
    await pass(1_000);
    expect(camera()?.deviceId).toBe("cam-2");
    expect(call().media.stoppedCamera.isStopped).toBe(false);
    world.deadCameras.clear();
    await act(async () => world.releaseAll());
    await pass(1_000);
    expect(camera()?.deviceId).toBe("cam-2");
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("is not opened behind the back of a person who turned it off", async () => {
    world.deadCameras.add("default");
    world.holds.add("capture");
    await pass(8_000);
    await act(async () => {
      await call().media.toggleCamera();
    });
    world.deadCameras.clear();
    await act(async () => world.releaseAll());
    await wait(60_000);
    expect(call().state.isCameraOff).toBe(true);
    expect(cameraOffButLive(world, call())).toEqual([]);
    expect(call().media.stoppedCamera.isStopped).toBe(false);
  });

  it("is turned off, with the reason, when the browser no longer allows it", async () => {
    world.refusals.set("getUserMedia", 1);
    world.captureRefusalName = "NotAllowedError";
    await act(async () => camera()?.lose());
    await rig.settle();
    expect(call().state.isCameraOff).toBe(true);
    expect(call().state.mediaError?.code).toBe("PERMISSION_DENIED");
  });

  it("comes back when the only camera is plugged in again", async () => {
    world.unpluggedDevices = new Set(["default", "cam-2"]);
    await act(async () => camera()?.lose());
    await wait(100_000);
    expect(call().state.isCameraOff).toBe(false);
    expect(call().media.stoppedCamera).toMatchObject({ isShown: true, hasOtherCamera: false });
    world.unpluggedDevices.clear();
    await act(async () => world.deviceListeners.forEach((listener) => listener()));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
    await pass(1_000);
    expect(notLive(world, call())).toEqual([]);
  });
});

describe("a camera that gives pictures", () => {
  const sendNothingFor = async (ms: number) => {
    for (let left = ms; left > 0; left -= 2_000) await rig.tick(2_000);
  };

  it("is neither opened again nor sent anew while the upload holds its encoder back", async () => {
    world.senderLimit = "bandwidth";
    const before = [camera(), sentCameras()[0], world.sent.length];
    await sendNothingFor(120_000);
    expect([camera(), sentCameras()[0], world.sent.length]).toEqual(before);
    expect(openedCameras()).toHaveLength(1);
    expect(call().media.stoppedCamera.isStopped).toBe(false);
  });

  it("is sent anew when what the background effect hands over got stuck, although the encoder blames the upload", async () => {
    world.senderLimit = "bandwidth";
    const before = world.sent.length;
    world.isSentTrackStuck = true;
    await sendNothingFor(10_000);
    expect(world.sent.length).toBeGreaterThan(before);
    expect(openedCameras()).toHaveLength(1);
  });
});

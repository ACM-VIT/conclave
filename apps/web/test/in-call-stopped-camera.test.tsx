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
import { captureGeneration, holdClone } from "../src/app/lib/media-captures";
import { applyCameraQualityPreset, DEFAULT_MEDIA_QUALITY_SETTINGS } from "../src/app/lib/media-quality-settings";

let world: World;
let rig: InCallRig;
let getUserMedia: ReturnType<typeof installMediaWorld>["getUserMedia"];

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
const cameraRequests = () =>
  getUserMedia.mock.calls.flatMap(([asked]) => (asked?.video ? [asked.video as MediaTrackConstraints] : []));
const reconnect = async () => {
  rig.socket.connected = false;
  await act(async () => {
    void (call().refs.handleReconnectRef.current as (options: { immediate: boolean }) => void)({ immediate: true });
  });
};
const closedForOthers = () => world.socketEvents.filter(({ event }) => event === "closeProducer").length;

beforeEach(async () => {
  world = new World();
  const devices = installMediaWorld(world);
  ({ getUserMedia } = devices);
  rig = await createInCallRig(world, {});
  await act(async () => call().refs.deviceIntents.dispatch({ type: "set", audio: false, video: true }));
  await act(async () => call().socket.joinRoom());
  await rig.settle();
  await pass(2_000);
  expect(sentCameras()).toHaveLength(1);
  devices.enumerateDevices.mockClear();
  getUserMedia.mockClear();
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

  it("leaves no copy of itself open before the next open, which would get the same dead capture", async () => {
    const copy = holdClone(camera() as unknown as MediaStreamTrack, captureGeneration());
    const copyAtOpen: string[] = [];
    const open = getUserMedia.getMockImplementation()!;
    getUserMedia.mockImplementation((constraints) => {
      copyAtOpen.push(copy.readyState);
      return open(constraints);
    });
    world.deadCameras.add("default");
    await pass(5_500);
    expect(copyAtOpen).toEqual(["ended"]);
  });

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

describe("a stopped camera has one owner", () => {
  const chooseDataSaver = () =>
    act(async () => call().setCameraSettings(applyCameraQualityPreset(DEFAULT_MEDIA_QUALITY_SETTINGS.camera, "data-saver")));

  it("is not opened by a change of quality or an effect, which the next open uses", async () => {
    world.failCaptures = ["video"];
    await act(async () => camera()?.lose());
    await wait(100_000);
    const before = cameraRequests().length;
    await chooseDataSaver();
    await act(async () => call().setVideoEffects(1));
    await pass(5_000);
    expect(cameraRequests()).toHaveLength(before);
    expect(call().media.stoppedCamera).toMatchObject({ isStopped: true, isShown: true });
    world.failCaptures = [];
    await act(async () => call().media.stoppedCamera.tryAgain());
    await pass(1_000);
    expect(cameraRequests().slice(before).map(({ width }) => (width as ConstrainULongRange).ideal)).toEqual([640]);
    expect(notLive(world, call())).toEqual([]);
  });

  it("gets a quality that was chosen while it was proving itself", async () => {
    world.deadCameras.add("default");
    await pass(5_500);
    const opened = openedCameras().at(-1)!;
    const applied = vi.spyOn(opened, "applyConstraints");
    await chooseDataSaver();
    expect(applied).not.toHaveBeenCalled();
    world.deadCameras.clear();
    await pass(1_000);
    expect(camera()).toBe(opened);
    expect(applied).toHaveBeenCalledWith(expect.objectContaining({ width: expect.objectContaining({ ideal: 640 }) }));
  });

  it("does not come back in the place of another camera the person chose, even when that one fails", async () => {
    world.deadCameras.add("default");
    world.holds.add("capture");
    await pass(8_000);
    world.holds.clear();
    world.refusals.set("getUserMedia", 1);
    await act(async () => call().switchDevice("video", "cam-2"));
    world.deadCameras.clear();
    await act(async () => world.releaseAll());
    await pass(1_000);
    expect(openedCameras().at(-1)).toMatchObject({ deviceId: "default", readyState: "ended" });
    await pass(10_000);
    expect(camera()?.deviceId).toBe("cam-2");
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("does not come back, once opened without pictures, in the place of another camera that failed", async () => {
    world.deadCameras.add("default");
    await pass(5_500);
    const reopened = openedCameras().at(-1)!;
    expect(reopened).toMatchObject({ deviceId: "default", readyState: "live" });
    world.refusals.set("getUserMedia", 1);
    await act(async () => call().switchDevice("video", "cam-2"));
    world.deadCameras.clear();
    await pass(10_000);
    expect(reopened.readyState).toBe("ended");
    expect(camera()?.deviceId).toBe("cam-2");
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("does not come back in the place of another camera the person chose while the call was reconnecting", async () => {
    world.deadCameras.add("default");
    await pass(5_500);
    const reopened = openedCameras().at(-1)!;
    expect(reopened).toMatchObject({ deviceId: "default", readyState: "live" });
    call().refs.reconnectInFlightRef.current = true;
    await act(async () => call().state.setConnectionState("reconnecting"));
    await act(async () => call().switchDevice("video", "cam-2"));
    expect(openedCameras().at(-1)).toBe(reopened);
    world.deadCameras.clear();
    call().refs.reconnectInFlightRef.current = false;
    await act(async () => call().state.setConnectionState("joined"));
    await pass(2_000);
    expect(reopened.readyState).toBe("ended");
    expect(camera()?.deviceId).toBe("cam-2");
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("keeps the camera that a second try opened when the first try answers late", async () => {
    world.deadCameras.add("default");
    world.holds.add("capture");
    await pass(12_000);
    await act(async () => call().media.stoppedCamera.tryAgain());
    expect(world.pending.map(({ hold }) => hold)).toEqual(["capture", "capture"]);
    world.holds.clear();
    await act(async () => world.releaseOne(1));
    await rig.settle();
    const second = openedCameras().at(-1)!;
    expect(second.readyState).toBe("live");
    await act(async () => world.releaseAll());
    await rig.settle();
    const first = openedCameras().at(-1)!;
    expect(first).not.toBe(second);
    expect(first.readyState).toBe("ended");
    world.deadCameras.clear();
    await pass(1_000);
    expect(camera()).toBe(second);
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("does not turn off the other camera the person chose when its own refusal comes late", async () => {
    world.deadCameras.add("default");
    world.holds.add("capture");
    await pass(8_000);
    let choosing: Promise<void> = Promise.resolve();
    await act(async () => {
      choosing = call().switchDevice("video", "cam-2");
    });
    expect(world.pending.map(({ hold }) => hold)).toEqual(["capture", "capture"]);
    world.captureRefusalName = "NotAllowedError";
    world.refusals.set("getUserMedia", 1);
    await act(async () => world.releaseOne(0));
    await rig.settle();
    await act(async () => world.releaseAll());
    await act(async () => choosing);
    await pass(1_000);
    expect(call().state).toMatchObject({ isCameraOff: false, mediaError: null });
    expect(camera()?.deviceId).toBe("cam-2");
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it("is not opened a second time by a reconnect", async () => {
    world.deadCameras.add("default");
    await pass(5_500);
    const before = openedCameras().length;
    await reconnect();
    await rig.settle();
    expect(call().state.connectionState).toBe("joined");
    expect(openedCameras()).toHaveLength(before);
    expect(call().media.stoppedCamera.isStopped).toBe(true);
    world.deadCameras.clear();
    await pass(1_000);
    expect([notLive(world, call()), unwanted(world, call())]).toEqual([[], []]);
  });

  it.each(["reconnecting", "connecting", "connected", "joining"] as const)(
    "stays on when it ends while the call comes back (%s)",
    async (state) => {
      call().refs.reconnectInFlightRef.current = true;
      await act(async () => call().state.setConnectionState(state));
      await act(async () => camera()?.lose());
      expect(call().state.isCameraOff).toBe(false);
      call().refs.reconnectInFlightRef.current = false;
      await act(async () => call().state.setConnectionState("joined"));
      await pass(1_000);
      expect(notLive(world, call())).toEqual([]);
    },
  );

  it("stays on when another app has it while the call comes back", async () => {
    world.failCaptures = ["video"];
    await act(async () => {
      const coming = reconnect();
      camera()?.lose();
      await coming;
    });
    await rig.settle();
    await pass(6_000);
    expect(call().state).toMatchObject({ connectionState: "joined", isCameraOff: false, mediaError: null });
    expect(call().media.stoppedCamera.isShown).toBe(true);
    world.failCaptures = [];
    await pass(10_000);
    expect(notLive(world, call())).toEqual([]);
  });

  it("is tried once when the person comes back to the page, and not when they leave it", async () => {
    world.failCaptures = ["video"];
    await act(async () => camera()?.lose());
    await wait(100_000);
    const before = cameraRequests().length;
    const setHidden = async (isHidden: boolean) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: isHidden });
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      await rig.settle();
    };
    await act(async () => window.dispatchEvent(new Event("blur")));
    await setHidden(true);
    expect(cameraRequests()).toHaveLength(before);
    await setHidden(false);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await rig.settle();
    expect(cameraRequests()).toHaveLength(before + 1);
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

  it("is sent anew with its background when the browser mutes what the background hands over", async () => {
    rig.unmount();
    rig = await createInCallRig(world, { hidesRoom: true });
    await act(async () => call().refs.deviceIntents.dispatch({ type: "set", audio: false, video: true }));
    await act(async () => call().socket.joinRoom());
    await act(async () => call().setBackgroundReady(true));
    await pass(2_000);
    const before = world.sent.length;
    sentCameras().at(-1)!.track!.muted = true;
    world.isSentTrackStuck = true;
    await sendNothingFor(10_000);
    const sentAnew = world.sent.slice(before).filter(({ kind }) => kind === "video");
    expect(new Set(sentAnew.map(({ source }) => source))).toEqual(new Set(["effects"]));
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

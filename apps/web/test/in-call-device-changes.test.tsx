// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInCallRig, installMediaWorld, World, type FakeTrack, type InCallRig, type InCallRigOptions } from "./in-call-rig";

const HEADSET = [
  { kind: "audioinput", deviceId: "headset-mic", label: "Jabra (0b0e:0305)", groupId: "headset" },
  { kind: "audiooutput", deviceId: "headset-speaker", label: "Jabra (0b0e:0305)", groupId: "headset" },
];

let world: World;
let rig: InCallRig;

const join = async ({ isMuted = false, ...options }: InCallRigOptions & { isMuted?: boolean } = {}) => {
  rig = await createInCallRig(world, options);
  await act(async () => rig.rig().refs.deviceIntents.dispatch({ type: "set", audio: !isMuted, video: false }));
  await act(async () => { await rig.rig().socket.joinRoom(); });
  await rig.settle();
  expect(rig.rig().state.connectionState).toBe("joined");
};

const settled = async () => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  await rig.settle();
};
const devicesChange = async (change: () => void) => {
  change();
  await act(async () => world.deviceListeners.forEach((listener) => listener()));
  await settled();
};
const plugInHeadset = () =>
  devicesChange(() => {
    world.extraDevices = HEADSET;
    world.unpluggedDevices.clear();
  });
const unplugHeadset = async (listChangesLater = false) => {
  await act(async () => {
    world.extraDevices = [];
    world.unpluggedDevices.add("headset-mic");
    world.tracks.filter(({ deviceId }) => deviceId === "headset-mic").forEach((track) => track.lose());
  });
  if (listChangesLater) await settled();
  await devicesChange(() => {});
};

const microphone = () => rig.rig().refs.localStreamRef.current?.getAudioTracks()[0] as unknown as FakeTrack;
const sentMicrophone = () => {
  const { deviceId, groupId, readyState, enabled } = rig.rig().refs.audioProducerRef.current?.track as unknown as FakeTrack;
  return { deviceId, groupId, readyState, enabled };
};
const toggleMute = () => act(async () => { await rig.rig().media.toggleMute(); });
const offer = () => rig.rig().media.connectedDeviceOffer;

beforeEach(() => {
  world = new World();
  world.systemMicrophoneGroup = "laptop";
  installMediaWorld(world);
});

afterEach(() => {
  world.releaseAll();
  rig.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ADR 0109: a person who picked no microphone", () => {
  it("is heard on the headset as soon as the system moves to it, and on the laptop after it", async () => {
    await join();
    const before = microphone();
    await devicesChange(() => { world.systemMicrophoneGroup = "headset"; });
    expect(sentMicrophone()).toEqual({ deviceId: "default", groupId: "headset", readyState: "live", enabled: true });
    expect(before.readyState).toBe("ended");
    expect(offer()).toBeNull();

    await devicesChange(() => { world.systemMicrophoneGroup = "laptop"; });
    expect(sentMicrophone().groupId).toBe("laptop");
    await devicesChange(() => { world.systemMicrophoneGroup = "headset"; });
    expect(sentMicrophone().groupId).toBe("headset");
  });

  it("stays muted through the move", async () => {
    await join({ isMuted: true });
    await devicesChange(() => { world.systemMicrophoneGroup = "headset"; });
    expect(microphone().getSettings()).toMatchObject({ groupId: "headset" });
    expect(microphone().enabled).toBe(false);
  });

  it("is not heard on the new microphone after a mute pressed while it takes over", async () => {
    await join();
    world.holds.add("replaceTrack");
    await devicesChange(() => { world.systemMicrophoneGroup = "headset"; });
    const next = world.tracks.at(-1)!;
    expect(world.pending.map(({ hold }) => hold)).toEqual(["replaceTrack"]);
    await toggleMute();
    expect(next).toMatchObject({ groupId: "headset", enabled: false });
    await act(async () => world.releaseAll());
    await rig.settle();
    expect(sentMicrophone()).toMatchObject({ groupId: "headset", enabled: false });
  });

  it("is moved after a reconnect when the headset came during it", async () => {
    await join();
    rig.rig().refs.reconnectInFlightRef.current = true;
    await devicesChange(() => { world.systemMicrophoneGroup = "headset"; });
    expect(sentMicrophone().groupId).toBe("laptop");
    rig.rig().refs.reconnectInFlightRef.current = false;
    await settled();
    expect(sentMicrophone().groupId).toBe("headset");
  });
});

describe("ADR 0109: a person who picked their microphone", () => {
  it("keeps it, is offered the new headset and is moved to it with its speaker when they accept", async () => {
    await join({ picks: { audio: "mic-2" } });
    await act(async () => { await rig.rig().media.handleAudioOutputDeviceChange("laptop-speaker"); });
    await plugInHeadset();
    expect(sentMicrophone().deviceId).toBe("mic-2");
    expect(offer()?.label).toBe("Jabra");

    await act(async () => rig.rig().media.switchToConnectedDevice());
    await rig.settle();
    expect(sentMicrophone()).toMatchObject({ deviceId: "headset-mic", readyState: "live" });
    expect(rig.rig().selected).toMatchObject({ audio: "headset-mic", speaker: "headset-speaker" });
    expect(offer()).toBeNull();
  });

  it("is asked once: a closed offer stays closed and an unplugged headset takes its offer along", async () => {
    await join({ picks: { audio: "mic-2" } });
    await plugInHeadset();
    await act(async () => rig.rig().media.dismissConnectedDevice());
    await devicesChange(() => {});
    expect(offer()).toBeNull();

    await unplugHeadset();
    await plugInHeadset();
    expect(offer()).not.toBeNull();
    await unplugHeadset();
    expect(offer()).toBeNull();
  });

  it.each([
    ["with the end of its sound", false],
    ["after the end of its sound", true],
  ])("is heard on the system's microphone while theirs is unplugged, and on theirs when it is back (the list changes %s)", async (_, listChangesLater) => {
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await unplugHeadset(listChangesLater);
    expect(sentMicrophone()).toMatchObject({ deviceId: "default", readyState: "live" });
    await plugInHeadset();
    expect(sentMicrophone()).toMatchObject({ deviceId: "headset-mic", readyState: "live" });
    expect(rig.rig().selected.audio).toBe("headset-mic");

    await unplugHeadset();
    await act(async () => { await rig.rig().media.handleAudioInputDeviceChange("mic-2"); });
    await plugInHeadset();
    expect(sentMicrophone().deviceId).toBe("mic-2");
  });
});

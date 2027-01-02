// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInCallRig, FakeStream, installMediaWorld, World, type FakeTrack, type InCallRig, type InCallRigOptions } from "./in-call-rig";

const HEADSET = [
  { kind: "audioinput", deviceId: "headset-mic", label: "Jabra (0b0e:0305)", groupId: "headset" },
  { kind: "audiooutput", deviceId: "headset-speaker", label: "Jabra (0b0e:0305)", groupId: "headset" },
];

const DOCK = [
  { kind: "audioinput", deviceId: "webcam-mic", label: "Dock Webcam", groupId: "webcam" },
  { kind: "audiooutput", deviceId: "monitor-speaker", label: "Monitor", groupId: "monitor" },
];

let world: World;
let rig: InCallRig;

type JoinOptions = InCallRigOptions & { isMuted?: boolean; fromCard?: FakeTrack | null };

const pressJoin = async ({ isMuted = false, fromCard, ...options }: JoinOptions = {}) => {
  rig = await createInCallRig(world, options);
  await act(async () => {
    const { refs, media } = rig.rig();
    if (fromCard !== undefined) {
      media.adoptLocalStream(new FakeStream(fromCard ? [fromCard] : []) as unknown as MediaStream);
      refs.skipMutedMicWarmupRef.current = true;
    }
    refs.deviceIntents.dispatch({ type: "set", audio: !isMuted, video: false });
  });
  await act(async () => { await rig.rig().socket.joinRoom(); });
  await rig.settle();
};
const join = async (options: JoinOptions = {}) => {
  await pressJoin(options);
  expect(rig.rig().state.connectionState).toBe("joined");
};
const waitOutside = async (options: JoinOptions = {}) => {
  world.joinAnswer = { status: "waiting" };
  await pressJoin(options);
  expect(rig.rig().state.connectionState).toBe("waiting");
};
const getLetIn = async () => {
  world.joinAnswer = null;
  await act(async () => rig.dispatch("joinApproved"));
  await vi.waitFor(async () => {
    await rig.settle();
    expect(rig.rig().state.connectionState).toBe("joined");
  });
  await settled();
};

const settled = async () => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  await rig.settle();
};
const devicesChange = async (change: () => void | Promise<void>) => {
  await act(async () => change());
  await act(async () => world.deviceListeners.forEach((listener) => listener()));
  await settled();
};
const plugInHeadset = () =>
  devicesChange(() => {
    world.extraDevices = HEADSET;
    world.unpluggedDevices.clear();
  });
const headsetLeavesTheList = () => {
  world.extraDevices = [];
  world.unpluggedDevices.add("headset-mic");
};
const headsetGoesQuiet = () =>
  act(async () => world.tracks.filter(({ deviceId }) => deviceId === "headset-mic").forEach((track) => track.lose()));
const UNPLUGS = {
  "its sound and the list at once": async () => {
    headsetLeavesTheList();
    await headsetGoesQuiet();
    await devicesChange(() => {});
  },
  "its sound first": async () => {
    headsetLeavesTheList();
    await headsetGoesQuiet();
    await settled();
    await devicesChange(() => {});
  },
  "the list first": async () => {
    await devicesChange(headsetLeavesTheList);
    await headsetGoesQuiet();
    await settled();
  },
};
const unplugHeadset = UNPLUGS["its sound and the list at once"];

const microphone = () => rig.rig().refs.localStreamRef.current?.getAudioTracks()[0] as unknown as FakeTrack;
const sentMicrophone = () => {
  const { deviceId, groupId, readyState, enabled } = rig.rig().refs.audioProducerRef.current?.track as unknown as FakeTrack;
  return { deviceId, groupId, readyState, enabled };
};
const toggleMute = () => act(async () => { await rig.rig().media.toggleMute(); });
const microphonesOpened = () => vi.mocked(navigator.mediaDevices.getUserMedia).mock.calls.length;
const useFirefox = () =>
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; rv:140.0) Gecko/20100101 Firefox/140.0");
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
  vi.restoreAllMocks();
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

  it("is heard on the headset that came while they waited to be let in", async () => {
    await waitOutside();
    world.systemMicrophoneGroup = "headset";
    await getLetIn();
    expect(sentMicrophone()).toMatchObject({ groupId: "headset", readyState: "live" });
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

  it("is offered the headset that came while they waited to be let in", async () => {
    await waitOutside({ picks: { audio: "mic-2" } });
    world.extraDevices = HEADSET;
    await getLetIn();
    expect(offer()?.label).toBe("Jabra");
  });

  it("is not offered the headset they picked before the call looked at the new devices", async () => {
    await join({ picks: { audio: "mic-2" } });
    await devicesChange(async () => {
      world.extraDevices = HEADSET;
      await rig.rig().media.handleAudioInputDeviceChange("headset-mic");
    });
    expect(sentMicrophone().deviceId).toBe("headset-mic");
    expect(offer()).toBeNull();
  });

  it("keeps their speaker when a dock brings a microphone and the speaker of another device", async () => {
    await join({ picks: { audio: "mic-2" } });
    await act(async () => { await rig.rig().media.handleAudioOutputDeviceChange("laptop-speaker"); });
    await devicesChange(() => { world.extraDevices = DOCK; });
    expect(offer()?.label).toBe("Dock Webcam");
    await act(async () => rig.rig().media.switchToConnectedDevice());
    await rig.settle();
    expect(rig.rig().selected).toMatchObject({ audio: "webcam-mic", speaker: "laptop-speaker" });
  });

  const unplugs = Object.keys(UNPLUGS) as (keyof typeof UNPLUGS)[];

  it.each(unplugs)("is heard on the system's microphone while theirs is unplugged, and on theirs when it is back (%s)", async (order) => {
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await UNPLUGS[order]();
    expect(sentMicrophone()).toMatchObject({ deviceId: "default", readyState: "live" });
    await plugInHeadset();
    expect(sentMicrophone()).toMatchObject({ deviceId: "headset-mic", readyState: "live" });
    expect(rig.rig().selected.audio).toBe("headset-mic");

    await unplugHeadset();
    await act(async () => { await rig.rig().media.handleAudioInputDeviceChange("mic-2"); });
    await plugInHeadset();
    expect(sentMicrophone().deviceId).toBe("mic-2");
  });

  it("gets their headset back at the next change when it did not open at first", async () => {
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await unplugHeadset();
    world.refusals.set("getUserMedia", 1);
    await plugInHeadset();
    expect(sentMicrophone()).toMatchObject({ deviceId: "default", readyState: "live" });
    expect(rig.rig().selected.audio).toBe("default");
    await devicesChange(() => {});
    expect(sentMicrophone()).toMatchObject({ deviceId: "headset-mic", readyState: "live" });
    expect(rig.rig().selected.audio).toBe("headset-mic");
  });

  it.each(unplugs)("follows the system while theirs is unplugged in a browser that lists no default (%s)", async (order) => {
    world.systemMicrophoneId = "laptop-mic";
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await UNPLUGS[order]();
    expect(sentMicrophone()).toMatchObject({ deviceId: "laptop-mic", readyState: "live" });
    expect(rig.rig().selected.audio).toBeUndefined();
    await devicesChange(() => { world.systemMicrophoneId = "earbuds-mic"; });
    expect(sentMicrophone()).toMatchObject({ deviceId: "earbuds-mic", readyState: "live" });
  });
});

describe("ADR 0109: a muted person whose microphone is unplugged", () => {
  it.each([
    ["came from the join card", async () => join({ fromCard: world.track("audio", "device", "headset-mic") })],
    ["was opened by their first unmute", async () => {
      await join({ isMuted: true, fromCard: null, picks: { audio: "headset-mic" } });
      await toggleMute();
    }],
  ])("still has an open microphone to be warned about when it %s", async (_, enter) => {
    world.extraDevices = HEADSET;
    await enter();
    expect(microphone().deviceId).toBe("headset-mic");
    await toggleMute();
    await unplugHeadset();
    expect(microphone()).toMatchObject({ deviceId: "default", readyState: "live", enabled: false });
  });

  it("gets none opened when they turned it off on the join card, also after a call that had one", async () => {
    await join({ fromCard: world.track("audio", "device") });
    await act(async () => rig.rig().socket.cleanup());
    await act(async () => rig.rig().media.adoptLocalStream(null));
    rig.rig().refs.skipMutedMicWarmupRef.current = true;
    await act(async () => rig.rig().refs.deviceIntents.dispatch({ type: "set", audio: false, video: false }));
    await act(async () => { await rig.rig().socket.joinRoom(); });
    await rig.settle();
    await rig.tick(1500);
    expect(rig.rig().state.connectionState).toBe("joined");
    expect(microphonesOpened()).toBe(0);
  });
});

describe("ADR 0109: Firefox, which may ask again for every microphone", () => {
  it("offers a picked headset that is back instead of opening it", async () => {
    useFirefox();
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await unplugHeadset();
    const opened = microphonesOpened();
    await plugInHeadset();
    expect(microphonesOpened()).toBe(opened);
    expect(offer()?.label).toBe("Jabra");
    await act(async () => rig.rig().media.switchToConnectedDevice());
    await rig.settle();
    expect(sentMicrophone()).toMatchObject({ deviceId: "headset-mic", readyState: "live" });
  });

  it.each(Object.keys(UNPLUGS) as (keyof typeof UNPLUGS)[])("opens no other microphone for a muted person until they unmute (%s)", async (order) => {
    useFirefox();
    world.extraDevices = HEADSET;
    await join({ picks: { audio: "headset-mic" } });
    await toggleMute();
    const opened = microphonesOpened();
    await UNPLUGS[order]();
    expect(microphonesOpened()).toBe(opened);
    await toggleMute();
    await rig.settle();
    expect(sentMicrophone()).toMatchObject({ deviceId: "default", readyState: "live", enabled: true });
  });
});

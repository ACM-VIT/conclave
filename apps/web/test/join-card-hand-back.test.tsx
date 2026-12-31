// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishIntent } from "../src/app/lib/device-intent";
import { captureUserMedia, onCapturesReturned } from "../src/app/lib/media-captures";
import {
  createInCallRig,
  FakeStream,
  installMediaWorld,
  unwanted,
  World,
  type FakeTrack,
  type InCallRig,
} from "./in-call-rig";

let world: World;
let rig: InCallRig;
let card: FakeTrack[];
let leaveCard: () => void;
let getUserMedia: ReturnType<typeof installMediaWorld>["getUserMedia"];

beforeEach(async () => {
  world = new World();
  getUserMedia = installMediaWorld(world).getUserMedia;
  card = [];
  leaveCard = onCapturesReturned((tracks) => {
    card = tracks as unknown as FakeTrack[];
  });
});

afterEach(() => {
  leaveCard();
  world.releaseAll();
  rig.earlyConnections.drop();
  rig.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const openDevicesOnCard = async () => {
  const stream = await captureUserMedia({ audio: true, video: true });
  card = stream.getTracks() as unknown as FakeTrack[];
};
const idsOnCard = () => card.map(({ id }) => id);
const liveDevices = () =>
  world.tracks.filter((track) => track.readyState === "live").map(({ id }) => id);

const pressJoin = async () => {
  const stream = new FakeStream(card) as unknown as MediaStream;
  const { refs, state } = rig.rig();
  await act(async () => {
    refs.localStreamRef.current = stream;
    refs.deviceIntents.dispatch({
      type: "set",
      audio: card.some(({ kind }) => kind === "audio"),
      video: card.some(({ kind }) => kind === "video"),
    });
    refs.skipMutedMicWarmupRef.current = true;
    state.setLocalStream(stream);
  });
  card = [];
  await act(async () => {
    await rig.rig().socket.joinRoom();
  });
  await rig.settle();
};
const reaches = (state: string) =>
  vi.waitFor(async () => {
    await rig.settle();
    expect(rig.rig().state.connectionState).toBe(state);
  });

const waitToBeLetIn = async () => {
  world.joinAnswer = { status: "waiting" };
  await pressJoin();
  await reaches("waiting");
};

describe("the camera and microphone the card opened", () => {
  it("are the ones the call sends, with one open for the whole way in", async () => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    const opened = idsOnCard();
    await pressJoin();
    await reaches("joined");

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(liveDevices().sort()).toEqual(opened.sort());
    expect(world.producers.filter(({ closed }) => !closed).map(({ track }) => track?.id).sort()).toEqual(
      opened.sort(),
    );
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("come back to the card live when the host says no, and go into the next try unopened", async () => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    const opened = idsOnCard();
    await waitToBeLetIn();
    expect(liveDevices()).toEqual(opened);

    await act(async () => rig.dispatch("joinRejected", { roomId: "test-room", hostName: "Mira" }));
    await rig.settle();
    expect(rig.rig().state.connectionState).toBe("disconnected");
    expect(idsOnCard()).toEqual(opened);
    expect(liveDevices()).toEqual(opened);
    expect(rig.rig().state.localStream).toBeNull();
    expect(publishIntent(rig.rig().refs.deviceIntents.get())).toEqual({
      isMicOn: false,
      isCameraOn: false,
    });

    world.joinAnswer = null;
    await pressJoin();
    await reaches("joined");
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(liveDevices().sort()).toEqual(opened.sort());
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("come back after Cancel", async () => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    const opened = idsOnCard();
    await waitToBeLetIn();

    await act(async () => rig.rig().socket.abandonEntry());

    expect(idsOnCard()).toEqual(opened);
    expect(liveDevices()).toEqual(opened);
    expect(rig.rig().state.connectionState).toBe("disconnected");
    expect(rig.socket.connected).toBe(false);
  });

  it.each(["No room found.", "Guests are not allowed in this meeting."])(
    "come back when the join is refused with %j",
    async (refusal) => {
      rig = await createInCallRig(world);
      await openDevicesOnCard();
      const opened = idsOnCard();
      world.joinRefusal = refusal;
      await pressJoin();
      await reaches("error");

      expect(rig.rig().state.meetError?.message).toBe(refusal);
      expect(idsOnCard()).toEqual(opened);
      expect(liveDevices()).toEqual(opened);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    },
  );

  it("comes back as the microphone itself, not its noise-cancelled copy", async () => {
    rig = await createInCallRig(world, { noiseCancellation: true });
    await openDevicesOnCard();
    const opened = idsOnCard();
    await waitToBeLetIn();
    await act(async () => rig.rig().socket.abandonEntry());

    expect(idsOnCard()).toEqual(opened);
    expect(liveDevices()).toEqual(opened);
    expect(world.contexts.every(({ state }) => state === "closed")).toBe(true);
  });

  it.each([
    ["Cancel", () => rig.rig().socket.abandonEntry()],
    ["a no from the host", () => rig.dispatch("joinRejected", { roomId: "test-room", hostName: null })],
  ])("comes back live after a camera switch while waiting, then %s", async (_name, stop) => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    const [, firstCamera] = idsOnCard();
    await waitToBeLetIn();
    await act(async () => {
      await rig.rig().switchDevice("video", "cam-2");
    });
    await rig.settle();
    await act(async () => stop());
    await rig.settle();

    expect(card.map(({ kind }) => kind).sort()).toEqual(["audio", "video"]);
    expect(idsOnCard()).not.toContain(firstCamera);
    expect(liveDevices().sort()).toEqual(idsOnCard().sort());
  });

  it.each([
    ["Cancel", () => rig.rig().socket.abandonEntry()],
    ["a no from the host", () => rig.dispatch("joinRejected", { roomId: "test-room", hostName: null })],
  ])("comes back live when the camera was still waiting for its effect at %s", async (_name, stop) => {
    rig = await createInCallRig(world);
    const stream = await captureUserMedia({ audio: true });
    card = stream.getTracks() as unknown as FakeTrack[];
    await waitToBeLetIn();
    await act(async () => rig.rig().setVideoEffects(1));
    const { refs, media } = rig.rig();
    let toggled: Promise<unknown> | undefined;
    await act(async () => {
      toggled = Promise.resolve(media.toggleCamera());
      while (!refs.localStreamRef.current?.getVideoTracks().length) await Promise.resolve();
      stop();
    });
    await act(async () => {
      await toggled;
    });
    await rig.settle();

    expect(card.map(({ kind }) => kind).sort()).toEqual(["audio", "video"]);
    expect(liveDevices().sort()).toEqual(idsOnCard().sort());
  });

  it("stays in the next try when the last one was still waiting for its effect", async () => {
    rig = await createInCallRig(world);
    const stream = await captureUserMedia({ audio: true });
    card = stream.getTracks() as unknown as FakeTrack[];
    await waitToBeLetIn();
    await act(async () => rig.rig().setVideoEffects(1));
    const { refs, media, state } = rig.rig();
    let toggled: Promise<unknown> | undefined;
    let taken: string[] = [];
    await act(async () => {
      toggled = Promise.resolve(media.toggleCamera());
      while (!refs.localStreamRef.current?.getVideoTracks().length) await Promise.resolve();
      rig.rig().socket.abandonEntry();
      taken = idsOnCard();
      const next = new FakeStream(card) as unknown as MediaStream;
      refs.localStreamRef.current = next;
      state.setLocalStream(next);
    });
    await act(async () => {
      await toggled;
    });
    await rig.settle();

    expect(taken).toHaveLength(2);
    expect(refs.localStreamRef.current?.getTracks().map(({ id }) => id)).toEqual(taken);
    expect(liveDevices()).toEqual(expect.arrayContaining(taken));
  });

  it("does not come back on when it was turned off while waiting", async () => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    await waitToBeLetIn();
    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    await rig.settle();
    await act(async () => rig.dispatch("joinRejected", { roomId: "test-room", hostName: null }));
    await rig.settle();

    expect(card.map(({ kind }) => kind)).toEqual(["audio"]);
    expect(liveDevices()).toEqual(idsOnCard());
  });

  it("are all let go when the host removes the person or ends the meeting", async () => {
    rig = await createInCallRig(world);
    await openDevicesOnCard();
    await waitToBeLetIn();
    await act(async () => rig.dispatch("roomEnded", { roomId: "test-room", endedBy: "host#session" }));
    await rig.settle();

    expect(liveDevices()).toEqual([]);
  });
});

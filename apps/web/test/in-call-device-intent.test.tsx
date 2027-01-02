// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { releaseAllCaptures } from "../src/app/lib/media-captures";
import { CAMERA_QUALITY_PRESETS } from "../src/app/lib/media-quality-settings";
import {
  createInCallRig,
  installMediaWorld,
  cameraOffButLive,
  leftAfterEnd,
  notLive,
  unwanted,
  World,
  type FakeTrack,
  type Hold,
  type InCallRig,
  type InCallRigOptions,
} from "./in-call-rig";

let world: World;
let current: InCallRig | null = null;

beforeEach(() => {
  world = new World();
  installMediaWorld(world);
});

afterEach(() => {
  world.releaseAll();
  current?.unmount();
  current = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const setIntents = async (rig: InCallRig, mic: boolean, camera: boolean) => {
  await act(async () => {
    rig.rig().refs.deviceIntents.dispatch({ type: "set", audio: mic, video: camera });
  });
};

type JoinOptions = { mic?: boolean; camera?: boolean; skipMutedMicWarmup?: boolean } & InCallRigOptions;

const join = async ({ mic = true, camera = true, skipMutedMicWarmup = false, ...options }: JoinOptions = {}) => {
  current = await createInCallRig(world, options);
  current.rig().refs.skipMutedMicWarmupRef.current = skipMutedMicWarmup;
  await setIntents(current, mic, camera);
  await act(async () => {
    await current!.rig().socket.joinRoom();
  });
  await current.settle();
  expect(current.rig().state.connectionState).toBe("joined");
  return current;
};

const cameraSources = () => world.sent.filter(({ kind }) => kind === "video").map(({ source }) => source);

const pendingOf = (hold: Hold) => world.pending.filter((entry) => entry.hold === hold).length;

const until = async (label: string, condition: () => boolean) => {
  await vi.waitFor(
    () => {
      if (!condition()) throw new Error(`still waiting for ${label}`);
    },
    { timeout: 3000, interval: 5 },
  );
};

const releaseAll = async (rig: InCallRig, ...running: Array<Promise<unknown>>) => {
  await act(async () => {
    world.releaseAll();
    await Promise.allSettled(running);
  });
  await rig.settle();
};

const endCall = async (rig: InCallRig) => {
  await act(async () => {
    rig.rig().socket.cleanup();
  });
};

const openProducers = () =>
  world.producers.filter((producer) => !producer.closed).map((producer) => [producer.kind, producer.paused]);

const asked = (event: string) => world.socketEvents.filter((sent) => sent.event === event);

const liveCameraTrack = (rig: InCallRig) =>
  rig.rig().refs.localStreamRef.current?.getVideoTracks()[0] as unknown as FakeTrack;

const liveMicrophoneSource = () =>
  world.tracks.find((track) => track.kind === "audio" && track.source === "device" && track.readyState === "live");

const WATCHDOG_MS = 1500;
const LIVENESS_TICKS = 3;
const LIVENESS_WAIT_MS = 2000;
const EFFECTS_TRACK_WAIT_MS = 1000;

const sendingWithin = async (rig: InCallRig, ticks = LIVENESS_TICKS) => {
  for (let tick = 0; tick < ticks && notLive(world, rig.rig()).length > 0; tick += 1) {
    await rig.tick(WATCHDOG_MS);
  }
  return notLive(world, rig.rig());
};

const opened = (kind: "audio" | "video") =>
  world.tracks.filter((track) => track.kind === kind && track.source === "device").length;

const lastOpened = (kind: "audio" | "video") =>
  world.tracks.filter((track) => track.kind === kind && track.source === "device").at(-1)!;

const loseDevices = () =>
  world.tracks.filter((track) => track.source === "device" && track.readyState === "live").forEach((track) => track.lose());

const reconnectAfterDrop = (rig: InCallRig, devicesLost = true) => {
  rig.socket.connected = false;
  const reconnecting = Promise.resolve(
    (rig.rig().refs.handleReconnectRef.current as (options?: { immediate?: boolean }) => void | Promise<void>)({
      immediate: true,
    }),
  );
  if (devicesLost) loseDevices();
  return reconnecting;
};

const CAMERA_JOBS: Array<[string, (rig: InCallRig) => Promise<unknown>]> = [
  ["a video quality change", async (rig) => rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {})],
  ["a camera topology replacement", async (rig) =>
    rig.rig().media.replaceWebcamProducerTopology({
      target: "single-receiver", expectedProducerId: "gone", quality: "standard", networkProfile: "good",
      transition: { fromProducerId: "gone", nonce: "handover" },
    }).catch(() => {})],
];

type Handover = { rig: InCallRig; requesting: Promise<unknown> };

const reconnectWhile = async (hold: Hold, joined: Parameters<typeof join>[0] = {}): Promise<Handover> => {
  const rig = await join(joined);
  world.holds.add(hold);
  let requesting: Promise<unknown> = Promise.resolve();
  await act(async () => { requesting = reconnectAfterDrop(rig); });
  await until(`the held ${hold}`, () => pendingOf(hold) >= 1);
  return { rig, requesting };
};

const CAMERA_REQUESTERS: Array<[string, () => Promise<Handover>]> = [
  ["the first join", async () => {
    current = await createInCallRig(world, { noiseCancellation: true });
    const rig = current;
    await setIntents(rig, true, true);
    world.holds.add("noiseSetup");
    let requesting: Promise<unknown> = Promise.resolve();
    await act(async () => { requesting = rig.rig().socket.joinRoom(); });
    return { rig, requesting };
  }],
  ["a reconnect", () => reconnectWhile("noiseSetup", { noiseCancellation: true })],
];

const HANDOVER_ROWS = CAMERA_REQUESTERS.flatMap(([requester, request]) =>
  CAMERA_JOBS.map(([job, cameraJob]) => [requester, job, request, cameraJob] as const),
);

describe("in-call rig", () => {
  it("joins with the microphone and camera on, publishes both, and leaves nothing behind", async () => {
    const rig = await join();
    expect(openProducers().sort()).toEqual([
      ["audio", false],
      ["video", false],
    ]);
    expect(unwanted(world, rig.rig())).toEqual([]);
    await endCall(rig);
    await rig.settle();
    expect(leftAfterEnd(world)).toEqual([]);
  });
});

describe("a join whose answer carries its transports", () => {
  it("asks the server for nothing more before it publishes both devices", async () => {
    const rig = await join();
    expect(["updateMediaCapabilities", "createProducerTransport", "createConsumerTransport"].flatMap(asked)).toEqual([]);
    expect(asked("joinRoom")[0].payload).toMatchObject({
      transports: { producer: true, consumer: true },
      mediaCapabilities: { webcam: { negotiationVersion: 3 } },
    });
    expect(asked("produce").map(({ payload }) => payload.producerId)).toEqual(
      world.producers.map((producer) => producer.id),
    );
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("sends the connect and both publishes without waiting for an answer to any of them", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, true);
    world.holds.add("connectAck").add("produceAck");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = current!.rig().socket.joinRoom();
    });
    await until("the connect and both publishes", () => pendingOf("produceAck") === 2);
    expect(pendingOf("connectAck")).toBe(1);
    await releaseAll(current, joining);
    expect(openProducers()).toHaveLength(2);
    expect(unwanted(world, current.rig())).toEqual([]);
  });

  it("publishes again under a new id when the server refuses the first publish", async () => {
    world.refusals.set("produce", 2);
    const rig = await join();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
    expect(openProducers()).toHaveLength(2);
  });

  it("goes through the usual recovery when the server cannot connect the transport", async () => {
    world.refusals.set("connectProducerTransport", 1);
    const rig = await join();
    await until("a new send transport", () => asked("connectProducerTransport").length > 1);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each([
    ["the join route did not know the router", undefined],
    ["the room's router can do something else", { codecs: [], headerExtensions: [] }],
  ])("tells the server its abilities after the join when %s", async (_label, capabilities) => {
    world.routeRtpCapabilities = capabilities;
    const rig = await join();
    expect(asked("updateMediaCapabilities")).toHaveLength(1);
    expect(openProducers()).toHaveLength(2);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("asks for its transports one by one when the answer has none", async () => {
    world.sendsTransportsWithJoin = false;
    const rig = await join();
    expect(asked("createProducerTransport")).toHaveLength(1);
    expect(asked("createConsumerTransport")).toHaveLength(1);
    expect(openProducers()).toHaveLength(2);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("a call that shows before its media is ready", () => {
  const enter = async (hold: Hold, { camera = true, mic = true, lobbyMic = false, ...options } = {}) => {
    current = await createInCallRig(world, options);
    const rig = current;
    await setIntents(rig, mic, camera);
    if (lobbyMic) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      rig.rig().refs.localStreamRef.current = stream;
      await act(async () => rig.rig().state.setLocalStream(stream));
    }
    world.holds.add(hold);
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = rig.rig().socket.joinRoom();
    });
    await until(`the held ${hold}`, () => pendingOf(hold) >= 1);
    await until("the call", () => rig.rig().state.connectionState === "joined");
    await act(async () => joining);
    return rig;
  };
  const press = (rig: InCallRig) =>
    act(async () => {
      await rig.rig().media.toggleMute();
    });

  it("is entered at the server's answer and sends both devices once they are published", async () => {
    world.sendsTransportsWithJoin = false;
    const rig = await enter("producerTransport");
    expect(rig.rig().state.isPublishingJoinMedia).toBe(true);
    expect(openProducers()).toEqual([]);
    await rig.tick(WATCHDOG_MS);
    expect(asked("createProducerTransport")).toHaveLength(1);

    await releaseAll(rig);
    expect(rig.rig().state.isPublishingJoinMedia).toBe(false);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(asked("produce")).toHaveLength(2);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("keeps a screen share that started before its media was ready", async () => {
    world.sendsTransportsWithJoin = false;
    const rig = await enter("consumerTransport");
    await act(async () => rig.rig().media.toggleScreenShare());
    const shares = () => world.producers.filter((producer) => producer.appData.type === "screen");
    expect(shares()).toHaveLength(1);

    await releaseAll(rig);
    expect(rig.rig().state.isPublishingJoinMedia).toBe(false);
    expect(shares()).toHaveLength(1);
    expect(shares()[0].closed).toBe(false);
    expect(rig.rig().state.isScreenSharing).toBe(true);
  });

  it.each([
    ["cannot share", undefined, "This browser can’t share your screen"],
    [
      "fails to share",
      async () => Promise.reject(new DOMException("Invalid capture source", "AbortError")),
      "Couldn’t share your screen. Try again.",
    ],
  ])("says so in plain words when the browser %s", async (_case, getDisplayMedia, words) => {
    const rig = await enter("sendPath");
    await releaseAll(rig);
    Object.assign(navigator.mediaDevices, { getDisplayMedia });
    await act(async () => rig.rig().media.toggleScreenShare());
    expect(rig.rig().state.meetError).toMatchObject({ code: "UNKNOWN", message: words });
  });

  it("says the microphone sends only while the path to the server is open", async () => {
    const rig = await enter("sendPath");
    await until("both publishes", () => openProducers().length === 2);
    const isOpen = () => rig.rig().socket.isSendPathOpen;
    expect(isOpen()).toBe(false);
    await releaseAll(rig);
    expect(isOpen()).toBe(true);

    const transport = rig.rig().refs.producerTransportRef.current as unknown as {
      changeState: (state: string) => void;
    };
    await act(async () => transport.changeState("disconnected"));
    expect(isOpen()).toBe(false);
    await act(async () => transport.changeState("connected"));
    expect(isOpen()).toBe(true);
  });

  it("stops capturing the screen when the host turned sharing off while the way to send was being replaced", async () => {
    const rig = await enter("sendPath");
    await releaseAll(rig);
    await act(async () => rig.rig().media.toggleScreenShare());
    const screen = world.tracks.find((track) => track.source === "screen")!;
    expect(screen.readyState).toBe("live");

    world.isSharingTurnedOff = true;
    await act(async () => {
      rig.rig().refs.producerTransportRef.current?.close();
      world.producers.forEach((producer) => producer.closeTransport());
      rig.rig().refs.producerMapRef.current.set("host-share", { userId: "host#session", kind: "video", type: "screen" });
      rig.rig().state.setActiveScreenShareId("host-share");
    });
    await act(async () => void rig.rig().socket.ensureProducerTransport());
    await rig.settle();

    expect(screen.readyState).toBe("ended");
    expect(rig.rig().state.isScreenSharing).toBe(false);
    expect(rig.rig().state.meetError?.message).toBe("Screen sharing disabled by host");
    expect(rig.rig().state.activeScreenShareId).toBe("host-share");
  });

  it("waits for the device when a muted person turns something on before it is ready", async () => {
    world.routeRtpCapabilities = undefined;
    world.holds.add("capture");
    const rig = await enter("deviceLoad", { mic: false, camera: false });
    let ready: boolean | null = null;
    await act(async () => {
      void rig.rig().socket.ensureProducerTransport().then((isReady: boolean) => (ready = isReady));
    });
    await rig.settle();
    expect(ready).toBeNull();
    await releaseAll(rig);
    await until("the way to send", () => ready !== null);
    expect(ready).toBe(true);
    expect(rig.rig().refs.producerTransportRef.current).not.toBeNull();
  });

  it("opens one way to send when something else needs it during the join", async () => {
    world.sendsTransportsWithJoin = false;
    const rig = await enter("producerTransport");
    let sharing: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      sharing = rig.rig().socket.ensureProducerTransport();
    });
    await releaseAll(rig);
    expect(await sharing).toBe(true);
    expect(asked("createProducerTransport")).toHaveLength(1);
    expect(openProducers()).toHaveLength(2);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each([
    ["before the devices are published", "producerTransport", false],
    ["while the microphone is being prepared", "noiseSetup", true],
    ["while the server has not confirmed the microphone", "produceAck", false],
  ] as const)("keeps the microphone silent when mute is pressed %s", async (_when, hold, noiseCancellation) => {
    world.sendsTransportsWithJoin = hold !== "producerTransport";
    const rig = await enter(hold, { camera: false, noiseCancellation, lobbyMic: noiseCancellation });
    await press(rig);
    expect(rig.rig().state.isMuted).toBe(true);
    const wentLive: string[] = [];
    const watch = () =>
      world.tracks
        .filter((track) => track.kind === "audio" && track.readyState === "live" && track.enabled)
        .forEach((track) => wentLive.push(track.id));
    watch();
    const publishing = world.producers.length;
    world.onProduce = watch;
    await releaseAll(rig);
    await rig.tick(WATCHDOG_MS);
    watch();

    expect(publishing).toBeLessThanOrEqual(1);
    expect(wentLive).toEqual([]);
    expect(rig.rig().state.isMuted).toBe(true);
    expect(openProducers()).toEqual([["audio", true]]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("sends when the microphone is turned on before the muted one is published", async () => {
    world.sendsTransportsWithJoin = false;
    const rig = await enter("producerTransport", { mic: false });
    await press(rig);
    await releaseAll(rig);
    expect(rig.rig().state.isMuted).toBe(false);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("does not wait for a microphone that is off", async () => {
    const rig = await enter("capture", { camera: false, mic: false });
    expect(asked("joinRoom")).toHaveLength(1);
    await releaseAll(rig);
    await rig.tick(WATCHDOG_MS);
    expect(openProducers()).toEqual([["audio", true]]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("rejoins when its media cannot be set up", async () => {
    world.sendsTransportsWithJoin = false;
    world.refusals.set("createConsumerTransport", 1);
    current = await createInCallRig(world);
    const rig = current;
    await setIntents(rig, true, true);
    await act(async () => rig.rig().socket.joinRoom());
    await until("the rejoin", () => asked("joinRoom").length === 2);
    await until("the call again", () => rig.rig().state.connectionState === "joined");
    await rig.settle();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(rig.rig().state.isPublishingJoinMedia).toBe(false);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("leaves nothing behind when the person leaves first", async () => {
    const rig = await enter("produceAck");
    await endCall(rig);
    await releaseAll(rig);
    expect(rig.rig().state.connectionState).toBe("disconnected");
    expect(rig.rig().state.isPublishingJoinMedia).toBe(false);
    expect(leftAfterEnd(world)).toEqual([]);
  });
});

describe("a chosen device ends up sending", () => {
  it.each([false, true])(
    "a microphone lost mid-call is reopened once and sends again (noise cancellation %s)",
    async (noiseCancellation) => {
      const rig = await join({ camera: false, noiseCancellation });
      expect(notLive(world, rig.rig())).toEqual([]);
      await act(async () => liveMicrophoneSource()?.lose());
      await rig.settle();

      expect(await sendingWithin(rig)).toEqual([]);
      expect(rig.rig().state.isMuted).toBe(false);
      expect(opened("audio")).toBe(2);
      expect(unwanted(world, rig.rig())).toEqual([]);
    },
  );

  it("muting while a microphone recovery is publishing leaves one paused producer and no live microphone", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    await act(async () => {
      await rig.rig().media.toggleMute();
    });
    await releaseAll(rig);

    expect(rig.rig().state.isMuted).toBe(true);
    expect(world.producers.filter((producer) => !producer.closed && producer.kind === "audio").map((producer) => producer.paused)).toEqual([true]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("muting while a microphone recovery publishes ends muted on both sides when the SFU refuses the mute", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    world.refusals.set("toggleMute", 1);
    await act(async () => {
      await rig.rig().media.toggleMute();
    });
    await releaseAll(rig);

    const [producer] = world.producers.filter((candidate) => !candidate.closed && candidate.kind === "audio");
    expect([producer?.paused, world.sfu.get(producer?.id ?? "")?.paused]).toEqual([true, true]);
    expect(rig.rig().state.isMuted).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("unmuting while a muted microphone recovery is publishing sends the microphone", async () => {
    const rig = await join({ camera: false });
    await act(async () => {
      await rig.rig().media.toggleMute();
    });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await rig.tick(WATCHDOG_MS);
    await until("the recovery publish", () => pendingOf("produce") === 1);

    let unmuting: Promise<unknown> = Promise.resolve();
    await act(async () => {
      unmuting = rig.rig().media.toggleMute();
    });
    await releaseAll(rig, unmuting);

    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a microphone lost again while its recovery publishes sends again without waiting for the watchdog", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    await act(async () => liveMicrophoneSource()?.lose());
    await releaseAll(rig);

    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("finishing a microphone recovery never starts camera recovery while a camera topology replacement publishes", async () => {
    const rig = await join();
    const camera = world.producers.find((producer) => !producer.closed && producer.kind === "video")!;
    world.holds.add("produce");
    let replacing: Promise<unknown> = Promise.resolve();
    await act(async () => {
      replacing = rig.rig().media.replaceWebcamProducerTopology({
        target: "single-receiver",
        expectedProducerId: camera.id,
        quality: "standard",
        networkProfile: "good",
        transition: { fromProducerId: camera.id, nonce: "rig" },
      });
    });
    await until("the topology publish", () => pendingOf("produce") === 1);
    await act(async () => liveCameraTrack(rig).lose());
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the microphone recovery publish", () => pendingOf("produce") === 2);
    await act(async () => liveMicrophoneSource()?.lose());
    const camerasOpened = opened("video");

    await act(async () => world.releaseOne(1));
    await rig.settle();
    expect(opened("video")).toBe(camerasOpened);

    await releaseAll(rig, replacing);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a microphone request queued while reconnecting is kept for a recovery that is still publishing", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the microphone recovery publish", () => pendingOf("produce") === 1);

    rig.rig().refs.reconnectInFlightRef.current = true;
    await act(async () => liveMicrophoneSource()?.lose());
    rig.rig().refs.reconnectInFlightRef.current = false;
    await rig.tick(250);
    await releaseAll(rig);

    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each([false, true])(
    "a camera request queued while reconnecting is kept for a camera recovery still publishing (its publish refused: %s)",
    async (publishRefused) => {
      const rig = await join({ mic: false });
      world.holds.add("produce");
      await act(async () => liveCameraTrack(rig).lose());
      await until("the camera recovery publish", () => pendingOf("produce") === 1);

      rig.rig().refs.reconnectInFlightRef.current = true;
      await act(async () => liveCameraTrack(rig).lose());
      rig.rig().refs.reconnectInFlightRef.current = false;
      await rig.tick(250);
      if (publishRefused) world.refusals.set("produce", 1);
      await releaseAll(rig);

      expect(notLive(world, rig.rig())).toEqual([]);
      expect(unwanted(world, rig.rig())).toEqual([]);
    },
  );

  it("captures released while a microphone recovery publishes leave its producer closed", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);
    const publishedBefore = world.producers.length;

    await act(async () => releaseAllCaptures());
    const recovered: Array<[boolean, boolean | undefined]> = [];
    await act(async () => {
      world.releaseAll();
      for (let turn = 0; turn < 6 || world.roundTripsInFlight > 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      world.producers
        .slice(publishedBefore)
        .forEach((producer) => recovered.push([producer.closed, world.sfu.get(producer.id)?.closed]));
    });

    expect(recovered).toEqual([[true, true]]);
  });

  it("leaving the meeting page while a microphone recovery publishes leaves no producer open", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    const publishedBefore = world.producers.length;
    rig.unmount();
    current = null;
    world.releaseAll();
    await until("the recovery publish answer", () => world.producers.length > publishedBefore && world.roundTripsInFlight === 0);
    await act(async () => {
      for (let turn = 0; turn < 6 || world.roundTripsInFlight > 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(world.producers.filter((producer) => !producer.closed).map((producer) => producer.id)).toEqual([]);
  });

  it("leaving the meeting page while a camera recovery publishes leaves no camera producer open", async () => {
    const rig = await join({ mic: false });
    world.holds.add("produce");
    await act(async () => liveCameraTrack(rig).lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    const publishedBefore = world.producers.length;
    rig.unmount();
    current = null;
    world.releaseAll();
    await until("the recovery publish answer", () => world.producers.length > publishedBefore && world.roundTripsInFlight === 0);
    await act(async () => {
      for (let turn = 0; turn < 6 || world.roundTripsInFlight > 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(world.producers.filter((producer) => !producer.closed && producer.kind === "video").map((producer) => producer.id)).toEqual([]);
  });

  it("a microphone recovery whose publish answers after the call stopped being joined closes what it published", async () => {
    const rig = await join({ camera: false });
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);
    const publishedBefore = world.producers.length;

    await act(async () => rig.rig().state.setConnectionState("reconnecting"));
    const recovered: Array<[boolean, boolean | undefined]> = [];
    await act(async () => {
      world.releaseAll();
      for (let turn = 0; turn < 6 || world.roundTripsInFlight > 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      world.producers
        .slice(publishedBefore)
        .forEach((producer) => recovered.push([producer.closed, world.sfu.get(producer.id)?.closed]));
    });

    expect(recovered).toEqual([[true, true]]);
  });

  it("turning noise cancellation on when the microphone swap fails leaves no noise cancellation output behind", async () => {
    const rig = await join({ camera: false });
    world.refusals.set("replaceTrack", 1);

    await act(async () => rig.rig().setNoiseCancellation(true));
    await rig.settle();

    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turning noise cancellation on and straight back off never sends the noise-cancelled microphone", async () => {
    const rig = await join({ camera: false });
    world.holds.add("noiseSetup");
    await act(async () => rig.rig().setNoiseCancellation(true));
    await until("the noise cancellation setup", () => pendingOf("noiseSetup") >= 1);

    await act(async () => rig.rig().setNoiseCancellation(false));
    await releaseAll(rig);

    expect(world.sent.filter((entry) => entry.source === "web-audio")).toEqual([]);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a camera lost mid-call sends again without waiting for the watchdog when video effects change during the publish", async () => {
    const rig = await join({ mic: false });
    world.holds.add("produce");
    await act(async () => liveCameraTrack(rig).lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    await act(async () => rig.rig().setVideoEffects(1));
    await releaseAll(rig);

    expect(notLive(world, rig.rig())).toEqual([]);
    expect(opened("video")).toBe(2);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a camera whose background is still loading is sent once the background is ready, and never without it", async () => {
    const rig = await join({ mic: false, hidesRoom: true });
    await rig.tick(WATCHDOG_MS);
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(cameraSources()).toEqual([]);

    await act(async () => rig.rig().setBackgroundReady(true));
    expect(await sendingWithin(rig)).toEqual([]);

    await act(async () => rig.rig().setBackgroundReady(false));
    await act(async () => rig.rig().switchDevice("video", "cam-2"));
    await rig.tick(WATCHDOG_MS);
    await act(async () => rig.rig().setBackgroundReady(true));
    expect(await sendingWithin(rig)).toEqual([]);
    expect(new Set(cameraSources())).toEqual(new Set(["effects"]));
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a background that the SFU refuses at the join is not replaced by the bare camera", async () => {
    current = await createInCallRig(world, { hidesRoom: true });
    current.rig().refs.skipMutedMicWarmupRef.current = true;
    world.sendsTransportsWithJoin = false;
    await setIntents(current, false, true);
    await act(async () => current!.rig().setBackgroundReady(true));
    world.refusals.set("produce", 3);
    await act(async () => { await current!.rig().socket.joinRoom(); });
    await current.settle();
    await current.tick(WATCHDOG_MS);
    expect(await sendingWithin(current)).toEqual([]);
    expect(new Set(cameraSources())).toEqual(new Set(["effects"]));
  });

  it("new camera settings wait until the upload can carry the camera again", async () => {
    const rig = await join({ mic: false });
    const constrain = vi.spyOn(liveCameraTrack(rig), "applyConstraints");
    const published = world.producers.length;
    await act(async () => rig.rig().setCameraHeldBack(true));

    await act(async () => rig.rig().setCameraSettings({ preset: "data-saver", ...CAMERA_QUALITY_PRESETS["data-saver"] }));
    await rig.settle();
    expect(constrain).not.toHaveBeenCalled();
    expect(world.producers.length).toBe(published);

    await act(async () => rig.rig().setCameraHeldBack(false));
    await rig.settle();
    expect(constrain).toHaveBeenCalledWith(expect.objectContaining({ height: expect.objectContaining({ ideal: 360 }) }));
    expect(notLive(world, rig.rig())).toEqual([]);
  });

  it("camera settings queued before an upload pause wait until it ends", async () => {
    const rig = await join({ mic: false });
    const constrain = vi.spyOn(liveCameraTrack(rig), "applyConstraints");
    const smaller = expect.objectContaining({ height: expect.objectContaining({ ideal: 360 }) });
    world.holds.add("applyConstraints");
    await act(async () => rig.rig().setCameraSettings({ preset: "studio", ...CAMERA_QUALITY_PRESETS.studio }));
    await until("the first settings change", () => pendingOf("applyConstraints") === 1);
    await act(async () => rig.rig().setCameraSettings({ preset: "data-saver", ...CAMERA_QUALITY_PRESETS["data-saver"] }));
    await act(async () => rig.rig().setCameraHeldBack(true));
    await releaseAll(rig);
    expect(constrain).not.toHaveBeenCalledWith(smaller);

    await act(async () => rig.rig().setCameraHeldBack(false));
    await rig.settle();
    expect(constrain).toHaveBeenCalledWith(smaller);
  });

  it("a video quality from the server waits until the upload can carry the camera again", async () => {
    const rig = await join({ mic: false });
    const constrain = vi.spyOn(liveCameraTrack(rig), "applyConstraints");
    await act(async () => rig.rig().setCameraHeldBack(true));
    await act(async () => rig.dispatch("setVideoQuality", { quality: "low" }));
    await rig.settle();
    expect(constrain).not.toHaveBeenCalled();

    await act(async () => rig.rig().setCameraHeldBack(false));
    await rig.settle();
    expect(constrain).toHaveBeenCalled();
    expect(rig.rig().refs.videoQualityRef.current).toBe("low");
  });

  it("no camera topology is swapped while the upload cannot carry the camera", async () => {
    const rig = await join({ mic: false });
    const camera = rig.rig().refs.videoProducerRef.current!.id;
    const published = world.producers.length;
    await act(async () => rig.rig().setCameraHeldBack(true));
    let result: unknown;
    await act(async () => {
      result = await rig.rig().media.replaceWebcamProducerTopology({
        target: "single-receiver", expectedProducerId: camera, quality: "standard", networkProfile: "good",
        transition: { fromProducerId: camera, nonce: "offer" },
      });
    });
    expect(result).toMatchObject({ status: "failed", retryable: true });
    expect(world.producers.length).toBe(published);
  });

  it("camera recovery whose publish finishes after Turn off camera closes what it published", async () => {
    const rig = await join({ mic: false });
    world.holds.add("produce");
    await act(async () => liveCameraTrack(rig).lose());
    await until("the recovery publish", () => pendingOf("produce") === 1);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    await releaseAll(rig);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe.each([
  ["video", "cam-2"],
  ["audio", "mic-2"],
] as const)("a device picked on the join card while it was off (%s)", (kind, picked) => {
  const joinWithBothOff = () =>
    join({ mic: false, camera: false, skipMutedMicWarmup: true, picks: { [kind]: picked } });
  const press = (rig: InCallRig) =>
    kind === "video" ? rig.rig().media.toggleCamera() : rig.rig().media.toggleMute();

  it("is the one the call opens when it is turned on", async () => {
    const rig = await joinWithBothOff();
    expect(opened(kind)).toBe(0);
    await act(async () => { await press(rig); });
    await rig.settle();

    expect(world.tracks.filter((track) => track.kind === kind && track.source === "device").map((track) => track.deviceId)).toEqual([picked]);
    expect(notLive(world, rig.rig())).toEqual([]);
  });

  it("gives way to the default, and to its name in the menu, when it is no longer plugged in", async () => {
    const rig = await joinWithBothOff();
    world.unpluggedDevices.add(picked);
    await act(async () => { await press(rig); });
    await rig.settle();

    expect(notLive(world, rig.rig())).toEqual([]);
    expect(lastOpened(kind).deviceId).toBe("default");
    expect(rig.rig().selected[kind]).toBe("default");
  });
});

describe.each([
  ["video", "cam-2"],
  ["audio", "mic-2"],
] as const)("another device is never opened behind the person's back (%s)", (kind, picked) => {
  const press = (rig: InCallRig) =>
    kind === "video" ? rig.rig().media.toggleCamera() : rig.rig().media.toggleMute();

  it("when it is turned off again while its unplugged pick was opening", async () => {
    const rig = await join({ mic: false, camera: false, skipMutedMicWarmup: true, picks: { [kind]: picked } });
    world.unpluggedDevices.add(picked);
    world.holds.add("capture");
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = press(rig); });
    await until("the capture", () => pendingOf("capture") === 1);
    let turningOff: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOff = press(rig); });
    await releaseAll(rig, turningOn, turningOff);

    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(opened(kind)).toBe(0);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("when its pick is unplugged while it is off", async () => {
    const rig = await join({ mic: false, camera: false, skipMutedMicWarmup: true, picks: { [kind]: picked } });
    world.unpluggedDevices.add(picked);
    await act(async () => world.deviceListeners.forEach((listener) => listener()));
    await vi.waitFor(async () => {
      await rig.settle();
      expect(rig.rig().selected[kind]).toBe("default");
    }, { timeout: 3000 });
    await rig.settle();

    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });
});

it.each([
  ["video", "cam-2", false],
  ["audio", "mic-2", false],
  ["audio", "mic-2", true],
] as const)("a switch that fails names the device still in use again (%s, %s, noise cancellation %s)", async (kind, busy, noiseCancellation) => {
  const rig = await join({ noiseCancellation });
  world.failCaptures = [kind];
  await act(async () => { await rig.rig().switchDevice(kind, busy); });
  await rig.settle();

  expect(rig.rig().selected[kind]).toBe("default");
  expect(notLive(world, rig.rig())).toEqual([]);
});

it.each([["video", "cam-2"], ["audio", "mic-2"]] as const)("a switch that fails leaves a newer pick of the same device alone (%s)", async (kind, wanted) => {
  const rig = await join();
  world.refusals.set("getUserMedia", 1);
  world.holds.add("capture");
  const switches: Array<Promise<unknown>> = [];
  const pick = (deviceId: string) => act(async () => { switches.push(rig.rig().switchDevice(kind, deviceId)); });
  await pick(wanted);
  await until("the first switch", () => pendingOf("capture") === 1);
  await pick("default");
  await pick(wanted);
  await releaseAll(rig, ...switches);

  const live = rig.rig().refs.localStreamRef.current?.getTracks().find((track) => track.kind === kind);
  expect([rig.rig().selected[kind], live?.getSettings().deviceId]).toEqual([wanted, wanted]);
});

it.each([
  ["the picked microphone", [], "mic-2"],
  ["the default once the picked microphone is unplugged", ["mic-2"], "default"],
])("a muted join warms up %s", async (_, unplugged, expected) => {
  world.unpluggedDevices = new Set(unplugged);
  const rig = await join({ mic: false, camera: false, picks: { audio: "mic-2" } });

  expect(lastOpened("audio").deviceId).toBe(expected);
  expect(rig.rig().selected.audio).toBe(expected);
});

describe("a microphone picked while another request is still running", () => {
  const press = (rig: InCallRig) => rig.rig().media.toggleMute();
  const start = async (running: Array<Promise<unknown>>, action: () => Promise<unknown>) =>
    act(async () => { running.push(action()); });
  const inCall = (rig: InCallRig) => ({
    picked: rig.rig().selected.audio,
    sending: liveMicrophoneSource()?.deviceId,
  });

  it.each(["is muted again", "fails"])("stays closed when the unmute before it %s, and is the one the next unmute opens", async (outcome) => {
    const rig = await join({ mic: false, camera: false, skipMutedMicWarmup: true });
    const running: Array<Promise<unknown>> = [];
    if (outcome === "fails") world.refusals.set("getUserMedia", 1);
    world.holds.add("capture");
    await start(running, () => press(rig));
    await until("the unmute's microphone request", () => pendingOf("capture") === 1);
    await start(running, () => rig.rig().switchDevice("audio", "mic-2"));
    if (outcome === "is muted again") await start(running, () => press(rig));
    await releaseAll(rig, ...running);

    expect(rig.rig().state.isMuted).toBe(true);
    expect(inCall(rig)).toEqual({ picked: "mic-2", sending: undefined });
    expect(unwanted(world, rig.rig())).toEqual([]);

    await act(async () => { await press(rig); });
    await rig.settle();
    expect(inCall(rig)).toEqual({ picked: "mic-2", sending: "mic-2" });
    expect(await sendingWithin(rig)).toEqual([]);
  });

  it("is let go when the microphone is muted while the switch opens it", async () => {
    const rig = await join({ mic: false, camera: false, skipMutedMicWarmup: true });
    const running: Array<Promise<unknown>> = [];
    world.refusals.set("getUserMedia", 1);
    world.holds.add("capture");
    await start(running, () => press(rig));
    await until("the first unmute", () => pendingOf("capture") === 1);
    await start(running, () => press(rig));
    await start(running, () => rig.rig().switchDevice("audio", "mic-2"));
    await start(running, () => press(rig));
    await act(async () => world.releaseOne(0));
    await until("the switch", () => pendingOf("capture") === 1);
    await start(running, () => press(rig));
    await releaseAll(rig, ...running);

    expect(rig.rig().state.isMuted).toBe(true);
    expect(inCall(rig)).toEqual({ picked: "mic-2", sending: undefined });
  });

  it("replaces the microphone that a muted warmup recovery was reopening", async () => {
    const rig = await join({ mic: false, camera: false });
    const running: Array<Promise<unknown>> = [];
    world.holds.add("capture");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery's microphone request", () => pendingOf("capture") === 1);
    await start(running, () => rig.rig().switchDevice("audio", "mic-2"));
    await releaseAll(rig, ...running);
    await act(async () => { await press(rig); });
    await rig.settle();

    expect(inCall(rig)).toEqual({ picked: "mic-2", sending: "mic-2" });
    expect(await sendingWithin(rig)).toEqual([]);
  });

  it("is the only one opened when a recovery was waiting for its transport", async () => {
    const rig = await join({ camera: false });
    const running: Array<Promise<unknown>> = [];
    const before = opened("audio");
    rig.rig().refs.producerTransportRef.current = null;
    world.holds.add("producerTransport");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the held transport request", () => pendingOf("producerTransport") === 1);
    await start(running, () => press(rig));
    await start(running, () => rig.rig().switchDevice("audio", "mic-2"));
    await start(running, () => press(rig));
    await releaseAll(rig, ...running);

    expect(world.tracks.filter((track) => track.kind === "audio" && track.source === "device").slice(before).map((track) => track.deviceId)).toEqual(["mic-2"]);
    expect(inCall(rig)).toEqual({ picked: "mic-2", sending: "mic-2" });
    expect(await sendingWithin(rig)).toEqual([]);
  });
});

describe("a camera turned off while the join was still asking for it", () => {
  const joinAsking = async (mic: boolean, picks = {}) => {
    current = await createInCallRig(world, { picks });
    const rig = current;
    rig.rig().refs.skipMutedMicWarmupRef.current = true;
    await setIntents(rig, mic, true);
    world.holds.add("capture");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => { joining = rig.rig().socket.joinRoom(); });
    await until("the join's request", () => pendingOf("capture") === 1);
    await act(async () => { await rig.rig().media.toggleCamera(); });
    return { rig, joining };
  };

  it("is not asked for on its own after the request for both fails", async () => {
    world.refusals.set("getUserMedia", 1);
    const { rig, joining } = await joinAsking(true);
    await releaseAll(rig, joining);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(opened("video")).toBe(0);
    expect(notLive(world, rig.rig())).toEqual([]);
  });

  it("does not make the join open the default once it is on again", async () => {
    world.unpluggedDevices.add("cam-2");
    const { rig, joining } = await joinAsking(false, { video: "cam-2" });
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await releaseAll(rig, joining, turningOn);

    expect(opened("video")).toBe(1);
    expect(notLive(world, rig.rig())).toEqual([]);
  });
});

describe("presses and publishes that race each other", () => {
  const openAudio = () => world.producers.filter((producer) => !producer.closed && producer.kind === "audio");

  it("a mute the SFU refuses after newer presses keeps the newest press", async () => {
    const rig = await join({ camera: false });
    world.holds.add("toggleMute");
    world.refusals.set("toggleMute", 1);
    let first: Promise<unknown> = Promise.resolve();
    await act(async () => {
      first = rig.rig().media.toggleMute();
    });
    await act(async () => {
      await rig.rig().media.toggleMute();
    });
    let third: Promise<unknown> = Promise.resolve();
    await act(async () => {
      third = rig.rig().media.toggleMute();
    });
    await releaseAll(rig, first, third);

    expect(rig.rig().state.isMuted).toBe(true);
    expect(openAudio().map((producer) => producer.paused)).toEqual([true]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turning the camera on opens it once although camera recovery also wants it", async () => {
    const rig = await join({ mic: false, camera: false });
    world.holds.add("capture");
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => {
      turningOn = rig.rig().media.toggleCamera();
    });
    await until("the camera capture", () => pendingOf("capture") === 1);
    await rig.settle();
    await releaseAll(rig, turningOn);

    expect(opened("video")).toBe(1);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each(["replaceTrack"] as const)(
    "turning the camera off while a quality reopen waits on %s stops the old and the new camera at once",
    async (held) => {
      const rig = await join({ mic: false });
      world.cameraRefusesConstraints = true;
      world.holds.add(held);
      let updating: Promise<unknown> = Promise.resolve();
      await act(async () => {
        updating = rig.rig().media.updateVideoQualityRef.current?.("low") ?? Promise.resolve();
      });
      await until(`the reopen waiting on ${held}`, () => pendingOf(held) === 1);
      const liveCameras = () =>
        world.tracks.filter((track) => track.kind === "video" && track.source === "device" && track.readyState === "live").map((track) => track.id);
      const openCameraProducers = () =>
        world.producers.filter((producer) => !producer.closed && producer.kind === "video").map((producer) => producer.id);
      expect(liveCameras()).toHaveLength(2);

      await act(async () => {
        await rig.rig().media.toggleCamera();
      });
      expect(liveCameras()).toEqual([]);
      expect(openCameraProducers()).toEqual([]);

      await releaseAll(rig, updating);
      expect(rig.rig().state.isCameraOff).toBe(true);
      expect(liveCameras()).toEqual([]);
      expect(openCameraProducers()).toEqual([]);
      expect(unwanted(world, rig.rig())).toEqual([]);
    },
  );

  const streamMicrophoneMatchesProducer = (rig: InCallRig) => {
    const streamMicrophones = (rig.rig().refs.localStreamRef.current?.getAudioTracks() ?? []).map((track) => track.id);
    const producerMicrophone = world.producers.find((producer) => !producer.closed && producer.kind === "audio")?.track?.id;
    return [streamMicrophones, producerMicrophone ? [producerMicrophone] : []];
  };

  it.each(["capture", "noiseSetup", "replaceTrack"] satisfies Hold[])(
    "leaving with a microphone switch waiting on %s retires it and does not start its queued successor",
    async (hold) => {
      const rig = await join({ noiseCancellation: true });
      world.holds.add(hold);
      const capture = vi.mocked(navigator.mediaDevices.getUserMedia);
      let first: Promise<void> = Promise.resolve();
      let second: Promise<void> = Promise.resolve();
      await act(async () => {
        first = rig.rig().media.handleAudioInputDeviceChange("mic-2");
        second = rig.rig().media.handleAudioInputDeviceChange("default");
      });
      await until("the first microphone switch", () => pendingOf(hold) === 1);
      const requestedBeforeLeaving = capture.mock.calls.length;

      rig.unmount();
      current = null;
      rig.rig().socket.closeConnection();
      const liveAudioAtLeave = world.tracks
        .filter((track) => track.kind === "audio" && track.readyState === "live")
        .map((track) => track.id);
      await releaseAll(rig, first, second);

      expect({
        liveAudioAtLeave,
        extraRequests: capture.mock.calls.length - requestedBeforeLeaving,
        live: leftAfterEnd(world),
      }).toEqual({ liveAudioAtLeave: [], extraRequests: 0, live: [] });
    },
  );

  it("a microphone switch that lands while a camera switch swaps keeps the new microphone in the local stream", async () => {
    const rig = await join();
    world.holds.add("replaceTrack");
    let switchingMicrophone: Promise<unknown> = Promise.resolve();
    let switchingCamera: Promise<unknown> = Promise.resolve();
    await act(async () => {
      switchingMicrophone = rig.rig().media.handleAudioInputDeviceChange("mic-2");
    });
    await until("the microphone swap", () => pendingOf("replaceTrack") === 1);
    await act(async () => {
      switchingCamera = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await until("the camera swap", () => pendingOf("replaceTrack") === 2);

    await releaseAll(rig, switchingMicrophone, switchingCamera);

    const [streamMicrophones, producerMicrophone] = streamMicrophoneMatchesProducer(rig);
    expect(streamMicrophones).toEqual(producerMicrophone);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a quality reopen that rolls back after a microphone switch landed keeps the new microphone in the local stream", async () => {
    const rig = await join();
    world.cameraRefusesConstraints = true;
    world.holds.add("replaceTrack");
    let updating: Promise<unknown> = Promise.resolve();
    let switchingMicrophone: Promise<unknown> = Promise.resolve();
    await act(async () => {
      updating = rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {}) ?? Promise.resolve();
    });
    await until("the reopen swap", () => pendingOf("replaceTrack") === 1);
    await act(async () => {
      switchingMicrophone = rig.rig().media.handleAudioInputDeviceChange("mic-2");
    });
    await until("the microphone swap", () => pendingOf("replaceTrack") === 2);

    await act(async () => world.releaseOne(1));
    await rig.settle();
    world.refusals.set("replaceTrack", 1);
    await releaseAll(rig, updating, switchingMicrophone);

    const [streamMicrophones, producerMicrophone] = streamMicrophoneMatchesProducer(rig);
    expect(streamMicrophones).toEqual(producerMicrophone);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a quality reopen whose network profile fails after the swap keeps one camera and turning it off stops it", async () => {
    const rig = await join({ mic: false });
    world.cameraRefusesConstraints = true;
    world.refusals.set("setParameters", 20);

    await act(async () => {
      await rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {});
    });
    await rig.settle();
    world.refusals.delete("setParameters");
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    await rig.settle();
    expect(world.tracks.filter((track) => track.kind === "video" && track.source === "device" && track.readyState === "live")).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  const liveCameraIds = () =>
    world.tracks.filter((track) => track.kind === "video" && track.source === "device" && track.readyState === "live").map((track) => track.id);

  it("a camera switch that supersedes a failing quality swap leaves no camera live after Turn off camera", async () => {
    const rig = await join({ mic: false });
    world.cameraRefusesConstraints = true;
    world.holds.add("replaceTrack");
    let reopening: Promise<unknown> = Promise.resolve();
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      reopening = rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {}) ?? Promise.resolve();
    });
    await until("the reopen swap", () => pendingOf("replaceTrack") === 1);
    world.refusals.set("replaceTrack", 1);
    await act(async () => {
      switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await releaseAll(rig, reopening, switching);
    expect(liveCameraTrack(rig).deviceId).toBe("cam-2");
    expect(notLive(world, rig.rig())).toEqual([]);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });

    expect(liveCameraIds()).toEqual([]);
    expect(world.producers.filter((producer) => !producer.closed && producer.kind === "video")).toEqual([]);
  });

  it.each(["vp8", "vp9"] as const)(
    "a %s stall repair that overlaps a camera switch leaves one camera, the one the producer sends",
    async (codec) => {
      const rig = await join({ mic: false });
      rig.rig().refs.webcamCodecPolicyRef.current = { ...rig.rig().refs.webcamCodecPolicyRef.current, codec };
      world.holds.add("replaceTrack");
      let switching: Promise<unknown> = Promise.resolve();
      await act(async () => {
        switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
      });
      await until("the switch swap", () => pendingOf("replaceTrack") === 1);
      for (let sample = 0; sample < 4; sample += 1) await rig.tick(2000);

      await releaseAll(rig, switching);

      expect(liveCameraIds()).toHaveLength(1);
      expect(unwanted(world, rig.rig())).toEqual([]);
      expect(notLive(world, rig.rig())).toEqual([]);
    },
  );

  it("turning the camera off while a camera switch swaps stops the newly opened camera at once", async () => {
    const rig = await join({ mic: false });
    world.holds.add("replaceTrack");
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await until("the switch swap", () => pendingOf("replaceTrack") === 1);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    expect(liveCameraIds()).toEqual([]);

    await releaseAll(rig, switching);
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(liveCameraIds()).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turning the camera off while a VP9 stall repair swaps in its clone stops the clone at once", async () => {
    const rig = await join({ mic: false });
    rig.rig().refs.webcamCodecPolicyRef.current = { ...rig.rig().refs.webcamCodecPolicyRef.current, codec: "vp9" };
    world.holds.add("replaceTrack");
    for (let sample = 0; sample < 6 && pendingOf("replaceTrack") === 0; sample += 1) {
      await rig.tick(2000);
    }
    expect(world.tracks.some((track) => track.source === "clone" && track.readyState === "live")).toBe(true);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    expect(cameraOffButLive(world, rig.rig())).toEqual([]);

    await releaseAll(rig);
    expect(cameraOffButLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a quality reopen whose camera swap fails keeps sending the previous camera and stops the new one", async () => {
    const rig = await join({ mic: false });
    const previous = liveCameraTrack(rig);
    world.cameraRefusesConstraints = true;
    world.refusals.set("replaceTrack", 1);

    await act(async () => {
      await rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {});
    });
    await rig.settle();

    expect(world.tracks.filter((track) => track.kind === "video" && track.source === "device" && track.readyState === "live")).toEqual([previous]);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a quality change still reopening the camera when the camera is turned off leaves no camera in the call", async () => {
    const rig = await join({ mic: false });
    world.cameraRefusesConstraints = true;
    world.holds.add("capture");
    let updating: Promise<unknown> = Promise.resolve();
    await act(async () => {
      updating = rig.rig().media.updateVideoQualityRef.current?.("low") ?? Promise.resolve();
    });
    await until("the camera reopen", () => pendingOf("capture") === 1);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    await releaseAll(rig, updating);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(rig.rig().refs.localStreamRef.current?.getVideoTracks() ?? []).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("captures released while the join's microphone publish is in flight install no microphone producer", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, false);
    world.holds.add("produce");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = current!.rig().socket.joinRoom();
    });
    await until("the join's microphone publish", () => pendingOf("produce") === 1);

    await act(async () => releaseAllCaptures());
    const joinsOwn: Array<[boolean, boolean | undefined]> = [];
    await act(async () => {
      await joining;
      world.releaseAll();
      await until("the join's own producer", () => world.producers.length === 1);
      world.producers
        .filter((producer) => producer.kind === "audio")
        .forEach((producer) => joinsOwn.push([producer.closed, world.sfu.get(producer.id)?.closed]));
    });

    expect(joinsOwn).toEqual([[true, true]]);
  });

  it("a microphone unmuted after a muted join sends again at once when its transport closes", async () => {
    const rig = await join({ mic: false, camera: false });
    await act(async () => {
      await rig.rig().media.toggleMute();
    });
    await rig.settle();
    expect(notLive(world, rig.rig())).toEqual([]);

    await act(async () => openAudio()[0]?.closeTransport());
    await rig.settle();

    expect(notLive(world, rig.rig())).toEqual([]);
  });
});

describe("an in-call capture that completes after the choice changed", () => {
  it("camera recovery that reopens the camera after Turn off camera publishes nothing and stops what it opened", async () => {
    const rig = await join();
    world.holds.add("capture");
    await act(async () => liveCameraTrack(rig).lose());
    await until("the recovery capture", () => pendingOf("capture") === 1);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    expect(rig.rig().state.isCameraOff).toBe(true);
    await releaseAll(rig);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a camera switch still opening when the camera is turned off stops the new camera", async () => {
    const rig = await join();
    world.holds.add("capture");
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await until("the switch capture", () => pendingOf("capture") === 1);

    await act(async () => {
      await rig.rig().media.toggleCamera();
    });
    await releaseAll(rig, switching);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a microphone switch whose noise cancellation is still loading at hang-up creates no Web Audio output", async () => {
    const rig = await join({ noiseCancellation: true });
    expect(world.contexts.filter((context) => context.state !== "closed")).toHaveLength(1);
    world.holds.add("noiseSetup");
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      switching = rig.rig().media.handleAudioInputDeviceChange("mic-2");
    });
    await until("the noise cancellation setup", () => pendingOf("noiseSetup") >= 1);

    await endCall(rig);
    await releaseAll(rig, switching);
    await releaseAll(rig);

    expect(leftAfterEnd(world)).toEqual([]);
  });

  it.each([
    ["while the clone is still being swapped in", true],
    ["after the clone went out", false],
  ])("a VP9 stall repair clone is stopped by hang-up %s", async (_name, holdSwap) => {
    const rig = await join();
    rig.rig().refs.webcamCodecPolicyRef.current = {
      ...rig.rig().refs.webcamCodecPolicyRef.current,
      codec: "vp9",
    };
    if (holdSwap) world.holds.add("replaceTrack");
    const cloned = () => world.tracks.some((track) => track.source === "clone");
    const swapped = () =>
      world.producers.some((producer) => !producer.closed && producer.track?.source === "clone");
    for (let sample = 0; sample < 6 && !(holdSwap ? pendingOf("replaceTrack") === 1 : swapped()); sample += 1) {
      await rig.tick(2000);
    }
    expect(cloned()).toBe(true);
    expect(holdSwap ? pendingOf("replaceTrack") === 1 : swapped()).toBe(true);

    await endCall(rig);
    await releaseAll(rig);

    expect(leftAfterEnd(world)).toEqual([]);
  });

  it("the capture ledger alone stops every capture and derived track and closes every noise cancellation context", async () => {
    const rig = await join({ noiseCancellation: true });
    rig.rig().refs.webcamCodecPolicyRef.current = {
      ...rig.rig().refs.webcamCodecPolicyRef.current,
      codec: "vp9",
    };
    await act(async () => rig.rig().setVideoEffects(1));
    await rig.settle();
    for (let sample = 0; sample < 6 && !world.tracks.some((track) => track.source === "clone"); sample += 1) {
      await rig.tick(2000);
    }
    expect(new Set(world.tracks.filter((track) => track.readyState === "live").map((track) => track.source))).toEqual(
      new Set(["device", "web-audio", "effects", "clone"]),
    );

    await act(async () => releaseAllCaptures());

    expect(world.tracks.filter((track) => track.readyState === "live").map((track) => track.id)).toEqual([]);
    expect(world.contexts.filter((context) => context.state !== "closed")).toHaveLength(0);
  });

  it("muting while the join is still publishing leaves the microphone producer paused", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, true);
    world.holds.add("produce");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = current!.rig().socket.joinRoom();
    });
    await until("the join's publishes", () => pendingOf("produce") === 2);

    await act(async () => {
      await current!.rig().media.toggleMute();
    });
    await releaseAll(current, joining);

    expect(current.rig().state.connectionState).toBe("joined");
    expect(current.rig().state.isMuted).toBe(true);
    expect(unwanted(world, current.rig())).toEqual([]);
  });

  it("turning the camera off while the join is still publishing leaves no camera producer or camera", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, true);
    world.holds.add("produce");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = current!.rig().socket.joinRoom();
    });
    await until("the join's publishes", () => pendingOf("produce") === 2);

    await act(async () => {
      await current!.rig().media.toggleCamera();
    });
    await releaseAll(current, joining);

    expect(current.rig().state.connectionState).toBe("joined");
    expect(current.rig().state.isCameraOff).toBe(true);
    expect(unwanted(world, current.rig())).toEqual([]);
  });

  it("turning the camera on just before the join publishes leaves the camera on and published once", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, false);
    world.sendsTransportsWithJoin = false;
    world.holds.add("consumerTransport");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = current!.rig().socket.joinRoom();
    });
    await until("the consumer transport", () => pendingOf("consumerTransport") === 1);
    await current.settle();
    world.holds.add("capture");
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => {
      turningOn = current!.rig().media.toggleCamera();
    });
    await until("the camera capture", () => pendingOf("capture") === 1);

    await act(async () => world.releaseOne(world.pending.findIndex((entry) => entry.hold === "consumerTransport")));
    await current.settle();
    await releaseAll(current, joining, turningOn);

    expect(current.rig().state.connectionState).toBe("joined");
    expect(current.rig().state.isCameraOff).toBe(false);
    expect(world.producers.filter((producer) => !producer.closed && producer.kind === "video")).toHaveLength(1);
    expect(unwanted(world, current.rig())).toEqual([]);
  });

  it("a first join refused, then tried again, publishes the microphone paused and no camera", async () => {
    current = await createInCallRig(world);
    await setIntents(current, true, true);
    world.joinRefusal = "Connection timeout";
    await act(async () => {
      await current!.rig().socket.joinRoom().catch(() => {});
    });
    await current.settle();
    world.joinRefusal = null;
    await act(async () => {
      await current!.rig().socket.joinRoom();
    });
    await current.settle();

    expect(current.rig().state.connectionState).toBe("joined");
    expect(world.producers.filter((producer) => !producer.closed).map((producer) => [producer.kind, producer.paused])).toEqual([
      ["audio", true],
    ]);
    expect(unwanted(world, current.rig())).toEqual([]);
  });
});

describe("camera ownership races", () => {
  it("a refused quality reopen overtaken by a refused camera switch leaves the preview and the sender on one camera", async () => {
    const rig = await join({ mic: false });
    const original = liveCameraTrack(rig);
    world.cameraRefusesConstraints = true;
    world.holds.add("replaceTrack");
    let reopening: Promise<unknown> = Promise.resolve();
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      reopening = rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {}) ?? Promise.resolve();
    });
    await until("quality reopen replacing", () => pendingOf("replaceTrack") === 1);
    expect(liveCameraTrack(rig)).not.toBe(original);
    world.refusals.set("replaceTrack", 1);
    world.refusals.set("getUserMedia", 1);
    await act(async () => {
      switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await releaseAll(rig, reopening, switching);
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a camera switch overtaken by a switch to an unavailable camera keeps sending", async () => {
    const rig = await join({ mic: false });
    world.holds.add("replaceTrack");
    let first: Promise<unknown> = Promise.resolve();
    let second: Promise<unknown> = Promise.resolve();
    await act(async () => { first = rig.rig().media.handleVideoInputDeviceChange("cam-2"); });
    await until("first switch replacing", () => pendingOf("replaceTrack") === 1);
    world.refusals.set("getUserMedia", 1);
    await act(async () => { second = rig.rig().media.handleVideoInputDeviceChange("default"); });
    await releaseAll(rig, first, second);
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(notLive(world, rig.rig())).toEqual([]);
  });

  it("a camera switch after a refused quality reopen leaves no earlier camera running", async () => {
    const rig = await join({ mic: false });
    world.cameraRefusesConstraints = true;
    world.holds.add("replaceTrack");
    let reopening: Promise<unknown> = Promise.resolve();
    let switching: Promise<unknown> = Promise.resolve();
    await act(async () => {
      reopening = rig.rig().media.updateVideoQualityRef.current?.("low").catch(() => {}) ?? Promise.resolve();
    });
    await until("quality reopen replacing", () => pendingOf("replaceTrack") === 1);
    world.refusals.set("replaceTrack", 1);
    await act(async () => {
      switching = rig.rig().media.handleVideoInputDeviceChange("cam-2");
    });
    await releaseAll(rig, reopening, switching);
    expect(liveCameraTrack(rig).deviceId).toBe("cam-2");
    expect(notLive(world, rig.rig())).toEqual([]);
    for (let tick = 0; tick < 3; tick++) await rig.tick(WATCHDOG_MS);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turning the camera off and on during a held topology publish sends the camera once that publish settles", async () => {
    const rig = await join({ mic: false });
    const producer = world.producers.find((candidate) => !candidate.closed && candidate.kind === "video")!;
    world.holds.add("produce");
    let replacing: Promise<unknown> = Promise.resolve();
    let reenable: Promise<unknown> = Promise.resolve();
    await act(async () => {
      replacing = rig.rig().media.replaceWebcamProducerTopology({
        target: "single-receiver", expectedProducerId: producer.id, quality: "standard", networkProfile: "good",
        transition: { fromProducerId: producer.id, nonce: "sol" },
      });
    });
    await until("topology publish", () => pendingOf("produce") === 1);
    await act(async () => { await rig.rig().media.toggleCamera(); });
    expect(cameraOffButLive(world, rig.rig())).toEqual([]);
    await act(async () => { reenable = rig.rig().media.toggleCamera(); });
    expect(opened("video")).toBe(1);
    await releaseAll(rig, replacing, reenable);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a camera grant that arrives after Turn off camera during the join is stopped before audio setup finishes", async () => {
    current = await createInCallRig(world, { noiseCancellation: true });
    await setIntents(current, false, true);
    world.holds.add("capture");
    world.holds.add("noiseSetup");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => { joining = current!.rig().socket.joinRoom(); });
    await until("the combined device grant", () => pendingOf("capture") === 1);
    await act(async () => { await current!.rig().media.toggleCamera(); });
    await act(async () => world.releaseOne(0));
    await until("the pending noise cancellation setup", () => pendingOf("noiseSetup") > 0);
    const whileAudioSetupWaits = cameraOffButLive(world, current!.rig());
    await releaseAll(current, joining);
    expect(cameraOffButLive(world, current!.rig())).toEqual([]);
    expect(whileAudioSetupWaits).toEqual([]);
  });

  it.each(HANDOVER_ROWS)(
    "%s keeps the camera it opened when %s finishes while its noise suppression is still starting",
    async (_requester, _job, request, cameraJob) => {
      const { rig, requesting } = await request();
      await until("the noise suppression setup", () => pendingOf("noiseSetup") >= 1);
      const opening = world.tracks.filter((track) => track.kind === "video" && track.source === "device").at(-1)!;
      expect(opening.readyState).toBe("live");
      await act(async () => { await cameraJob(rig); });
      await rig.settle();
      const whileNoiseSuppressionStarts = opening.readyState;
      await releaseAll(rig, requesting);

      expect(whileNoiseSuppressionStarts).toBe("live");
      expect(rig.rig().state.connectionState).toBe("joined");
      expect(rig.rig().state.isCameraOff).toBe(false);
      expect(rig.rig().state.mediaError).toBeNull();
      expect(await sendingWithin(rig)).toEqual([]);
      expect(unwanted(world, rig.rig())).toEqual([]);
    },
  );

  it("a reconnect keeps the camera turned off and back on while its noise suppression is still starting", async () => {
    const { rig, requesting } = await reconnectWhile("noiseSetup", { noiseCancellation: true });
    const first = lastOpened("video");
    await act(async () => { await rig.rig().media.toggleCamera(); });
    expect(first.readyState).toBe("ended");
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until("the replacement camera", () => lastOpened("video") !== first);
    const replacement = lastOpened("video");
    await releaseAll(rig, requesting, turningOn);

    expect(replacement.readyState).toBe("live");
    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("a camera turned on just before the connection drops", () => {
  const joinWithCameraOff = async () => {
    const rig = await join({ mic: false, camera: false });
    expect(opened("video")).toBe(0);
    return rig;
  };

  it.each<[string, Hold]>([
    ["while the camera is still opening", "capture"],
    ["while the camera is being published", "produce"],
  ])("stays on when the drop comes %s", async (_when, hold) => {
    const rig = await joinWithCameraOff();
    world.holds.add(hold);
    let turningOn: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until(`the held ${hold}`, () => pendingOf(hold) === 1);
    await act(async () => { reconnecting = reconnectAfterDrop(rig, false); });
    await rig.settle();
    await releaseAll(rig, turningOn, reconnecting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each([
    ["before the camera opens", false],
    ["after the camera opens", true],
  ])("stays on when a transport request made %s fails once the new connection can send", async (_when, cameraOpensFirst) => {
    const rig = await joinWithCameraOff();
    const { producerTransportRef } = rig.rig().refs;
    const holdNextTransport = () => {
      producerTransportRef.current = null;
      world.holds.add("producerTransport");
      world.refusals.set("createProducerTransport", 1);
    };
    if (cameraOpensFirst) world.holds.add("capture");
    else holdNextTransport();
    let turningOn: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    if (cameraOpensFirst) {
      await until("the camera request", () => pendingOf("capture") === 1);
      holdNextTransport();
      await act(async () => world.releaseOne(0));
    }
    await until("the held transport request", () => pendingOf("producerTransport") === 1);
    world.holds.clear();
    await act(async () => { reconnecting = reconnectAfterDrop(rig, false); });
    await until("the new connection's send transport", () => producerTransportRef.current !== null);
    await releaseAll(rig, turningOn, reconnecting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("does not ask a new connection for a transport after the camera was turned off again", async () => {
    const rig = await joinWithCameraOff();
    const { producerTransportRef, skipMutedMicWarmupRef } = rig.rig().refs;
    skipMutedMicWarmupRef.current = true;
    producerTransportRef.current = null;
    world.holds.add("producerTransport");
    world.refusals.set("createProducerTransport", 1);
    let turningOn: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until("the held transport request", () => pendingOf("producerTransport") === 1);
    await act(async () => { await rig.rig().media.toggleCamera(); });
    world.holds.clear();
    await act(async () => { reconnecting = reconnectAfterDrop(rig); });
    await until("the rejoin", () => rig.rig().state.connectionState === "joined");
    producerTransportRef.current = null;
    const requests = () => world.socketEvents.filter(({ event }) => event === "createProducerTransport").length;
    const before = requests();
    await releaseAll(rig, turningOn, reconnecting);

    expect(requests()).toBe(before);
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turns off when the camera itself is refused during the reconnect", async () => {
    const rig = await joinWithCameraOff();
    world.holds.add("capture");
    let turningOn: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until("the camera request", () => pendingOf("capture") === 1);
    await act(async () => { reconnecting = reconnectAfterDrop(rig, false); });
    await rig.settle();
    world.captureRefusalName = "NotAllowedError";
    world.refusals.set("getUserMedia", 1);
    await releaseAll(rig, turningOn, reconnecting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(rig.rig().state.mediaError).toMatchObject({ code: "PERMISSION_DENIED", device: "camera" });
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("a device that ends while the call is reconnecting", () => {
  const dropLine = (rig: InCallRig) =>
    act(async () => {
      rig.socket.connected = false;
      world.sfuJoined = false;
      world.closeSfuProducerTransport();
      rig.dispatch("disconnect", "transport close");
    });
  const loseDevicesWhileAway = async (options: JoinOptions = {}) => {
    const rig = await join(options);
    world.refusals.set("connect", 1);
    await dropLine(rig);
    expect(rig.rig().state.connectionState).not.toBe("joined");
    await act(async () => loseDevices());
    return rig;
  };
  const rejoined = (rig: InCallRig) =>
    until("the rejoin", () => rig.rig().state.connectionState === "joined");

  it.each([
    ["the microphone and the camera", {}],
    ["a noise cancelled microphone", { camera: false, noiseCancellation: true }],
  ] as const)("is taken again after the rejoin, and the person's choice never changes: %s", async (_name, options) => {
    const rig = await loseDevicesWhileAway(options);
    expect(rig.rig().state.isMuted).toBe(false);
    expect(rig.rig().state.isCameraOff).toBe("camera" in options);

    await rejoined(rig);
    await rig.settle();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(rig.rig().state.isMuted).toBe(false);
    expect(rig.rig().state.isCameraOff).toBe("camera" in options);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("stays off when it was off before", async () => {
    const rig = await loseDevicesWhileAway({ mic: false, camera: false });
    await rejoined(rig);
    await rig.settle();
    expect(rig.rig().state.isMuted).toBe(true);
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("says that the microphone is missing when it cannot be opened again", async () => {
    world.captureRefusalName = "NotFoundError";
    const rig = await join({ camera: false });
    world.refusals.set("connect", 1);
    await dropLine(rig);
    world.refusals.set("getUserMedia", 50);
    await act(async () => loseDevices());

    await rejoined(rig);
    await until("the message", () => rig.rig().state.mediaError !== null);
    expect(rig.rig().state.mediaError).toMatchObject({ device: "microphone" });
    expect(rig.rig().state.isMuted).toBe(true);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("who presents after a rejoin", () => {
  const someonePresents = {
    producerId: "their-screen",
    producerUserId: "host#session",
    kind: "video" as const,
    type: "screen",
    paused: false,
  };
  const rejoin = async (rig: InCallRig) => {
    await act(async () => {
      await reconnectAfterDrop(rig, false);
    });
    await rig.settle();
    expect(rig.rig().state.connectionState).toBe("joined");
  };

  it("is nobody when the presenter stopped while this person was away", async () => {
    world.remoteProducers = [someonePresents];
    const rig = await join();
    expect(rig.rig().state.activeScreenShareId).toBe("their-screen");

    world.remoteProducers = [];
    await rejoin(rig);
    expect(rig.rig().state.activeScreenShareId).toBeNull();
  });

  it("is whoever started while this person was away", async () => {
    const rig = await join();
    expect(rig.rig().state.activeScreenShareId).toBeNull();

    world.remoteProducers = [someonePresents];
    await rejoin(rig);
    expect(rig.rig().state.activeScreenShareId).toBe("their-screen");
  });
});

describe("a rejoin while a camera request is still waiting", () => {
  it("finishes while a camera pressed on during the reconnect is still opening", async () => {
    world.sendsTransportsWithJoin = false;
    const { rig, requesting } = await reconnectWhile("consumerTransport", { camera: false });
    world.holds.add("capture");
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until("the camera request", () => pendingOf("capture") === 1);
    world.holds.delete("consumerTransport");
    await act(async () => world.releaseOne(world.pending.findIndex((entry) => entry.hold === "consumerTransport")));
    await rig.settle();

    expect(pendingOf("capture")).toBe(1);
    expect(rig.rig().state.connectionState).toBe("joined");
    await releaseAll(rig, requesting, turningOn);
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("finishes while a cancelled camera press still waits on the old connection", async () => {
    const rig = await join({ camera: false });
    rig.rig().refs.producerTransportRef.current = null;
    world.holds.add("producerTransport");
    let turningOn: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await until("the held transport request", () => pendingOf("producerTransport") === 1);
    await act(async () => { await rig.rig().media.toggleCamera(); });
    world.holds.clear();
    await act(async () => { reconnecting = reconnectAfterDrop(rig); });
    await rig.settle();

    expect(pendingOf("producerTransport")).toBe(1);
    expect(rig.rig().state.connectionState).toBe("joined");
    await releaseAll(rig, turningOn, reconnecting);
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("keeps the camera on when a camera switch fails during the reconnect", async () => {
    const rig = await join();
    world.holds.add("capture");
    let switching: Promise<unknown> = Promise.resolve();
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { switching = rig.rig().media.handleVideoInputDeviceChange("cam-2"); });
    await until("the switch's camera request", () => pendingOf("capture") === 1);
    await act(async () => { reconnecting = reconnectAfterDrop(rig); });
    await until("the reconnect's microphone request", () => pendingOf("capture") === 2);
    world.refusals.set("getUserMedia", 1);
    await act(async () => world.releaseOne(0));
    await rig.settle();
    await releaseAll(rig, switching, reconnecting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("ADR 0031: a result that arrives after a newer press", () => {
  const audioProducers = () => world.producers.filter((producer) => producer.kind === "audio");

  it("a reconnect that gets its microphone after a newer unmute was denied keeps that error", async () => {
    const { rig, requesting } = await reconnectWhile("noiseSetup", { camera: false, noiseCancellation: true });
    await act(async () => { await rig.rig().media.toggleMute(); });
    world.captureRefusalName = "NotAllowedError";
    world.refusals.set("getUserMedia", 1);
    await act(async () => { await rig.rig().media.toggleMute(); });
    expect(rig.rig().state.mediaError).toMatchObject({ code: "PERMISSION_DENIED", device: "microphone" });
    await releaseAll(rig, requesting);

    expect(rig.rig().state.isMuted).toBe(true);
    expect(rig.rig().state.mediaError).toMatchObject({ code: "PERMISSION_DENIED", device: "microphone" });
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a quality change that settles after the camera was turned off does not open it again", async () => {
    const rig = await join({ mic: false });
    world.holds.add("applyConstraints");
    let updating: Promise<unknown> = Promise.resolve();
    let turningOff: Promise<unknown> = Promise.resolve();
    await act(async () => { updating = rig.rig().media.updateVideoQualityRef.current?.("low") ?? Promise.resolve(); });
    await until("the held constraints", () => pendingOf("applyConstraints") === 1);
    await act(async () => { turningOff = rig.rig().media.toggleCamera(); });
    await releaseAll(rig, updating, turningOff);

    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(opened("video")).toBe(1);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a reconnect whose microphone request fails keeps the microphone unmuted meanwhile", async () => {
    const { rig, requesting } = await reconnectWhile("capture", { camera: false });
    await act(async () => { await rig.rig().media.toggleMute(); });
    let unmuting: Promise<unknown> = Promise.resolve();
    await act(async () => { unmuting = rig.rig().media.toggleMute(); });
    await until("the unmute's microphone request", () => pendingOf("capture") === 2);
    world.refusals.set("getUserMedia", 1);
    await act(async () => world.releaseOne(0));
    await rig.settle();
    expect(rig.rig().state.mediaError).toBeNull();
    await releaseAll(rig, requesting, unmuting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isMuted).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("muting while a reconnect's new microphone starts noise suppression rejoins muted with that microphone", async () => {
    const { rig, requesting } = await reconnectWhile("noiseSetup", { camera: false, noiseCancellation: true });
    const microphone = lastOpened("audio");
    await act(async () => { await rig.rig().media.toggleMute(); });
    await releaseAll(rig, requesting);
    for (let tick = 0; tick < LIVENESS_TICKS; tick += 1) await rig.tick(WATCHDOG_MS);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isMuted).toBe(true);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(audioProducers().filter((producer) => !producer.closed).map((producer) => producer.paused)).toEqual([true]);
    expect(microphone.readyState).toBe("live");
    expect(lastOpened("audio")).toBe(microphone);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("muting while a reconnect reopens only the camera keeps the microphone that was still live", async () => {
    const rig = await join();
    const microphone = liveMicrophoneSource()!;
    world.holds.add("capture");
    let requesting: Promise<unknown> = Promise.resolve();
    await act(async () => {
      requesting = reconnectAfterDrop(rig, false);
      liveCameraTrack(rig).lose();
    });
    await until("the camera request", () => pendingOf("capture") === 1);
    await act(async () => { await rig.rig().media.toggleMute(); });
    await releaseAll(rig, requesting);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isMuted).toBe(true);
    expect(microphone.readyState).toBe("live");
    expect(opened("audio")).toBe(1);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("turning the camera off while a camera-only join waits for the camera joins with the camera off", async () => {
    current = await createInCallRig(world);
    const rig = current;
    await setIntents(rig, false, true);
    rig.rig().refs.skipMutedMicWarmupRef.current = true;
    world.holds.add("capture");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => { joining = rig.rig().socket.joinRoom(); });
    await until("the camera request", () => pendingOf("capture") === 1);
    await act(async () => { await rig.rig().media.toggleCamera(); });
    await releaseAll(rig, joining);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(true);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("the join's camera publish that settles after the camera was turned off for us and back on leaves it on", async () => {
    current = await createInCallRig(world);
    const rig = current;
    await setIntents(rig, false, true);
    rig.rig().refs.skipMutedMicWarmupRef.current = true;
    world.holds.add("produce");
    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => { joining = rig.rig().socket.joinRoom(); });
    await until("the join's camera publish", () => pendingOf("produce") === 1);
    await act(async () => rig.dispatch("participantCameraOff", { userId: "viewer#session", cameraOff: true }));
    expect(rig.rig().state.isCameraOff).toBe(true);
    let turningOn: Promise<unknown> = Promise.resolve();
    await act(async () => { turningOn = rig.rig().media.toggleCamera(); });
    await releaseAll(rig, joining, turningOn);

    expect(rig.rig().state.connectionState).toBe("joined");
    expect(rig.rig().state.isCameraOff).toBe(false);
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("an unmute the SFU refuses after newer presses keeps the microphone producer", async () => {
    const rig = await join({ camera: false });
    await act(async () => { await rig.rig().media.toggleMute(); });
    world.holds.add("toggleMute");
    world.refusals.set("toggleMute", 1);
    const presses: Array<Promise<unknown>> = [];
    for (let press = 0; press < 3; press += 1) {
      await act(async () => { presses.push(rig.rig().media.toggleMute()); });
    }
    await until("the three held acknowledgements", () => pendingOf("toggleMute") === 3);
    await releaseAll(rig, ...presses);

    expect(rig.rig().state.isMuted).toBe(false);
    expect(audioProducers().map((producer) => producer.closed)).toEqual([false]);
    expect(notLive(world, rig.rig())).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("a microphone recovery that finds no microphone keeps the microphone unmuted meanwhile", async () => {
    const rig = await join({ camera: false });
    world.holds.add("capture");
    await act(async () => liveMicrophoneSource()?.lose());
    await until("the recovery's microphone request", () => pendingOf("capture") === 1);
    await act(async () => { await rig.rig().media.toggleMute(); });
    let unmuting: Promise<unknown> = Promise.resolve();
    await act(async () => { unmuting = rig.rig().media.toggleMute(); });
    world.captureRefusalName = "NotFoundError";
    world.refusals.set("getUserMedia", 1);
    await act(async () => world.releaseOne(0));
    await until("the unmute's microphone request", () => pendingOf("capture") === 1);
    expect(rig.rig().state.mediaError).toBeNull();
    await releaseAll(rig, unmuting);

    expect(rig.rig().state.isMuted).toBe(false);
    expect(rig.rig().state.mediaError).toBeNull();
    expect(await sendingWithin(rig)).toEqual([]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });
});

describe("ADR 0100: a mute stays until the person unmutes", () => {
  const ANSWER_WAIT_MS = 5000;

  const shortenAnswerWait = () => {
    const setTimer = window.setTimeout;
    const spy = vi.spyOn(window, "setTimeout").mockImplementation(((run: () => void, delay?: number) =>
      setTimer(run, delay === ANSWER_WAIT_MS ? 20 : delay)) as typeof window.setTimeout);
    onTestFinished(() => spy.mockRestore());
  };

  const outlastAnswerWait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });

  const pressMicrophone = (rig: InCallRig) => act(async () => { await rig.rig().media.toggleMute(); });

  const expectMutedEverywhere = (rig: InCallRig) => {
    expect(rig.rig().state.isMuted).toBe(true);
    expect(rig.rig().state.meetError).toBeNull();
    expect([...world.sfu.values()].filter((producer) => !producer.closed).map((producer) => producer.paused)).toEqual([true]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  };

  it("while the server takes longer than the wait for its answer", async () => {
    const rig = await join({ camera: false });
    shortenAnswerWait();
    world.holds.add("toggleMute");
    await pressMicrophone(rig);
    await outlastAnswerWait();
    expectMutedEverywhere(rig);
    await releaseAll(rig);
    expectMutedEverywhere(rig);
  });

  it("and reaches a server that missed it, but not after a newer unmute", async () => {
    const rig = await join({ camera: false });
    shortenAnswerWait();
    world.lostRequests.set("toggleMute", 1);
    await pressMicrophone(rig);
    await until("the mute on the server", () => [...world.sfu.values()].some((producer) => producer.paused));
    await rig.settle();
    expectMutedEverywhere(rig);

    await pressMicrophone(rig);
    world.lostRequests.set("toggleMute", 1);
    await pressMicrophone(rig);
    await pressMicrophone(rig);
    await outlastAnswerWait();
    expect(rig.rig().state.isMuted).toBe(false);
    expect(notLive(world, rig.rig())).toEqual([]);
  });

  it("when it is pressed while the connection is down", async () => {
    const rig = await join({ camera: false });
    rig.socket.connected = false;
    await pressMicrophone(rig);
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { reconnecting = reconnectAfterDrop(rig, false); });
    await releaseAll(rig, reconnecting);
    await rig.tick(WATCHDOG_MS);

    expect(rig.rig().state.connectionState).toBe("joined");
    expectMutedEverywhere(rig);
  });

  it.each([
    ["an unmute", "answered"],
    ["an unmute", "lost"],
    ["an unmute", "refused"],
    ["a mute", "lost"],
  ])("and %s pressed while a rejoin publishes reaches everyone when its request is %s", async (press, request) => {
    const unmuting = press === "an unmute";
    const rig = await join({ camera: false });
    if (unmuting) await pressMicrophone(rig);
    shortenAnswerWait();
    world.holds.add("produceAck");
    let reconnecting: Promise<unknown> = Promise.resolve();
    await act(async () => { reconnecting = reconnectAfterDrop(rig, false); });
    await until("the rejoin's publish", () => pendingOf("produceAck") === 1);
    if (request === "lost") world.lostRequests.set("toggleMute", 1);
    if (request === "refused") world.refusals.set("toggleMute", 1);

    await pressMicrophone(rig);
    await releaseAll(rig, reconnecting);
    await outlastAnswerWait();
    await rig.settle();

    if (unmuting) {
      expect(rig.rig().state.isMuted).toBe(false);
      expect(notLive(world, rig.rig())).toEqual([]);
      expect(unwanted(world, rig.rig())).toEqual([]);
    } else {
      expectMutedEverywhere(rig);
    }
  });

  it("and is not sent again once an answer came, however late", async () => {
    const rig = await join({ camera: false });
    shortenAnswerWait();
    world.holds.add("toggleMute");
    await pressMicrophone(rig);
    await until("a second request", () => pendingOf("toggleMute") === 2);
    await act(async () => world.releaseOne(0));
    const sent = pendingOf("toggleMute");
    await outlastAnswerWait();

    expect(pendingOf("toggleMute")).toBe(sent);
    await releaseAll(rig);
    expectMutedEverywhere(rig);
  });

  it("and one choice is never sent by two loops at once", async () => {
    const rig = await join({ camera: false });
    await pressMicrophone(rig);
    world.holds.add("produce");
    await act(async () => liveMicrophoneSource()?.lose());
    await rig.tick(WATCHDOG_MS);
    await until("the recovery publish", () => pendingOf("produce") === 1);
    const answerWaits: Array<() => void> = [];
    const setTimer = window.setTimeout;
    const spy = vi.spyOn(window, "setTimeout").mockImplementation(((run: () => void, delay?: number) =>
      delay === ANSWER_WAIT_MS ? answerWaits.push(run) : setTimer(run, delay)) as typeof window.setTimeout);
    onTestFinished(() => spy.mockRestore());
    world.lostRequests.set("toggleMute", Infinity);

    let unmuting: Promise<unknown> = Promise.resolve();
    await act(async () => { unmuting = rig.rig().media.toggleMute(); });
    await releaseAll(rig, unmuting);
    expect(answerWaits.length).toBeGreaterThan(0);
    await act(async () => answerWaits.splice(0).forEach((giveUp) => giveUp()));
    await rig.settle();

    expect(answerWaits).toHaveLength(1);
  });

  it("whatever the server says about this person's microphone", async () => {
    const rig = await join({ camera: false });
    await pressMicrophone(rig);
    await act(async () => rig.dispatch("participantMuted", { userId: "viewer#session", muted: false }));
    expectMutedEverywhere(rig);
  });
});

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

type Model = {
  rig: InCallRig;
  random: () => number;
  running: Set<Promise<unknown>>;
  noiseCancellation: boolean;
  effects: boolean;
  effectsUsed: boolean;
  deviceFaults: boolean;
  lostWhileOpening: Set<"audio" | "video">;
  lastPress: { audio?: boolean; video?: boolean };
  log: string[];
};

const pick = <T,>(model: Model, values: readonly T[]): T => values[Math.floor(model.random() * values.length)]!;

const start = (model: Model, operation: Promise<unknown> | undefined) => {
  if (!operation) return;
  const tracked = operation.catch(() => {}).finally(() => model.running.delete(tracked));
  model.running.add(tracked);
};

const press = (model: Model, kind: "audio" | "video") => {
  const { refs, state, media } = model.rig.rig();
  const inCall = state.connectionState === "joined" || refs.reconnectInFlightRef.current;
  model.lastPress[kind] = inCall ? !refs.deviceIntents.get()[kind].chosen : undefined;
  start(model, kind === "audio" ? media.toggleMute() : media.toggleCamera());
};

const loseLive = (model: Model, kind: "audio" | "video") => {
  const { refs, state } = model.rig.rig();
  model.lastPress[kind] = undefined;
  const tracks = (model.rig.rig().refs.localStreamRef.current?.getTracks() ?? []) as unknown as FakeTrack[];
  const raw = tracks.find((track) => track.kind === kind && track.readyState === "live" && track.source === "device");
  const source = world.tracks.find((track) => track.kind === kind && track.readyState === "live" && track.source === "device");
  const lost = raw ?? source;
  if (lost && (state.connectionState !== "joined" || refs.reconnectInFlightRef.current)) model.lostWhileOpening.add(kind);
  lost?.lose();
};

const HOLDS: Hold[] = ["capture", "noiseSetup", "replaceTrack", "produce"];

const STEPS: Array<[string, (model: Model) => void | Promise<void>]> = [
  ["toggle the microphone", (model) => press(model, "audio")],
  ["toggle the camera", (model) => press(model, "video")],
  ["lose the microphone", (model) => loseLive(model, "audio")],
  ["lose the camera", (model) => loseLive(model, "video")],
  ["switch the microphone", (model) => start(model, model.rig.rig().media.handleAudioInputDeviceChange(pick(model, ["default", "mic-2"])))],
  ["switch the camera", (model) => start(model, model.rig.rig().media.handleVideoInputDeviceChange(pick(model, ["default", "cam-2"])))],
  ["the device list changes", () => world.deviceListeners.forEach((listener) => listener())],
  [
    "toggle noise cancellation",
    (model) => {
      model.noiseCancellation = !model.noiseCancellation;
      model.rig.rig().setNoiseCancellation(model.noiseCancellation);
    },
  ],
  [
    "toggle video effects",
    (model) => {
      model.effects = !model.effects;
      model.effectsUsed = true;
      model.rig.rig().setVideoEffects(model.effects ? 1 : 0);
    },
  ],
  [
    "the camera sender stalls",
    async (model) => {
      const refs = model.rig.rig().refs;
      refs.webcamCodecPolicyRef.current = {
        ...refs.webcamCodecPolicyRef.current,
        codec: pick(model, ["vp8", "vp9"] as const),
      };
      for (let sample = 0; sample < 4; sample += 1) await model.rig.tick(2000);
    },
  ],
  [
    "the camera starts or stops refusing new constraints",
    (model) => {
      model.deviceFaults = true;
      world.cameraRefusesConstraints = !world.cameraRefusesConstraints;
    },
  ],
  [
    "change the video quality",
    (model) => start(model, model.rig.rig().media.updateVideoQualityRef.current?.(pick(model, ["low", "standard"] as const))),
  ],
  [
    "the next media call fails",
    (model) => {
      const name = pick(model, ["getUserMedia", "applyConstraints", "replaceTrack", "produce", "setParameters"] as const);
      world.refusals.set(name, (world.refusals.get(name) ?? 0) + 1 + Math.floor(model.random() * 3));
      model.deviceFaults = true;
      model.log.push(`   the next ${name} calls fail`);
    },
  ],
  ["hold the next step", (model) => void world.holds.add(pick(model, HOLDS))],
  ["release the oldest held step", () => world.releaseOne(0)],
  ["release everything held", () => world.releaseAll()],
];

const STEPS_WITH_RECONNECTS: typeof STEPS = [
  ...STEPS,
  [
    "the connection drops and the call reconnects",
    (model) => {
      const { refs, state } = model.rig.rig();
      if (state.connectionState !== "joined" || refs.reconnectInFlightRef.current) return;
      const devicesLost = model.random() < 0.5;
      model.log.push(`   devices ${devicesLost ? "lost" : "kept"} across the drop`);
      start(model, reconnectAfterDrop(model.rig, devicesLost));
    },
  ],
];

const RECONNECT_WAITS: Hold[] = ["capture", "noiseSetup", "produce", "consumerTransport"];

const STEPS_WITH_RECONNECT_PRESSES: typeof STEPS = [
  ...STEPS_WITH_RECONNECTS,
  [
    "the call reconnects and devices are pressed while it waits",
    async (model) => {
      const { refs, state } = model.rig.rig();
      if (state.connectionState !== "joined" || refs.reconnectInFlightRef.current) return;
      const hold = pick(model, RECONNECT_WAITS);
      const pressDevice = (when: string) => {
        const kind = pick(model, ["video", "video", "audio"] as const);
        model.log.push(`   press the ${kind === "video" ? "camera" : "microphone"} ${when}, ${pendingOf(hold)} ${hold} step(s) held`);
        press(model, kind);
      };
      world.holds.add(hold);
      if (model.random() < 0.4) pressDevice("just before the drop");
      const devicesLost = model.random() < 0.7;
      model.log.push(`   devices ${devicesLost ? "lost" : "kept"} across the drop`);
      start(model, reconnectAfterDrop(model.rig, devicesLost));
      const presses = 1 + Math.floor(model.random() * 3);
      for (let count = 0; count < presses; count += 1) {
        await model.rig.settle(4);
        if (model.random() < 0.3) world.releaseOne(0);
        pressDevice("during the reconnect");
      }
      await model.rig.settle(4);
      world.releaseAll();
    },
  ],
];

const STEPS_WITH_BACKGROUND: typeof STEPS = [
  ...STEPS_WITH_RECONNECT_PRESSES.filter(([name]) => name !== "toggle video effects"),
  ...([true, true, false] as const).map((isReady): (typeof STEPS)[number] => [
    isReady ? "the background is ready" : "the background loads again",
    (model) => model.rig.rig().setBackgroundReady(isReady),
  ]),
];

const quiesce = async (model: Model) => {
  let stableTurns = 0;
  let last = "";
  for (let turn = 0; turn < 300; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, turn < 20 ? 0 : 10));
    });
    if (world.pending.length > 0) return false;
    const snapshot = [
      world.tracks.map((track) => track.readyState).join(""),
      world.producers.map((producer) => `${producer.closed}${producer.paused}${producer.track?.id}`).join(""),
      world.socketEvents.length,
      world.contexts.map((context) => context.state).join(""),
    ].join("|");
    stableTurns = snapshot === last && model.running.size === 0 && world.roundTripsInFlight === 0 ? stableTurns + 1 : 0;
    last = snapshot;
    if (stableTurns >= 4) return true;
  }
  throw new Error(`the rig never settled\n${model.log.join("\n")}`);
};

const fail = (seed: number, model: Model, when: string, problems: string[]) => {
  throw new Error(`seed ${seed}: ${when}\n${problems.join("\n")}\nsteps:\n${model.log.join("\n")}`);
};

const runSeed = async (seed: number, steps: number, produceRoundTripMs = world.produceRoundTripMs, stepList = STEPS, hidesRoom = false) => {
  world.produceRoundTripMs = produceRoundTripMs;
  const random = mulberry32(seed);
  const noiseCancellation = random() < 0.5;
  current = await createInCallRig(world, { noiseCancellation, hidesRoom });
  const model: Model = { rig: current, random, running: new Set(), noiseCancellation, effects: false, effectsUsed: hidesRoom, deviceFaults: false, lostWhileOpening: new Set(), lastPress: {}, log: [] };
  const mic = random() < 0.6;
  const camera = random() < 0.6;
  model.log.push(`join with microphone ${mic ? "on" : "off"}, camera ${camera ? "on" : "off"}, noise cancellation ${noiseCancellation ? "on" : "off"}`);
  await setIntents(current, mic, camera);
  if (random() < 0.4) {
    const hold = pick(model, HOLDS);
    world.holds.add(hold);
    model.log.push(`hold ${hold} during the join`);
  }
  await act(async () => {
    start(model, current!.rig().socket.joinRoom());
  });
  const endAt = Math.floor(random() * steps);
  for (let index = 0; index < steps; index += 1) {
    if (index === endAt) break;
    const [name, run] = pick(model, stepList);
    model.log.push(`${index}: ${name}`);
    await act(async () => {
      await run(model);
    });
    const cameraStillLive = cameraOffButLive(world, current.rig());
    if (cameraStillLive.length > 0) fail(seed, model, `right after step ${index}`, cameraStillLive);
    const settled = await quiesce(model);
    if (process.env.IN_CALL_MODEL_TRACE) {
      const intents = current.rig().refs.deviceIntents.get();
      model.log.push(
        `   mic ${intents.audio.chosen}/${intents.audio.request} cam ${intents.video.chosen}/${intents.video.request} held ${world.pending.map((entry) => entry.hold).join(",")} producers ${world.producers
          .filter((producer) => !producer.closed)
          .map((producer) => `${producer.id}:${producer.kind}:${producer.paused ? "paused" : "live"}:${producer.track?.id}`)
          .join(" ")} stream ${(current.rig().refs.localStreamRef.current?.getTracks() ?? []).map((track) => track.id).join(",")}`,
      );
    }
    if (settled) {
      const settledAt = Date.now();
      while (model.effectsUsed && unwanted(world, current.rig()).length > 0 && Date.now() - settledAt < EFFECTS_TRACK_WAIT_MS) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });
      }
      const problems = unwanted(world, current.rig());
      if (problems.length > 0) fail(seed, model, `after step ${index}`, problems);
    }
    if (settled && world.holds.size === 0) {
      const refusedAttempts = [...world.refusals.values()].reduce((sum, count) => sum + count, 0);
      for (let tick = 0; tick < LIVENESS_TICKS + refusedAttempts && notLive(world, current.rig()).length > 0; tick += 1) {
        await current.tick(WATCHDOG_MS);
        await quiesce(model);
      }
      const waitedFrom = Date.now();
      while (notLive(world, current.rig()).length > 0 && Date.now() - waitedFrom < LIVENESS_WAIT_MS) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });
      }
      const silent = notLive(world, current.rig());
      if (silent.length > 0) {
        fail(seed, model, `after step ${index}, ${LIVENESS_TICKS + refusedAttempts} watchdog ticks and ${LIVENESS_WAIT_MS} ms later`, silent);
      }
      const chosen = current.rig().refs.deviceIntents.get();
      const overridden = (["audio", "video"] as const)
        .filter((kind) => model.lastPress[kind] !== undefined && chosen[kind].chosen !== model.lastPress[kind])
        .map((kind) => `the last press turned the ${kind === "audio" ? "microphone" : "camera"} ${model.lastPress[kind] ? "on" : "off"} but it is ${chosen[kind].chosen ? "on" : "off"}`);
      if (overridden.length > 0 && !model.deviceFaults) {
        fail(seed, model, `after step ${index}, with no device call refused`, overridden);
      }
      const reported = current.rig().state.mediaError;
      const reportedKinds = (["audio", "video"] as const).filter(
        (kind) => reported?.code === "PERMISSION_DENIED" && reported.device !== (kind === "audio" ? "camera" : "microphone"),
      );
      model.lostWhileOpening.forEach((kind) => {
        if (!reportedKinds.includes(kind)) model.lostWhileOpening.delete(kind);
      });
      if (reported && reportedKinds.some((kind) => !model.lostWhileOpening.has(kind)) && !model.deviceFaults) {
        fail(seed, model, `after step ${index}, with no device call refused`, [`the call reported that a device could not be opened: ${reported.message}`]);
      }
    }
  }
  model.log.push(`end the call with ${world.pending.length} step(s) held`);
  await endCall(current);
  await act(async () => {
    world.releaseAll();
  });
  await quiesce(model);
  await act(async () => {
    world.releaseAll();
  });
  await quiesce(model);
  const left = leftAfterEnd(world);
  if (left.length > 0) fail(seed, model, "after the call ended", left);
  current.unmount();
  current = null;
};

const SEED_FROM = Number(process.env.IN_CALL_MODEL_SEED_FROM ?? 1);
const SEED_COUNT = Number(process.env.IN_CALL_MODEL_SEEDS ?? 30);
const MODEL_STEPS = Number(process.env.IN_CALL_MODEL_STEPS ?? 24);

describe("seeded in-call model: nothing live the current choice does not call for, and every chosen device sending", () => {
  it(
    `seeds ${SEED_FROM} to ${SEED_FROM + SEED_COUNT - 1}`,
    async () => {
      for (let seed = SEED_FROM; seed < SEED_FROM + SEED_COUNT; seed += 1) {
        world = new World();
        installMediaWorld(world);
        await runSeed(seed, MODEL_STEPS);
      }
    },
    600_000,
  );
});

const RECONNECT_SEED_COUNT = Number(process.env.IN_CALL_RECONNECT_MODEL_SEEDS ?? 30);

describe("seeded in-call model with reconnects: every reopened device is kept and sending", () => {
  it(
    `seeds ${SEED_FROM} to ${SEED_FROM + RECONNECT_SEED_COUNT - 1}`,
    async () => {
      for (let seed = SEED_FROM; seed < SEED_FROM + RECONNECT_SEED_COUNT; seed += 1) {
        world = new World();
        installMediaWorld(world);
        await runSeed(seed, MODEL_STEPS, world.produceRoundTripMs, STEPS_WITH_RECONNECTS);
      }
    },
    600_000,
  );
});

const RECONNECT_PRESS_SEED_COUNT = Number(process.env.IN_CALL_RECONNECT_PRESS_MODEL_SEEDS ?? 30);

describe("seeded in-call model with presses during a reconnect: each device ends as its last press left it", () => {
  it(
    `seeds ${SEED_FROM} to ${SEED_FROM + RECONNECT_PRESS_SEED_COUNT - 1}`,
    async () => {
      for (let seed = SEED_FROM; seed < SEED_FROM + RECONNECT_PRESS_SEED_COUNT; seed += 1) {
        world = new World();
        installMediaWorld(world);
        await runSeed(seed, MODEL_STEPS, world.produceRoundTripMs, STEPS_WITH_RECONNECT_PRESSES);
      }
    },
    600_000,
  );
});

const BACKGROUND_SEED_COUNT = Number(process.env.IN_CALL_BACKGROUND_MODEL_SEEDS ?? 30);

describe("seeded in-call model with a background on: the bare camera is never sent", () => {
  it(
    `seeds ${SEED_FROM} to ${SEED_FROM + BACKGROUND_SEED_COUNT - 1}`,
    async () => {
      for (let seed = SEED_FROM; seed < SEED_FROM + BACKGROUND_SEED_COUNT; seed += 1) {
        world = new World();
        installMediaWorld(world);
        await runSeed(seed, MODEL_STEPS, world.produceRoundTripMs, STEPS_WITH_BACKGROUND, true);
      }
    },
    600_000,
  );
});

describe("fixed in-call model runs from reviews", () => {
  it("seed 13240, a camera grant arriving after Turn off camera during the join", async () => {
    world = new World();
    installMediaWorld(world);
    await runSeed(13240, MODEL_STEPS);
  }, 120_000);

  it("seed 404, a video quality change while the join's noise suppression is still starting", async () => {
    world = new World();
    installMediaWorld(world);
    await runSeed(404, MODEL_STEPS);
  }, 120_000);

  it("seed 19, a reconnect drops pending camera publishes on the old send transport", async () => {
    world = new World();
    installMediaWorld(world);
    await runSeed(19, 24, 5, STEPS_WITH_RECONNECTS);
  }, 120_000);

  it.each([
    [38, "the camera pressed off and on while a reconnect waits"],
    [58, "the camera pressed on just before the connection drops"],
  ])("seed %i, %s", async (seed) => {
    world = new World();
    installMediaWorld(world);
    await runSeed(seed, MODEL_STEPS, world.produceRoundTripMs, STEPS_WITH_RECONNECT_PRESSES);
  }, 120_000);

  it("a 13 ms produce round trip with 32 steps, seeds 1 to 30", async () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      world = new World();
      installMediaWorld(world);
      await runSeed(seed, 32, 13);
    }
  }, 600_000);
});

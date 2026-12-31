// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInCallRig,
  installMediaWorld,
  unwanted,
  VIEWER,
  World,
  type InCallRig,
  type InCallRigOptions,
} from "./in-call-rig";

const CLICK = { roomId: "test-room", isHost: false, joinMode: "meeting", user: VIEWER } as const;

let world: World;
let current: InCallRig | null = null;

beforeEach(() => {
  world = new World();
  installMediaWorld(world);
});

afterEach(() => {
  world.releaseAll();
  current?.earlyConnections.drop();
  current?.unmount();
  current = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const readyPage = async (options: InCallRigOptions = {}) => {
  const rig = await createInCallRig(world, options);
  current = rig;
  await act(async () => {
    rig.rig().refs.deviceIntents.dispatch({ type: "set", audio: true, video: true });
  });
  rig.earlyConnections.getReady(CLICK);
  await rig.settle();
  return rig;
};

const joined = (rig: InCallRig) =>
  vi.waitFor(async () => {
    await rig.settle();
    expect(rig.rig().state.connectionState).toBe("joined");
  });
const clickJoin = (rig: InCallRig, { waits = true } = {}) =>
  act(async () => {
    const joining = rig.rig().socket.joinRoom();
    if (waits) await joining;
  });
const joinsSentOn = ({ socket }: Pick<InCallRig, "socket">) =>
  socket.emit.mock.calls.filter(([event]) => event === "joinRoom").length;

describe("a click on a page that got ready", () => {
  it("joins over the open connection and asks for nothing again", async () => {
    const rig = await readyPage();
    expect(world.joinRequests).toEqual([{ prepare: true }]);
    expect(joinsSentOn(rig.early)).toBe(0);

    await clickJoin(rig);
    await joined(rig);

    expect(world.joinRequests).toEqual([{ prepare: true }]);
    expect(rig.io).not.toHaveBeenCalled();
    expect(joinsSentOn(rig.early)).toBe(1);
    expect(world.producers.filter((producer) => !producer.closed).map(({ kind }) => kind).sort()).toEqual([
      "audio",
      "video",
    ]);
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("opens no camera or microphone before the click", async () => {
    await readyPage();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it("joins the normal way when the server went away before the click", async () => {
    const rig = await readyPage();
    await act(async () => {
      rig.early.socket.connected = false;
      rig.early.dispatch("disconnect", "transport close");
    });

    await clickJoin(rig);
    await joined(rig);

    expect(world.joinRequests).toEqual([{ prepare: true }, { prepare: false }]);
    expect(rig.io).toHaveBeenCalledTimes(1);
    expect(joinsSentOn(rig.early)).toBe(0);
  });

  it.each([
    "Meeting server is draining. Reconnecting you to a healthy server.",
    "No room found.",
  ])("asks again the normal way when the server it was ready with says %j", async (refusal) => {
    const rig = await readyPage();
    world.refusals.set("joinRoom", 1);
    world.refusalMessages.set("joinRoom", refusal);

    await clickJoin(rig);
    await joined(rig);

    expect(world.joinRequests).toEqual([{ prepare: true }, { prepare: false }]);
    expect(rig.early.socket.connected).toBe(false);
    expect(rig.rig().state.meetError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it.each([
    ["refuses the join", "joinRoom"],
    ["is gone", "connect"],
  ])("asks again when only the answer came early and its server %s", async (_what, step) => {
    const rig = await readyPage({ refusesEarlySockets: true });
    world.refusals.set(step, 1);
    world.refusalMessages.set("joinRoom", "Meeting server is draining. Reconnecting you to a healthy server.");

    await clickJoin(rig);
    await joined(rig);

    expect(world.joinRequests).toEqual([{ prepare: true }, { prepare: false }]);
    expect(rig.io).toHaveBeenCalledTimes(2);
    expect(rig.rig().state.meetError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("tells the person when the normal way is refused too, and stops there", async () => {
    const rig = await readyPage();
    world.refusals.set("joinRoom", 2);
    world.refusalMessages.set("joinRoom", "No room found.");

    await clickJoin(rig);
    await rig.settle();

    expect(world.joinRequests).toHaveLength(2);
    expect(rig.rig().state.connectionState).toBe("error");
    expect(rig.rig().state.meetError?.code).toBe("ROOM_NOT_FOUND");
  });

  it("asks again the normal way when the server it was ready with never answers", async () => {
    const rig = await readyPage();
    rig.early.socket.emit.mockImplementation(() => rig.early.socket);
    vi.useFakeTimers({ shouldAdvanceTime: true });

    let joining: Promise<unknown> = Promise.resolve();
    await act(async () => {
      joining = rig.rig().socket.joinRoom();
    });
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    await act(async () => joining);
    await joined(rig);

    expect(rig.io).toHaveBeenCalledTimes(1);
  });

  it("asks again at once, and stays in the join, when its server closes the connection after the click", async () => {
    const rig = await readyPage();
    rig.early.socket.emit.mockImplementation(() => rig.early.socket);
    await clickJoin(rig, { waits: false });
    await vi.waitFor(() => expect(joinsSentOn(rig.early)).toBe(1));

    await act(async () => {
      rig.early.socket.connected = false;
      rig.early.dispatch("disconnect", "io server disconnect");
    });
    expect(rig.rig().state.connectionState).not.toBe("disconnected");
    await joined(rig);

    expect(world.joinRequests).toEqual([{ prepare: true }, { prepare: false }]);
    expect(rig.rig().state.meetError).toBeNull();
    expect(unwanted(world, rig.rig())).toEqual([]);
  });

  it("still has to give the meeting code", async () => {
    const requestInviteCode = vi.fn(async () => "sesame");
    const rig = await readyPage({ requestInviteCode });
    world.refusals.set("joinRoom", 1);
    world.refusalMessages.set("joinRoom", "Meeting invite code required");

    await clickJoin(rig);
    await joined(rig);

    expect(requestInviteCode).toHaveBeenCalledExactlyOnceWith({ wasWrong: false });
    expect(joinsSentOn(rig.early)).toBe(2);
    expect(world.joinRequests).toEqual([{ prepare: true }]);
  });

  it("does not use what was made ready for another name", async () => {
    const rig = await createInCallRig(world);
    current = rig;
    rig.earlyConnections.getReady({ ...CLICK, user: { ...VIEWER, name: "Someone else" } });
    await rig.settle();

    await clickJoin(rig);
    await joined(rig);

    expect(joinsSentOn(rig.early)).toBe(0);
    expect(rig.early.socket.connected).toBe(false);
    expect(world.joinRequests).toEqual([{ prepare: true }, { prepare: false }]);
  });

  it("closes the connection when the person leaves", async () => {
    const rig = await readyPage();
    await clickJoin(rig);
    await joined(rig);
    await act(async () => rig.rig().socket.cleanup());
    expect(rig.early.socket.connected).toBe(false);
  });
});

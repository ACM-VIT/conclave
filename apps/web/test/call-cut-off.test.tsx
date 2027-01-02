// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startRig, stopRig, type CallRig, type RigOptions } from "./call-rig";

let rig: CallRig | null = null;
afterEach(async () => {
  await stopRig(rig);
  rig = null;
  Reflect.deleteProperty(document, "hidden");
});

const inCall = async (options: RigOptions = { publish: true }) => {
  rig = await startRig(options);
  await rig.join();
  await rig.advance(10_000);
  expect(rig.api.isCallCutOff).toBe(false);
  return rig;
};
const secondsUntil = async (call: CallRig, happened: () => boolean, limitMs: number) => {
  const start = Date.now();
  while (Date.now() - start < limitMs) {
    if (happened()) return (Date.now() - start) / 1_000;
    await call.advance(250);
  }
  throw new Error(`not within ${limitMs} ms:\n${call.log.join("\n")}`);
};
const carriedBytes = (call: CallRig) =>
  call.recvTransports.reduce((total, transport) => total + transport.carriedBytes, 0);
const restoreNetwork = (call: CallRig) =>
  act(async () => {
    call.restoreNetwork();
  });
const msUntilHeardAfterRestore = async (call: CallRig) => {
  await restoreNetwork(call);
  const before = carriedBytes(call);
  return (await secondsUntil(call, () => carriedBytes(call) > before, 30_000)) * 1_000;
};
const tellBrowser = (event: string, target: EventTarget = window) =>
  act(async () => {
    target.dispatchEvent(new Event(event));
  });
const hideTab = () => Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
const letClockJump = async (call: CallRig, ms: number) => {
  vi.setSystemTime(Date.now() + ms - 1_000);
  await call.advance(1_000);
};
const dials = (call: CallRig) => call.sockets.length;

describe("a person whose internet dies while the laptop stays connected", () => {
  it("is told within five seconds, until the call is heard again", async () => {
    const call = await inCall();
    call.cut();
    expect(await secondsUntil(call, () => call.api.isCallCutOff, 10_000)).toBeLessThanOrEqual(5);
    await call.advance(20_000);
    expect(call.api.isCallCutOff).toBe(true);

    await restoreNetwork(call);
    expect(await secondsUntil(call, () => !call.api.isCallCutOff, 5_000)).toBeLessThanOrEqual(3);
  });

  it("is told just as soon when only sound and picture are blocked, and never that the seat is lost", async () => {
    const call = await inCall();
    call.cut({ line: false });
    expect(await secondsUntil(call, () => call.api.isCallCutOff, 10_000)).toBeLessThanOrEqual(5);
    expect(call.socket?.connected).toBe(true);
    expect(call.sockets).toHaveLength(1);
  });

  it("is told although nobody is sending anything", async () => {
    const call = await inCall({ remoteProducers: 0 });
    expect(call.recv?.connectionState).not.toBe("connected");
    call.cut();
    expect(await secondsUntil(call, () => call.api.isCallCutOff, 20_000)).toBeLessThanOrEqual(12);
  });

  it("hears the call within three seconds of the network, after an outage of any length", async () => {
    const call = await inCall();
    for (const outageMs of [8_000, 40_000, 150_000]) {
      call.cut();
      await call.advance(outageMs);
      expect(await msUntilHeardAfterRestore(call), `after ${outageMs} ms`).toBeLessThanOrEqual(3_000);
      await call.advance(10_000);
      expect(call.api.isCallCutOff).toBe(false);
    }
  });
});

describe("a healthy call never says it is cut off", () => {
  const neverCutOff = async (call: CallRig, ms: number) => {
    for (let passed = 0; passed < ms; passed += 1_000) {
      await call.advance(1_000);
      expect(call.api.isCallCutOff, `${passed} ms`).toBe(false);
    }
  };

  it.each<[string, RigOptions, (call: CallRig) => void]>([
    ["alone with everything off", { remoteProducers: 0 }, () => {}],
    ["alone with a microphone", { remoteProducers: 0, publish: true }, () => {}],
    ["while everybody else is muted", { publish: true, remoteProducers: 3 }, (call) => call.pauseRemoteProducers(true)],
    ["watching a share that stands still", { remoteMedia: "screen" }, (call) => (call.screenChanging = false)],
    ["while a colleague's line is dead", { publish: true }, (call) => call.silenceRemotes()],
  ])("%s", async (_name, options, settleIn) => {
    const call = await inCall(options);
    settleIn(call);
    await neverCutOff(call, 120_000);
    expect(call.api.mediaPathHealth).toEqual({ producer: "healthy", consumer: "healthy" });
    expect(call.transports.map(({ restartIceCalls }) => restartIceCalls)).toEqual(call.transports.map(() => 0));
    expect(call.sockets).toHaveLength(1);
  });

  it("after the laptop hung for a few seconds", async () => {
    const call = await inCall();
    for (const hangMs of [2_000, 4_000, 30_000]) {
      vi.setSystemTime(Date.now() + hangMs);
      await neverCutOff(call, 10_000);
    }
    expect(call.sockets).toHaveLength(1);
  });
});

describe("a path that dies while the server still answers", () => {
  it("is tried again within five seconds, on the same transport", async () => {
    const call = await inCall();
    const transport = call.recv!;
    call.cut({ line: false });
    const restarted = await secondsUntil(call, () => transport.restartIceCalls > 0, 15_000);
    expect(restarted).toBeLessThanOrEqual(5);
  });

  it("is heard again within three seconds of the network", async () => {
    const call = await inCall();
    call.cut({ line: false });
    await call.advance(5_000);
    expect(await msUntilHeardAfterRestore(call)).toBeLessThanOrEqual(3_000);
  });
});

describe("a path whose statistics cannot be read", () => {
  const noAnswer = () => new Promise<never>(() => {});
  const refused = () => Promise.reject(new Error("no statistics"));
  const unreadable = [["never settle", noAnswer], ["are refused", refused]] as const;

  it("does not keep the transport that replaces it from being judged", async () => {
    const call = await inCall();
    const first = call.recv!;
    first.getStats = noAnswer;
    await call.advance(3_000);
    await call.dropSocket();
    await call.advance(10_000);
    expect(call.recv).not.toBe(first);

    call.cut();
    expect(await secondsUntil(call, () => call.api.isCallCutOff, 20_000)).toBeLessThanOrEqual(5);
  });

  it("does not delay the verdict on the other path", async () => {
    const call = await inCall();
    call.send!.getStats = noAnswer;
    call.cut();
    expect(await secondsUntil(call, () => call.api.isCallCutOff, 20_000)).toBeLessThanOrEqual(5);
  });

  it.each(unreadable)("is never called silent when they %s", async (_name, getStats) => {
    const call = await inCall();
    const transports = [call.send!, call.recv!];
    for (const transport of transports) transport.getStats = getStats;
    for (let passed = 0; passed < 60_000; passed += 1_000) {
      await call.advance(1_000);
      expect(call.api.isCallCutOff).toBe(false);
    }
    expect(transports.map(({ restartIceCalls }) => restartIceCalls)).toEqual([0, 0]);
    expect([call.send, call.recv]).toEqual(transports);
  });

  it("is judged by the browser's word alone when they count no connectivity checks, and keeps its transport", async () => {
    const call = await inCall();
    const transport = call.recv!;
    const read = transport.getStats.bind(transport);
    transport.getStats = async () =>
      new Map([...(await read())].filter(([, { type }]) => type !== "candidate-pair"));
    call.pauseRemoteProducers(true);
    await call.advance(5_000);

    call.cut({ line: false });
    await secondsUntil(call, () => transport.restartIceCalls > 0, 15_000);
    await restoreNetwork(call);
    await call.advance(30_000);
    expect(call.recv).toBe(transport);
    expect(transport.restartIceCalls).toBe(1);
    expect(call.api.isCallCutOff).toBe(false);
  });

  it.each(unreadable)("keeps its transport after an ICE restart when they %s, and can be restarted again", async (_name, getStats) => {
    const call = await inCall();
    const transport = call.recv!;
    const readAgain = transport.getStats;
    call.cut({ line: false });
    await secondsUntil(call, () => transport.restartIceCalls > 0, 15_000);
    transport.getStats = getStats;
    await restoreNetwork(call);
    await call.advance(12_000);
    transport.getStats = readAgain;
    await call.advance(8_000);
    expect(call.recv).toBe(transport);
    expect(call.api.isCallCutOff).toBe(false);

    const restarts = transport.restartIceCalls;
    call.cut({ line: false });
    expect(await secondsUntil(call, () => transport.restartIceCalls > restarts, 15_000)).toBeLessThanOrEqual(5);
  });
});

describe("a server line that stops answering", () => {
  it("is given up while the seat is kept, and dialled again", async () => {
    const call = await inCall();
    const first = call.socket!;
    const disconnects: string[] = [];
    first.on("disconnect", (reason: string) => disconnects.push(reason));
    call.cut();
    await secondsUntil(call, () => !first.connected, 30_000);
    expect(disconnects).toEqual(["transport close"]);
    await call.advance(5_000);
    expect(call.sockets.length).toBeGreaterThan(1);
  });

  it("is left alone for as long as sound and picture are heard", async () => {
    const call = await inCall();
    call.cut({ media: false });
    await call.advance(60_000);
    expect(call.socket?.connected).toBe(true);
    expect(call.sockets).toHaveLength(1);
    expect(call.api.isCallCutOff).toBe(false);
  });
});

describe("evidence that the network is back", () => {
  const attempts = (call: CallRig) => call.joinRequests.length + call.sockets.length;

  it.each([
    ["the browser says it is online", () => tellBrowser("online")],
    ["the person comes back to the tab", () => tellBrowser("visibilitychange", document)],
  ])("ends the pause after a refused attempt when %s", async (_name, hint) => {
    const call = await inCall();
    call.refusesDials = true;
    call.route = "down";
    await call.dropSocket();
    await secondsUntil(call, () => call.sockets.length > 4, 60_000);
    await secondsUntil(call, () => call.api.reconnectPhase === "waiting", 10_000);
    const before = attempts(call);
    await hint();
    await call.advance(500);
    expect(attempts(call)).toBeGreaterThan(before);
  });

  it("hangs up an attempt that is waiting for an answer from before, and dials again", async () => {
    const call = await inCall();
    call.cut();
    await secondsUntil(call, () => call.sockets.length > 1, 60_000);
    const before = call.sockets.length;
    await restoreNetwork(call);
    await tellBrowser("online");
    await call.advance(500);
    expect(call.sockets.length).toBeGreaterThan(before);
    expect(call.socket?.connected).toBe(true);
  });
});

describe("a join route that does not answer when the call server is back", () => {
  it("does not hold the call up: the token in hand is used after two seconds", async () => {
    const call = await inCall();
    const token = call.sockets.at(-1)?.authToken;
    call.refusesDials = true;
    call.route = "hold";
    await call.dropSocket();
    await secondsUntil(call, () => call.heldRoutes.length > 0, 10_000);
    call.refusesDials = false;
    expect(await secondsUntil(call, () => Boolean(call.socket?.connected), 10_000)).toBeLessThanOrEqual(2.5);
    expect(call.socket?.authToken).toBe(token);
  });
});

describe("a server line that breaks while sound and picture still work", () => {
  it("keeps them playing until the new line is open", async () => {
    const call = await inCall();
    const transport = call.recv!;
    call.cut({ media: false });
    await call.dropSocket();
    await call.advance(6_000);
    expect(transport.closed).toBe(false);
    const before = transport.carriedBytes;
    await call.advance(1_000);
    expect(transport.carriedBytes).toBeGreaterThan(before);

    await restoreNetwork(call);
    await secondsUntil(call, () => call.recv !== transport, 5_000);
    expect(transport.closed).toBe(true);
  });
});

describe("a path that stays dead", () => {
  it("is restarted again and again, but slowly, when the server refuses", async () => {
    const call = await inCall();
    call.provider = "down";
    call.pauseRemoteProducers(true);
    call.cut({ line: false });
    await secondsUntil(call, () => call.recvTransports.length > 1, 60_000);
    await restoreNetwork(call);
    await secondsUntil(call, () => !call.api.isCallCutOff, 30_000);
    await call.advance(10_000);

    call.refuseIceRestart = true;
    call.cut({ line: false });
    await secondsUntil(call, () => call.api.isCallCutOff, 10_000);
    const before = call.iceRestartRequests;
    await call.advance(120_000);
    const asked = call.iceRestartRequests - before;
    expect(asked).toBeGreaterThanOrEqual(3);
    expect(asked).toBeLessThanOrEqual(24);
  });

  it("does not keep the transport that replaces it from being watched while its own question is open", async () => {
    const call = await inCall();
    const first = call.recv!;
    call.holdsIceRestartAnswers = true;
    call.cut({ line: false });
    await call.advance(40_000);
    expect(call.iceRestartRequests).toBe(2);

    call.holdsIceRestartAnswers = false;
    await restoreNetwork(call);
    await call.retry();
    await secondsUntil(call, () => call.recv !== first, 20_000);
    const second = call.recv!;
    await call.advance(10_000);
    call.mediaFlows = false;
    await secondsUntil(call, () => second.restartIceCalls > 0, 60_000);
  });
});

describe("a page whose seat went to another device", () => {
  it("never comes back by itself, whatever it hears", async () => {
    const call = await inCall();
    call.cut({ line: false });
    await secondsUntil(call, () => call.api.isCallCutOff, 10_000);
    await act(async () => call.socket!.dispatch("seatMoved"));
    await call.dropSocket();
    const asked = () => [dials(call), call.joinRequests.length, call.iceRestartRequests, call.transports.length];
    const before = asked();

    await restoreNetwork(call);
    await call.advance(5_000);
    await tellBrowser("online");
    await tellBrowser("visibilitychange", document);
    await tellBrowser("focus");
    await call.advance(5_000);
    await letClockJump(call, 600_000);
    await call.advance(120_000);

    expect(call.endings).toEqual([{ kind: "moved", detail: null }]);
    expect(asked()).toEqual(before);
    expect(call.api.isCallCutOff).toBe(false);
    expect(call.api.reconnectPhase).toBeNull();
  });
});

describe("a rejoin that is refused for good", () => {
  it("ends sound, picture and microphone with it", async () => {
    const call = await inCall();
    const open = call.transports.filter(({ closed }) => !closed);
    call.cut({ media: false });
    await call.dropSocket();
    call.restoreNetwork();
    call.dialRefusal = "Invalid token";
    call.route = { status: 403, error: "Removed by host" };
    await secondsUntil(call, () => call.api.reconnectPhase === "failed", 20_000);

    expect(call.meetErrors.at(-1)).toMatchObject({ recoverable: false });
    expect(open.map(({ closed }) => closed)).toEqual(open.map(() => true));
    const asked = dials(call);
    await call.advance(30_000);
    expect(dials(call)).toBe(asked);
  });
});

describe("the end of the attempts", () => {
  it("comes although the browser keeps saying it is online", async () => {
    const call = await inCall();
    call.cut();
    await secondsUntil(call, () => dials(call) > 1, 60_000);
    for (let hint = 0; hint < 130 && call.api.reconnectPhase !== "failed"; hint += 1) {
      await tellBrowser("online");
      await call.advance(1_000);
    }
    expect(call.api.reconnectPhase).toBe("failed");
  });

  it("is not reached in a rush when a gateway gives up at once", async () => {
    const call = await inCall();
    call.route = { status: 504, error: "Gateway timeout" };
    call.joinRefusal = { error: "Server is draining" };
    await call.dropSocket();
    await call.advance(5_000);
    const before = call.joinRequests.length;
    await call.advance(30_000);
    expect(call.joinRequests.length - before).toBeLessThanOrEqual(25);
  });
});

describe("a hidden tab whose timers the browser runs once a minute", () => {
  it("does not take that for a wake and hang up the dial that waits", async () => {
    const call = await inCall();
    hideTab();
    call.cut();
    await secondsUntil(call, () => dials(call) > 1, 60_000);
    await call.advance(1_000);
    const before = dials(call);
    for (let minute = 0; minute < 2; minute += 1) {
      await letClockJump(call, 60_000);
      await call.advance(4_000);
    }
    expect(dials(call)).toBe(before);
  });

  it("still knows a night with a closed lid when it sees one", async () => {
    const call = await inCall();
    hideTab();
    call.cut();
    await secondsUntil(call, () => dials(call) > 1, 60_000);
    await call.advance(1_000);
    const before = dials(call);
    call.restoreNetwork();
    await letClockJump(call, 3_600_000);
    await call.advance(1_000);
    expect(dials(call)).toBeGreaterThan(before);
    expect(call.socket?.connected).toBe(true);
  });
});

describe("somebody who knocks", () => {
  it("keeps the place in the waiting room when the laptop hung", async () => {
    rig = await startRig({ publish: true });
    rig.joinWaiting = true;
    await rig.join();
    const line = rig.socket!;
    for (const hangMs of [6_000, 30_000, 600_000]) {
      await letClockJump(rig, hangMs);
      for (let second = 0; second < 10; second += 1) {
        await rig.advance(1_000);
        expect(rig.api.isCallCutOff).toBe(false);
      }
    }
    expect(line.connected).toBe(true);
    expect(dials(rig)).toBe(1);
  });
});

describe("a call that moved to another server while the join route is slow", () => {
  it("learns the new address although the saved one keeps refusing", async () => {
    const call = await inCall();
    call.answerDelayMs = 7_000;
    call.deadServers.add(call.sfuUrl);
    call.sfuUrl = "http://spare.rig.test";
    await call.dropSocket();
    expect(await secondsUntil(call, () => Boolean(call.socket?.connected), 60_000)).toBeLessThanOrEqual(15);
    expect(call.joinRequests.length).toBeLessThanOrEqual(3);
  });
});

describe("a large call in which the one person who talks is far down the list", () => {
  it("notices that their sound does not arrive", async () => {
    const call = await inCall({ publish: true, remoteProducers: 24 });
    call.silenceRemotes(23);
    call.mediaFlows = false;
    const transport = call.recv!;
    await secondsUntil(call, () => transport.restartIceCalls > 0, 60_000);
  });
});

describe("who presents after a rejoin", () => {
  const rejoin = async (call: CallRig) => {
    await call.dropSocket();
    await call.advance(8_000);
    expect(call.socket?.connected).toBe(true);
    expect(dials(call)).toBe(2);
  };

  it("is nobody when the presenter stopped while this person was away", async () => {
    const call = await inCall({ remoteMedia: "screen" });
    expect(call.presentedShareId).toBe("remote-screen-0");
    call.replaceRemotes([]);
    await rejoin(call);
    expect(call.presentedShareId).toBeNull();
  });

  it("is whoever started while this person was away", async () => {
    const call = await inCall({ remoteMedia: "screen" });
    const [share] = call.replaceRemotes([]);
    call.replaceRemotes([{ ...share, producerId: "another-screen", producerUserId: "remote-7#s" }]);
    await rejoin(call);
    expect(call.presentedShareId).toBe("another-screen");
  });

  it("is nobody for a person who hides all video, so that the sound of the share is played", async () => {
    const call = await inCall({ remoteMedia: "screen", audioOnly: true });
    expect(call.presentedShareId).toBeNull();
    await rejoin(call);
    expect(call.presentedShareId).toBeNull();
  });
});

describe("a page that is gone", () => {
  it("does not go on asking for TURN credentials", async () => {
    const call = await inCall({ publish: true, ttlSeconds: 15 });
    call.provider = "down";
    call.cut({ line: false });
    await secondsUntil(call, () => call.joinRequests.length > 4, 60_000);
    await call.closePage();
    const before = call.joinRequests.length;
    await call.advance(120_000);
    expect(call.joinRequests.length - before).toBeLessThanOrEqual(1);
  });
});

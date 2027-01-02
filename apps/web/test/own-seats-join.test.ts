// @vitest-environment happy-dom
import { ALREADY_IN_CALL_ERROR } from "@conclave/meeting-core/own-seats";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startNewSession } from "../src/app/lib/utils";
import { startRig, stopRig, type CallRig } from "./call-rig";

let rig: CallRig;
beforeEach(async () => {
  rig = await startRig();
});
afterEach(() => stopRig(rig));

const asked = () => rig.joinPayloads.map(({ ownSeats }) => ownSeats);

describe("what a join says about the person's other seats", () => {
  it("asks from the card, and says so when refused", async () => {
    rig.joinRefusal = { error: ALREADY_IN_CALL_ERROR };
    await rig.join("ask");
    expect(asked()).toEqual(["ask"]);
    expect(rig.meetErrors.at(-1)).toMatchObject({ message: ALREADY_IN_CALL_ERROR });
  });

  it("does not ask for a page that joins without a card", async () => {
    await rig.join();
    expect(asked()).toEqual([undefined]);
  });

  it("sends the choice with the join, and never again with a reconnect", async () => {
    await rig.join("switch");
    await rig.dropSocket();
    await rig.advance(10_000);
    expect(asked()).toEqual(["switch", undefined]);
  });

  it("does not ask when a reconnect starts over under another identity", async () => {
    await stopRig(rig);
    rig = await startRig({ identity: "guest-a", ttlSeconds: 30 });
    await rig.join("switch");
    await rig.advance(31_000);
    rig.identity = "account-a";
    await rig.dropSocket();
    await rig.advance(10_000);
    expect(rig.identityChanges).toEqual(["account-a"]);
    await rig.join();
    expect(asked()).toEqual(["switch", undefined]);
  });

  it("joins as another device after a refusal, on a connection of its own", async () => {
    rig.joinRefusal = { error: ALREADY_IN_CALL_ERROR };
    await rig.join("ask");
    const refused = rig.socket;
    rig.joinRefusal = null;
    rig.refs.sessionIdRef.current = startNewSession();
    await rig.join("beside");
    expect(rig.meetErrors.at(-1)).toBeNull();
    expect(asked()).toEqual(["ask", "beside"]);
    expect(rig.socket).not.toBe(refused);
    expect(refused?.connected).toBe(false);
  });

  it("moves the call here after a refusal on the connection it has", async () => {
    rig.joinRefusal = { error: ALREADY_IN_CALL_ERROR };
    await rig.join("ask");
    rig.joinRefusal = null;
    await rig.join("switch");
    expect(rig.meetErrors.at(-1)).toBeNull();
    expect(asked()).toEqual(["ask", "switch"]);
    expect(rig.sockets).toHaveLength(1);
  });

  it("keeps the choice while the person waits to be let in", async () => {
    rig.joinWaiting = true;
    await rig.join("switch");
    rig.joinWaiting = false;
    await act(async () => rig.socket?.dispatch("joinApproved"));
    await rig.advance(1_000);
    expect(asked()).toEqual(["switch", "switch"]);
  });
});

describe("a call that moved to another tab or device", () => {
  it("ends here and does not connect again", async () => {
    await rig.join();
    await act(async () => rig.socket?.dispatch("seatMoved", { roomId: "room" }));
    await rig.dropSocket();
    await rig.advance(30_000);
    expect(rig.endings).toEqual([{ kind: "moved", detail: null }]);
    expect(rig.joinPayloads).toHaveLength(1);
  });
});

// @vitest-environment happy-dom
import { ALREADY_IN_CALL_ERROR } from "@conclave/meeting-core/own-seats";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startRig, stopRig, type CallRig } from "./call-rig";

let rig: CallRig;
beforeEach(async () => {
  rig = await startRig();
});
afterEach(() => stopRig(rig));

const asked = () => rig.joinPayloads.map(({ ownSeats }) => ownSeats);

describe("what a join says about the person's other seats", () => {
  it("asks unless the person has chosen, and says so when refused", async () => {
    rig.joinRefusal = { error: ALREADY_IN_CALL_ERROR };
    await rig.join();
    expect(asked()).toEqual(["ask"]);
    expect(rig.meetErrors.at(-1)).toMatchObject({ message: ALREADY_IN_CALL_ERROR });
  });

  it("sends the choice with the join, and never again with a reconnect", async () => {
    await rig.join("switch");
    await rig.dropSocket();
    await rig.advance(10_000);
    expect(asked()).toEqual(["switch", undefined]);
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

// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { startRig, stopRig, type CallRig } from "./call-rig";

let rig: CallRig | null = null;
afterEach(async () => {
  await stopRig(rig);
  rig = null;
});

const endCall = async (answer: CallRig["endRoomAnswer"]) => {
  const call = (rig = await startRig());
  await call.join();
  call.endRoomAnswer = answer;
  await act(async () => void call.api.endRoomForEveryone());
  return call;
};
const shownError = (call: CallRig) => call.meetErrors.at(-1);
const NOT_ENDED = { message: "The call hasn't ended. Try again." };

describe("ending the call for everyone", () => {
  it("is over as soon as the server says so, with nothing reported as lost", async () => {
    const call = await endCall("ends");
    await call.advance(6_000);
    expect(call.endings).toEqual(["endedByMe"]);
    expect(shownError(call)).toBeNull();
    expect(call.log.filter((line) => line.includes("acknowledgement"))).toEqual([]);
  });

  it("tells the host when the server refuses", async () => {
    const call = await endCall("refuses");
    expect(shownError(call)).toMatchObject(NOT_ENDED);
    expect(call.endings).toEqual([]);
  });

  it("tells the host when no answer comes, and still ends if it comes late", async () => {
    const call = await endCall("nothing");
    expect(shownError(call)).toBeNull();
    await call.advance(5_000);
    expect(shownError(call)).toMatchObject(NOT_ENDED);

    await act(async () => call.socket?.dispatch("roomEnded", { message: "Bye", endedBy: "viewer#session" }));
    expect(call.endings).toEqual(["endedByMe"]);
    expect(shownError(call)).toBeNull();
  });
});

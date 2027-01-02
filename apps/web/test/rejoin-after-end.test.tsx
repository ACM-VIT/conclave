// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { forgetJoinedRoom, getJoinedRoom, rememberJoinedRoom } from "../src/app/lib/joined-room";
import { ROOM, startRig, stopRig, type CallRig } from "./call-rig";

let rig: CallRig | null = null;
afterEach(async () => {
  await stopRig(rig);
  rig = null;
  forgetJoinedRoom();
});

const ended = (message: string, endedBy = "person_host#s") => ({
  error: message,
  roomEnded: { roomId: ROOM, message, endedBy },
});
const THE_USUAL = "This meeting has been ended by the host.";

const dropAsItEnds = async (refusal: ReturnType<typeof ended>) => {
  rig = await startRig();
  await rig.join();
  expect(getJoinedRoom(ROOM)).not.toBeNull();
  rig.joinRefusal = refusal;
  await rig.dropSocket();
  await rig.advance(60_000);
  return rig;
};

describe("a connection that dropped as the host ended the meeting", () => {
  it.each([
    [THE_USUAL, null],
    ["Thanks, everyone", "Thanks, everyone"],
  ])("shows the ended screen on the first answer and stops rejoining: %s", async (message, detail) => {
    const call = await dropAsItEnds(ended(message));
    expect(call.endings).toEqual([{ kind: "endedByHost", detail, endedBy: "person_host#s" }]);
    expect(call.joinPayloads).toHaveLength(2);
    expect(call.meetErrors.at(-1)).toBeNull();
    expect(call.api.reconnectPhase).toBeNull();
    expect(getJoinedRoom(ROOM)).toBeNull();
  });

  it("finishes as ended by this person when they ended it themselves", async () => {
    const call = await dropAsItEnds(ended(THE_USUAL, "viewer#session"));
    expect(call.endings).toEqual(["endedByMe"]);
  });

  it("shows the ended screen if the meeting ends just after a guest is admitted", async () => {
    const call = rig = await startRig();
    call.joinWaiting = true;
    await call.join();
    const socket = call.socket!;
    call.joinRefusal = ended("Thanks, everyone");
    await act(async () => socket.dispatch("joinApproved"));
    await call.advance(1_000);

    expect(call.joinPayloads).toHaveLength(2);
    expect(call.endings).toEqual([
      { kind: "endedByHost", detail: "Thanks, everyone", endedBy: "person_host#s" },
    ]);
    expect(call.meetErrors.at(-1)).toBeNull();
    expect(socket.connected).toBe(false);
  });

  it("sends no pass from the ended meeting the next time the code is joined after a reload", async () => {
    rememberJoinedRoom(ROOM, "pass-from-the-ended-meeting");
    rig = await startRig();
    rig.joinRefusal = ended(THE_USUAL);
    await expect(rig.join()).resolves.toBeUndefined();
    expect(rig.meetErrors.at(-1)).toMatchObject({ code: "MEETING_ENDED", message: THE_USUAL });
    rig.joinRefusal = null;
    await rig.join();
    expect(rig.joinPayloads.map(({ roomRecoveryPass }) => roomRecoveryPass)).toEqual([
      "pass-from-the-ended-meeting",
      undefined,
    ]);
  });
});

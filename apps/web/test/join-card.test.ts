import { ALREADY_IN_CALL_ERROR } from "@conclave/meeting-core/own-seats";
import { ASKED_TOO_OFTEN_ERROR, KEPT_OUT_ERROR } from "@conclave/meeting-core/waiting-room";
import { describe, expect, it } from "vitest";
import {
  READY_TO_JOIN,
  joinCardAnnouncement,
  joinCardPhase,
  joinCardWords,
  meetingOwnsMedia,
  type JoinCardPhase,
} from "../src/app/lib/join-card";
import { settledConnectionState } from "../src/app/lib/knocking";
import { declinedNotice, endedNotice, removedNotice } from "../src/app/lib/setup-notice";
import type { ConnectionState } from "../src/app/lib/types";
import { createMeetError } from "../src/app/lib/utils";

type Input = Parameters<typeof joinCardPhase>[0];

const at = (changes: Partial<Input> = {}): JoinCardPhase =>
  joinCardPhase({
    action: null,
    connectionState: "disconnected",
    settledState: "disconnected",
    waitingRoom: null,
    notice: null,
    inviteCode: null,
    error: null,
    ...changes,
  });

const through = (states: ConnectionState[], changes: Partial<Input> = {}): string[] => {
  let settledState: ConnectionState = "disconnected";
  return states.map((connectionState) => {
    settledState = settledConnectionState(settledState, connectionState);
    return at({ action: "join", connectionState, settledState, ...changes }).kind;
  });
};

const ONTO_THE_PAGE = { isRoutedRoom: true, isSlow: false, showsWhoToWaitFor: true };
const ASKED = { roomId: "room", message: "Asked", hostPresent: true, hostName: "Mira" };

describe("what the join card is doing", () => {
  it("joins, waits and stays waiting while the connection comes back", () => {
    expect(
      through(["disconnected", "connecting", "connected", "joining", "waiting", "reconnecting", "joining"]),
    ).toEqual(["joining", "joining", "joining", "joining", "waiting", "waiting", "waiting"]);
  });

  it("keeps joining when a camera problem is reported on the way in", () => {
    const error = createMeetError(new Error("Requested device not found"));
    expect(at({ action: "join", connectionState: "joining", error }).kind).toBe("joining");
  });

  it("asks for the invite code during a join", () => {
    expect(at({ action: "join", connectionState: "joining", inviteCode: { wasWrong: true } })).toEqual({
      kind: "inviteCode",
      wasWrong: true,
    });
  });

  it("says who can let the person in, and does not promise a host it was not told about", () => {
    expect(at({ connectionState: "waiting", settledState: "waiting", waitingRoom: ASKED })).toMatchObject({
      kind: "waiting",
      waitingFor: { hostPresent: true, hostName: "Mira" },
    });
    expect(at({ connectionState: "waiting", settledState: "waiting" })).toEqual({
      kind: "waiting",
      waitingFor: { hostPresent: true, hostName: null },
    });
  });

  it("goes back to the start when the meeting ends or the host removes the person", () => {
    for (const notice of [endedNotice(null), endedNotice("Thanks"), removedNotice()]) {
      expect(at({ action: "join", notice })).toEqual(READY_TO_JOIN);
    }
  });

  it("names the host who declined", () => {
    expect(at({ action: "join", notice: declinedNotice("Mira") })).toEqual({
      kind: "declined",
      reason: "Mira declined your request.",
    });
    expect(at({ action: "join", notice: declinedNotice(null) })).toEqual({
      kind: "declined",
      reason: "Your request was declined.",
    });
  });

  it("treats asking too often as still not let in", () => {
    const error = createMeetError(new Error(ASKED_TOO_OFTEN_ERROR));
    expect(at({ action: "join", connectionState: "error", error })).toEqual({
      kind: "declined",
      reason: ASKED_TOO_OFTEN_ERROR,
    });
  });

  it("tells somebody who is in the call already, by the server's refusal", () => {
    const error = createMeetError(new Error(ALREADY_IN_CALL_ERROR));
    expect(at({ action: "join", connectionState: "error", error })).toEqual({ kind: "alreadyInCall" });
  });

  it("tells a removed person who can change that", () => {
    const error = createMeetError(new Error(KEPT_OUT_ERROR));
    expect(at({ action: "join", connectionState: "error", error })).toMatchObject({
      kind: "failed",
      reason: "A host has to let you back in.",
    });
  });

  it("tells a code no meeting has from a failed join", () => {
    const missing = createMeetError(new Error("No room found."));
    expect(missing).toEqual({ code: "ROOM_NOT_FOUND", message: "No room found.", recoverable: true });
    expect(at({ action: "join", connectionState: "error", error: missing }).kind).toBe("notFound");
    const lost = createMeetError(new Error("Connection lost"));
    expect(at({ action: "new", connectionState: "error", error: lost })).toMatchObject({
      kind: "failed",
      action: "new",
    });
  });

  it.each([
    ["websocket error", "Check your connection."],
    ["xhr poll error", "Check your connection."],
    ["", "Check your connection."],
    ["Guests are not allowed in this meeting.", "Guests are not allowed in this meeting."],
  ])("explains %j to a person", (message, reason) => {
    expect(
      at({ action: "join", connectionState: "error", error: { code: "UNKNOWN", message, recoverable: true } }),
    ).toMatchObject({ kind: "failed", reason });
  });

  it("holds the camera and microphone for the meeting only between Join and the answer", () => {
    const held = (phase: JoinCardPhase) => meetingOwnsMedia(phase);
    expect(held({ kind: "joining", action: "join" })).toBe(true);
    expect(held({ kind: "inviteCode", wasWrong: false })).toBe(true);
    expect(held({ kind: "waiting", waitingFor: ASKED })).toBe(true);
    expect(held(READY_TO_JOIN)).toBe(false);
    expect(held({ kind: "declined", reason: "" })).toBe(false);
    expect(held({ kind: "notFound" })).toBe(false);
    expect(held({ kind: "failed", action: "join", reason: "" })).toBe(false);
  });
});

describe("what the card says", () => {
  it("does not change its heading for a join that is not slow", () => {
    expect(joinCardWords({ kind: "joining", action: "join" }, ONTO_THE_PAGE)).toEqual(
      joinCardWords(READY_TO_JOIN, ONTO_THE_PAGE),
    );
  });

  it.each([
    ["Mira", "Mira can let you in."],
    [null, "Someone in the call can let you in."],
  ])("names %s to a signed-in person, whose card has no row for it", (hostName, detail) => {
    const phase: JoinCardPhase = { kind: "waiting", waitingFor: { hostPresent: true, hostName } };
    expect(joinCardWords(phase, { ...ONTO_THE_PAGE, showsWhoToWaitFor: false }).detail).toBe(detail);
  });

  it("says nobody is there when nobody can answer", () => {
    const phase: JoinCardPhase = { kind: "waiting", waitingFor: { hostPresent: false, hostName: null } };
    expect(joinCardWords(phase, ONTO_THE_PAGE)).toEqual({
      title: "No one is here yet",
      detail: "We'll ask to join when someone arrives.",
    });
  });
});

describe("what a screen reader hears", () => {
  const hears = (phase: JoinCardPhase, changes = {}) =>
    joinCardAnnouncement(phase, { isSlow: false, showsWhoToWaitFor: true, ...changes });

  it("is silent until something happens, then says each change once and in full", () => {
    expect(hears(READY_TO_JOIN)).toBe("");
    expect(hears({ kind: "joining", action: "join" })).toBe("Joining the meeting.");
    expect(hears({ kind: "joining", action: "new" })).toBe("Starting the meeting.");
    expect(hears({ kind: "joining", action: "join" }, { isSlow: true })).toBe(
      "Still joining. This is taking longer than usual.",
    );
    expect(hears({ kind: "inviteCode", wasWrong: false })).toBe(
      "Enter the invite code. This meeting asks for one.",
    );
    expect(hears({ kind: "inviteCode", wasWrong: true })).toBe("That invite code isn't right.");
    expect(hears({ kind: "waiting", waitingFor: ASKED })).toBe(
      "Asking to join. Mira can let you in. No one can see or hear you yet.",
    );
    expect(hears({ kind: "waiting", waitingFor: { hostPresent: false, hostName: null } })).toBe(
      "No one is here yet. We'll ask to join when someone arrives.",
    );
    expect(hears({ kind: "declined", reason: "Mira declined your request." })).toBe(
      "You weren't let in. Mira declined your request.",
    );
  });

  it("names who can let a signed-in person in once, not twice", () => {
    expect(hears({ kind: "waiting", waitingFor: ASKED }, { showsWhoToWaitFor: false })).toBe(
      "Asking to join. Mira can let you in.",
    );
  });
});

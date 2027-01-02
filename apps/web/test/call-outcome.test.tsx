// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetingOutcomeScreen from "../src/app/components/MeetingOutcomeScreen";
import {
  callLength,
  listCallPeople,
  nameOfEndingHost,
  reconnectEndedCall,
  type CallOutcome,
  type CallOutcomeKind,
} from "../src/app/lib/call-outcome";

const NAMES: Record<string, string> = {
  "mira#1": "Mira Sen",
  "tom#1": "Tom Reyes",
  "ana#1": "Ana Duarte",
  "you#1": "Bo Lind",
};
const nameOf = (userId: string) => NAMES[userId] ?? userId;

const peopleIn = (...userIds: string[]) =>
  listCallPeople({
    userIds,
    myUserId: "you#1",
    hostUserIds: new Set(["mira#1"]),
    nameOf,
  });

const outcome = (kind: CallOutcomeKind, changes: Partial<CallOutcome> = {}): CallOutcome => ({
  kind,
  roomId: "abc-defg-hij",
  detail: null,
  hostName: null,
  people: peopleIn("tom#1", "mira#1"),
  rejoinMedia: { isMicOn: true, isCameraOn: true, isAudioOnly: false },
  durationMs: 61_000,
  ...changes,
});

let container: HTMLDivElement;
let root: Root;

const title = () => container.querySelector("h1")?.textContent;
const labelOf = (button: Element) => button.getAttribute("aria-label") ?? button.textContent;
const buttons = () => Array.from(container.querySelectorAll("button")).map(labelOf);

async function render(value: CallOutcome) {
  const onRejoin = vi.fn();
  const onReturnHome = vi.fn();
  const onRate = vi.fn();
  await act(async () =>
    root.render(
      <MeetingOutcomeScreen
        outcome={value}
        onRejoin={onRejoin}
        onReturnHome={onReturnHome}
        onRate={onRate}
      />,
    ),
  );
  return { onRejoin, onReturnHome, onRate };
}

const click = async (label: string) => {
  const button = Array.from(container.querySelectorAll("button")).find(
    (candidate) => labelOf(candidate) === label,
  );
  if (!button) throw new Error(`No button labelled ${label}`);
  await act(async () => button.click());
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the card after a call", () => {
  it("offers Rejoin, Home and a rating after you leave, and moves focus to its heading", async () => {
    const { onRejoin, onReturnHome } = await render(outcome("left"));

    expect(title()).toBe("You left the meeting");
    expect(document.activeElement).toBe(container.querySelector("h1"));
    expect(container.textContent).toContain("1 minute");
    expect(container.textContent).toContain("How was the call?");
    await click("Rejoin");
    await click("Home");
    expect(onRejoin).toHaveBeenCalledTimes(1);
    expect(onReturnHome).toHaveBeenCalledTimes(1);
  });

  it("asks someone who lost their connection to rejoin and does not ask for a rating", async () => {
    await render(outcome("connectionLost"));

    expect(title()).toBe("You lost your connection");
    expect(container.textContent).toContain("Check your connection, then rejoin.");
    expect(buttons()).toEqual(["Rejoin", "Home"]);
  });

  it("says where a moved call went on, and offers the way back", async () => {
    await render(outcome("moved", { rejoinMedia: null }));

    expect(title()).toBe("Your call moved");
    expect(container.textContent).toContain("You're in it in another tab or on another device.");
    expect(buttons()).toEqual(["Rejoin", "Home"]);
  });

  it("gives the server's own reason when it refused to take the person back", async () => {
    await render(outcome("connectionLost", { detail: "Guests are not allowed in this meeting." }));

    expect(container.textContent).toContain("Guests are not allowed in this meeting.");
    expect(container.textContent).not.toContain("Check your connection");
  });

  it.each<[CallOutcomeKind, string | null, string]>([
    ["endedByHost", "Mira Sen", "Mira Sen ended the meeting"],
    ["endedByHost", null, "The host ended the meeting"],
    ["endedByYou", null, "You ended the meeting"],
    ["removed", null, "You were removed"],
  ])("offers only the way home when %s (host: %s)", async (kind, hostName, expected) => {
    await render(outcome(kind, { hostName }));

    expect(title()).toBe(expected);
    expect(buttons()).not.toContain("Rejoin");
    expect(buttons()).toContain("Home");
  });

  it("does not list the people or ask for a rating when you were removed", async () => {
    await render(outcome("removed", { detail: "Please rejoin from the lobby link" }));

    expect(container.textContent).toContain("Please rejoin from the lobby link");
    expect(container.textContent).not.toContain("Mira Sen");
    expect(buttons()).toEqual(["Home"]);
  });

  it("shows the goodbye and nothing about the call if the guest never got in", async () => {
    await render(outcome("endedByHost", { detail: "Thanks, everyone", durationMs: null }));

    expect(title()).toBe("The host ended the meeting");
    expect(container.textContent).toContain("Thanks, everyone");
    expect(container.textContent).not.toContain("Mira Sen");
    expect(buttons()).toEqual(["Home"]);
  });

  it("records one rating and says thanks", async () => {
    const { onRate } = await render(outcome("left"));

    await click("4 of 5, Good");
    await click("1 of 5, Very bad");

    expect(onRate).toHaveBeenCalledExactlyOnceWith(4);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Thanks for the feedback.");
  });

  it("never asks anyone to agree to the terms again", async () => {
    await render(outcome("left"));
    expect(container.textContent).not.toContain("you agree");
  });
});

describe("the people who were in the call", () => {
  const listed = () =>
    Array.from(container.querySelectorAll("ul[aria-labelledby] > li")).map((row) => row.textContent);

  it("puts the host first and you last", async () => {
    await render(outcome("left"));
    expect(listed()).toEqual([
      expect.stringMatching(/Mira SenHost$/),
      expect.stringMatching(/Tom Reyes$/),
      expect.stringMatching(/Bo LindYou$/),
    ]);
  });

  it.each<CallOutcomeKind>(["left", "connectionLost", "endedByYou", "endedByHost"])(
    "says who was there, not who is there, once the call is over for you (%s)",
    async (kind) => {
      await render(outcome(kind));
      const labelId = container.querySelector("ul")?.getAttribute("aria-labelledby");
      expect(document.getElementById(labelId ?? "")?.textContent).toBe("Who was in the call");
    },
  );

  it("lists everyone, however many there were", async () => {
    const crowd = Array.from({ length: 38 }, (_, index) => `Guest ${index + 1}`);
    await render(outcome("left", { people: peopleIn("mira#1", ...crowd) }));

    expect(listed()).toHaveLength(40);
    expect(listed()[0]).toMatch(/Mira SenHost$/);
    expect(listed()[38]).toContain("Guest 38");
    expect(listed()[39]).toMatch(/Bo LindYou$/);
  });

  it("lists you once even when the server also counts you", () => {
    expect(peopleIn("you#1", "mira#1").map(({ id }) => id)).toEqual(["mira#1", "you#1"]);
  });
});

describe("who ended the call", () => {
  it("is the person the server names, else the host you can see, never you", () => {
    const people = peopleIn("mira#1", "tom#1");
    expect(nameOfEndingHost(people, "tom#1")).toBe("Tom Reyes");
    expect(nameOfEndingHost(people, "gone#1")).toBe("Mira Sen");
    expect(nameOfEndingHost(people, "you#1")).toBe("Mira Sen");
    expect(nameOfEndingHost(peopleIn("tom#1"), null)).toBeNull();
  });
});

it.each([
  [0, "Less than a minute"],
  [59_999, "Less than a minute"],
  [60_000, "1 minute"],
  [42 * 60_000, "42 minutes"],
  [60 * 60_000, "1 hour"],
  [125 * 60_000, "2 hours 5 minutes"],
])("says how long a call of %i ms was", (durationMs, words) => {
  expect(callLength(durationMs)).toBe(words);
});

describe("a reconnect that gave up", () => {
  const lost = {
    phase: "failed",
    connectionState: "error",
    wasInCall: true,
    showsOutcome: true,
  } as const;

  it("ends the call only once it has given up, for someone who was in it", () => {
    expect(reconnectEndedCall(lost)).toBe(true);
    expect(reconnectEndedCall({ ...lost, phase: "waiting", connectionState: "reconnecting" })).toBe(false);
    expect(reconnectEndedCall({ ...lost, connectionState: "reconnecting" })).toBe(false);
    expect(reconnectEndedCall({ ...lost, wasInCall: false })).toBe(false);
    expect(reconnectEndedCall({ ...lost, phase: null })).toBe(false);
  });

  it("leaves a webinar viewer on their page", () => {
    expect(reconnectEndedCall({ ...lost, showsOutcome: false })).toBe(false);
  });
});

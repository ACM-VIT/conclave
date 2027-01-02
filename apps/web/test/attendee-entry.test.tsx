// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AttendeeEntry from "../src/app/components/AttendeeEntry";
import { WEBINAR_START_CHECK_MS } from "../src/app/lib/attendee-entry";
import { READY_TO_JOIN, declinedReason, type JoinCardPhase } from "../src/app/lib/join-card";
import { endedNotice, movedNotice, removedNotice } from "../src/app/lib/setup-notice";

type Props = ComponentProps<typeof AttendeeEntry>;

const WEBINAR = {
  title: "Design systems in practice",
  hostName: "Samuel",
  startsAt: Date.UTC(2030, 0, 1, 14),
};
const JOINING: JoinCardPhase = { kind: "joining", action: "join" };
const NOT_LIVE: JoinCardPhase = {
  kind: "failed",
  action: "join",
  reason: "Webinar is not live.",
};

let container: HTMLDivElement;
let root: Root;
const onInviteCode = vi.fn();
const onRetry = vi.fn();

const show = (changes: Partial<Props> = {}) =>
  act(async () =>
    root.render(
      <AttendeeEntry
        phase={READY_TO_JOIN}
        notice={null}
        hasLeft={false}
        isWebinar
        webinar={WEBINAR}
        onInviteCode={onInviteCode}
        onRetry={onRetry}
        {...changes}
      />,
    ),
  );
const actions = () =>
  Array.from(container.querySelectorAll("section a, section button")).map((el) => el.textContent);
const heard = () => container.querySelector('[role="status"]')?.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a webinar that has not started", () => {
  it("tries again every 15 seconds and keeps the same card while it does", async () => {
    await show({ phase: NOT_LIVE });
    const card = container.querySelector("section");
    expect(card?.textContent).toContain("Starting soon");
    expect(card?.textContent).toContain("Samuel is getting ready.");
    expect(actions()).toEqual(["Leave"]);

    await act(async () => vi.advanceTimersByTimeAsync(WEBINAR_START_CHECK_MS - 1));
    expect(onRetry).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await show({ phase: JOINING });
    expect(container.querySelector("section")).toBe(card);
    expect(card?.textContent).toContain("Starting soon");
    await act(async () => vi.advanceTimersByTimeAsync(WEBINAR_START_CHECK_MS));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await show({ phase: NOT_LIVE });
    await act(async () => vi.advanceTimersByTimeAsync(WEBINAR_START_CHECK_MS));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("stops trying once the person has gone", async () => {
    await show({ phase: NOT_LIVE });
    await act(async () => root.render(null));
    await act(async () => vi.advanceTimersByTimeAsync(WEBINAR_START_CHECK_MS * 2));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("is also what a scheduled webinar shows before its room exists, but an unknown link is not found", async () => {
    await show({ phase: { kind: "notFound" } });
    expect(container.textContent).toContain("Starting soon");
    await show({ phase: { kind: "notFound" }, webinar: null });
    expect(container.querySelector("h1")?.textContent).toBe("Webinar not found");
    expect(actions()).toEqual(["Home"]);
  });
});

describe("a webinar viewer who is not in the webinar", () => {
  it.each<[string, Partial<Props>, string, string[]]>([
    ["it ended", { notice: endedNotice(null) }, "Ended. Ask Samuel for a recording.", ["Home"]],
    ["it ended with a message", { notice: endedNotice("Thanks") }, "Ended. Thanks", ["Home"]],
    [
      "the host removed them",
      { notice: removedNotice() },
      "You were removed. The host removed you from this meeting.",
      ["Home"],
    ],
    [
      "they opened it in a copy of the tab",
      { notice: movedNotice() },
      "Your webinar moved. You're in it in another tab or on another device.",
      ["Rejoin", "Home"],
    ],
    ["they left", { hasLeft: true }, "You left the webinar.", ["Rejoin", "Home"]],
    [
      "they were declined",
      { phase: { kind: "declined", reason: declinedReason("Samuel") } },
      "You weren't let in. Samuel declined your request.",
      ["Ask again", "Home"],
    ],
    [
      "the connection failed",
      { phase: { kind: "failed", action: "join", reason: "Check your connection." } },
      "Couldn't join. Check your connection.",
      ["Try again", "Home"],
    ],
    ["they are on the way in", { phase: JOINING }, "Joining.", ["Leave"]],
  ])("is told so when %s", async (_what, props, announcement, buttons) => {
    await show(props);
    expect(heard()).toBe(announcement);
    expect(actions()).toEqual(buttons);
  });

  it("goes back to joining after pressing Rejoin", async () => {
    await show({ hasLeft: true });
    await show({ hasLeft: true, phase: JOINING });
    expect(heard()).toBe("Joining.");
  });
});

describe("an invite code", () => {
  const type = (value: string) =>
    act(async () => {
      const input = container.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = () =>
    act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

  it("is asked for in a focused field, sent once, and asked again in the same card when it was wrong", async () => {
    await show({ phase: { kind: "inviteCode", wasWrong: false } });
    const input = container.querySelector("input");
    expect(document.activeElement).toBe(input);
    await submit();
    expect(onInviteCode).not.toHaveBeenCalled();
    await type("  sesame ");
    await submit();
    await show({ phase: JOINING });
    expect(container.querySelector("input")).toBe(input);
    expect(heard()).toBe("Joining.");
    await submit();
    expect(onInviteCode).toHaveBeenCalledExactlyOnceWith("sesame");

    await show({ phase: { kind: "inviteCode", wasWrong: true } });
    expect(container.querySelector("input")).toBe(input);
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    expect(heard()).toBe("That invite code isn't right.");
  });
});

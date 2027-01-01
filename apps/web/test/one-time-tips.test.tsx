// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ControlsBar from "../src/app/components/ControlsBar";
import OneTipPerCall from "../src/app/components/OneTipPerCall";

const noop = () => {};
const FILTERS = "New filters to check out!";
const TIPS = [FILTERS, "Watch together", "GIFs are here!", "Games are here!"];

let root: Root;
let container: HTMLDivElement;

const showCall = (options: Partial<ComponentProps<typeof ControlsBar>> = {}) =>
  act(() =>
    root.render(
      <OneTipPerCall isInCall>
        <ControlsBar
          isMuted
          isCameraOff
          isAdmin
          isScreenSharing={false}
          activeScreenShareId={null}
          isChatOpen={false}
          unreadCount={0}
          isHandRaised={false}
          reactionOptions={[]}
          onToggleMute={noop}
          onToggleCamera={noop}
          onToggleScreenShare={noop}
          onToggleChat={noop}
          onToggleHandRaised={noop}
          onSendReaction={noop}
          onLeave={noop}
          onToggleVideoEffects={noop}
          onAudioInputDeviceChange={noop}
          onVideoInputDeviceChange={noop}
          onOpenWatch={noop}
          onToggleGames={noop}
          {...options}
        />
      </OneTipPerCall>,
    ),
  );

const openPage = () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
};

const leaveCall = () => act(() => root.render(<OneTipPerCall isInCall={false}>{null}</OneTipPerCall>));

const closePage = () => {
  act(() => root.unmount());
  container.remove();
};

const tipsOver = (seconds: number) => {
  const shown = new Set<string>();
  for (let second = 0; second < seconds; second += 1) {
    act(() => vi.advanceTimersByTime(1000));
    for (const coachmark of container.querySelectorAll('[role="status"]')) {
      const title = TIPS.find((tip) => coachmark.textContent?.includes(tip));
      if (title) shown.add(title);
    }
  }
  return [...shown];
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  openPage();
});

afterEach(() => {
  closePage();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("one-time tips", () => {
  it.each([
    ["in the same page", leaveCall],
    ["in a new page", () => { closePage(); openPage(); }],
  ])("show one in a call and another in the next call %s", (_where, startNext) => {
    showCall();
    expect(tipsOver(60)).toEqual([FILTERS]);

    startNext();
    showCall();
    expect(tipsOver(60)).toEqual(["Watch together"]);
  });

  it("show one at a time in a browser that stores nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    showCall();
    expect(tipsOver(60)).toEqual([FILTERS]);
  });

  it("come back in a later call when they were on screen only for a moment", () => {
    showCall();
    expect(tipsOver(3)).toEqual([FILTERS]);

    leaveCall();
    showCall();
    expect(tipsOver(60)).toEqual([FILTERS]);
  });

  it.each(["Reactions", "Leave call", "Audio settings", "Camera settings"])("leave room for the %s menu and do not count the time behind it", (label) => {
    showCall({ hasOthersInCall: true, onEndForEveryone: noop });
    expect(tipsOver(3)).toEqual([FILTERS]);
    const control = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    act(() => control.click());
    expect(tipsOver(20)).toEqual([]);

    act(() => control.click());
    expect(tipsOver(5)).toEqual([FILTERS]);
  });
});

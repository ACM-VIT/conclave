// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ControlsBar from "../src/app/components/ControlsBar";

const noop = () => {};
const onLeave = vi.fn();
const onEndForEveryone = vi.fn();
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
    if (!this.closest('[style*="visibility: hidden"]')) focus.call(this);
  });
  onLeave.mockClear();
  onEndForEveryone.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const showBar = ({ isHost, withOthers }: { isHost: boolean; withOthers: boolean }) =>
  act(async () =>
    root.render(
      <ControlsBar
        isMuted
        isCameraOff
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
        isAdmin={isHost}
        hasOthersInCall={withOthers}
        onLeave={onLeave}
        onEndForEveryone={onEndForEveryone}
      />,
    ),
  );

const leaveButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Leave call"]')!;
const choices = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const press = (element: HTMLElement, detail = 1) =>
  act(async () => void element.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })));
const key = (name: string) =>
  act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));

describe("the Leave button", () => {
  it("asks a host with others in the call, and does what each choice says", async () => {
    await showBar({ isHost: true, withOthers: true });
    await press(leaveButton());
    expect(onLeave).not.toHaveBeenCalled();
    expect(choices().map((choice) => choice.textContent)).toEqual(["Leave call", "End call for everyone"]);

    await press(choices()[1]);
    expect(onEndForEveryone).toHaveBeenCalledOnce();
    expect(onLeave).not.toHaveBeenCalled();
    expect(choices()).toEqual([]);

    await press(leaveButton());
    await press(choices()[0]);
    expect(onLeave).toHaveBeenCalledOnce();
    expect(onEndForEveryone).toHaveBeenCalledOnce();
  });

  it("works from the keyboard and gives the focus back on Escape", async () => {
    await showBar({ isHost: true, withOthers: true });
    leaveButton().focus();
    await press(leaveButton(), 0);
    expect(document.activeElement).toBe(choices()[0]);
    await key("ArrowDown");
    expect(document.activeElement).toBe(choices()[1]);

    await key("Escape");
    expect(choices()).toEqual([]);
    expect(document.activeElement).toBe(leaveButton());
  });

  it("closes on a second press but stays open for a double click", async () => {
    await showBar({ isHost: true, withOthers: true });
    await press(leaveButton(), 1);
    await press(leaveButton(), 2);
    expect(choices()).toHaveLength(2);
    await press(leaveButton(), 1);
    expect(choices()).toEqual([]);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it.each([
    ["a host who is alone", { isHost: true, withOthers: false }],
    ["a guest", { isHost: false, withOthers: true }],
  ])("leaves in one press for %s", async (_who, call) => {
    await showBar(call);
    await press(leaveButton());
    expect(onLeave).toHaveBeenCalledOnce();
  });
});

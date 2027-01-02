// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PresentInsteadDialog from "../src/app/components/PresentInsteadDialog";
import { usePresentInstead } from "../src/app/hooks/usePresentInstead";
import { findScreenShareBlock } from "../src/app/lib/screen-share-block";
import { createInCallRig, installMediaWorld, World, type InCallRig } from "./in-call-rig";

const OLD_SHARE_CLEANED_UP_MS = 1700;

describe("taking over presenting in a call", () => {
  let world: World;
  let rig: InCallRig;

  beforeEach(async () => {
    world = new World();
    installMediaWorld(world);
    rig = await createInCallRig(world);
    await act(async () => rig.rig().socket.joinRoom());
    await rig.settle();
    await act(async () => {
      rig.rig().refs.producerMapRef.current.set("priya-screen", { userId: "priya", kind: "video", type: "screen" });
      rig.rig().state.setActiveScreenShareId("priya-screen");
    });
  });

  afterEach(() => {
    world.releaseAll();
    rig.unmount();
    vi.unstubAllGlobals();
  });

  const takeOver = async () => {
    await act(async () => rig.rig().media.toggleScreenShare("priya"));
    await rig.settle();
  };
  const sharesAsked = () =>
    world.socketEvents
      .filter(({ event }) => event === "produce")
      .map(({ payload }) => (payload as { appData: Record<string, unknown> }).appData)
      .filter(({ type }) => type === "screen");

  it("keeps showing the new share after the first one is cleaned up", async () => {
    await takeOver();
    expect(sharesAsked()).toEqual([expect.objectContaining({ takeOverFrom: "priya" })]);
    const mine = rig.rig().refs.screenProducerRef.current?.id;
    expect(mine).toBeTruthy();

    await act(async () => {
      rig.dispatch("producerClosed", { producerId: "priya-screen", producerUserId: "priya", roomId: "test-room" });
      await new Promise((resolve) => setTimeout(resolve, OLD_SHARE_CLEANED_UP_MS));
    });

    expect(rig.rig().state.activeScreenShareId).toBe(mine);
  });

  it("changes nothing when the system picker is cancelled", async () => {
    vi.mocked(navigator.mediaDevices.getDisplayMedia).mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }),
    );

    await takeOver();

    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledOnce();
    expect(sharesAsked()).toEqual([]);
    expect(rig.rig().state.activeScreenShareId).toBe("priya-screen");
    expect(rig.rig().state.meetError).toBeNull();
  });

  it("says so and stops the capture when somebody else was quicker", async () => {
    world.refusals.set("produce", 10);
    world.refusalMessages.set("produce", "Screen is already being shared");

    await takeOver();

    expect(rig.rig().state.meetError?.message).toBe("Someone else is presenting now");
    expect(sharesAsked()).toHaveLength(1);
    expect(world.tracks.filter(({ source }) => source === "screen").map(({ readyState }) => readyState)).toEqual(["ended"]);
    expect(rig.rig().state.isScreenSharing).toBe(false);
  });
});

describe("the share button while somebody presents", () => {
  let host: HTMLDivElement;
  let root: Root;
  const toggleScreenShare = vi.fn(async () => {});

  type Mode = { isWatching?: boolean; isAudioOnly?: boolean };

  function Call({ presenterId, isWatching = false, isAudioOnly = false }: Mode & { presenterId: string | null }) {
    const { isAsking, shareScreen, answer } = usePresentInstead({
      presenterId,
      isBlocked: findScreenShareBlock({ isScreenSharing: false, isWatching, isAudioOnly }) !== null,
      toggleScreenShare,
    });
    return (
      <>
        <button type="button" onClick={shareScreen}>Share screen</button>
        {isAsking ? <PresentInsteadDialog presenterName="Priya" answer={answer} /> : null}
      </>
    );
  }

  const show = (presenterId: string | null, mode?: Mode) =>
    act(async () => root.render(<Call presenterId={presenterId} {...mode} />));
  const press = (label: string) =>
    act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === label)?.click());
  const dialog = () => host.querySelector("[role=dialog]")?.textContent ?? null;

  beforeEach(() => {
    installMediaWorld(new World());
    toggleScreenShare.mockClear();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("asks once by name, and only Present starts the takeover", async () => {
    await show("priya");
    await press("Share screen");
    expect(dialog()).toContain("Priya is presenting.");

    await press("Cancel");
    expect(dialog()).toBeNull();
    expect(toggleScreenShare).not.toHaveBeenCalled();

    await press("Share screen");
    await press("Present");
    expect(dialog()).toBeNull();
    expect(toggleScreenShare.mock.calls).toEqual([["priya"]]);
  });

  it("drops the question when the presenter stops, and does not bring it back", async () => {
    await show("priya");
    await press("Share screen");
    await show(null);
    expect(dialog()).toBeNull();

    await show("priya");
    expect(dialog()).toBeNull();
  });

  it.each([{ isAudioOnly: true }, { isWatching: true }])("asks nobody who cannot share: %o", async (mode) => {
    await show("priya", mode);
    await press("Share screen");
    expect(dialog()).toBeNull();

    await show("priya");
    await press("Share screen");
    await show("priya", mode);
    expect(dialog()).toBeNull();
  });
});

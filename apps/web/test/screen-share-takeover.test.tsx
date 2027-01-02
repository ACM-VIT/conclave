// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PresentInsteadDialog from "../src/app/components/PresentInsteadDialog";
import { usePresentInstead } from "../src/app/hooks/usePresentInstead";
import { findScreenShareBlock } from "../src/app/lib/screen-share-block";
import { createInCallRig, FakeStream, installMediaWorld, World, type InCallRig } from "./in-call-rig";

const OLD_SHARE_CLEANED_UP_MS = 1700;
const STALL_CHECK_MS = 2000;
const AMARA = { userId: "amara", displayName: "Amara" };

describe("taking over presenting in a call", () => {
  let world: World;
  let rig: InCallRig;

  beforeEach(async () => {
    world = new World();
    installMediaWorld(world);
    rig = await createInCallRig(world);
    await act(async () => rig.rig().socket.joinRoom());
    await rig.settle();
    world.otherPresenter = { userId: "priya", displayName: "Priya" };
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
  const captures = () =>
    world.tracks.filter(({ source }) => source === "screen").map(({ readyState }) => readyState);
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
    world.otherPresenter = AMARA;

    await takeOver();

    expect(rig.rig().state.meetError?.message).toBe("Amara is presenting now");
    expect(sharesAsked()).toHaveLength(1);
    expect(captures()).toEqual(["ended"]);
    expect(rig.rig().state.isScreenSharing).toBe(false);
  });

  const amaraTakesOver = () => {
    world.otherPresenter = AMARA;
    world.sfu.forEach((producer) => {
      if (producer.type === "screen") producer.closed = true;
    });
  };
  const announceAmara = () => rig.rig().state.setActiveScreenShareId("amara-screen");
  const expectShareEndedForGood = async () => {
    const asked = sharesAsked().length;
    expect(captures()).not.toContain("live");
    expect(rig.rig().state.isScreenSharing).toBe(false);
    expect(rig.rig().state.meetError).toMatchObject({ message: "Amara is presenting now", isNotice: true });
    expect(rig.rig().state.activeScreenShareId).toBe("amara-screen");

    world.otherPresenter = null;
    await rig.tick(STALL_CHECK_MS);
    await act(async () => void (await rig.rig().socket.republishScreenShare("a later recovery")));
    expect(sharesAsked()).toHaveLength(asked);
  };

  it.each<[string, () => unknown]>([
    [
      "was reconnecting",
      () => {
        rig.socket.connected = false;
        return rig.rig().refs.handleReconnectRef.current({ immediate: true });
      },
    ],
    [
      "was getting a new transport",
      () => {
        rig.rig().refs.producerTransportRef.current?.close();
        rig.rig().refs.screenProducerRef.current?.close();
        return rig.rig().socket.ensureProducerTransport();
      },
    ],
    [
      "had a stalled picture",
      () => rig.rig().socket.republishScreenShare("a stalled picture", { replaceCurrent: true }),
    ],
    [
      "had lost the share and nothing tried again yet",
      () => {
        rig.rig().refs.screenProducerRef.current?.close();
        return rig.dispatch("newProducer", {
          producerId: "amara-screen",
          producerUserId: "amara",
          kind: "video",
          type: "screen",
          roomId: "test-room",
        });
      },
    ],
  ])("ends the share for good when somebody took over while the presenter %s", async (_, recover) => {
    await takeOver();
    amaraTakesOver();
    await act(async () => {
      announceAmara();
      await recover();
    });
    await rig.settle(40);

    await expectShareEndedForGood();
  });

  it("leaves the new presenter's screen alone when the sound of the first share is still being set up", async () => {
    vi.mocked(navigator.mediaDevices.getDisplayMedia).mockResolvedValueOnce(
      new FakeStream([world.track("video", "screen"), world.track("audio", "screen")]) as unknown as MediaStream,
    );
    let pictures = 0;
    world.onProduce = () => {
      pictures += 1;
      if (pictures === 1) world.holds.add("produce");
    };
    let sharing = Promise.resolve();
    await act(async () => void (sharing = rig.rig().media.toggleScreenShare("priya")));
    await rig.settle();
    const first = rig.rig().refs.screenProducerRef.current!.id;
    expect(world.pending.map(({ hold }) => hold)).toEqual(["produce"]);

    amaraTakesOver();
    await act(async () => {
      rig.dispatch("admin:mediaEnforced", {
        roomId: "test-room",
        userId: "viewer#session",
        reason: "Amara is presenting now",
        replacedBy: AMARA,
        producers: [{ producerId: first, kind: "video", type: "screen" }],
      });
      announceAmara();
    });
    await act(async () => {
      world.releaseAll();
      await sharing;
    });

    await expectShareEndedForGood();
    expect(world.producers.filter(({ appData, closed }) => appData.type === "screen" && !closed)).toEqual([]);
  });

  it("says that the share is gone when a reconnect cannot bring it back, and keeps the new presenter's screen", async () => {
    await takeOver();
    world.refusals.set("produce", 10);
    await act(async () => {
      announceAmara();
      rig.socket.connected = false;
      await rig.rig().refs.handleReconnectRef.current({ immediate: true });
    });
    await rig.settle(40);

    expect(captures()).toEqual(["ended"]);
    expect(rig.rig().state.isScreenSharing).toBe(false);
    expect(rig.rig().state.activeScreenShareId).toBe("amara-screen");
    expect(rig.rig().state.meetError?.message).toContain("screen sharing could not be restored");
  });

  it("gives the host's reason when a host stopped the share", async () => {
    await takeOver();
    await act(async () =>
      rig.dispatch("admin:mediaEnforced", {
        roomId: "test-room",
        userId: "viewer#session",
        reason: "Screen sharing disabled by host",
        producers: [{ producerId: rig.rig().refs.screenProducerRef.current!.id, kind: "video", type: "screen" }],
      }),
    );

    expect(captures()).toEqual(["ended"]);
    expect(rig.rig().state.meetError?.message).toBe("Screen sharing disabled by host");
    expect(rig.rig().state.meetError?.isNotice).toBeFalsy();
  });
});

describe("the share button while somebody presents", () => {
  let host: HTMLDivElement;
  let root: Root;
  const toggleScreenShare = vi.fn(async () => {});

  type Mode = { isWatching?: boolean; isDisabledByHost?: boolean; isAudioOnly?: boolean };

  function Call({
    presenterId,
    isWatching = false,
    isDisabledByHost = false,
    isAudioOnly = false,
  }: Mode & { presenterId: string | null }) {
    const block = findScreenShareBlock({ isScreenSharing: false, isWatching, isDisabledByHost, isAudioOnly });
    const { isAsking, shareScreen, answer } = usePresentInstead({
      presenterId,
      isBlocked: block !== null,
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

  it("names the host as the reason before audio-only mode", () => {
    expect(
      findScreenShareBlock({ isScreenSharing: false, isWatching: false, isDisabledByHost: true, isAudioOnly: true }),
    ).toBe("host");
  });

  it.each([{ isAudioOnly: true }, { isWatching: true }, { isDisabledByHost: true }])("asks nobody who cannot share: %o", async (mode) => {
    await show("priya", mode);
    await press("Share screen");
    expect(dialog()).toBeNull();

    await show("priya");
    await press("Share screen");
    await show("priya", mode);
    expect(dialog()).toBeNull();
  });
});

// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GridLayout from "../src/app/components/GridLayout";
import MeetingInvite, {
  useMeetingInvite,
  type MeetingInvitePhase,
} from "../src/app/components/MeetingInvite";
import MeetingInfoTag from "../src/app/components/MeetingInfoTag";
import OneTipPerCall from "../src/app/components/OneTipPerCall";
import { DEFAULT_MEET_VIEW_SETTINGS } from "../src/app/lib/meet-view";
import type { Participant } from "../src/app/lib/types";

vi.mock("../src/app/components/games/GameTileOverlay", () => ({
  default: () => null,
}));

let container: HTMLDivElement;
let root: Root;
let writeText: ReturnType<typeof vi.fn>;
let gridSize = { width: 1312, height: 752 };

const button = (label: string) =>
  Array.from(container.querySelectorAll("button")).find(
    (candidate) =>
      (candidate.getAttribute("aria-label") ?? candidate.textContent?.trim()) ===
      label,
  );

const click = async (label: string) => {
  const target = button(label);
  if (!target) throw new Error(`No button labelled ${label}`);
  await act(async () => target.click());
};

const announced = () =>
  container.querySelector("[data-meeting-invite] [role=status]")?.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  gridSize = { width: 1312, height: 752 };
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-meet-view-layout")
        ? new DOMRect(0, 0, gridSize.width, gridSize.height)
        : measure.call(this);
    },
  );
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "share");
});

describe("MeetingInvite", () => {
  const renderInvite = ({
    roomId = "abc-defg-hij",
    clientId,
    phase = "empty",
    isMobile = false,
  }: {
    roomId?: string;
    clientId?: string;
    phase?: MeetingInvitePhase;
    isMobile?: boolean;
  } = {}) =>
    act(async () =>
      root.render(
        <MeetingInvite
          phase={phase}
          roomId={roomId}
          clientId={clientId}
          isMobile={isMobile}
          onDismiss={() => {}}
        />,
      ),
    );

  it("copies the whole link and announces it", async () => {
    await renderInvite();

    expect(container.textContent).toContain("No one else is here yet");
    await click("Copy link");

    expect(writeText).toHaveBeenCalledWith(
      `${location.origin}/abc-defg-hij?clientId=conclave`,
    );
    expect(button("Copied")).toBeDefined();
    expect(announced()).toBe("Meeting link copied");
  });

  it("keeps a non-default client ID in the copied link", async () => {
    await renderInvite({ clientId: "acme" });

    await click("Copy link");

    expect(writeText).toHaveBeenCalledWith(
      `${location.origin}/abc-defg-hij?clientId=acme`,
    );
  });

  it("says so when the clipboard refuses the link", async () => {
    writeText.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await renderInvite();

    await click("Copy link");

    expect(button("Try again")).toBeDefined();
    expect(announced()).toBe("Couldn't copy the meeting link");
  });

  it("keeps room for every button label, so copying never resizes the bar", async () => {
    await renderInvite();
    const labels = () =>
      Array.from(container.querySelectorAll("button span span"), (label) => label.textContent);
    const hidden = () =>
      Array.from(container.querySelectorAll("button span span.invisible"), (label) => label.textContent);
    const before = labels();
    expect(hidden()).toEqual(["Copied", "Try again"]);

    await click("Copy link");

    expect(button("Copied")).toBeDefined();
    expect(labels()).toEqual(before);
    expect(hidden()).toEqual(["Copy link", "Try again"]);
  });

  it("offers one Copy link action on desktop even when the browser can share", async () => {
    Object.defineProperty(navigator, "share", { configurable: true, value: vi.fn() });
    await renderInvite();

    expect(button("Share link")).toBeUndefined();
    expect(button("Copy link")).toBeDefined();
  });

  it("opens the share sheet on touch and copies only when sharing fails", async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
      .mockRejectedValueOnce(new DOMException("no target", "NotAllowedError"));
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    await renderInvite({ isMobile: true });

    await click("Share link");
    expect(share).toHaveBeenCalledWith({
      title: "Join my Conclave meeting",
      url: `${location.origin}/abc-defg-hij?clientId=conclave`,
    });
    expect(writeText).not.toHaveBeenCalled();

    await click("Share link");
    expect(writeText).toHaveBeenCalledWith(
      `${location.origin}/abc-defg-hij?clientId=conclave`,
    );
    expect(button("Copied")).toBeDefined();
  });

  it("never builds a link for a room the address bar cannot open", async () => {
    await renderInvite({ roomId: "Team-Room" });

    expect(container.textContent).toContain("No one else is here yet");
    expect(button("Copy link")).toBeUndefined();
    expect(container.textContent).not.toContain("Team-Room");
  });

  it("tells you everyone left in the quiet notice", async () => {
    await renderInvite({ phase: "emptied" });

    expect(container.textContent).toContain("Everyone else left");
    expect(container.textContent).not.toContain("Share this link");
    await click("Copy link");
    expect(writeText).toHaveBeenCalledWith(
      `${location.origin}/abc-defg-hij?clientId=conclave`,
    );
  });
});

const peer: Participant = {
  userId: "peer",
  videoStream: null,
  audioStream: null,
  screenShareStream: null,
  screenShareAudioStream: null,
  audioProducerId: null,
  videoProducerId: null,
  screenShareProducerId: null,
  screenShareAudioProducerId: null,
  isMuted: true,
  isCameraOff: true,
  isVideoAdaptivelyPaused: false,
  isHandRaised: false,
};

function Stage({
  peers,
  showsGrid,
  roomId,
  isMobile,
}: {
  peers: Participant[];
  showsGrid: boolean;
  roomId: string;
  isMobile: boolean;
}) {
  const invite = useMeetingInvite(roomId, peers.length > 0);
  const [viewSettings, setViewSettings] = useState(DEFAULT_MEET_VIEW_SETTINGS);
  const phase = showsGrid ? invite.phase : null;
  if (!showsGrid) return <p>Whiteboard</p>;
  return (
    <GridLayout
      localStream={null}
      isCameraOff={false}
      isMuted
      isHandRaised={false}
      participants={new Map(peers.map((p) => [p.userId, p]))}
      userEmail="local"
      currentUserId="local"
      isMirrorCamera={false}
      activeSpeakerId={null}
      getDisplayName={(id) => id}
      viewSettings={viewSettings}
      onViewSettingsChange={setViewSettings}
      isMobile={isMobile}
      soloInvite={
        phase ? (
          <MeetingInvite
            phase={phase}
            roomId={roomId}
            isMobile={isMobile}
            onDismiss={invite.dismiss}
          />
        ) : null
      }
    />
  );
}

const renderStage = (
  peers: Participant[],
  { showsGrid = true, roomId = "abc-defg-hij", isMobile = false } = {},
) =>
  act(async () =>
    root.render(
      <Stage peers={peers} showsGrid={showsGrid} roomId={roomId} isMobile={isMobile} />,
    ),
  );

const slot = () =>
  container.querySelector<HTMLElement>("[data-meet-solo-invite]");
const slotText = () => slot()?.textContent ?? "";

const rectOf = (element: HTMLElement) => ({
  x: parseFloat(element.style.left),
  y: parseFloat(element.style.top),
  width: parseFloat(element.style.width),
  height: parseFloat(element.style.height),
});

const localTileRect = () => {
  const tiles = Array.from(
    container.querySelectorAll<HTMLElement>("[data-meet-view-layout] > div.absolute"),
  ).filter((element) => !element.hasAttribute("data-meet-solo-invite"));
  expect(tiles).toHaveLength(1);
  return rectOf(tiles[0]);
};

describe("Solo invite lifecycle", () => {
  it("invites you on the stage while no one else has joined", async () => {
    await renderStage([]);

    expect(slotText()).toContain("No one else is here yet");
    expect(button("Copy link")).toBeDefined();
  });

  it("leaves when someone joins and returns as a quiet notice when they go", async () => {
    await renderStage([]);
    await renderStage([peer]);
    expect(slot()).toBeNull();

    await renderStage([]);

    expect(slotText()).toContain("Everyone else left");
    expect(slotText()).not.toContain("No one else is here yet");
  });

  it("never comes back after you dismiss it", async () => {
    await renderStage([]);
    await click("Dismiss invite");
    expect(slot()).toBeNull();

    await renderStage([], { showsGrid: false });
    await renderStage([]);
    expect(slot()).toBeNull();

    await renderStage([peer]);
    await renderStage([]);
    expect(slot()).toBeNull();
  });

  it("stays dismissed once you close the everyone-left notice", async () => {
    await renderStage([]);
    await renderStage([peer]);
    await renderStage([]);
    await click("Dismiss invite");

    await renderStage([peer]);
    await renderStage([]);

    expect(slot()).toBeNull();
  });

  it("remembers that someone came while an app had the stage", async () => {
    await renderStage([]);
    await renderStage([], { showsGrid: false });
    await renderStage([peer], { showsGrid: false });
    await renderStage([], { showsGrid: false });

    await renderStage([]);

    expect(slotText()).toContain("Everyone else left");
  });

  it("starts fresh in a new meeting", async () => {
    await renderStage([]);
    await click("Dismiss invite");

    await renderStage([], { roomId: "xyz-wxyz-xyz" });

    expect(slotText()).toContain("No one else is here yet");
  });
});

describe("Solo invite placement", () => {
  it.each([
    { name: "a desktop", width: 1312, height: 752, isMobile: false },
    { name: "a phone", width: 390, height: 700, isMobile: true },
    { name: "a phone on its side", width: 844, height: 318, isMobile: true },
  ])("floats inside the self tile and never resizes it on $name", async ({ width, height, isMobile }) => {
    gridSize = { width, height };
    await renderStage([], { isMobile });
    const tile = localTileRect();
    const invite = rectOf(slot()!);

    expect(invite.x).toBeGreaterThan(tile.x);
    expect(invite.x + invite.width).toBeLessThan(tile.x + tile.width);
    expect(invite.x + invite.width / 2).toBeCloseTo(tile.x + tile.width / 2, 0);
    expect(invite.y).toBeGreaterThan(tile.y);
    expect(invite.y + invite.height).toBeLessThan(tile.y + tile.height);

    await click("Copy link");
    expect(localTileRect()).toEqual(tile);
    expect(rectOf(slot()!)).toEqual(invite);

    await click("Dismiss invite");
    expect(slot()).toBeNull();
    expect(localTileRect()).toEqual(tile);
  });

  it("puts the everyone-left notice in the same place", async () => {
    await renderStage([]);
    const invite = rectOf(slot()!);
    await renderStage([peer]);
    await renderStage([]);

    expect(rectOf(slot()!)).toEqual(invite);
  });

  it("leaves a tile too small for the bar alone", async () => {
    gridSize = { width: 1280, height: 200 };
    await renderStage([]);

    expect(slot()).toBeNull();
    expect(localTileRect().height).toBeGreaterThan(0);
  });

  it("stays on a pinned self view", async () => {
    await renderStage([]);
    await click("Pin to spotlight");

    expect(container.querySelector("[data-meet-stage-split]")).not.toBeNull();
    expect(slotText()).toContain("No one else is here yet");
  });
});

describe("Solo invite and who counts as company", () => {
  const cameraOff = (userId: string): Participant => ({ ...peer, userId });

  const renderGrid = (userIds: string[], hideTilesWithoutVideo: boolean) =>
    act(async () =>
      root.render(
        <GridLayout
          localStream={null}
          isCameraOff
          isMuted
          isHandRaised={false}
          participants={new Map(userIds.map((id) => [id, cameraOff(id)]))}
          userEmail="local"
          currentUserId="local"
          isMirrorCamera={false}
          activeSpeakerId={null}
          getDisplayName={(id) => id}
          viewSettings={{ ...DEFAULT_MEET_VIEW_SETTINGS, hideTilesWithoutVideo }}
          soloInvite={<p>Invite people</p>}
        />,
      ),
    );

  it.each([true, false])(
    "keeps a camera-off peer as company with the filter set to %s",
    async (hideTilesWithoutVideo) => {
      await renderGrid(["peer"], hideTilesWithoutVideo);

      expect(slot()).toBeNull();
    },
  );

  it("does not count self or shared-browser system streams as other people", async () => {
    await renderGrid(["local", "shared-browser:audio", "shared-browser-video:video"], true);

    expect(slotText()).toBe("Invite people");
  });
});

describe("Toolbar copy hint", () => {
  const hintShown = () => container.textContent?.includes("to copy link") ?? false;

  const renderTag = (quietHint: boolean) =>
    act(async () =>
      root.render(
        <OneTipPerCall isInCall>
          <MeetingInfoTag roomId="abc-defg-hij" quietHint={quietHint} />
        </OneTipPerCall>,
      ),
    );

  it("stays quiet while the invite explains the link, and keeps the copy action", async () => {
    vi.useFakeTimers();
    try {
      localStorage.clear();
      await renderTag(true);
      await act(async () => vi.advanceTimersByTime(3000));

      expect(hintShown()).toBe(false);
      expect(button("Copy meeting link for abc-defg-hij")).toBeDefined();

      await renderTag(false);
      await act(async () => vi.advanceTimersByTime(3000));

      expect(hintShown()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

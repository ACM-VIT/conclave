// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatPanel from "../src/app/components/ChatPanel";
import ControlsBar from "../src/app/components/ControlsBar";
import OneTipPerCall from "../src/app/components/OneTipPerCall";
import ParticipantVideo from "../src/app/components/ParticipantVideo";
import { useIsCallStruggling } from "../src/app/hooks/useFrozenVideo";
import type { Participant } from "../src/app/lib/types";

vi.mock("../src/app/components/games/GameTileOverlay", () => ({
  default: () => null,
}));

const noop = () => {};

let root: Root;
let container: HTMLDivElement;
let frameRequests: Map<number, { video: HTMLVideoElement; run: () => void }>;
let isTabHidden: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: false,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
  isTabHidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => isTabHidden);
  frameRequests = new Map();
  let nextRequestId = 1;
  Object.assign(HTMLVideoElement.prototype, {
    requestVideoFrameCallback(this: HTMLVideoElement, callback: () => void) {
      const id = nextRequestId++;
      frameRequests.set(id, { video: this, run: callback });
      return id;
    },
    cancelVideoFrameCallback(id: number) {
      frameRequests.delete(id);
    },
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(
    HTMLVideoElement.prototype,
    "requestVideoFrameCallback",
  );
  Reflect.deleteProperty(
    HTMLVideoElement.prototype,
    "cancelVideoFrameCallback",
  );
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const participantWith = (streams: Partial<Participant>): Participant => ({
  userId: "maya",
  videoStream: null,
  audioStream: null,
  screenShareStream: null,
  screenShareAudioStream: null,
  audioProducerId: null,
  videoProducerId: null,
  screenShareProducerId: null,
  screenShareAudioProducerId: null,
  isMuted: true,
  isCameraOff: false,
  isVideoAdaptivelyPaused: false,
  isHandRaised: false,
  ...streams,
});

type CallOptions = { isAudioOnly?: boolean; isChatOpen?: boolean; isPhone?: boolean };

const Call = ({
  participant,
  isAudioOnly = false,
  isChatOpen = false,
  isPhone = false,
}: CallOptions & { participant: Participant }) => {
  const isCallStruggling = useIsCallStruggling({
    isRecovering: false,
    isAudioOnly,
  });
  return (
    <OneTipPerCall isInCall>
      <ParticipantVideo
        participant={participant}
        displayName="Maya"
        disableAudio
        tileWidth={960}
        tileHeight={540}
        onToggleFullVideo={noop}
      />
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
        onLeave={noop}
        onToggleVideoEffects={noop}
        holdTips={isCallStruggling}
        compact={isPhone}
      />
      {isChatOpen && (
        <ChatPanel
          messages={[]}
          chatInput=""
          currentUserId="me"
          onInputChange={noop}
          onSend={noop}
          onSendGif={noop}
          onSendImage={async () => false}
          onClose={noop}
          holdTips={isCallStruggling}
        />
      )}
    </OneTipPerCall>
  );
};

const joinCall = (streams: Partial<Participant>, options: CallOptions = {}) =>
  act(() =>
    root.render(<Call participant={participantWith(streams)} {...options} />),
  );

const showFrame = () =>
  act(() => {
    const pending = [...frameRequests.values()];
    frameRequests.clear();
    for (const { run } of pending) run();
  });

const passTime = (seconds: number, framesPerSecond: number) => {
  for (let tick = 0; tick < seconds * 10; tick += 1) {
    if (framesPerSecond > 0 && tick % (10 / framesPerSecond) === 0) showFrame();
    act(() => vi.advanceTimersByTime(100));
  }
};

const picture = () =>
  container.querySelector<HTMLVideoElement>("[data-meet-tile-video]")!;
const isPictureShown = () => !picture().classList.contains("hidden");
const isAvatarShown = () =>
  container.querySelector('.acm-video-tile [aria-label="Maya avatar"]') !==
  null;
const tip = () => container.textContent?.includes("New filters") ?? false;
const chatTip = () =>
  container.textContent?.includes("Stickers & clips, too") ?? false;

describe("a camera whose frames stopped arriving", () => {
  it("turns into the avatar and comes back by itself with the frames", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(3, 10);
    expect(isPictureShown()).toBe(true);
    expect(isAvatarShown()).toBe(false);

    passTime(3, 0);
    expect(isPictureShown()).toBe(true);
    passTime(2, 0);
    expect(isPictureShown()).toBe(false);
    expect(isAvatarShown()).toBe(true);

    passTime(2, 10);
    expect(isPictureShown()).toBe(true);
    expect(isAvatarShown()).toBe(false);
  });

  it("stays the avatar while only short bursts of frames get through", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(2, 10);
    passTime(5, 0);
    for (let burst = 0; burst < 4; burst += 1) {
      passTime(0.4, 10);
      expect(isAvatarShown()).toBe(true);
      passTime(3, 0);
      expect(isAvatarShown()).toBe(true);
    }
  });

  it("stays the avatar when the call swaps in a new stream that is stuck too", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(2, 10);
    passTime(5, 0);
    joinCall({ videoStream: null });
    passTime(1, 0);
    const retried = new MediaStream();
    joinCall({ videoStream: retried });
    passTime(1, 0);
    expect(isAvatarShown()).toBe(true);

    passTime(2, 10);
    expect(isPictureShown()).toBe(true);
    expect(picture().srcObject).toBe(retried);
  });

  it("shows a camera that was turned off and on again at once", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(5, 0);
    joinCall({ videoStream: null, isCameraOff: true });
    expect(isAvatarShown()).toBe(true);
    joinCall({ videoStream: new MediaStream() });
    expect(isPictureShown()).toBe(true);
  });

  it("keeps a slow camera on screen", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(5, 0);
    expect(isAvatarShown()).toBe(true);
    passTime(4, 1);
    expect(isPictureShown()).toBe(true);
    passTime(10, 1);
    expect(isPictureShown()).toBe(true);
  });

  it("gives a portrait camera its backdrop back", () => {
    const videoStream = new MediaStream();
    joinCall({ videoStream });
    Object.defineProperty(picture(), "videoWidth", { value: 720 });
    Object.defineProperty(picture(), "videoHeight", { value: 1280 });
    act(() => {
      picture().dispatchEvent(new Event("resize"));
    });
    const backdrop = () =>
      container.querySelector<HTMLVideoElement>(
        "[data-meet-tile-video-backdrop]",
      );
    passTime(2, 10);
    expect(backdrop()?.srcObject).toBe(videoStream);

    passTime(5, 0);
    expect(backdrop()).toBeNull();

    passTime(2, 10);
    expect(backdrop()?.srcObject).toBe(videoStream);
  });

  it("shows a camera at once when it scrolls back into view", () => {
    const videoStream = new MediaStream();
    joinCall({ videoStream, isVideoAdaptivelyPaused: true });
    passTime(10, 0);
    joinCall({ videoStream });
    expect(isPictureShown()).toBe(true);
  });

  it("does not count the time the tab was in the background", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(2, 10);
    isTabHidden = true;
    passTime(60, 0);
    isTabHidden = false;
    act(() => vi.advanceTimersByTime(600));
    expect(isPictureShown()).toBe(true);
  });

  it("never hides a shared screen that stands still", () => {
    const screen = new MediaStream();
    joinCall({ videoStream: screen, screenShareStream: screen });
    passTime(2, 10);
    passTime(30, 0);
    expect(isPictureShown()).toBe(true);
  });
});

describe("one-time tips", () => {
  it("wait while a camera is stuck and show once the call is well again", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(1, 10);
    passTime(10, 0);
    expect(isAvatarShown()).toBe(true);
    expect(tip()).toBe(false);

    passTime(4, 10);
    expect(isPictureShown()).toBe(true);
    expect(tip()).toBe(true);
  });

  it("do not cover your own picture on a phone", () => {
    joinCall({ videoStream: null }, { isPhone: true });
    passTime(5, 0);
    expect(tip()).toBe(false);
  });

  it("leave when a camera gets stuck and are not used up", () => {
    joinCall({ videoStream: new MediaStream() });
    passTime(3, 10);
    expect(tip()).toBe(true);

    passTime(5, 0);
    expect(tip()).toBe(false);

    passTime(4, 10);
    expect(tip()).toBe(true);
  });

  it("wait in the chat as well while a camera is stuck", () => {
    joinCall({ videoStream: new MediaStream() }, { isChatOpen: true });
    passTime(3, 10);
    expect(chatTip()).toBe(true);

    passTime(5, 0);
    expect(chatTip()).toBe(false);

    passTime(4, 10);
    expect(chatTip()).toBe(true);
  });

  it("show in a call that is set to audio only", () => {
    joinCall({ videoStream: null }, { isAudioOnly: true });
    passTime(8, 0);
    expect(tip()).toBe(true);
  });

  it("show while a camera outside the view is paused to save data", () => {
    const videoStream = new MediaStream();
    joinCall({ videoStream });
    passTime(1, 10);
    joinCall({ videoStream, isVideoAdaptivelyPaused: true });
    passTime(8, 0);
    expect(tip()).toBe(true);
  });
});

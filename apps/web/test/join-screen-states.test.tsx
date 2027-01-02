// @vitest-environment node
import { PropertySymbol, Window } from "happy-dom";
import { act, lazy, Suspense, useState, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinScreen, { type MeetingMedia } from "../src/app/components/JoinScreen";
import { READY_TO_JOIN, type JoinCardPhase } from "../src/app/lib/join-card";
import { returnCaptures } from "../src/app/lib/media-captures";
import { endedNotice, type SetupNotice } from "../src/app/lib/setup-notice";
import type { RoomInfo } from "../src/lib/sfu-types";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";
import { NO_EARLY_CONNECTIONS } from "./support/early-connections";

vi.mock("@/lib/auth-client", () => ({ signOut: vi.fn(), useSession: () => ({ data: null }) }));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));
const bridge = vi.hoisted(() => ({ running: 0, starts: 0, sources: [] as unknown[] }));
vi.mock("../src/app/components/VideoEffectsBridge", async () => {
  const { useEffect } = await import("react");
  return {
    default: ({ sourceStream }: { sourceStream: MediaStream | null }) => {
      useEffect(() => {
        bridge.running += 1;
        bridge.starts += 1;
        return () => {
          bridge.running -= 1;
        };
      }, []);
      useEffect(() => {
        bridge.sources.push(sourceStream);
      }, [sourceStream]);
      return null;
    },
  };
});
vi.mock("next/dynamic", () => ({ default: lazy }));
vi.mock("../src/app/lib/video-effects-lazy", () => ({
  prewarmVideoEffectsAssetsDeferred: () => Promise.resolve(),
}));

type Commit = NonNullable<ComponentProps<typeof JoinScreen>["onPrejoinMediaCommit"]>;
type Setup = {
  isRoomLink?: boolean;
  isGuest?: boolean;
  notice?: SetupNotice;
  isBlurred?: boolean;
  rooms?: RoomInfo[];
};

const ROOM = "kite-moss-pale";
const JOINING: JoinCardPhase = { kind: "joining", action: "join" };
const WAITING: JoinCardPhase = {
  kind: "waiting",
  waitingFor: { hostPresent: true, hostName: "Mira Sen" },
};
const DECLINED: JoinCardPhase = { kind: "declined", reason: "Mira Sen declined your request." };
const FAILED: JoinCardPhase = { kind: "failed", action: "join", reason: "Check your connection." };
const ENDED: JoinCardPhase = { kind: "ended" };
const EVERY_PHASE: JoinCardPhase[] = [
  READY_TO_JOIN,
  JOINING,
  { kind: "inviteCode", wasWrong: false },
  { kind: "inviteCode", wasWrong: true },
  WAITING,
  { kind: "waiting", waitingFor: { hostPresent: false, hostName: null } },
  DECLINED,
  { kind: "notFound" },
  { kind: "alreadyInCall" },
  ENDED,
  FAILED,
];
const BLURRED = { ...DEFAULT_VIDEO_EFFECTS, background: "blur" } as typeof DEFAULT_VIDEO_EFFECTS;
const noop = () => {};
const NO_ROOMS: RoomInfo[] = [];

let browser: Window;
let container: HTMLDivElement;
let root: Root;
let setPhase: (phase: JoinCardPhase) => Promise<void>;
let setMeetingMedia: (media: Partial<MeetingMedia>) => Promise<void>;
const getUserMedia = vi.fn();
const commitMedia = vi.fn<Commit>();
const onJoinRoom = vi.fn();
const onEnterStart = vi.fn();
const onCancelEntry = vi.fn();
const onDismissEntry = vi.fn();
const onInviteCode = vi.fn();
const toggleMic = vi.fn();
const toggleCamera = vi.fn();

beforeEach(async () => {
  browser = new Window({ url: `https://conclave.example/${ROOM}` });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  vi.stubGlobal("HTMLInputElement", browser.HTMLInputElement);
  vi.stubGlobal("InputEvent", browser.InputEvent);
  vi.stubGlobal("navigator", {
    userAgent: browser.navigator.userAgent,
    mediaDevices: { getUserMedia },
  });
  vi.stubGlobal("Audio", browser.Audio);
  const { MediaStream: HappyMediaStream } = browser;
  vi.stubGlobal(
    "MediaStream",
    class extends HappyMediaStream {
      getTracks() {
        return [...this.getAudioTracks(), ...this.getVideoTracks()];
      }
    },
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  getUserMedia.mockImplementation(async (constraints: MediaStreamConstraints) =>
    new MediaStream(
      (["audio", "video"] as const)
        .filter((kind) => constraints[kind])
        .map((kind) => {
          const track = new browser.MediaStreamTrack(PropertySymbol.illegalConstructor);
          track[PropertySymbol.kind] = kind;
          return track as unknown as MediaStreamTrack;
        }),
    ),
  );
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Card({ isRoomLink = true, isGuest = false, notice, isBlurred = false, rooms = NO_ROOMS }: Setup) {
  const [phase, changePhase] = useState<JoinCardPhase>(READY_TO_JOIN);
  const [media, changeMedia] = useState<MeetingMedia>({
    stream: null,
    effects: null,
    isMicOn: false,
    isCameraOn: false,
    toggleMic,
    toggleCamera,
    setAudioOnly: noop,
  });
  const [roomId, setRoomId] = useState(isRoomLink ? ROOM : "");
  const [isAdmin, setIsAdmin] = useState(false);
  setPhase = (next) => act(async () => changePhase(next));
  setMeetingMedia = (next) => act(async () => changeMedia((current) => ({ ...current, ...next })));
  return (
    <Suspense fallback={null}>
      <JoinScreen
        roomId={roomId}
        onRoomIdChange={setRoomId}
        onJoinRoom={onJoinRoom}
        phase={phase}
        meetingMedia={media}
        onEnterStart={(action) => {
          onEnterStart(action);
          changePhase({ kind: "joining", action });
        }}
        onCancelEntry={onCancelEntry}
        onDismissEntry={onDismissEntry}
        onInviteCode={onInviteCode}
        onPrejoinMediaCommit={(handoff) => {
          commitMedia(handoff);
          changeMedia((current) => ({
            ...current,
            stream: handoff.stream,
            isMicOn: handoff.isMicOn,
            isCameraOn: handoff.isCameraOn,
          }));
        }}
        user={isGuest ? { id: "guest-1", name: "Bo", email: "" } : { id: "member", name: "Bo Lind" }}
        userEmail=""
        isAdmin={isAdmin}
        enableRoomRouting
        forceJoinOnly={isRoomLink}
        earlyConnections={NO_EARLY_CONNECTIONS}
        joinMode="meeting"
        clientId="conclave"
        showPermissionHint={false}
        rooms={rooms}
        onRefreshRooms={noop}
        displayNameInput=""
        onDisplayNameInputChange={noop}
        onUserChange={noop}
        onIsAdminChange={setIsAdmin}
        setupNotice={notice}
        videoEffects={isBlurred ? BLURRED : DEFAULT_VIDEO_EFFECTS}
        onVideoEffectsChange={noop}
      />
    </Suspense>
  );
}

const open = (setup: Setup = {}) => act(async () => root.render(<Card {...setup} />));
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent?.trim();
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((el) => nameOf(el) === label);
const click = async (label: string) => {
  const el = button(label);
  if (!el || el.disabled) throw new Error(`No enabled "${label}" button`);
  await act(async () => el.click());
};
const heading = () => container.querySelector("h1")?.textContent;
const heard = () => container.querySelector('p[role="status"]')?.textContent;
const focused = () => document.activeElement && nameOf(document.activeElement);
const codeField = () => container.querySelector<HTMLInputElement>('input[placeholder="Enter a code or link"]');
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const { set } = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!;
    set!.call(input, value);
    input.dispatchEvent(new browser.Event("input", { bubbles: true }) as unknown as Event);
  });
const pressEnter = (input: HTMLInputElement) =>
  act(async () =>
    input.dispatchEvent(
      new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as unknown as Event,
    ),
  );

describe("the one card, from Join to the call", () => {
  it.each([
    ["a room link", { isRoomLink: true }],
    ["a room link as a guest", { isRoomLink: true, isGuest: true }],
    ["home", { isRoomLink: false }],
    ["home as a guest", { isRoomLink: false, isGuest: true }],
  ])("keeps its preview, its main button and the terms line in every state on %s", async (_page, setup) => {
    await open(setup);
    const video = container.querySelector("video");
    const main = button(setup.isRoomLink ? "Join" : "New meeting");
    for (const phase of EVERY_PHASE) {
      await setPhase(phase);
      expect(container.querySelector("video")).toBe(video);
      expect(container.contains(main!)).toBe(true);
      expect(container.querySelectorAll("h1")).toHaveLength(1);
      expect(container.textContent?.match(/you agree to the/g)).toHaveLength(1);
    }
  });

  it("does not leave the focus behind, and says each change out loud", async () => {
    await open();
    await act(async () => button("Join")!.focus());
    await click("Join");
    expect(focused()).toBe("Joining…");
    expect(heard()).toBe("Joining the meeting.");
    expect(button("Joining…")?.getAttribute("aria-disabled")).toBe("true");
    await setPhase(WAITING);
    expect(focused()).toBe("Cancel");
    expect(heard()).toBe("Asking to join. Mira Sen can let you in.");
    await setPhase(DECLINED);
    expect(focused()).toBe("Ask again");
    expect(heard()).toBe("You weren't let in. Mira Sen declined your request.");
  });

  it("says it is still joining after two seconds and offers Cancel only then", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await open();
      await click("Join");
      await act(async () => vi.advanceTimersByTimeAsync(1_999));
      expect(heading()).toBe("Ready to join?");
      expect(button("Cancel")).toBeUndefined();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(heading()).toBe("Still joining");
      expect(heard()).toBe("Still joining. This is taking longer than usual.");
      await click("Cancel");
      expect(onCancelEntry).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cancel the wait on the second press of a double click on Join", async () => {
    await open();
    await setPhase(WAITING);
    const press = (detail: number) =>
      act(async () =>
        button("Cancel")!.dispatchEvent(
          new browser.MouseEvent("click", { bubbles: true, detail }) as unknown as Event,
        ),
      );
    await press(2);
    expect(onCancelEntry).not.toHaveBeenCalled();
    await press(1);
    expect(onCancelEntry).toHaveBeenCalledOnce();
  });

  it("shows a guest the host they are waiting for in place of Sign in", async () => {
    await open({ isGuest: true });
    expect(container.textContent).toContain("Sign in");
    await setPhase(WAITING);
    expect(container.textContent).not.toContain("Sign in");
    expect(container.textContent).toContain("Mira Sen");
    expect(heading()).toBe("Asking to join");
    expect(container.querySelector<HTMLInputElement>('input[placeholder="Enter your name"]')?.readOnly).toBe(true);
  });
});

describe("a join that did not work", () => {
  it.each([
    [DECLINED, "Ask again"],
    [FAILED, "Try again"],
    [ENDED, "Try again"],
  ])("joins the same room again: %o", async (phase, label) => {
    await open();
    await setPhase(phase);
    await click(label);
    expect(onEnterStart).toHaveBeenCalledExactlyOnceWith("join");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(ROOM, "ask");
  });

  it("says an ended meeting is over and what would make trying again work", async () => {
    await open();
    await setPhase(ENDED);
    expect(heading()).toBe("This meeting has ended");
    expect(container.textContent).toContain("You can join if the host starts it again.");
  });

  it("starts another new meeting when starting one failed", async () => {
    await open({ isRoomLink: false });
    await setPhase({ ...FAILED, action: "new" });
    await click("Try again");
    expect(onEnterStart).toHaveBeenCalledExactlyOnceWith("new");
    expect(onJoinRoom).toHaveBeenCalledOnce();
  });

  it("puts a room link's unknown code in the field, ready to change, and joins the corrected one", async () => {
    await open();
    expect(codeField()?.readOnly).toBe(true);
    await setPhase({ kind: "notFound" });
    const field = codeField()!;
    expect(document.activeElement).toBe(field);
    expect(field.readOnly).toBe(false);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(heard()).toBe("Meeting not found. Check the code with whoever sent it.");

    await type(field, "kite-moss-plum");
    await pressEnter(field);
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith("kite-moss-plum", "ask");
  });

  it("offers a new meeting of one's own instead of the unknown code", async () => {
    await open();
    await setPhase({ kind: "notFound" });
    await click("Start a new meeting");
    expect(onEnterStart).toHaveBeenCalledExactlyOnceWith("new");
    expect(onJoinRoom.mock.calls[0][0]).not.toBe(ROOM);
  });

  it("clears the message on home as soon as the code is changed", async () => {
    await open({ isRoomLink: false });
    await type(codeField()!, ROOM);
    await setPhase({ kind: "notFound" });
    expect(container.textContent).toContain("No meeting has this code");
    await type(codeField()!, "kite-moss-plum");
    expect(onDismissEntry).toHaveBeenCalledOnce();
  });

  it.each([
    [null, "The host ended this meeting."],
    ["Thanks, everyone", "Thanks, everyone"],
  ])("tells someone the meeting ended before they got in (host's words: %s)", async (message, words) => {
    await open({ notice: endedNotice(message) });
    expect(container.textContent).toContain(words);
    expect(button("Join")?.disabled).toBe(false);
  });
});

describe("a call the person is in already", () => {
  const rooms = [{ id: ROOM, userCount: 1, viewerIsHere: true }];

  it("moves here with the main button, and says the same until it has", async () => {
    await open({ rooms });
    expect(heading()).toBe("Already in this call");
    expect(container.textContent).toContain("1 other here");
    await click("Switch here");
    expect(onEnterStart).toHaveBeenCalledExactlyOnceWith("switch");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(ROOM, "switch");
    expect(heading()).toBe("Already in this call");
    expect(button("Switching…")).toBeDefined();
  });

  it("joins as well only when asked to, without its microphone", async () => {
    await open({ rooms });
    await click("Turn on microphone");
    await click("Turn on camera");
    await click("Join here as well");
    expect(onEnterStart).toHaveBeenCalledExactlyOnceWith("beside");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(ROOM, "beside");
    expect(commitMedia).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ isMicOn: false, isCameraOn: true }),
    );
  });

  it("offers both on home for the code in the field", async () => {
    await open({ isRoomLink: false, rooms });
    await type(codeField()!, ROOM);
    expect(container.textContent).toContain("You're already in this call");
    expect(button("Join here as well")?.disabled).toBe(false);
    await click("Switch");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(ROOM, "switch");
  });

  it("is told when the server refuses a join the card had no answer for, and switches then", async () => {
    await open();
    await click("Join");
    await setPhase({ kind: "alreadyInCall" });
    expect(heard()).toContain("Already in this call.");
    await click("Switch here");
    expect(onJoinRoom).toHaveBeenLastCalledWith(ROOM, "switch");
  });

  it("does not come up for somebody who is away or not in it", async () => {
    await open({ rooms: [{ id: ROOM, userCount: 0, viewerIsHere: false }] });
    expect(heading()).toBe("Ready to join?");
    expect(container.textContent).toContain("No one here yet");
    expect(button("Join here as well")).toBeUndefined();
  });
});

describe("an invite code", () => {
  it.each([
    ["a room link", { isRoomLink: true }],
    ["home", { isRoomLink: false }],
  ])("is asked for in the same card on %s, and asked again when it was wrong", async (_page, setup) => {
    await open(setup);
    await setPhase({ kind: "inviteCode", wasWrong: false });
    const input = document.activeElement as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    await click("Join");
    expect(onInviteCode).not.toHaveBeenCalled();
    await type(input, " sesame ");
    await pressEnter(input);
    expect(onInviteCode).toHaveBeenCalledExactlyOnceWith("sesame");

    await setPhase({ kind: "inviteCode", wasWrong: true });
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain("That code isn't right");
    expect(heard()).toBe("That invite code isn't right.");
  });
});

describe("the camera and microphone on the card", () => {
  const openBoth = async (setup?: Setup) => {
    await open(setup);
    await click("Turn on microphone");
    await click("Turn on camera");
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  };
  const committed = () => commitMedia.mock.lastCall?.[0].stream?.getTracks() ?? [];

  it("stay on through a declined request and the next one, opened once", async () => {
    await openBoth();
    await click("Join");
    const handed = committed();
    expect(handed.map(({ kind }) => kind)).toEqual(["audio", "video"]);
    expect(button("Turn off camera")).toBeDefined();
    await setPhase(WAITING);
    expect(button("Turn off camera")).toBeDefined();
    expect(button("Turn off microphone")).toBeDefined();

    await act(async () => returnCaptures(handed));
    await setMeetingMedia({ stream: null, isMicOn: false, isCameraOn: false });
    await setPhase(DECLINED);
    expect(button("Turn off camera")).toBeDefined();
    expect(button("Turn off microphone")).toBeDefined();

    await click("Ask again");
    expect(commitMedia).toHaveBeenCalledTimes(2);
    expect(committed()).toHaveLength(2);
    committed().forEach((track, index) => expect(track).toBe(handed[index]));
    expect(handed.every(({ readyState }) => readyState === "live")).toBe(true);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("keep showing the same picture in the same element when the meeting takes them", async () => {
    await openBoth();
    const video = container.querySelector("video")!;
    const before = video.srcObject;
    expect(before).not.toBeNull();
    await click("Join");
    await setPhase(WAITING);
    expect(video.srcObject).toBe(before);
    expect(video.className).not.toContain("hidden");
  });

  it("run their effects once while waiting, and start them again when the camera comes back", async () => {
    bridge.starts = 0;
    await openBoth({ isBlurred: true });
    await vi.waitFor(() => expect(bridge.running).toBe(1));
    await click("Join");
    await setPhase(WAITING);
    const handed = committed();
    const video = container.querySelector("video")!;
    expect(bridge.running).toBe(1);

    const effects = {
      effectiveStream: new MediaStream(handed),
      processedTrackVersion: 1,
      processedTrackReady: false,
      status: "running",
      error: null,
      debugStats: null,
    } as NonNullable<MeetingMedia["effects"]>;
    await setMeetingMedia({ effects });
    expect(bridge.running).toBe(1);
    expect(video.srcObject).not.toBe(effects.effectiveStream);

    await setMeetingMedia({ effects: { ...effects, processedTrackReady: true } });
    expect(bridge.running).toBe(0);
    expect(video.srcObject).toBe(effects.effectiveStream);

    await act(async () => returnCaptures(handed));
    await setMeetingMedia({ stream: null, effects: null, isMicOn: false, isCameraOn: false });
    await setPhase(DECLINED);
    expect(bridge).toMatchObject({ running: 1, starts: 2 });
  });

  it("start their effects again when the entry stops before the meeting ran its own", async () => {
    bridge.starts = 0;
    await openBoth({ isBlurred: true });
    await vi.waitFor(() => expect(bridge.running).toBe(1));
    await click("Join");
    const handed = committed();
    await act(async () => returnCaptures(handed));
    await setPhase(READY_TO_JOIN);
    expect(bridge).toMatchObject({ running: 1, starts: 2 });
  });

  it("are switched by the meeting while it is being joined", async () => {
    await openBoth();
    await click("Join");
    await click("Turn off microphone");
    await click("Turn off camera");
    expect(toggleMic).toHaveBeenCalledOnce();
    expect(toggleCamera).toHaveBeenCalledOnce();
    expect(committed().every(({ readyState }) => readyState === "live")).toBe(true);
  });
});

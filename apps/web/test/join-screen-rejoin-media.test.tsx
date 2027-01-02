// @vitest-environment node
import { PropertySymbol, Window } from "happy-dom";
import type { OwnSeats } from "@conclave/meeting-core/own-seats";
import { act, lazy, StrictMode, Suspense, useEffect, useState, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinScreen from "../src/app/components/JoinScreen";
import { useRejoinIntent } from "../src/app/hooks/useRejoinIntent";
import { NO_EARLY_CONNECTIONS } from "./support/early-connections";
import { CARD_BEFORE_JOINING } from "./support/join-card";
import { releaseAllCaptures } from "../src/app/lib/media-captures";
import { clearRejoinIntent, saveRejoinIntent } from "../src/app/lib/rejoin-intent";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";

const session = vi.hoisted(() => ({ data: null as null | { user: { id: string; name: string; email: string } } }));
vi.mock("@/lib/auth-client", () => ({
  signOut: vi.fn(async () => {}),
  useSession: () => session,
}));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));
vi.mock("next/dynamic", () => ({ default: lazy }));
vi.mock("../src/app/lib/video-effects-lazy", () => ({
  prewarmVideoEffectsAssetsDeferred: () => Promise.resolve(),
}));

const target = { roomId: "rejoin-room", clientId: "conclave" };
const carried = { by: "press" as "press" | "reload", personId: "member", isMicOn: true, isCameraOn: true, isAudioOnly: false };
const noop = () => {};

let browser: Window;
let container: HTMLDivElement;
let root: Root;

function capture(...kinds: ("audio" | "video")[]) {
  return new MediaStream(kinds.map((kind) => {
    const track = new browser.MediaStreamTrack(PropertySymbol.illegalConstructor);
    track[PropertySymbol.kind] = kind;
    return track as unknown as MediaStreamTrack;
  }));
}

const getUserMedia = vi.fn(async ({ audio, video }: MediaStreamConstraints) => {
  const kinds: ("audio" | "video")[] = [];
  if (audio) kinds.push("audio");
  if (video) kinds.push("video");
  return capture(...kinds);
});
const commitMedia = vi.fn<NonNullable<ComponentProps<typeof JoinScreen>["onPrejoinMediaCommit"]>>();

beforeEach(async () => {
  browser = new Window({ url: "https://conclave.example/rejoin-room" });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  vi.stubGlobal("navigator", { userAgent: browser.navigator.userAgent, mediaDevices: { getUserMedia } });
  vi.stubGlobal("Audio", browser.Audio);
  const { MediaStream: HappyMediaStream } = browser;
  class CaptureStream extends HappyMediaStream {
    getTracks() {
      return [...this.getAudioTracks(), ...this.getVideoTracks()];
    }
  }
  vi.stubGlobal("MediaStream", CaptureStream);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
  getUserMedia.mockReset();
  commitMedia.mockClear();
  session.data = null;
  saveRejoinIntent(target, carried);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
});

function RoomPage({
  home = false,
  suppliedRoomId,
  onJoin = noop,
  onOwnSeats = noop,
  onLookup = noop,
  rooms = [],
  user = { id: "member", name: "Guest" },
  isSessionKnown = true,
}: {
  isSessionKnown?: boolean;
  user?: ComponentProps<typeof JoinScreen>["user"] | null;
  home?: boolean;
  suppliedRoomId?: string;
  onJoin?: (id: string) => void;
  onOwnSeats?: (ownSeats: OwnSeats) => void;
  rooms?: ComponentProps<typeof JoinScreen>["rooms"];
  onLookup?: (id?: string) => void;
}) {
  const pageTarget = suppliedRoomId
    ? { roomId: suppliedRoomId, clientId: "acme" }
    : home ? { roomId: "default-room", clientId: "acme" } : target;
  const [roomId, setRoomId] = useState(pageTarget.roomId);
  const [typedName, setTypedName] = useState("");
  const rejoin = useRejoinIntent(pageTarget, isSessionKnown ? (user?.id ?? null) : undefined);
  const [joined, setJoined] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (home && !roomId) setRoomId(window.location.pathname.slice(1));
  }, [home, roomId]);
  if (joined) return <button onClick={() => setJoined(false)}>Leave call</button>;
  return (
    <Suspense fallback={null}>
      <JoinScreen
        roomId={roomId}
        onRoomIdChange={setRoomId}
        onJoinRoom={(id, ownSeats) => {
          onJoin(id);
          onOwnSeats(ownSeats);
          setJoined(true);
        }}
        {...CARD_BEFORE_JOINING}
        user={user ?? undefined}
        userEmail=""
        isAdmin={isAdmin}
        enableRoomRouting={!suppliedRoomId}
        forceJoinOnly={!home && !suppliedRoomId}
        earlyConnections={NO_EARLY_CONNECTIONS}
        joinMode="meeting"
        clientId={pageTarget.clientId}
        showPermissionHint={false}
        rooms={rooms}
        roomsStatus="idle"
        onRefreshRooms={onLookup}
        displayNameInput={typedName}
        onDisplayNameInputChange={setTypedName}
        onUserChange={noop}
        onIsAdminChange={setIsAdmin}
        onPrejoinMediaCommit={commitMedia}
        initialMedia={rejoin.isPersonKnown ? rejoin.intent : null}
        isRejoinPending={!rejoin.isPersonKnown && rejoin.intent?.joinsAtOnce === true}
        onInitialMediaUsed={rejoin.drop}
        videoEffects={DEFAULT_VIDEO_EFFECTS}
        onVideoEffectsChange={noop}
      />
    </Suspense>
  );
}

const openRoom = (home = false) =>
  act(async () =>
    root.render(
      <StrictMode>
        <RoomPage home={home} />
      </StrictMode>,
    ),
  );

function button(label: string, scope: ParentNode = container) {
  return Array.from(scope.querySelectorAll("button")).find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label,
  );
}

async function click(label: string, scope: ParentNode = container) {
  const el = button(label, scope);
  if (!el || el.disabled) throw new Error(`No enabled "${label}" button`);
  await act(async () => el.click());
}

it("joins the exact room ID supplied by a non-routing integration", async () => {
  const join = vi.fn();
  await act(async () => root.render(<RoomPage suppliedRoomId="team_room" onJoin={join} />));

  expect(button("Join")?.disabled).toBe(false);
  await click("Join");

  expect(join).toHaveBeenCalledExactlyOnceWith("team_room");
});

it("keeps the cross-client destination after leaving a meeting on the home page", async () => {
  const lookup = vi.fn();
  await act(async () => root.render(<RoomPage home onLookup={lookup} />));
  await click("New meeting");
  const previousRoom = browser.location.pathname.slice(1);
  expect(previousRoom).not.toBe("rejoin-room");
  await click("Leave call");
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Enter a code or link"]')!;
  expect(input.value).toBe(previousRoom);
  const previousLookups = lookup.mock.calls.slice();
  lookup.mockClear();
  const destination = "https://conclave.example/next-room?clientId=another-client";

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, destination);
    input.dispatchEvent(new browser.Event("input", { bubbles: true }) as unknown as Event);
    input.dispatchEvent(new browser.Event("focusout", { bubbles: true }) as unknown as Event);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

  expect(input.value).toBe(destination);
  expect(browser.location.pathname).toBe(`/${previousRoom}`);
  expect(previousLookups).toContainEqual(["default-room"]);
  expect(lookup.mock.calls.every(([id]) => id === undefined)).toBe(true);
});

it("moves the address to the room the home page joins after leaving another", async () => {
  const join = vi.fn();
  await act(async () => root.render(<RoomPage home onJoin={join} />));
  await click("New meeting");
  const previousRoom = browser.location.pathname.slice(1);
  await click("Leave call");
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Enter a code or link"]')!;

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "next-room");
    input.dispatchEvent(new browser.Event("input", { bubbles: true }) as unknown as Event);
    input.dispatchEvent(new browser.Event("focusout", { bubbles: true }) as unknown as Event);
  });
  await click("Join");

  expect(previousRoom).not.toBe("next-room");
  expect(join).toHaveBeenLastCalledWith("next-room");
  expect(browser.location.pathname).toBe("/next-room");
});

describe("Rejoin on the end screen", () => {
  const refuseCapture = () => getUserMedia.mockRejectedValueOnce(new DOMException("Busy", "NotReadableError"));
  const rejoin = async (media: Partial<typeof carried> = {}, page: ComponentProps<typeof RoomPage> = {}) => {
    saveRejoinIntent(target, { ...carried, ...media, joinsAtOnce: true });
    const join = vi.fn();
    const show = (shown: ComponentProps<typeof RoomPage>) =>
      act(async () => root.render(<StrictMode><RoomPage onJoin={join} {...shown} /></StrictMode>));
    await show(page);
    return { join, show };
  };

  it.each([
    { isMicOn: true, isCameraOn: true, isAudioOnly: false },
    { isMicOn: false, isCameraOn: true, isAudioOnly: false },
    { isMicOn: false, isCameraOn: false, isAudioOnly: false },
    { isMicOn: true, isCameraOn: false, isAudioOnly: true },
  ])("goes straight back into the call with the devices as they were: %o", async (media) => {
    const { join } = await rejoin(media);
    expect(join).toHaveBeenCalledExactlyOnceWith("rejoin-room");
    expect(commitMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(media));
  });

  it("does not take the call from another device by itself", async () => {
    const onOwnSeats = vi.fn();
    await rejoin({}, { onOwnSeats, rooms: [{ id: target.roomId, userCount: 1, viewerIsHere: true }] });
    expect(onOwnSeats).toHaveBeenCalledExactlyOnceWith("ask");
  });

  it("happens once: leaving that call shows the join card again", async () => {
    const { join } = await rejoin();
    await click("Leave call");
    expect(button("Join")).toBeDefined();
    expect(join).toHaveBeenCalledOnce();
  });

  const nameField = () => container.querySelector<HTMLInputElement>('input[placeholder="Enter your name"]')!;
  const nobody = null;

  it("waits until the page knows who is joining", async () => {
    const { join, show } = await rejoin({ personId: "guest-1" }, { user: nobody, isSessionKnown: false });
    expect(join).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(button("Joining…")).toBeDefined();
    expect(nameField().readOnly).toBe(true);
    await show({ user: { id: "guest-1", name: "Bo" } });
    expect(join).toHaveBeenCalledOnce();
  });

  it.each([
    ["nobody is known", nobody],
    ["somebody else is there", { id: "guest-2", name: "Cy" }],
  ])("is over once %s, and never joins later", async (_who, user) => {
    const { join, show } = await rejoin({ personId: "guest-1" }, { user: nobody, isSessionKnown: false });
    await show({ user });
    expect(button("Join")).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!.set!;
      setter.call(nameField(), "B");
      nameField().dispatchEvent(new browser.Event("input", { bubbles: true }) as unknown as Event);
    });
    await show({ user: { id: "guest-1", name: "Bo" } });
    expect(join).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("does not let a press on Joining… or Enter drop the devices", async () => {
    const pending = holdCapture();
    const { join } = await rejoin();
    await click("Joining…");
    const code = container.querySelector('input[placeholder="Enter a code or link"]')!;
    await act(async () => code.dispatchEvent(
      new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as unknown as Event,
    ));
    expect(join).not.toHaveBeenCalled();
    await act(async () => pending.resolve(capture("audio")));
    expect(join).toHaveBeenCalledOnce();
    expect(commitMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ isMicOn: true, isCameraOn: true }));
  });

  it("stays on the join card if a device does not open", async () => {
    refuseCapture();
    const { join } = await rejoin();
    expect(join).not.toHaveBeenCalled();
    expect(button("Turn on microphone")).toBeDefined();
    expect(button("Turn off camera")).toBeDefined();
    await click("Join");
    expect(join).toHaveBeenCalledOnce();
  });

  it("leaves the last word to someone who changes a device on the way in", async () => {
    const pending = holdCapture();
    const { join } = await rejoin();
    expect(button("Joining…")).toBeDefined();
    await click("Turn on camera");
    await act(async () => pending.resolve(capture("audio")));
    expect(join).not.toHaveBeenCalled();
    expect(button("Join")?.disabled).toBe(false);
  });
});

describe("devices kept for a reload", () => {
  const openedBy = (type: NavigationTimingType) =>
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type } as unknown as PerformanceEntry]);
  const kept = { ...carried, by: "reload" as const };

  it("come back when the same person reloads the same room", async () => {
    openedBy("reload");
    saveRejoinIntent(target, kept);
    await openRoom();
    expect(button("Turn off microphone")).toBeDefined();
    expect(button("Turn off camera")).toBeDefined();
  });

  it.each([
    ["the room is opened again without a reload", "navigate", {}],
    ["the browser goes back to the room", "back_forward", {}],
    ["somebody else is there after the reload", "reload", { user: { id: "someone-else", name: "Cy" } }],
  ] as const)("stay off when %s", async (_how, type, page) => {
    openedBy(type);
    saveRejoinIntent(target, kept);
    await act(async () => root.render(<RoomPage {...page} />));
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("are forgotten by the next page of any kind, so a later reload opens nothing", async () => {
    openedBy("navigate");
    saveRejoinIntent(target, kept);
    await openRoom(true);
    await act(async () => root.render(null));
    openedBy("reload");
    await openRoom();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("do not open any more once the person signs out", async () => {
    openedBy("reload");
    saveRejoinIntent(target, kept);
    session.data = { user: { id: "member", name: "Ana", email: "ana@example.com" } };
    const microphone = holdCapture();
    await openRoom();
    await click("Sign out");
    await act(async () => microphone.resolve(capture("audio")));
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(button("Turn on microphone")).toBeDefined();
    expect(button("Turn on camera")).toBeDefined();
  });
});

it("does not reopen either device on the join card after leaving a call", async () => {
  await openRoom();
  await click("Turn off camera");
  await click("Turn off microphone");
  await click("Join");
  await click("Leave call");
  expect(button("Turn on camera")).toBeDefined();
  expect(button("Turn on microphone")).toBeDefined();
  expect(getUserMedia).toHaveBeenCalledTimes(2);
});

it.each(["effects panel", "main controls"])(
  "keeps the camera off after a choice in the %s while mic restore is pending",
  async (surface) => {
    const mic = Promise.withResolvers<ReturnType<typeof capture>>();
    getUserMedia.mockImplementationOnce(() => mic.promise);
    await openRoom();
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: expect.anything() });

    let scope: ParentNode = container;
    if (surface === "effects panel") {
      await click("Backgrounds and effects");
      await act(async () => vi.dynamicImportSettled());
      const panel = container.querySelector("[data-video-effects-has-live-video]");
      if (!panel) throw new Error("Backgrounds and effects did not open");
      scope = panel;
    }
    await click("Turn on camera", scope);
    await click("Turn off camera", scope);
    const stale = capture("audio");
    await act(async () => mic.resolve(stale));

    expect(button("Turn on camera", scope)).toBeDefined();
    expect(button("Turn on microphone")).toBeDefined();
    expect(stale.getAudioTracks()[0].readyState).toBe("ended");
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  },
);

function holdCapture() {
  const pending = Promise.withResolvers<MediaStream>();
  getUserMedia.mockImplementationOnce(() => pending.promise);
  return pending;
}

function showPermissionsPrompt() {
  const permission = Object.assign(new browser.EventTarget(), { state: "prompt" });
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia },
    permissions: { query: async () => permission },
  });
}

it.each(["join", "auto-join", "unmount", "release", "stay"] as const)(
  "only opens the camera after a blocked microphone retry if setup stays active (%s)",
  async (exit) => {
    clearRejoinIntent();
    const permission = Object.assign(new browser.EventTarget(), { state: "denied" });
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia },
      permissions: { query: async () => permission },
    });
    getUserMedia.mockRejectedValue(new DOMException("Blocked", "NotAllowedError"));
    await openRoom();
    await click("Allow microphone and camera");
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    getUserMedia.mockReset();
    getUserMedia.mockImplementation(async ({ audio }) => capture(audio ? "audio" : "video"));

    const mic = holdCapture();
    if (exit === "auto-join") {
      await act(async () => {
        permission.state = "granted";
        permission.dispatchEvent(new browser.Event("change"));
      });
    } else {
      await click("Try again");
    }
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: expect.anything() });
    if (exit === "join" || exit === "auto-join") await click("Join");
    if (exit === "unmount") await act(async () => root.render(null));
    if (exit === "release") await act(async () => releaseAllCaptures());
    const lateMic = capture("audio");
    await act(async () => mic.resolve(lateMic));

    if (exit === "stay") {
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(getUserMedia).toHaveBeenLastCalledWith({ video: expect.anything() });
      expect(button("Turn off camera")).toBeDefined();
      expect(lateMic.getAudioTracks()[0].readyState).toBe("live");
    } else {
      expect(lateMic.getAudioTracks()[0].readyState).toBe("ended");
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    }
  },
);

it.each(["audio", "video"] as const)(
  "hands off live tracks even if the superseded %s restore rejects",
  async (kind) => {
    showPermissionsPrompt();
    saveRejoinIntent(target, { ...carried, isMicOn: kind === "audio", isCameraOn: kind === "video" });
    const stale = holdCapture();
    await openRoom();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await click("Allow microphone and camera");
    await act(async () => stale.reject(new DOMException("Device busy", "NotReadableError")));
    await click("Join");
    expect(commitMedia).toHaveBeenCalledExactlyOnceWith({
      stream: expect.any(MediaStream),
      isMicOn: true,
      isCameraOn: true,
      isAudioOnly: false,
      skipMutedMicWarmup: true,
    });
    expect(commitMedia.mock.lastCall?.[0].stream?.getTracks().map((track) => track.kind).sort())
      .toEqual(["audio", "video"]);
  },
);

it("joins after a successful permission choice while the earlier prompt is still pending", async () => {
  showPermissionsPrompt();
  const stale = holdCapture();
  await openRoom();
  await click("Allow microphone and camera");
  await click("Join");
  expect(commitMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    isMicOn: true,
    isCameraOn: true,
  }));
  await act(async () => stale.resolve(capture("audio")));
  expect(getUserMedia).toHaveBeenCalledTimes(2);
});

it("joins with the already live microphone without waiting for camera restore", async () => {
  const stale = Promise.withResolvers<MediaStream>();
  getUserMedia.mockImplementationOnce(async () => capture("audio"));
  getUserMedia.mockImplementationOnce(() => stale.promise);
  await openRoom();
  expect(getUserMedia).toHaveBeenCalledTimes(2);
  await click("Join");
  expect(commitMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    isMicOn: true,
    isCameraOn: false,
  }));
  const late = capture("video");
  await act(async () => stale.resolve(late));
  expect(late.getVideoTracks()[0].readyState).toBe("ended");
  expect(commitMedia.mock.lastCall?.[0].stream?.getAudioTracks()[0].readyState).toBe("live");
});

it("allows Enter to join audio-only without waiting for mic or camera restore", async () => {
  const stale = holdCapture();
  await openRoom();
  await click("Audio only: join without video");
  expect(button("Join")?.disabled).toBe(false);
  const code = container.querySelector('input[placeholder="Enter a code or link"]');
  expect(code).not.toBeNull();
  await act(async () => code!.dispatchEvent(
    new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as unknown as Event,
  ));
  expect(commitMedia).toHaveBeenCalledExactlyOnceWith({
    stream: null, isAudioOnly: true, isMicOn: false, isCameraOn: false, skipMutedMicWarmup: true,
  });
  const late = capture("audio");
  await act(async () => stale.resolve(late));
  expect(late.getAudioTracks()[0].readyState).toBe("ended");
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

it("starts fresh camera capture after audio-only is switched on and off during restore", async () => {
  saveRejoinIntent(target, { ...carried, isMicOn: false });
  const stale = holdCapture();
  await openRoom();
  await click("Audio only: join without video");
  await click("Audio only: join without video");
  await click("Turn on camera");
  expect(getUserMedia).toHaveBeenCalledTimes(2);
  const late = capture("video");
  await act(async () => stale.resolve(late));
  expect(late.getVideoTracks()[0].readyState).toBe("ended");
  expect(button("Turn off camera")).toBeDefined();
  await click("Join");
  expect(commitMedia.mock.lastCall?.[0].stream?.getVideoTracks()).toHaveLength(1);
});

it("starts a new meeting on a non-default tenant while restore is pending", async () => {
  saveRejoinIntent({ roomId: "default-room", clientId: "acme" }, carried);
  const stale = holdCapture();
  await openRoom(true);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  await click("New meeting");
  expect(button("Leave call")).toBeDefined();
  expect(commitMedia).toHaveBeenCalledExactlyOnceWith({
    stream: null, isAudioOnly: false, isMicOn: false, isCameraOn: false, skipMutedMicWarmup: true,
  });
  const late = capture("audio");
  await act(async () => stale.resolve(late));
  expect(late.getAudioTracks()[0].readyState).toBe("ended");
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});

it("shows both devices off, and joins with them off, once the call has released every capture", async () => {
  await openRoom();
  expect(button("Turn off camera")).toBeDefined();
  expect(button("Turn off microphone")).toBeDefined();
  await act(async () => releaseAllCaptures());
  expect(button("Turn on camera")).toBeDefined();
  expect(button("Turn on microphone")).toBeDefined();
  await click("Join");
  expect(commitMedia).toHaveBeenCalledExactlyOnceWith({
    stream: null, isAudioOnly: false, isMicOn: false, isCameraOn: false, skipMutedMicWarmup: true,
  });
});

it("does not ask again for a permission request the call released while it was pending", async () => {
  clearRejoinIntent();
  showPermissionsPrompt();
  const pending = holdCapture();
  await openRoom();
  await click("Allow microphone and camera");
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  await act(async () => releaseAllCaptures());
  const late = capture("audio", "video");
  await act(async () => pending.resolve(late));
  expect(late.getTracks().map((track) => track.readyState)).toEqual(["ended", "ended"]);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(button("Turn on camera")).toBeDefined();
  expect(button("Turn on microphone")).toBeDefined();
});

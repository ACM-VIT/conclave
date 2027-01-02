// @vitest-environment node
import { PropertySymbol, Window } from "happy-dom";
import { act, lazy, Suspense, useState, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinScreen from "../src/app/components/JoinScreen";
import { NO_EARLY_CONNECTIONS } from "./support/early-connections";
import { CARD_BEFORE_JOINING } from "./support/join-card";
import { clearRejoinIntent, readRejoinIntent, saveRejoinIntent } from "../src/app/lib/rejoin-intent";
import { writeMirrorMyVideo } from "../src/app/lib/mirror-my-video";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";

vi.mock("@/lib/auth-client", () => ({
  signOut: vi.fn(),
  useSession: () => ({ data: null }),
}));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));
vi.mock("next/dynamic", () => ({ default: lazy }));
vi.mock("../src/app/lib/video-effects-lazy", () => ({
  prewarmVideoEffectsAssetsDeferred: () => Promise.resolve(),
}));

type Kind = "audio" | "video";
type Permission = "granted" | "prompt" | "denied";
type Commit = NonNullable<ComponentProps<typeof JoinScreen>["onPrejoinMediaCommit"]>;

const KINDS: Kind[] = ["audio", "video"];
const MENU = { audio: "Microphone", video: "Camera" } as const;
const TURN_ON = { audio: "Turn on microphone", video: "Turn on camera" } as const;
const TURN_OFF = { audio: "Turn off microphone", video: "Turn off camera" } as const;
const ROOM = { roomId: "kite-moss-pale", clientId: "conclave" };
const noop = () => {};

let browser: Window;
let container: HTMLDivElement;
let root: Root;
let plugged: Record<Kind, string[]>;
let permission: Record<Kind, Permission>;
let namesHidden: boolean;
let namesNeedCapture: boolean;
let tracks: MediaStreamTrack[];
let holds: Array<() => void> | null;
let deviceListeners: Set<() => void>;
const commitMedia = vi.fn<Commit>();

const failure = (name: string) => Object.assign(new Error(name), { name });

function openTrack(kind: Kind, deviceId: string) {
  const track = new browser.MediaStreamTrack(PropertySymbol.illegalConstructor);
  track[PropertySymbol.kind] = kind;
  Object.assign(track, { getSettings: () => ({ deviceId, facingMode: deviceId === "cam-rear" ? "environment" : undefined }) });
  tracks.push(track as unknown as MediaStreamTrack);
  return track as unknown as MediaStreamTrack;
}

const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
  if (holds) await new Promise<void>((resolve) => holds!.push(resolve));
  const asked = KINDS.filter((kind) => constraints[kind]);
  if (asked.some((kind) => permission[kind] === "denied")) throw failure("NotAllowedError");
  const ids = asked.map((kind) => {
    const track = constraints[kind];
    const exact = typeof track === "object" ? (track.deviceId as { exact?: string })?.exact : undefined;
    const id = exact ?? plugged[kind][0];
    if (!plugged[kind].includes(id)) throw failure(exact ? "OverconstrainedError" : "NotFoundError");
    return id;
  });
  for (const kind of asked) permission[kind] = "granted";
  return new MediaStream(asked.map((kind, index) => openTrack(kind, ids[index])));
});

const enumerateDevices = vi.fn(async () => {
  await Promise.resolve();
  return KINDS.flatMap((kind) => {
    const inUse = tracks.some((track) => track.kind === kind && track.readyState === "live");
    const visible = permission[kind] === "granted" && !namesHidden && (inUse || !namesNeedCapture);
    const ids = visible ? plugged[kind] : plugged[kind].slice(0, 1).map(() => "");
    return ids.map((deviceId) => ({
      kind: `${kind}input`,
      deviceId,
      label: deviceId && `${deviceId} label`,
      groupId: "",
    }));
  });
});

beforeEach(async () => {
  browser = new Window({ url: "https://conclave.example/kite-moss-pale" });
  plugged = { audio: ["mic-a", "mic-b"], video: ["cam-a", "cam-b"] };
  permission = { audio: "granted", video: "granted" };
  namesHidden = false;
  namesNeedCapture = false;
  tracks = [];
  holds = null;
  deviceListeners = new Set();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  vi.stubGlobal("navigator", {
    userAgent: browser.navigator.userAgent,
    mediaDevices: {
      getUserMedia,
      enumerateDevices,
      addEventListener: (_: string, listener: () => void) => deviceListeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => deviceListeners.delete(listener),
    },
    permissions: {
      query: async ({ name }: { name: string }) =>
        Object.assign(new browser.EventTarget(), {
          state: permission[name === "camera" ? "video" : "audio"],
        }),
    },
  });
  vi.stubGlobal("Audio", browser.Audio);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 0));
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
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
  getUserMedia.mockClear();
  commitMedia.mockClear();
  clearRejoinIntent();
});

afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
});

let picks: Partial<Record<Kind, string>>;

function Meeting() {
  const [carried, setCarried] = useState(() => readRejoinIntent(ROOM));
  const [audio, setAudio] = useState(carried?.microphoneId);
  const [video, setVideo] = useState(carried?.cameraId);
  const [inCall, setInCall] = useState(false);
  picks = { audio, video };
  if (inCall) return <button onClick={() => setInCall(false)}>Leave call</button>;
  return (
    <Suspense fallback={null}>
      <JoinScreen
        roomId={ROOM.roomId}
        onRoomIdChange={noop}
        onJoinRoom={() => setInCall(true)}
        {...CARD_BEFORE_JOINING}
        user={{ id: "member", name: "Sam" }}
        userEmail=""
        isAdmin={false}
        enableRoomRouting
        forceJoinOnly={false}
        earlyConnections={NO_EARLY_CONNECTIONS}
        joinMode="meeting"
        clientId={ROOM.clientId}
        showPermissionHint={false}
        rooms={[]}
        onRefreshRooms={noop}
        displayNameInput=""
        onDisplayNameInputChange={noop}
        onUserChange={noop}
        onIsAdminChange={noop}
        onPrejoinMediaCommit={commitMedia}
        initialMedia={carried}
        onInitialMediaUsed={() => setCarried(null)}
        selectedAudioInputDeviceId={audio}
        selectedVideoInputDeviceId={video}
        onAudioInputDeviceChange={setAudio}
        onVideoInputDeviceChange={setVideo}
        videoEffects={DEFAULT_VIDEO_EFFECTS}
        onVideoEffectsChange={noop}
      />
    </Suspense>
  );
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const openCard = async () => {
  await act(async () => root.render(<Meeting />));
  await settle();
};
const menu = (kind: Kind) => container.querySelector<HTMLSelectElement>(`select[aria-label="${MENU[kind]}"]`)!;
const shown = (kind: Kind) => menu(kind).selectedOptions[0]?.textContent;
const listed = (kind: Kind) => [...menu(kind).options].map((option) => option.value).filter(Boolean);
const stateOf = (kind: Kind) => document.getElementById(menu(kind).getAttribute("aria-describedby")!)?.textContent;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label);
const live = (kind: Kind) =>
  tracks.filter((track) => track.kind === kind && track.readyState === "live").map((track) => track.getSettings().deviceId);

async function click(label: string) {
  const el = button(label);
  if (!el || el.disabled) throw new Error(`No enabled "${label}" button`);
  await act(async () => el.click());
  await settle();
}

async function pick(kind: Kind, deviceId: string) {
  const select = menu(kind);
  if (select.disabled) throw new Error(`The ${MENU[kind]} menu is disabled`);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLSelectElement.prototype, "value")!.set!;
    setter.call(select, deviceId);
    select.dispatchEvent(new browser.Event("change", { bubbles: true }) as unknown as Event);
  });
  await settle();
}

async function mouseDown(kind: Kind) {
  const event = new browser.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
  await act(async () => menu(kind).dispatchEvent(event as unknown as Event));
  return event.defaultPrevented;
}

async function press(kind: Kind) {
  const prevented = await mouseDown(kind);
  await settle();
  return prevented;
}

async function key(kind: Kind, init: { key: string; altKey?: boolean }) {
  const event = new browser.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => menu(kind).dispatchEvent(event as unknown as Event));
  await settle();
  return event.defaultPrevented;
}

const releaseCaptures = async () => {
  const waiting = holds ?? [];
  holds = null;
  await act(async () => waiting.forEach((release) => release()));
  await settle();
};

const isPictureMirrored = () => container.querySelector("video")!.classList.contains("scale-x-[-1]");

it("shows my picture the way I last chose, before the first call and after it", async () => {
  await openCard();
  await click(TURN_ON.video);
  expect(isPictureMirrored()).toBe(true);

  await click("Join");
  writeMirrorMyVideo(false);
  await click("Leave call");
  await click(TURN_ON.video);
  expect(isPictureMirrored()).toBe(false);
});

it("shows a rear camera as it is", async () => {
  plugged.video = ["cam-a", "cam-rear"];
  await openCard();
  await click(TURN_ON.video);
  expect(isPictureMirrored()).toBe(true);
  await pick("video", "cam-rear");
  expect(isPictureMirrored()).toBe(false);
});

describe.each([
  ["video", "cam-b", "cam-a"],
  ["audio", "mic-b", "mic-a"],
] as const)("choosing a device while it is off (%s)", (kind, picked, first) => {
  it("records the pick, keeps the device off and opens nothing", async () => {
    await openCard();
    await pick(kind, picked);

    expect(shown(kind)).toBe(`${picked} label`);
    expect(stateOf(kind)).toBe("Off");
    expect(button(TURN_ON[kind])).toBeDefined();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("opens the pick when the device is turned on", async () => {
    await openCard();
    await pick(kind, picked);
    await click(TURN_ON[kind]);

    expect(live(kind)).toEqual([picked]);
    expect(shown(kind)).toBe(`${picked} label`);
    expect(stateOf(kind)).toBe("On");
  });

  it("opens the default, and shows it, when the pick has been unplugged", async () => {
    await openCard();
    await pick(kind, picked);
    plugged[kind] = [first];
    await click(TURN_ON[kind]);

    expect(live(kind)).toEqual([first]);
    expect(shown(kind)).toBe(`${first} label`);
    expect(picks[kind]).toBe(first);
  });

  it("still switches at once while the device is on", async () => {
    await openCard();
    await click(TURN_ON[kind]);
    expect(live(kind)).toEqual([first]);
    await pick(kind, picked);

    expect(live(kind)).toEqual([picked]);
    expect(picks[kind]).toBe(picked);
  });

  it("goes back to the device in use when a live switch fails", async () => {
    await openCard();
    await click(TURN_ON[kind]);
    getUserMedia.mockRejectedValueOnce(failure("NotReadableError"));
    await pick(kind, picked);

    expect(live(kind)).toEqual([first]);
    expect(shown(kind)).toBe(`${first} label`);
  });

  it("opens the pick made while the device was still starting", async () => {
    await openCard();
    holds = [];
    await click(TURN_ON[kind]);
    await pick(kind, picked);
    await releaseCaptures();

    expect(live(kind)).toEqual([picked]);
    expect(button(TURN_OFF[kind])).toBeDefined();
  });

  it("keeps the pick for a retry and for the card after the call", async () => {
    await openCard();
    await pick(kind, picked);
    await click("Join");
    expect(commitMedia).toHaveBeenLastCalledWith(expect.objectContaining({ stream: null, isMicOn: false, isCameraOn: false }));
    expect(picks[kind]).toBe(picked);
    await click("Leave call");

    expect(shown(kind)).toBe(`${picked} label`);
    await click(TURN_ON[kind]);
    expect(live(kind)).toEqual([picked]);
  });

  it("carries the pick to another tenant's room page", async () => {
    vi.spyOn(browser.location, "assign").mockImplementation(noop);
    await openCard();
    await pick(kind, picked);
    const input = container.querySelector<HTMLInputElement>('input[placeholder="Enter a code or link"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, `https://conclave.example/${ROOM.roomId}?clientId=acme`);
      input.dispatchEvent(new browser.Event("input", { bubbles: true }) as unknown as Event);
    });
    await click("Join");

    const carried = readRejoinIntent({ ...ROOM, clientId: "acme" });
    expect(kind === "audio" ? carried?.microphoneId : carried?.cameraId).toBe(picked);
  });
});

describe.each(KINDS)("before the browser shows device names (%s)", (kind) => {
  const other = kind === "audio" ? "video" : "audio";
  beforeEach(() => {
    permission = { audio: "prompt", video: "prompt" };
  });

  it("asks for that one device, fills its menu and leaves it off", async () => {
    await openCard();
    expect(menu(kind).disabled).toBe(false);
    expect(shown(kind)).toBe(MENU[kind]);
    expect(await press(kind)).toBe(true);

    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ [kind]: true });
    expect(listed(kind)).toEqual(plugged[kind]);
    expect(listed(other)).toEqual([]);
    expect(live(kind)).toEqual([]);
    expect(button(TURN_ON[kind])).toBeDefined();
  });

  it("reads the names before it lets the device go", async () => {
    namesNeedCapture = true;
    await openCard();
    await press(kind);

    expect(listed(kind)).toEqual(plugged[kind]);
    expect(live(kind)).toEqual([]);
  });

  it.each([{ key: " " }, { key: "Enter" }, { key: "ArrowDown", altKey: true }])("asks on the opening key %o", async (init) => {
    await openCard();
    expect(await key(kind, { key: "Tab" })).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(await key(kind, init)).toBe(true);
    expect(listed(kind)).toEqual(plugged[kind]);
  });

  it("leaves the open menu to the browser once it has names", async () => {
    await openCard();
    await press(kind);
    getUserMedia.mockClear();
    expect(await press(kind)).toBe(false);
    expect(await key(kind, { key: " " })).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("keeps the names when the browser hides them again", async () => {
    await openCard();
    await press(kind);
    namesHidden = true;
    await act(async () => deviceListeners.forEach((listener) => listener()));
    await settle();
    expect(listed(kind)).toEqual(plugged[kind]);
  });

  it("shows the blocked help, and Try again fills the menu without turning the device on", async () => {
    permission[kind] = "denied";
    await openCard();
    await press(kind);
    expect(document.body.textContent).toContain(`Your browser is blocking your ${MENU[kind].toLowerCase()}`);

    permission[kind] = "prompt";
    await click("Try again");
    expect(document.body.textContent).not.toContain("Your browser is blocking");
    expect(listed(kind)).toEqual(plugged[kind]);
    expect(live(kind)).toEqual([]);
    expect(button(TURN_ON[kind])).toBeDefined();
  });

  it("lets a press on the device button win over the open names prompt", async () => {
    await openCard();
    holds = [];
    await press(kind);
    await click(TURN_ON[kind]);
    await releaseCaptures();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(live(kind)).toHaveLength(1);
    expect(button(TURN_OFF[kind])).toBeDefined();
  });

  it.each([
    ["Join is pressed", () => click("Join")],
    ["the device is turned on", () => click(TURN_ON[kind])],
    ["the card closes", () => act(async () => root.unmount())],
  ])("lets the device go while its names are still being read when %s", async (_, interrupt) => {
    await openCard();
    let list = () => {};
    enumerateDevices.mockImplementationOnce(() => new Promise((resolve) => { list = () => resolve([]); }));
    await press(kind);
    const [names] = tracks.filter((track) => track.kind === kind);
    expect(names.readyState).toBe("live");
    await interrupt();
    expect(names.readyState).toBe("ended");
    await act(async () => list());
  });

  it("lets the device go after a second when the browser holds the names back, and shows them once they come", async () => {
    await openCard();
    let list = () => {};
    permission[kind] = "granted";
    const devices = await enumerateDevices();
    enumerateDevices.mockImplementationOnce(() => new Promise((resolve) => { list = () => resolve(devices); }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await mouseDown(kind);
      await act(async () => vi.advanceTimersByTimeAsync(999));
      expect(tracks.map((track) => track.readyState)).toEqual(["live"]);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(tracks.map((track) => track.readyState)).toEqual(["ended"]);
    } finally {
      vi.useRealTimers();
    }
    await act(async () => list());

    expect(listed(kind)).toEqual(plugged[kind]);
    expect(button(TURN_ON[kind])).toBeDefined();
  });

  it("stops the names capture that lands after Join and does not ask for the microphone again", async () => {
    await openCard();
    holds = [];
    await press(kind);
    await click("Join");
    await releaseCaptures();

    expect(commitMedia).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ stream: null, isMicOn: false, isCameraOn: false, skipMutedMicWarmup: true }),
    );
    expect(live(kind)).toEqual([]);
  });
});

it("opens the devices the call was using when the person comes back with both on", async () => {
  saveRejoinIntent(ROOM, { by: "press", personId: "member", isMicOn: true, isCameraOn: true, isAudioOnly: false, microphoneId: "mic-b", cameraId: "cam-b" });
  await openCard();

  expect(live("audio")).toEqual(["mic-b"]);
  expect(live("video")).toEqual(["cam-b"]);
});

it("replaces only the unplugged one of two carried devices", async () => {
  saveRejoinIntent(ROOM, { by: "press", personId: "member", isMicOn: true, isCameraOn: true, isAudioOnly: false, microphoneId: "mic-b", cameraId: "cam-b" });
  plugged.audio = ["mic-a"];
  await openCard();

  expect(live("audio")).toEqual(["mic-a"]);
  expect(live("video")).toEqual(["cam-b"]);
  expect(picks).toEqual({ audio: "mic-a", video: "cam-b" });
});

it("explains how to allow the devices when the browser refuses a second time without blocking them", async () => {
  permission = { audio: "prompt", video: "prompt" };
  const allows = getUserMedia.getMockImplementation()!;
  getUserMedia.mockRejectedValue(failure("NotAllowedError"));
  try {
    await openCard();
    await click("Allow microphone and camera");
    expect(document.body.textContent).toContain("Permission needed");
    expect(document.body.textContent).not.toContain("Your browser is blocking");

    await click("Allow microphone and camera");
    expect(document.body.textContent).toContain("Your browser is blocking your camera and microphone");
  } finally {
    getUserMedia.mockImplementation(allows);
  }

  await click("Try again");
  expect(document.body.textContent).not.toContain("Your browser is blocking");
  expect(live("audio")).toHaveLength(1);
  expect(live("video")).toHaveLength(1);
});

it("records a camera in audio-only mode and shows the blocked help there", async () => {
  permission.video = "denied";
  await openCard();
  await click("Audio only: join without video");
  await press("video");
  expect(document.body.textContent).toContain("Your browser is blocking your camera");

  permission.video = "granted";
  await click("Try again");
  await pick("video", "cam-b");
  expect(picks.video).toBe("cam-b");
  expect(live("video")).toEqual([]);
});

it("disables a menu only when the computer has no such device", async () => {
  plugged.video = [];
  await openCard();
  expect(menu("video").disabled).toBe(true);
  expect(shown("video")).toBe("No camera");
  expect(menu("audio").disabled).toBe(false);
});

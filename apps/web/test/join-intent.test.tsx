import { Window } from "happy-dom";
import { act, lazy, Suspense, useState, type ComponentProps } from "react";
import type { Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinScreen from "../src/app/components/JoinScreen";
import {
  createEarlyConnections,
  type EarlyConnections,
  type IntendedJoin,
} from "../src/app/lib/early-connection";
import { READY_TO_JOIN } from "../src/app/lib/join-card";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";
import { CARD_BEFORE_JOINING } from "./support/join-card";

vi.mock("@/lib/auth-client", () => ({ signOut: vi.fn(), useSession: () => ({ data: null }) }));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));
vi.mock("next/dynamic", () => ({ default: lazy }));
vi.mock("../src/app/lib/video-effects-lazy", () => ({
  prewarmVideoEffectsAssetsDeferred: () => Promise.resolve(),
}));

type User = NonNullable<ComponentProps<typeof JoinScreen>["user"]>;
type Page = { user?: User; link?: string };

const ADA = { id: "ada", email: "ada@example.com", name: "Ada" };
const LINK = "kite-moss-pale";
const noop = () => {};

let browser: Window;
let container: HTMLDivElement;
let root: Root;
let visibility: "visible" | "hidden";
let asked: IntendedJoin[];
let closed: number;
let early: EarlyConnections;
let changeAccount: (user: User) => void;
let endAttempt: () => void;
const onJoinRoom = vi.fn<(roomId: string) => void>();
const getUserMedia = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  browser = new Window({ url: "https://conclave.example/" });
  visibility = "visible";
  asked = [];
  closed = 0;
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  Object.defineProperty(browser.document, "visibilityState", { get: () => visibility });
  vi.stubGlobal("navigator", { userAgent: browser.navigator.userAgent, mediaDevices: { getUserMedia } });
  vi.stubGlobal("Audio", browser.Audio);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  early = createEarlyConnections({
    askToJoin: async (join) => {
      asked.push(join);
      return { token: "token", sfuUrl: "https://sfu.example" };
    },
    openSocket: async () =>
      ({ connected: true, on: noop, disconnect: () => (closed += 1) }) as unknown as Socket,
  });
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  early.drop();
  await browser.happyDOM.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function JoinPage({ user: openedBy, link = "" }: Page) {
  const [user, setUser] = useState<User | undefined>(openedBy);
  const [name, setName] = useState("");
  const [roomId, setRoomId] = useState(link);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isEntering, setIsEntering] = useState(false);
  changeAccount = setUser;
  endAttempt = () => setIsEntering(false);
  return (
    <Suspense fallback={null}>
      <JoinScreen
        roomId={roomId}
        onRoomIdChange={setRoomId}
        onJoinRoom={(joining) => {
          setIsEntering(true);
          onJoinRoom(joining);
        }}
        {...CARD_BEFORE_JOINING}
        phase={isEntering ? { kind: "joining", action: "new" } : READY_TO_JOIN}
        user={user}
        userEmail=""
        isAdmin={isAdmin}
        enableRoomRouting
        forceJoinOnly={Boolean(link)}
        earlyConnections={early}
        joinMode="meeting"
        clientId="conclave"
        showPermissionHint={false}
        rooms={[]}
        onRefreshRooms={noop}
        displayNameInput={name}
        onDisplayNameInputChange={setName}
        onUserChange={(next) => setUser(next ?? undefined)}
        onIsAdminChange={setIsAdmin}
        videoEffects={DEFAULT_VIDEO_EFFECTS}
        onVideoEffectsChange={noop}
      />
    </Suspense>
  );
}

const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const open = async (page: Page = {}) => {
  await act(async () => root.render(<JoinPage {...page} />));
  await pass(0);
};
const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
  if (!found) throw new Error(`No "${label}" button`);
  return found;
};
const send = async (el: Element, event: InstanceType<Window["Event"]>) => {
  await act(async () => el.dispatchEvent(event as unknown as Event));
  await pass(0);
};
const pointAt = (label: string) =>
  send(button(label), new browser.PointerEvent("pointerover", { bubbles: true }));
const moveMouse = async () => {
  await act(async () => browser.dispatchEvent(new browser.PointerEvent("pointermove")));
  await pass(0);
};
const pressKey = async () => {
  await act(async () => browser.dispatchEvent(new browser.KeyboardEvent("keydown", { key: "b" })));
  await pass(0);
};
const press = (label: string) =>
  send(button(label), new browser.PointerEvent("pointerdown", { bubbles: true }));
const focus = (label: string) => send(button(label), new browser.FocusEvent("focusin", { bubbles: true }));
const click = async (label: string) => {
  await act(async () => button(label).click());
  await pass(0);
};
const typeInto = async (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  const setValue = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")!.set!;
  setValue.call(input, value);
  await send(input, new browser.Event("input", { bubbles: true }));
};
const typeName = (name: string) => typeInto('input[placeholder="Enter your name"]', name);
const typeCode = (code: string) => typeInto('input[placeholder="Enter a code or link"]', code);

describe("getting ready on the join card", () => {
  it.each([
    ["pointed at", pointAt],
    ["touched", press],
    ["focused", focus],
  ])("starts when New meeting is %s, for the meeting the click then starts", async (_how, intend) => {
    await open();
    await typeName("Bo");
    expect(asked).toEqual([]);
    await intend("New meeting");
    expect(asked).toMatchObject([
      { roomId: expect.any(String), isHost: true, joinMode: "meeting", user: { name: "Bo" }, createsMeeting: true },
    ]);
    await click("New meeting");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(asked[0].roomId);
    expect(await early.find(asked[0])).not.toBeNull();
    expect(asked).toHaveLength(1);
    expect(closed).toBe(0);
  });

  it("starts when a guest points at Join on a meeting link, not when the link opens", async () => {
    await open({ link: LINK });
    await typeName("Bo");
    expect(asked).toEqual([]);
    await pointAt("Join");
    expect(asked).toMatchObject([{ roomId: LINK, isHost: false, user: { name: "Bo" } }]);
    await click("Join");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(LINK);
    expect(await early.find(asked[0])).not.toBeNull();
    expect(asked).toHaveLength(1);
  });

  it("starts by itself for a signed-in person who opens a meeting link", async () => {
    await open({ user: ADA, link: LINK });
    expect(asked).toMatchObject([{ roomId: LINK, isHost: false, user: ADA }]);
  });

  it.each([
    ["signed-in person", ADA],
    ["returning guest", { id: "guest-1", email: "", name: "Bo" }],
  ])("starts a new meeting by itself for a %s, before any click", async (_who, user) => {
    await open({ user });
    expect(asked).toEqual([
      { roomId: expect.any(String), isHost: true, joinMode: "meeting", user, createsMeeting: true },
    ]);
    await click("New meeting");
    expect(onJoinRoom).toHaveBeenCalledExactlyOnceWith(asked[0].roomId);
    expect(await early.find(asked[0])).not.toBeNull();
    expect(asked).toHaveLength(1);
  });

  it("gets ready again after a minute only when the person does something", async () => {
    await open({ user: ADA });
    await pass(180_000);
    expect(asked).toHaveLength(1);
    expect(closed).toBe(1);
    await moveMouse();
    await moveMouse();
    expect(asked).toHaveLength(2);
    expect(closed).toBe(1);
  });

  it("waits for a returning guest to finish a new name", async () => {
    await open({ user: { id: "guest-1", email: "", name: "Bo" } });
    for (const name of ["Bob", "Bobb", "Bobby", "Bobby L", "Bobby Le", "Bobby Lee", "Bobby Lee R"]) {
      await pressKey();
      await typeName(name);
      await moveMouse();
    }
    expect(asked).toHaveLength(1);
    await pass(600);
    expect(asked).toMatchObject([{ user: { name: "Bo" } }, { user: { name: "Bobby Lee R" } }]);
  });

  it("gets ready again after the computer slept through the minute", async () => {
    await open({ user: ADA });
    vi.setSystemTime(Date.now() + 90_000);
    await moveMouse();
    expect(asked).toHaveLength(2);
    expect(closed).toBe(1);
  });

  it("starts when a tab that was opened in the background is looked at", async () => {
    visibility = "hidden";
    await open({ user: ADA });
    await moveMouse();
    expect(asked).toEqual([]);
    visibility = "visible";
    await act(async () => browser.document.dispatchEvent(new browser.Event("visibilitychange")));
    expect(asked).toHaveLength(1);
  });

  it("changes to the meeting whose code was typed once typing has stopped", async () => {
    await open({ user: ADA });
    await typeCode("kite-moss");
    await moveMouse();
    await typeCode(LINK);
    expect(asked.map(({ isHost }) => isHost)).toEqual([true]);
    await pass(1000);
    expect(asked).toMatchObject([{ isHost: true }, { roomId: LINK, isHost: false }]);
  });

  it("does not start by itself in a tab nobody is looking at", async () => {
    visibility = "hidden";
    await open({ user: ADA, link: LINK });
    expect(asked).toEqual([]);
  });

  it("starts once a typed name has settled", async () => {
    await open();
    await typeName("B");
    await pass(400);
    await typeName("Bo");
    await pass(599);
    expect(asked).toEqual([]);
    await pass(1);
    expect(asked).toMatchObject([{ isHost: true, user: { name: "Bo" } }]);
  });

  it("opens no camera or microphone", async () => {
    await open({ user: ADA, link: LINK });
    await pointAt("Join");
    expect(asked).toHaveLength(1);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("is thrown away the moment the name changes", async () => {
    await open({ link: LINK });
    await typeName("Bo");
    await pointAt("Join");
    expect(closed).toBe(0);
    await typeName("Bob");
    expect(closed).toBe(1);
  });

  it("is thrown away the moment the account changes", async () => {
    await open({ user: ADA, link: LINK });
    await act(async () => changeAccount({ ...ADA, id: "grace" }));
    expect(closed).toBe(1);
  });

  it("is thrown away the moment the typed code changes", async () => {
    await open({ user: ADA });
    await typeCode(LINK);
    await pointAt("Join");
    expect(asked).toMatchObject([{ isHost: true }, { roomId: LINK }]);
    expect(closed).toBe(1);
    await typeCode("other-room");
    expect(closed).toBe(2);
  });

  it("changes sides when the person points at the other button", async () => {
    await open({ user: ADA });
    await typeCode(LINK);
    await pointAt("Join");
    await pointAt("New meeting");
    expect(asked.map(({ isHost }) => isHost)).toEqual([true, false, true]);
    expect(closed).toBe(2);
  });

  it("starts nothing while a join is running, and a new code for the next new meeting", async () => {
    await open({ user: ADA });
    await click("New meeting");
    await pointAt("Starting…");
    await moveMouse();
    expect(asked).toHaveLength(1);
    await act(async () => endAttempt());
    await pointAt("New meeting");
    expect(asked).toHaveLength(2);
    expect(asked[1].roomId).not.toBe(onJoinRoom.mock.calls[0][0]);
  });
});

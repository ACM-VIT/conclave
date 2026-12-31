import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SharedBrowserCursor,
  SharedBrowserCursorOwner,
  SharedBrowserInput,
} from "@conclave/meeting-core/shared-browser";
import type { OpenEngineLine } from "../server/sharedBrowser/engineLink.js";
import { KitesurfBrowsers } from "../server/sharedBrowser/kitesurfBrowsers.js";

const SETTINGS = { accountId: "account", apiToken: "token", timeoutMs: 1_000, idleTimeoutMs: 1_000 };

class Screen {
  isReady = true;
  messages = 0;
  readonly heard: unknown[] = [];
  private owners: SharedBrowserCursorOwner[] = [];
  private cursors: SharedBrowserCursor[] = [];

  hear(event: string, news: unknown): void {
    this.heard.push(news);
    if (event === "browser:cursorOwners") this.owners = news as SharedBrowserCursorOwner[];
    else {
      this.messages += 1;
      this.cursors = news as SharedBrowserCursor[];
    }
  }

  get shown() {
    return Object.fromEntries(
      this.cursors.map(([key, x, y, presses, isTyping]) => {
        const owner = this.owners.find((candidate) => candidate.key === key);
        return [owner?.userId ?? "nobody", { x, y, presses, isTyping: isTyping === 1 }];
      }),
    );
  }
}

let browsers: KitesurfBrowsers;
let onPage: { type: string; x?: number; y?: number }[];
let screens: Map<string, Screen>;
let mayMayaUse: boolean;

beforeEach(async () => {
  vi.useFakeTimers();
  onPage = [];
  mayMayaUse = true;
  screens = new Map();
  const openLine: OpenEngineLine = (_settings, { onMessage }) => ({
    post: (message) => {
      if ("call" in message) onMessage({ type: "answer", call: message.call, value: undefined });
      else if (message.type === "inputs") onPage.push(...message.inputs);
    },
    hangUp: () => undefined,
  });
  browsers = new KitesurfBrowsers(() => SETTINGS, undefined, openLine);
  await browsers.launch({
    channelId: "standup",
    roomId: "standup",
    url: "https://example.com",
    size: { width: 1280, height: 800 },
    controllerUserId: "maya",
    announce: () => undefined,
    tellViewers: (viewerIds: string[], event: string, news: unknown) => {
      const copy: unknown = JSON.parse(JSON.stringify(news));
      for (const id of viewerIds) screens.get(id)?.hear(event, copy);
    },
    onSeatsChanged: () => () => undefined,
  });
});

afterEach(async () => {
  await browsers.close("standup");
  vi.useRealTimers();
});

const watch = (id: string): Screen => {
  const screen = new Screen();
  screens.set(id, screen);
  browsers.watch("standup", { id, isPresent: () => true, isReady: () => screen.isReady, show: () => undefined });
  return screen;
};
const use = (userId: string, ...inputs: SharedBrowserInput[]) =>
  browsers.input("standup", { id: `${userId}-socket`, userId, mayUse: () => true }, inputs);
const move = (x: number, y: number, buttons = 0): SharedBrowserInput => ({ type: "move", x, y, buttons, modifiers: 0 });
const press = (type: "down" | "up", x: number, y: number): SharedBrowserInput => ({
  type,
  x,
  y,
  button: "left",
  buttons: type === "down" ? 1 : 0,
  clickCount: 1,
  modifiers: 0,
});
const scroll = (x: number, y: number): SharedBrowserInput => ({ type: "wheel", x, y, deltaX: 0, deltaY: 40, modifiers: 0 });
const key = (action: "down" | "up", name: string): SharedBrowserInput => ({
  type: "key",
  action,
  key: name,
  code: name,
  keyCode: 65,
  text: action === "down" && name.length === 1 ? name : "",
  modifiers: 0,
});
const wait = (ms: number) => vi.advanceTimersByTime(ms);

describe("what everyone sees", () => {
  it("shows each person where they point, the same on every screen", () => {
    const [first, second] = [watch("first"), watch("second")];
    use("maya", move(100.4, 200));
    use("sam", move(300, 400));
    wait(60);
    expect(first.shown).toEqual({
      maya: { x: 100, y: 200, presses: 0, isTyping: false },
      sam: { x: 300, y: 400, presses: 0, isTyping: false },
    });
    expect(second.shown).toEqual(first.shown);
  });

  it("counts presses and shows typing without a word of what is typed", () => {
    const screen = watch("first");
    use("maya", press("down", 10, 10), press("up", 10, 10));
    use("maya", key("down", "q"), key("up", "q"), { type: "text", text: "my secret" });
    wait(60);
    expect(screen.shown.maya).toEqual({ x: 10, y: 10, presses: 1, isTyping: true });
    expect(JSON.stringify(screen.heard)).not.toMatch(/secret|"q"/);
    wait(1_500);
    expect(screen.shown.maya).toMatchObject({ isTyping: false });
  });

  it("does not call moving through the page with the arrow keys typing", () => {
    const screen = watch("first");
    use("maya", move(10, 10), key("down", "ArrowDown"));
    wait(60);
    expect(screen.shown.maya).toMatchObject({ isTyping: false });
  });

  it("shows who types where they last pressed when their pointer is elsewhere", () => {
    const screen = watch("first");
    use("maya", press("down", 10, 20), press("up", 10, 20), move(500, 500), { type: "leave" });
    wait(60);
    expect(screen.shown).toEqual({});
    use("maya", key("down", "a"));
    wait(60);
    expect(screen.shown.maya).toEqual({ x: 10, y: 20, presses: 0, isTyping: true });
  });

  it("takes a cursor away when it leaves the page or rests for a few seconds", () => {
    const screen = watch("first");
    use("maya", move(1, 1));
    use("sam", move(2, 2));
    wait(60);
    use("sam", { type: "leave" });
    wait(60);
    expect(Object.keys(screen.shown)).toEqual(["maya"]);
    wait(3_700);
    expect(Object.keys(screen.shown)).toEqual(["maya"]);
    wait(400);
    expect(screen.shown).toEqual({});
  });

  it("shows someone who starts watching what is there now", () => {
    use("maya", move(5, 6));
    wait(1_000);
    const late = watch("late");
    wait(60);
    expect(late.shown.maya).toMatchObject({ x: 5, y: 6 });
  });
});

describe("how much is sent", () => {
  it("sends one small message at most twenty times a second however many people move", () => {
    const screen = watch("first");
    for (let ms = 0; ms < 1_000; ms += 10) {
      for (let person = 0; person < 10; person += 1) use(`person-${person}`, move(ms, person));
      wait(10);
    }
    wait(60);
    expect(screen.messages).toBeGreaterThan(15);
    expect(screen.messages).toBeLessThanOrEqual(22);
    expect(screen.shown["person-9"]).toMatchObject({ x: 990, y: 9 });
    expect(JSON.stringify(screen.heard.at(-1)).length).toBeLessThan(200);
  });

  it("comes further apart for a big audience, so the server never sends more than a thousand a second", () => {
    const audience = Array.from({ length: 200 }, (_, index) => watch(`viewer-${index}`));
    wait(60);
    const before = audience[0].messages;
    for (let ms = 0; ms < 2_000; ms += 50) {
      use("maya", move(ms, 0));
      wait(50);
    }
    expect(audience[0].messages - before).toBeLessThanOrEqual(10);
    wait(200);
    expect(audience.every(({ shown }) => shown.maya.x === 1_950)).toBe(true);
  });

  it("sends nothing while nobody moves", () => {
    const screen = watch("first");
    use("maya", move(1, 1));
    wait(60);
    const before = screen.messages;
    wait(3_000);
    expect(screen.messages).toBe(before);
  });

  it("skips a slow viewer and gives them only the newest once they keep up", () => {
    const [slow, quick] = [watch("slow"), watch("quick")];
    wait(60);
    const before = slow.messages;
    slow.isReady = false;
    for (let x = 0; x < 20; x += 1) {
      use("maya", move(x, 0));
      wait(50);
    }
    expect(slow.messages).toBe(before);
    expect(quick.shown.maya).toMatchObject({ x: 19 });
    slow.isReady = true;
    wait(60);
    expect(slow.messages).toBe(before + 1);
    expect(slow.shown).toEqual(quick.shown);
  });

  it("does not leave a gone cursor on a slow viewer's screen", () => {
    const slow = watch("slow");
    use("maya", move(1, 1));
    wait(60);
    slow.isReady = false;
    use("maya", { type: "leave" });
    wait(500);
    expect(Object.keys(slow.shown)).toEqual(["maya"]);
    slow.isReady = true;
    wait(60);
    expect(slow.shown).toEqual({});
  });
});

describe("the page's one mouse", () => {
  const spots = () => onPage.map(({ type, x }) => `${type} ${x}`);

  it("stays with one person while others only point", () => {
    use("maya", move(1, 0));
    use("sam", move(100, 0));
    use("maya", move(2, 0));
    use("sam", move(101, 0));
    expect(spots()).toEqual(["move 1", "move 2"]);
  });

  it.each([
    ["presses", press("down", 100, 0)],
    ["scrolls", scroll(100, 0)],
    ["types", key("down", "a")],
  ])("goes to whoever %s", (_name, input) => {
    use("maya", move(1, 0));
    use("sam", input);
    use("maya", move(2, 0));
    use("sam", move(101, 0));
    expect(onPage.map(({ type }) => type)).toEqual(["move", input.type, "move"]);
    expect(onPage.at(-1)).toMatchObject({ x: 101 });
  });

  it("is free again once the last person's cursor is gone", () => {
    use("maya", move(1, 0));
    wait(3_000);
    use("sam", move(100, 0));
    wait(1_100);
    use("sam", move(101, 0));
    expect(spots()).toEqual(["move 1", "move 101"]);

    use("sam", { type: "leave" });
    use("maya", move(2, 0));
    expect(spots().at(-1)).toBe("move 2");
  });

  it("lets go of a drag before someone else presses, and ignores its end", () => {
    use("maya", press("down", 1, 0), move(5, 0, 1));
    use("sam", press("down", 100, 0));
    use("maya", move(6, 0, 1), press("up", 6, 0));
    use("sam", press("up", 100, 0));
    expect(spots()).toEqual(["down 1", "move 5", "up 5", "down 100", "up 100"]);
  });

  it("keeps a button held through a long pause", () => {
    const screen = watch("first");
    use("maya", press("down", 1, 0));
    wait(20_000);
    expect(screen.shown.maya).toMatchObject({ x: 1 });
    use("maya", press("up", 1, 0));
    expect(spots()).toEqual(["down 1", "up 1"]);
  });

  it.each([
    ["leaves", () => browsers.depart("standup", "maya-socket")],
    ["may no longer use the page", () => {
      mayMayaUse = false;
      browsers.setAccess("standup", "sharer");
    }],
  ])("lets go of the keys of someone who %s", (_name, go) => {
    browsers.input("standup", { id: "maya-socket", userId: "maya", mayUse: () => mayMayaUse }, [
      key("down", "a"),
      key("up", "a"),
      key("down", " "),
      key("down", "Shift"),
    ]);
    use("maya", key("down", "b"));
    use("sam", key("down", "b"));
    onPage.length = 0;
    go();
    expect(onPage).toMatchObject([
      { type: "key", action: "up", key: " ", text: "" },
      { type: "key", action: "up", key: "Shift", text: "" },
    ]);
  });

  it("keeps a key down until the last of two people lets go of it", () => {
    use("maya", key("down", "b"));
    use("sam", key("down", "b"));
    const ups = () => onPage.filter((input) => "action" in input && input.action === "up");
    use("maya", key("up", "b"));
    expect(ups()).toHaveLength(0);
    use("sam", key("up", "b"));
    expect(ups()).toHaveLength(1);
  });

  it("lets go of a key two people hold when the second one leaves", () => {
    use("maya", key("down", "b"));
    use("sam", key("down", "b"));
    browsers.depart("standup", "maya-socket");
    browsers.depart("standup", "sam-socket");
    expect(onPage.filter((input) => "action" in input && input.action === "up")).toHaveLength(1);
  });

  it("always hears a key come up", () => {
    use("maya", key("down", "Shift"));
    use("sam", press("down", 1, 0), press("up", 1, 0));
    use("maya", key("up", "Shift"));
    expect(onPage.at(-1)).toMatchObject({ type: "key", action: "up", key: "Shift" });
  });
});

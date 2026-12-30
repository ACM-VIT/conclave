import type { Router } from "mediasoup/types";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SharedBrowserCursor,
  SharedBrowserCursorOwner,
  SharedBrowserState,
} from "@conclave/meeting-core/shared-browser";
import { sceneBytes, startFakeKitesurf } from "@conclave/shared-browser/test-fixtures";
import { Admin } from "../config/classes/Admin.js";
import { Client } from "../config/classes/Client.js";
import { Room } from "../config/classes/Room.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import { createConnectionContext } from "../server/socket/context.js";
import { createSfuState } from "../server/state.js";
import type { OpenEngineLine } from "../server/sharedBrowser/engineLink.js";
import { BrowserViewer } from "./support/browserViewer.js";

const orders = vi.hoisted(() => [] as { type: string; viewer?: string }[]);

vi.mock("../server/sharedBrowser/engineLink.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../server/sharedBrowser/engineLink.js")>();
  const { EngineHost } = await import("../server/sharedBrowser/engineHost.js");
  const openHere: OpenEngineLine = (settings, { onMessage }) => {
    const host = new EngineHost(settings, (message) => void Promise.resolve(message).then(onMessage));
    const post: ReturnType<OpenEngineLine>["post"] = (message) => {
      orders.push(message);
      host.receive(message);
    };
    return { post, hangUp: () => undefined };
  };
  return {
    ...original,
    EngineLink: class extends original.EngineLink {
      constructor(...[settings, events]: ConstructorParameters<typeof original.EngineLink>) {
        super(settings, events, openHere);
      }
    },
  };
});

const { registerSharedBrowserHandlers, cleanupRoomBrowser } = await import(
  "../server/socket/handlers/sharedBrowserHandlers.js"
);
const { shutdownBrowserBackend } = await import("../server/browserServiceClient.js");

type Kitesurf = Awaited<ReturnType<typeof startFakeKitesurf>>;
type Handler = (...args: unknown[]) => unknown;

const cleanUps: (() => void)[] = [];
let kitesurf: Kitesurf;

beforeEach(async () => {
  orders.length = 0;
  kitesurf = await startFakeKitesurf({ after: (cleanUp) => cleanUps.push(cleanUp) });
  vi.stubEnv("SFU_BROWSER_BACKEND", "kitesurf");
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "account-1");
  vi.stubEnv("CLOUDFLARE_BROWSER_RUN_TOKEN", "secret-token");
  vi.stubEnv("CLOUDFLARE_BROWSER_RUN_BASE_URL", kitesurf.baseUrl);
});

afterEach(async () => {
  await shutdownBrowserBackend();
  cleanUps.splice(0).forEach((cleanUp) => cleanUp());
  vi.unstubAllEnvs();
});

const meet = () => {
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({ instanceId: "browser-test", instanceUrl: "http://localhost", ttlMs: 45000 }),
  });
  const room = new Room({ id: "standup", clientId: "conclave", workerPid: null, router: {} as Router });
  state.rooms.set(room.channelId, room);
  const announced: { event: string; payload: SharedBrowserState }[] = [];
  const sockets = new Map<string, { emit: (event: string, news: unknown) => void }>();
  const io = {
    to: () => ({ emit: (event: string, payload: SharedBrowserState) => announced.push({ event, payload }) }),
    local: {
      to: (ids: string[]) => ({
        emit: (event: string, news: unknown) => ids.forEach((id) => sockets.get(id)?.emit(event, news)),
      }),
    },
  } as unknown as SocketIOServer;

  const enter = (id: string, kind: "host" | "guest" | "attendee") => {
    const handlers = new Map<string, Handler>();
    const viewer = new BrowserViewer();
    let owners: SharedBrowserCursorOwner[] = [];
    let cursors: SharedBrowserCursor[] = [];
    const socket = {
      id: `${id}-socket`,
      connected: true,
      conn: { transport: { writable: true } },
      data: { user: {} },
      on: (event: string, handler: Handler) => handlers.set(event, handler),
      compress: () => socket,
      emit: (event: string, news: unknown, ack?: (isDrawn: boolean) => void) => {
        if (event === "browser:frame") ack?.(viewer.receive(news as Buffer));
        if (event === "browser:cursorOwners") owners = news as SharedBrowserCursorOwner[];
        if (event === "browser:cursors") cursors = news as SharedBrowserCursor[];
      },
    };
    sockets.set(socket.id, socket);
    const seated = socket as unknown as Socket;
    const client =
      kind === "host"
        ? new Admin({ id, socket: seated })
        : new Client({ id, socket: seated, mode: kind === "attendee" ? "webinar_attendee" : "participant" });
    room.addClient(client);
    const context = createConnectionContext(io, seated, state);
    context.currentRoom = room;
    context.currentClient = client;
    registerSharedBrowserHandlers(context);
    const ask = (event: string, ...args: unknown[]): Promise<unknown> =>
      new Promise((resolve) => void handlers.get(event)!(...args, resolve));
    const tell = (event: string): void => void handlers.get(event)!();
    const pointing = () =>
      cursors.map(([key]) => owners.find((owner) => owner.key === key)?.userId ?? "nobody").sort();
    const drop = () => {
      socket.connected = false;
      void handlers.get("disconnect")?.("transport close");
    };
    return { ask, tell, viewer, client, socket, pointing, drop };
  };
  const latest = () => announced.filter(({ event }) => event === "browser:state").at(-1)?.payload;
  return { room, enter, announced, latest };
};

const launch = async () => {
  const meeting = meet();
  const host = meeting.enter("host", "host");
  expect(await host.ask("browser:launch", { url: "https://example.com" })).toEqual({
    success: true,
  });
  await vi.waitFor(() => expect(kitesurf.sent("Page.navigate")).toHaveLength(1));
  return { ...meeting, host };
};

const click = [{ type: "down", x: 10, y: 10, button: "left", buttons: 1, clickCount: 1, modifiers: 0 }];

describe("sharing a page", () => {
  it("says it is opening and never tells anyone the engine's link", async () => {
    const { announced, latest, host } = await launch();
    expect(announced[0].payload.page?.status).toBe("starting");
    expect(latest()).toMatchObject({ active: true, provider: "kitesurf", controllerUserId: "host", page: { status: "live" } });
    expect(JSON.stringify([announced, await host.ask("browser:getState")])).not.toMatch(/ws:|noVnc|browser-1|secret/);
  });

  it("shows the same picture to the sharer, a late joiner and a webinar attendee", async () => {
    const { enter, host } = await launch();
    await host.ask("browser:watch");
    kitesurf.emitScene(sceneBytes("hello"));
    await vi.waitFor(() => expect(host.viewer.picture).toContain("hello"));
    const attendee = enter("attendee", "attendee");
    expect(await attendee.ask("browser:getState")).toMatchObject({ active: true });
    await attendee.ask("browser:watch");
    await vi.waitFor(() => expect(attendee.viewer.picture).toBe(host.viewer.picture));
  });

  it("stops sending to someone who lost their seat", async () => {
    const { enter, room } = await launch();
    const guest = enter("guest", "guest");
    await guest.ask("browser:watch");
    kitesurf.emitScene(sceneBytes("before"));
    await vi.waitFor(() => expect(guest.viewer.picture).toContain("before"));
    room.removeClient("guest");
    kitesurf.emitScene(sceneBytes("after!"));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(guest.viewer.picture).toContain("before");
  });

  it("lets go of a viewer whose connection drops before they drew the last picture", async () => {
    const { enter } = await launch();
    const guest = enter("guest", "guest");
    guest.socket.emit = () => undefined;
    await guest.ask("browser:watch");
    kitesurf.emitScene(sceneBytes("never drawn"));
    guest.socket.connected = false;
    guest.tell("disconnect");
    const joined = orders.find(({ type }) => type === "join")?.viewer;
    expect(joined).toBeDefined();
    expect(orders.filter(({ type }) => type === "leave").map(({ viewer }) => viewer)).toEqual([joined]);
  });

  it("closes the engine's browser with the room", async () => {
    const { room, announced } = await launch();
    await cleanupRoomBrowser(room.channelId);
    expect(announced.at(-1)?.event).toBe("browser:closed");
    expect(kitesurf.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/browser-run/devtools/browser/browser-1" });
  });

  it("answers a launch that was closed before the page opened", async () => {
    const { enter } = meet();
    const host = enter("host", "host");
    const launching = host.ask("browser:launch", { url: "https://example.com" });
    await host.ask("browser:close");
    expect(await launching).toEqual({ error: "The shared browser did not start. Try again." });
    await vi.waitFor(() => expect(kitesurf.requests.at(-1)?.method).toBe("DELETE"));
    expect(await host.ask("browser:getState")).toMatchObject({ active: false });
  });

  it("keeps meetings working when the credentials are missing", async () => {
    vi.stubEnv("CLOUDFLARE_BROWSER_RUN_TOKEN", "");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    const { enter } = meet();
    const host = enter("host", "host");
    expect(await host.ask("browser:getState")).toMatchObject({ active: false });
    expect(await host.ask("browser:launch", { url: "https://example.com" })).toEqual({
      error: "The shared browser is not set up on this server.",
    });
  });
});

describe("using the page", () => {
  it("lets everyone in the meeting use it until a host keeps it to the sharer", async () => {
    const { enter, host, latest } = await launch();
    const guest = enter("guest", "guest");
    expect(await guest.ask("browser:input", click)).toEqual({ success: true });
    expect(await guest.ask("browser:navigate", { url: "https://example.org" })).toEqual({ success: true });
    await vi.waitFor(() => expect(kitesurf.sent("Input.dispatchMouseEvent")).toHaveLength(1));
    expect(await guest.ask("browser:setAccess", { access: "sharer" })).toHaveProperty("error");

    expect(await host.ask("browser:setAccess", { access: "sharer" })).toEqual({ success: true });
    expect(latest()?.page?.access).toBe("sharer");
    for (const [event, payload] of [
      ["browser:input", click],
      ["browser:navigate", { url: "https://example.net" }],
      ["browser:control", { action: "back" }],
      ["browser:copy"],
    ] as const) {
      expect(await guest.ask(event, ...(payload ? [payload] : []))).toEqual({
        error: "Only the person sharing can use this page",
      });
    }
    expect(await host.ask("browser:input", click)).toEqual({ success: true });
    await vi.waitFor(() =>
      expect(kitesurf.sent("Input.dispatchMouseEvent").map(({ type }) => type)).toEqual([
        "mousePressed",
        "mouseReleased",
        "mousePressed",
      ]),
    );
    expect(kitesurf.sent("Page.navigate").map(({ url }) => url)).toEqual(["https://example.com/", "https://example.org/"]);
  });

  it("only shows it to webinar attendees", async () => {
    const { enter } = await launch();
    const attendee = enter("attendee", "attendee");
    for (const [event, payload] of [
      ["browser:input", click],
      ["browser:navigate", { url: "https://example.net" }],
      ["browser:resize", { width: 1280, height: 720 }],
      ["browser:launch", { url: "https://example.net" }],
    ] as const) {
      expect(await attendee.ask(event, payload)).toHaveProperty("error");
    }
    expect(kitesurf.sent("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("takes the page size from the person who shared", async () => {
    const { enter, host } = await launch();
    const guest = enter("guest", "guest");
    expect(await guest.ask("browser:resize", { width: 1280, height: 720 })).toHaveProperty("error");
    expect(await host.ask("browser:resize", { width: 1300, height: 700 })).toEqual({ success: true });
    await vi.waitFor(() =>
      expect(kitesurf.sent("Emulation.setDeviceMetricsOverride").map(({ width }) => width)).toEqual([1280, 1300]),
    );
  });

  it.each([
    ["browser:navigate", { url: "http://169.254.169.254/latest" }],
    ["browser:navigate", { url: "http://localhost:3031" }],
    ["browser:navigate", { url: "javascript:alert(1)" }],
    ["browser:navigate", null],
    ["browser:input", [{ type: "move", x: "1", y: 1 }]],
    ["browser:input", undefined],
    ["browser:control", { action: "evaluate" }],
    ["browser:resize", { width: 1e9, height: 1 }],
    ["browser:setAccess", { access: "nobody" }],
  ])("refuses %s with %j", async (event, payload) => {
    const { host } = await launch();
    const before = kitesurf.commands.length;
    expect(await host.ask(event, payload)).toHaveProperty("error");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(kitesurf.commands.slice(before).filter(({ method }) => /^(Input|Page\.navigate|Emulation)/.test(method))).toEqual([]);
  });

  it("slows down someone who floods it", async () => {
    const { host } = await launch();
    const answers = await Promise.all(Array.from({ length: 400 }, () => host.ask("browser:input", click)));
    expect(answers.filter((answer) => "error" in (answer as object)).length).toBeGreaterThan(150);
  });

  it("copies the text selected on the page", async () => {
    cleanUps.splice(0).forEach((cleanUp) => cleanUp());
    kitesurf = await startFakeKitesurf(
      { after: (cleanUp) => cleanUps.push(cleanUp) },
      { overrides: { "Runtime.evaluate": () => ({ result: { value: "selected words" } }) } },
    );
    vi.stubEnv("CLOUDFLARE_BROWSER_RUN_BASE_URL", kitesurf.baseUrl);
    const { host } = await launch();
    expect(await host.ask("browser:copy")).toEqual({ text: "selected words" });
  });
});

describe("pointing at the page", () => {
  const move = [{ type: "move", x: 10, y: 20, buttons: 0, modifiers: 0 }];

  const meetAndPoint = async () => {
    const meeting = await launch();
    const [guest, attendee] = [meeting.enter("guest", "guest"), meeting.enter("attendee", "attendee")];
    for (const person of [meeting.host, guest, attendee]) await person.ask("browser:watch");
    await meeting.host.ask("browser:input", move);
    await guest.ask("browser:input", move);
    await vi.waitFor(() => expect(attendee.pointing()).toEqual(["guest", "host"]));
    return { ...meeting, guest, attendee };
  };

  it("shows everyone's cursor to a webinar attendee, who has none", async () => {
    const { host, guest, attendee } = await meetAndPoint();
    expect(await attendee.ask("browser:input", move)).toHaveProperty("error");
    await host.ask("browser:input", move);
    await vi.waitFor(() => expect(guest.pointing()).toEqual(["guest", "host"]));
  });

  it("keeps only the sharer's cursor once the page is theirs alone", async () => {
    const { host, guest, attendee } = await meetAndPoint();
    await host.ask("browser:setAccess", { access: "sharer" });
    await vi.waitFor(() => expect(attendee.pointing()).toEqual(["host"]));
    expect(await guest.ask("browser:input", move)).toHaveProperty("error");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(host.pointing()).toEqual(["host"]);
  });

  it.each([
    ["loses their connection", ({ guest }: Awaited<ReturnType<typeof meetAndPoint>>) => guest.drop()],
    ["is removed", ({ room }: Awaited<ReturnType<typeof meetAndPoint>>) => void room.removeClient("guest")],
  ])("takes the cursor of someone who %s away at once", async (_name, leave) => {
    const meeting = await meetAndPoint();
    leave(meeting);
    await vi.waitFor(() => expect(meeting.attendee.pointing()).toEqual(["host"]), { timeout: 500 });
  });

  it("stops sending cursors to someone who stopped watching", async () => {
    const { host, guest, attendee } = await meetAndPoint();
    await Promise.race([guest.ask("browser:unwatch"), Promise.resolve()]);
    await host.ask("browser:input", [{ type: "leave" }]);
    await vi.waitFor(() => expect(attendee.pointing()).toEqual(["guest"]));
    expect(guest.pointing()).toEqual(["guest", "host"]);
  });
});

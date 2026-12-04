import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Admin } from "../config/classes/Admin.js";
import { Client } from "../config/classes/Client.js";
import type { Room } from "../config/classes/Room.js";
import { GameSession } from "../server/games/engine.js";
import { triviaModule } from "../server/games/modules/trivia.js";
import type { GamePublicState } from "../server/games/types.js";
import type { ConnectionContext } from "../server/socket/context.js";
import { registerGameHandlers } from "../server/socket/handlers/gameHandlers.js";

vi.mock("../server/socket/rateLimit.js", () => ({
  takeToken: () => true,
  RATE_LIMITS: { gameControl: {}, gameMove: {} },
}));

const T0 = 1_800_000_000_000;

type FakeSocket = { id: string; connected: boolean; emit: ReturnType<typeof vi.fn> };

const member = (prototype: object, id: string) => {
  const socket: FakeSocket = { id: `${id}-socket`, connected: true, emit: vi.fn() };
  const client = Object.defineProperties(Object.create(prototype), {
    id: { value: id },
    isObserver: { value: false },
    socket: { value: socket },
  }) as Client;
  return { client, socket };
};

const fixture = () => {
  const host = member(Admin.prototype, "host");
  const ana = member(Client.prototype, "ana");
  const ben = member(Client.prototype, "ben");
  const roomEmit = vi.fn();
  const pendingDisconnects = new Set<string>();
  const room = {
    channelId: "room-1",
    clients: new Map([
      ["host", host.client],
      ["ana", ana.client],
      ["ben", ben.client],
    ]),
    getDisplayNameForUser: (id: string) => id,
    hasPendingDisconnect: (id: string) => pendingDisconnects.has(id),
    gameSession: null as GameSession | null,
    gameTickTimer: null as Room["gameTickTimer"],
    gameVote: null,
  };
  room.gameSession = new GameSession({
    module: triviaModule,
    players: [
      { id: "host", name: "host" },
      { id: "ana", name: "ana" },
      { id: "ben", name: "ben" },
    ],
    adminIds: ["host"],
    hostId: "host",
    config: { questions: 3, pace: "normal" },
    seed: 7,
  });
  const handlersFor = (client: Client) => {
    const on = vi.fn();
    registerGameHandlers({
      socket: { on },
      io: { to: () => ({ emit: roomEmit }) },
      currentRoom: room,
      currentClient: client,
    } as unknown as ConnectionContext);
    return Object.fromEntries(on.mock.calls) as Record<
      string,
      (data: unknown, callback: (response: unknown) => void) => Promise<void>
    >;
  };
  const move = async (client: Client, type: string, payload: unknown) => {
    const callback = vi.fn();
    await handlersFor(client)["game:move"]({ gameId: "trivia", type, payload }, callback);
    return callback.mock.calls[0]?.[0] as unknown;
  };
  const lastBroadcast = () => {
    const states = roomEmit.mock.calls.filter(([event]) => event === "game:state");
    return states.at(-1)?.[1] as GamePublicState | undefined;
  };
  return { room, host, ana, ben, roomEmit, pendingDisconnects, move, lastBroadcast };
};

describe("game:move", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("broadcasts the phase a late move advanced the game into, even though the move is rejected", async () => {
    const f = fixture();
    expect(await f.move(f.host.client, "start", null)).toEqual({ success: true });
    const deadline = (f.lastBroadcast()?.view as { deadline: number }).deadline;
    vi.setSystemTime(deadline + 1);
    f.roomEmit.mockClear();

    expect(await f.move(f.ana.client, "answer", { choice: 0 })).toEqual({
      success: false,
      error: "Not accepting answers right now",
    });

    expect(f.lastBroadcast()?.phase).toBe("reveal");
    clearInterval(f.room.gameTickTimer ?? undefined);
  });

  it("does not broadcast a rejected move that changed nothing", async () => {
    const f = fixture();
    expect(await f.move(f.host.client, "start", null)).toEqual({ success: true });
    f.roomEmit.mockClear();

    expect(await f.move(f.ana.client, "answer", { choice: 99 })).toEqual({
      success: false,
      error: "Invalid answer",
    });

    expect(f.lastBroadcast()).toBeUndefined();
    clearInterval(f.room.gameTickTimer ?? undefined);
  });

  it("settles a question without waiting on a player whose socket is in disconnect grace", async () => {
    const f = fixture();
    expect(await f.move(f.host.client, "start", null)).toEqual({ success: true });
    f.ben.socket.connected = false;
    f.pendingDisconnects.add("ben");

    expect(await f.move(f.host.client, "answer", { choice: 0 })).toEqual({ success: true });
    expect(await f.move(f.ana.client, "answer", { choice: 1 })).toEqual({ success: true });

    const session = f.room.gameSession!;
    expect(session.tick()).toBe(true);
    expect(session.getPublicState().phase).toBe("reveal");
    clearInterval(f.room.gameTickTimer ?? undefined);
  });

  it("reveals on the next loop tick when the last unanswered player drops into disconnect grace", async () => {
    const f = fixture();
    expect(await f.move(f.host.client, "start", null)).toEqual({ success: true });
    expect(await f.move(f.host.client, "answer", { choice: 0 })).toEqual({ success: true });
    expect(await f.move(f.ana.client, "answer", { choice: 1 })).toEqual({ success: true });
    f.roomEmit.mockClear();

    vi.advanceTimersByTime(triviaModule.tickMs!);
    expect(f.lastBroadcast()).toBeUndefined();

    f.ben.socket.connected = false;
    f.pendingDisconnects.add("ben");
    vi.advanceTimersByTime(triviaModule.tickMs!);

    expect(f.lastBroadcast()?.phase).toBe("reveal");
    clearInterval(f.room.gameTickTimer ?? undefined);
  });

  it("still waits on a seat whose socket is connected", async () => {
    const f = fixture();
    expect(await f.move(f.host.client, "start", null)).toEqual({ success: true });

    expect(await f.move(f.host.client, "answer", { choice: 0 })).toEqual({ success: true });
    expect(await f.move(f.ana.client, "answer", { choice: 1 })).toEqual({ success: true });

    const session = f.room.gameSession!;
    expect(session.tick()).toBe(false);
    expect(session.getPublicState().phase).toBe("question");
    clearInterval(f.room.gameTickTimer ?? undefined);
  });
});

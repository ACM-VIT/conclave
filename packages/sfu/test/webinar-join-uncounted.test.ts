import type { Router } from "mediasoup/types";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "../config/classes/Room.js";
import { fail } from "../server/controlPlane/model.js";
import type { ControlPlaneStore } from "../server/controlPlane/store.js";
import { createWebinar } from "../server/controlPlane/webinarCommands.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import type { SfuAuthPayload } from "../server/socket/auth.js";
import { createConnectionContext } from "../server/socket/context.js";
import { registerJoinRoomHandler } from "../server/socket/handlers/joinRoom.js";
import { createSfuState } from "../server/state.js";

describe("a webinar join whose count the store does not take", () => {
  const io = { to: () => ({ emit: vi.fn(), except: () => ({ emit: vi.fn() }) }), in: () => ({ disconnectSockets: vi.fn() }) } as unknown as SocketIOServer;
  const viewer: SfuAuthPayload = {
    userId: "viewer@example.test",
    clientId: "conclave",
    sessionId: "viewer-session",
    email: "viewer@example.test",
    name: "Viewer Name",
    joinMode: "webinar_attendee",
  };

  beforeEach(() => {
    for (const method of ["log", "info", "warn", "debug"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const joinWhile = async (answer: ControlPlaneStore["commit"]) => {
    const state = createSfuState({
      roomRegistry: new LocalRoomRegistry({ instanceId: "join-count", instanceUrl: "http://localhost", ttlMs: 45_000 }),
    });
    const made = await state.controlPlane.commit(
      createWebinar(
        { title: "Launch", scheduledStartAt: Date.now() - 60_000, linkSlug: "launch" },
        { clientId: "conclave", createdBy: "host", defaultHostEmail: "host@example.test" },
      ),
    );
    if (!made.ok) throw new Error(made.message);
    const room = new Room({
      id: made.value.webinar.roomId,
      clientId: "conclave",
      workerPid: null,
      router: { closed: false, close: vi.fn() } as unknown as Router,
    });
    state.rooms.set(room.channelId, room);
    const count = vi.fn(answer);
    state.controlPlane = { ...state.controlPlane, commit: count as ControlPlaneStore["commit"] };
    const handlers = new Map<string, (...args: unknown[]) => Promise<void>>();
    const socket = {
      id: "viewer-socket",
      data: { user: viewer },
      connected: true,
      on: (event: string, handler: (...args: unknown[]) => Promise<void>) => handlers.set(event, handler),
      emit: vi.fn(),
      disconnect: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      to: () => ({ emit: vi.fn() }),
    } as unknown as Socket;
    registerJoinRoomHandler(createConnectionContext(io, socket, state));
    const ack = vi.fn();
    await handlers.get("joinRoom")!({ roomId: "launch", sessionId: viewer.sessionId }, ack);
    return { ack, count };
  };

  const logged = () => vi.mocked(console.warn).mock.calls.map((call) => call.map(String).join(" ")).join("\n");

  it("joins the person and logs the refusal without saying who they are", async () => {
    const { ack, count } = await joinWhile(async () => fail("conflict", "This changed elsewhere at the same moment."));
    expect(count).toHaveBeenCalledTimes(1);
    expect(ack).toHaveBeenCalledWith(expect.objectContaining({ status: "joined", webinarRole: "attendee" }));
    await vi.waitFor(() => expect(logged()).toContain("Failed to record the webinar join metric: conflict"));
    expect(logged()).not.toMatch(/viewer/i);
  });

  it("joins the person while the store has not answered yet", async () => {
    const { ack, count } = await joinWhile(() => new Promise(() => {}));
    expect(count).toHaveBeenCalledTimes(1);
    expect(ack).toHaveBeenCalledWith(expect.objectContaining({ status: "joined", webinarRole: "attendee" }));
  });
});

// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEarlyConnections } from "../src/app/hooks/useEarlyConnections";
import type { EarlyConnections } from "../src/app/lib/early-connection";
import { requestJoinInfo } from "../src/app/lib/join-info";
import type { AskForJoinInfo } from "../src/app/lib/join-info-request";

const { sockets } = vi.hoisted(() => ({
  sockets: [] as { url: string; auth: unknown; connected: boolean; disconnect: () => void }[],
}));
vi.mock("socket.io-client", () => ({
  io: (url: string, { auth }: { auth: unknown }) => {
    const socket = {
      url,
      auth,
      connected: true,
      disconnect: () => (socket.connected = false),
      on: (event: string, handler: () => void) => {
        if (event === "connect") queueMicrotask(handler);
      },
    };
    sockets.push(socket);
    return socket;
  },
}));

const NEW_MEETING = {
  roomId: "kite-moss-pale",
  isHost: true,
  joinMode: "meeting",
  user: { name: "Bo" },
  createsMeeting: true,
} as const;

const asked: Record<string, unknown>[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    return Response.json({ token: "token", sfuUrl: "https://sfu.example" });
  });
});
afterEach(() => vi.unstubAllGlobals());

it("tells the join route it is only getting ready, and closes the connection with the page", async () => {
  const getJoinInfo: AskForJoinInfo = (roomId, sessionId, options) =>
    requestJoinInfo({
      ...options,
      roomId,
      sessionId,
      isHost: Boolean(options?.isHost),
      joinMode: "meeting",
      isKnownMeeting: false,
      clientId: "conclave",
    });
  let early!: EarlyConnections;
  function Page() {
    early = useEarlyConnections(getJoinInfo, useRef("session"));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Page />));

  early.getReady(NEW_MEETING);
  await vi.waitFor(() => expect(sockets).toHaveLength(1));

  expect(asked).toMatchObject([
    { roomId: "kite-moss-pale", sessionId: "session", isHost: true, createsMeeting: true, prepare: true },
  ]);
  expect(sockets[0]).toMatchObject({
    url: "https://sfu.example",
    auth: { token: "token", early: true },
    connected: true,
  });

  expect(await early.find(NEW_MEETING)).not.toBeNull();
  await act(async () => root.unmount());
  expect(sockets[0].connected).toBe(false);
});

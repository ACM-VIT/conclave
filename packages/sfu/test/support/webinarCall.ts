import { expect, vi } from "vitest";
import { createWebinar } from "../../server/controlPlane/webinarCommands.js";
import type { CreateScheduledWebinarRequest } from "../../types.js";
import { forceDrainRooms } from "../../server/serverShutdown.js";
import { letIn, person, sit, startSfu, type Durable, type Person, type Seat, type Sfu } from "./recordedCall.js";

export const ROOM = "abc-mnop-xyz";
export const CODE = "tea-time";
export const NEEDS_CODE = { error: "Webinar invite code required." };
export const WRONG_CODE = { error: "Invalid webinar invite code." };
export const WATCHING = { status: "joined", webinarRole: "attendee" };

export const webinar = async (config: { publicAccess: boolean; inviteCode?: string }) => {
  const sfu = await startSfu();
  const host = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
  await host.join();
  await host.ask("webinar:updateConfig", { enabled: true, ...config });
  const { slug } = await host.ask("webinar:generateLink");
  return { sfu, host, slug };
};

export type Viewer = { who: Person; sessionId: string; claims?: Record<string, unknown>; from?: string };

export const account = (name: string, sessionId = `tab-${name}`): Viewer => ({
  who: person(name, `${name.toLowerCase()}@example.test`),
  sessionId,
});
export const guestNamed = (name: string): Viewer => ({ who: person(name), sessionId: `tab-${name}` });
export const guestWithPass = (name: string, guestRoom: string, guestProof = `pass-of-${name}`): Viewer => ({
  ...guestNamed(name),
  claims: { userId: `guest-gp_${name}-${guestRoom}`, guestProof, guestRoom },
});

export const watchAs = async (sfu: Sfu, slug: string, viewer: Viewer, webinarInviteCode?: string) => {
  const { who, sessionId, claims, from } = viewer;
  const seat = await sit(sfu, who, { roomId: slug, sessionId, claims, from, watches: true });
  const answer = await seat.tell("joinRoom", {
    roomId: slug,
    sessionId,
    ...(webinarInviteCode ? { webinarInviteCode } : {}),
  });
  return { seat, answer };
};

export const watch = (sfu: Sfu, slug: string, name: string, webinarInviteCode?: string) =>
  watchAs(sfu, slug, account(name), webinarInviteCode);

export const speak = async (sfu: Sfu, host: Seat, speaker: Viewer) => {
  const seat = await sit(sfu, speaker.who, { roomId: ROOM, sessionId: speaker.sessionId, claims: speaker.claims });
  await letIn(host, seat, (userId) => host.ask("admitUser", { userId }));
  const { userId } = (await seat.ask("sendChat", { content: "Hello" })).message;
  return { seat, userId };
};

export const moveToAudience = async (host: Seat, speaker: Awaited<ReturnType<typeof speak>>) => {
  await host.ask("webinar:demoteParticipant", { userId: speaker.userId });
  await speaker.seat.heard("webinar:demoted");
};

export const loseConnection = async (sfu: Sfu, seat: Seat, roomId = ROOM) => {
  const room = sfu.state.rooms.get(`conclave:${roomId}`)!;
  const pending = room.pendingDisconnects.size;
  seat.socket.io.engine.close();
  await vi.waitFor(() => expect(room.pendingDisconnects.size).toBe(pending + 1));
};

export const scheduled = async (
  stores: Durable,
  request: Pick<CreateScheduledWebinarRequest, "coHosts" | "inviteCode" | "linkSlug"> = {},
) => {
  const made = await stores.schedule.commit(
    createWebinar(
      { title: "Launch", scheduledStartAt: Date.now() - 60_000, linkSlug: "launch", ...request },
      { clientId: "conclave", createdBy: "ada.quill@example.test", defaultHostEmail: "ada.quill@example.test" },
    ),
  );
  if (!made.ok) throw new Error(made.message);
  return made.value.webinar;
};

export const hostOf = async (sfu: Sfu, roomId: string) => {
  const host = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId, sessionId: "tab-ada", opens: true });
  await host.join();
  return host;
};

export const drain = (sfu: Sfu) => forceDrainRooms(sfu.state, sfu.io, { message: "Moving", noticeMs: 0 });

export const holdable = () => {
  let gate: { opened: Promise<unknown>; reached: () => void; writes: number } | null = null;
  return {
    through: async <T>(write: () => Promise<T>): Promise<T> => {
      const held = gate;
      if (held && (held.writes -= 1) === 0) gate = null;
      held?.reached();
      await held?.opened;
      return write();
    },
    hold: (writes = Infinity) => {
      let open!: () => void;
      let fail!: (reason: Error) => void;
      let reached!: () => void;
      const waiting = new Promise<void>((resolve) => (reached = resolve));
      const opened = new Promise<void>((resolve, reject) => {
        open = () => ((gate = null), resolve());
        fail = (reason) => ((gate = null), reject(reason));
      });
      gate = { opened, reached, writes };
      return { waiting, open, fail };
    },
  };
};

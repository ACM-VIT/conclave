import { randomUUID } from "node:crypto";
import { runDetached } from "./runDetached.js";
import { Room } from "../config/classes/Room.js";
import { config } from "../config/config.js";
import getWorker, { type WorkerLoad } from "../utilities/getWorker.js";
import { getWorkerWebRtcServer } from "../utilities/createWorkers.js";
import type { Router, Worker } from "mediasoup/types";
import { Logger } from "../utilities/loggers.js";
import {
  RoomLeaseExpiredError,
  RoomOpeningError,
  RoomOwnershipError,
  type RoomOwnershipClaim,
} from "./roomRegistry.js";
import { roomBooking, roomInviteeDecision, updateRoomInvitation, type RoomBooking } from "./controlPlane/inviteeCommands.js";
import { meetingByRoomCode } from "./controlPlane/meetingCommands.js";
import { cleanupRoomBrowser } from "./socket/handlers/sharedBrowserHandlers.js";
import type { DeferredRoomWrites, SfuState } from "./state.js";
import type { RecalledRoom, StagedRecovery } from "./roomRecoveryLedger.js";
import { holdsRoomLease, type LeasedRoom } from "./roomLease.js";
import { clearWebinarLinkSlug, setWebinarInviteCodeHash } from "./webinar.js";
import {
  followMeetingsOpenedElsewhere,
  takeNextMeetingLobby,
  waitForNextMeeting,
} from "./nextMeetingLobby.js";
import { canonicalizeClientId } from "./clientIds.js";

export const getRoomChannelId = (clientId: string, roomId: string): string =>
  `${canonicalizeClientId(clientId)}:${roomId}`;

// Rooms this instance keeps serving although the shared registry could not
// confirm their lease. A registry outage must not end a call that is already
// running here; the lease is claimed again once the registry answers.
const unconfirmedRoomLeases = new WeakMap<SfuState, Set<string>>();

const getUnconfirmedRoomLeases = (state: SfuState): Set<string> => {
  let channelIds = unconfirmedRoomLeases.get(state);
  if (!channelIds) {
    channelIds = new Set();
    unconfirmedRoomLeases.set(state, channelIds);
  }
  return channelIds;
};

export const hasUnconfirmedRoomLeases = (state: SfuState): boolean => {
  if (getUnconfirmedRoomLeases(state).size > 0) return true;
  for (const held of state.deferredRoomWrites.values()) {
    if (held.releaseAfter) return true;
  }
  return false;
};

const keepRoomWithoutConfirmedLease = (state: SfuState, room: Room): void => {
  if (!isCurrentRoom(state, room)) return;
  const channelIds = getUnconfirmedRoomLeases(state);
  if (channelIds.has(room.channelId)) return;
  channelIds.add(room.channelId);
  Logger.warn(
    `Shared room registry is unavailable; keeping room ${room.id} (${room.clientId}) open and retrying its lease`,
  );
};

const noteRoomLeaseConfirmed = (state: SfuState, room: Room): void => {
  if (!isCurrentRoom(state, room)) return;
  if (getUnconfirmedRoomLeases(state).delete(room.channelId)) {
    Logger.success(
      `Shared room registry is back; room ${room.id} (${room.clientId}) is registered again`,
    );
  }
};

const getRoomWorkerLoads = (state: SfuState): Map<number, WorkerLoad> => {
  const loads = new Map<number, WorkerLoad>();
  for (const [pid, pendingRooms] of state.workerRoomReservations) {
    loads.set(pid, { consumers: 0, rooms: 0, pendingRooms });
  }

  for (const room of state.rooms.values()) {
    if (room.router.closed || room.workerPid === null) {
      continue;
    }

    const load = loads.get(room.workerPid) ?? { consumers: 0, rooms: 0, pendingRooms: 0 };
    load.rooms++;
    for (const client of room.clients.values()) {
      load.consumers += client.consumers.size;
    }
    loads.set(room.workerPid, load);
  }

  return loads;
};

/**
 * A meeting is over when a host ends it for everyone or its last person
 * leaves. Whoever opens its code next opens a new meeting: passes from this
 * one count for nothing there, and the people a host removed from this one
 * are invited again, as anyone a booking invites is.
 */
export const ROOM_LEASE_CONFIRM_MS = 5_000;
export const ROOM_WRITE_COMMIT_MS = 5_000;
export { ROOM_LEASE_UNCONFIRMED_ERROR } from "@conclave/meeting-core/host-commands";
export { holdsRoomLease };

const trackCommit = (state: SfuState, channelId: string, commit: Promise<boolean>): void => {
  const byChannel = state.roomCommitsInFlight;
  const commits = byChannel.get(channelId) ?? new Set<Promise<boolean>>();
  byChannel.set(channelId, commits);
  commits.add(commit);
  runDetached("Tracking a shared room write", () =>
    commit.finally(() => {
      commits.delete(commit);
      if (commits.size === 0 && byChannel.get(channelId) === commits) {
        byChannel.delete(channelId);
      }
    }),
  );
};

let activeWriteScope: Set<Promise<boolean>> | null = null;

/**
 * Runs a host action and collects the shared writes it makes, so its answer
 * can wait for them: `settled` says whether every one landed, within
 * `ROOM_WRITE_COMMIT_MS`.
 */
export const withSharedWriteScope = <T>(
  run: () => T,
): { result: T; writes: number; settled: Promise<boolean> } => {
  const outer = activeWriteScope;
  const scope = new Set<Promise<boolean>>();
  activeWriteScope = scope;
  let result: T;
  try {
    result = run();
  } finally {
    activeWriteScope = outer;
  }
  const settled =
    scope.size === 0
      ? Promise.resolve(true)
      : withDeadline(Promise.all(scope).then((landed) => landed.every(Boolean)), false);
  return { result, writes: scope.size, settled };
};

export const withDeadline = <T>(work: Promise<T>, fallback: T, delay = ROOM_WRITE_COMMIT_MS): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), delay);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
};

const isUnused = (state: SfuState, channelId: string): boolean =>
  !state.rooms.has(channelId) && !state.roomCreations.has(channelId);

const releaseLease = (state: SfuState, channelId: string): void => {
  runDetached(`Releasing the lease of ${channelId}`, () => state.roomRegistry.releaseRoom(channelId));
};

const pendingRoomCommits = (state: SfuState, channelId: string): Promise<boolean>[] =>
  [...(state.roomCommitsInFlight.get(channelId) ?? [])];

const releaseRoomLease = (state: SfuState, channelId: string): void => {
  const held = state.deferredRoomWrites.get(channelId);
  if (held) {
    held.releaseAfter = true;
    return;
  }
  const commits = pendingRoomCommits(state, channelId);
  if (commits.length === 0) {
    releaseLease(state, channelId);
    return;
  }
  runDetached(`Releasing the lease of ${channelId} once its writes land`, async () => {
    await withDeadline(Promise.allSettled(commits), []);
    if (isUnused(state, channelId)) releaseLease(state, channelId);
  });
};

const holdRoom = (state: SfuState, room: LeasedRoom): DeferredRoomWrites => {
  const held = state.deferredRoomWrites.get(room.channelId) ?? {
    room,
    writes: [],
    releaseAfter: false,
  };
  state.deferredRoomWrites.set(room.channelId, held);
  return held;
};

const writeHeld = (state: SfuState, channelId: string): void => {
  const held = state.deferredRoomWrites.get(channelId);
  if (!held) return;
  state.deferredRoomWrites.delete(channelId);
  for (const write of held.writes) {
    write.commit().then(write.settle, () => write.settle(false));
  }
  if (held.releaseAfter && isUnused(state, channelId)) releaseRoomLease(state, channelId);
};

const dropHeld = (state: SfuState, channelId: string, why: "lost" | "fenced"): void => {
  const held = state.deferredRoomWrites.get(channelId);
  if (!held) return;
  state.deferredRoomWrites.delete(channelId);
  if (held.writes.length > 0) {
    Logger.error(
      `Room ${held.room.id} dropped ${held.writes.map((write) => write.label).join(", ")}: ${
        why === "lost"
          ? "another SFU owns it now"
          : "its fences did not land once its lease was claimed again"
      }.`,
    );
  }
  for (const write of held.writes) write.settle(false);
  if (held.releaseAfter && why !== "lost" && isUnused(state, channelId)) {
    releaseRoomLease(state, channelId);
  }
};

const settleOwnership = (
  state: SfuState,
  channelId: string,
  ownership: RoomOwnershipClaim,
): Promise<void> | null => {
  if (!ownership.ok) {
    dropHeld(state, channelId, "lost");
    return null;
  }
  const room = state.rooms.get(channelId) ?? state.deferredRoomWrites.get(channelId)?.room;
  const fenced = room?.ownershipGeneration ?? null;
  if (!room || fenced === null || fenced === ownership.generation) {
    writeHeld(state, channelId);
    return null;
  }
  return reclaimRoom(state, room, ownership.generation);
};

const reclaims = new WeakMap<LeasedRoom, { generation: number; settled: Promise<void> }>();

const reclaimRoom = (state: SfuState, room: LeasedRoom, generation: number): Promise<void> => {
  const running = reclaims.get(room);
  if (running?.generation === generation) return running.settled;
  holdRoom(state, room);
  const settled = (running?.settled ?? Promise.resolve())
    .then(() => fenceAgain(state, room, generation))
    .finally(() => {
      if (reclaims.get(room)?.settled === settled) reclaims.delete(room);
    });
  reclaims.set(room, { generation, settled });
  return settled;
};

const fenceAgain = async (state: SfuState, room: LeasedRoom, generation: number): Promise<void> => {
  const held = room.ownershipGeneration ?? undefined;
  const isHeld = () => state.deferredRoomWrites.get(room.channelId)?.room === room;
  if (!isHeld()) return;
  if (held === generation) {
    writeHeld(state, room.channelId);
    return;
  }
  const [record, booking] = await withDeadline(
    Promise.all([
      state.roomRecovery.reclaim(room, generation),
      fenceRoomBooking(state, room.clientId, room.id, generation, held).catch((error: unknown) => {
        Logger.error(`Failed to fence the booking of ${room.channelId}`, error);
        return false;
      }),
    ]),
    [false, false],
  );
  if (!isHeld()) return;
  if (!record || !booking) {
    Logger.warn(
      `Handing room ${room.id} (${room.clientId}) off: its fences did not land once its lease was claimed again.`,
    );
    dropHeld(state, room.channelId, "fenced");
    if (room instanceof Room) handOffRoomState(state, room);
    return;
  }
  if (room instanceof Room) room.adoptGeneration(generation);
  else room.ownershipGeneration = generation;
  if (reclaims.get(room)?.generation !== generation) return;
  writeHeld(state, room.channelId);
  if (room instanceof Room && isCurrentRoom(state, room)) noteRoomRunning(state, room);
  Logger.warn(`Kept room ${room.id} (${room.clientId}) after its lease was claimed again.`);
};

const ROOM_HANDED_OFF_MESSAGE = "The meeting is moving to another server. Reconnecting you.";

const leaseConfirmations = new WeakMap<LeasedRoom, Promise<boolean>>();

const renewForConfirmation = (state: SfuState, room: LeasedRoom): Promise<boolean> => {
  const inFlight = leaseConfirmations.get(room);
  if (inFlight) return inFlight;
  const renewal = state.roomRegistry
    .renewRoom({ channelId: room.channelId, clientId: room.clientId, roomId: room.id })
    .then(
      (ownership) => {
        const current = state.rooms.get(room.channelId);
        if (current ? current !== room : state.deferredRoomWrites.get(room.channelId)?.room !== room) {
          return false;
        }
        const reclaiming = settleOwnership(state, room.channelId, ownership);
        if (ownership.ok) {
          return (reclaiming ?? Promise.resolve()).then(() => {
            if (current) noteRoomLeaseConfirmed(state, current);
            return holdsRoomLease(state, room);
          });
        }
        if (current) {
          Logger.warn(
            `Closing room ${room.id} (${room.clientId}) because ownership moved to ${ownership.owner.instanceId}`,
          );
          handOffRoomState(state, current);
        }
        return false;
      },
      (error: unknown) => {
        const current = state.rooms.get(room.channelId);
        if (error instanceof RoomLeaseExpiredError && current === room) {
          keepRoomWithoutConfirmedLease(state, current);
        }
        return false;
      },
    )
    .catch((error: unknown) => {
      Logger.error(`Confirming the lease of ${room.channelId} failed`, error);
      return false;
    })
    .finally(() => leaseConfirmations.delete(room));
  leaseConfirmations.set(room, renewal);
  return renewal;
};

/**
 * Whether this SFU may act on `room` now: it holds the room's lease, or a
 * renewal confirms within `ROOM_LEASE_CONFIRM_MS` that the lease never
 * lapsed. Writes the room put off meanwhile are written first.
 */
export const confirmRoomLease = (state: SfuState, room: LeasedRoom): Promise<boolean> => {
  if (holdsRoomLease(state, room)) return Promise.resolve(true);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ROOM_LEASE_CONFIRM_MS);
  });
  return Promise.race([renewForConfirmation(state, room), deadline]).finally(() =>
    clearTimeout(timer),
  );
};

const commitNow = (
  state: SfuState,
  room: LeasedRoom,
  label: string,
  commit: () => Promise<boolean>,
): Promise<boolean> =>
  commit()
    .catch((error: unknown) => {
      Logger.error(`Room ${room.id} failed to write ${label}`, error);
      return false;
    })
    .then((landed) => {
      if (!landed && state.rooms.get(room.channelId)?.ownershipGeneration === room.ownershipGeneration) {
        Logger.error(`Room ${room.id} was refused ${label}: a newer owner of the room wrote first.`);
      }
      return landed;
    });

/**
 * The one way a room writes what other servers read. `commit` saves a value
 * decided before this call, under the room's ownership generation, and says
 * whether the store took it: a store refuses a write from a generation older
 * than the newest it has seen. The write runs at once while the room holds
 * its lease, else waits, in order, until a renewal settles the lease.
 */
export const writeSharedRoomState = (
  state: SfuState,
  room: LeasedRoom,
  label: string,
  commit: (generation: number | undefined) => Promise<boolean>,
): Promise<boolean> => {
  const run = () =>
    commitNow(state, room, label, () => commit(room.ownershipGeneration ?? undefined));
  let landed: Promise<boolean>;
  if (holdsRoomLease(state, room)) {
    landed = run();
  } else {
    const held = holdRoom(state, room);
    landed = new Promise<boolean>((settle) => {
      held.writes.push({ label, commit: run, settle });
    });
    Logger.warn(`Room ${room.id} waits for its lease to write ${label}.`);
    runDetached("Confirming the room's lease", () => renewForConfirmation(state, room));
  }
  trackCommit(state, room.channelId, landed);
  activeWriteScope?.add(landed);
  return landed;
};

export const readRoomBooking = (state: SfuState, clientId: string, roomId: string): Promise<RoomBooking | null> =>
  withDeadline(state.controlPlane.read(roomBooking(clientId, roomId)).catch(() => null), null, 1_000);

const findBookingForWrite = (state: SfuState, room: Pick<LeasedRoom, "clientId" | "id">) =>
  state.controlPlane.read(meetingByRoomCode(room.clientId, room.id)).then(
    (meeting) => ({ ok: true, meeting }) as const,
    (error: unknown) => ({ ok: false, error }) as const,
  );

const fenceRoomBooking = async (
  state: SfuState,
  clientId: string,
  roomId: string,
  generation: number,
  held?: number,
): Promise<boolean> => {
  const meeting = await state.controlPlane.read(meetingByRoomCode(clientId, roomId));
  if (!meeting) return true;
  return (await state.controlPlane.commit(updateRoomInvitation(meeting, { kind: "fence", generation, held }))).ok;
};

export const noteMeetingOver = (
  state: SfuState,
  room: Pick<
    Room,
    "id" | "clientId" | "channelId" | "incarnationId" | "takesOverRecordOf" | "ownerEmail"
  > & { ownershipGeneration?: number | null },
): void => {
  const over = state.roomRecovery.overRecord(room);
  const at = over.overAt ?? Date.now();
  const booking = findBookingForWrite(state, room);
  const earlierCommits = pendingRoomCommits(state, room.channelId);
  void writeSharedRoomState(state, room, "the end of its meeting", (generation) =>
    Promise.all([
      state.roomRecovery.saveRecord(room, over, generation),
      Promise.all([booking, Promise.allSettled(earlierCommits)]).then(async ([found]) => {
        if (!found.ok) throw found.error;
        return !found.meeting ||
          (await state.controlPlane.commit(updateRoomInvitation(found.meeting, { kind: "end", at, generation }))).ok;
      }),
    ]).then((landed) => landed.every(Boolean)),
  );
};

export const noteRoomRunning = (state: SfuState, room: Room): void => {
  if (!room.recordsItsCall) return;
  const record = state.roomRecovery.runningRecord(room);
  void writeSharedRoomState(state, room, "its recovery record", (generation) =>
    state.roomRecovery.saveRecord(room, record, generation),
  );
};

const stagedSaves = new WeakMap<Room, Promise<boolean>>();

const saveStaged = async (
  state: SfuState,
  room: Room,
  staged: StagedRecovery,
  publish: () => void,
): Promise<boolean> => {
  for (;;) {
    if (!(await confirmRoomLease(state, room)) || !isCurrentRoom(state, room)) return false;
    if (!room.recordsItsCall) break;
    const record = state.roomRecovery.runningRecord(room, staged);
    const landed = await withDeadline(
      writeSharedRoomState(state, room, "its recovery record", (generation) =>
        state.roomRecovery.saveRecord(room, record, generation),
      ),
      false,
      ROOM_WRITE_COMMIT_MS,
    );
    if (!isCurrentRoom(state, room)) return false;
    if (!landed) {
      noteRoomRunning(state, room);
      return false;
    }
    if (state.roomRecovery.isNewestRecord(room, record)) break;
  }
  publish();
  return true;
};

export const saveBeforePublishing = (
  state: SfuState,
  room: Room,
  staged: StagedRecovery,
  publish: () => void,
): Promise<boolean> => {
  const save = (stagedSaves.get(room) ?? Promise.resolve(true)).then(() =>
    saveStaged(state, room, staged, publish),
  );
  stagedSaves.set(room, save.catch(() => false));
  return save;
};

// A change to who hosts, or to who has to be let in again, goes to the
// ledger at once. The SFU may not live to the next renewal sweep.
const recordRecoverableChanges = (state: SfuState, room: Room): void => {
  room.onRecoverableChange = () => noteRoomRunning(state, room);
  // A lost call whose time ran out is a meeting that is over, as one that
  // emptied or was ended is.
  room.onLostCallEnded = () => {
    const webinarConfig = state.webinarConfigs.get(room.channelId);
    if (webinarConfig && !webinarConfig.scheduledWebinarId) setWebinarInviteCodeHash(webinarConfig, null);
    noteMeetingOver(state, room);
  };
};

const bindScheduledInvitations = (state: SfuState, room: Room, booking: RoomBooking | null): void => {
  for (const email of booking?.removed ?? []) room.requireReadmission(email);
  const lastDecisionAt = new Map<string, Promise<number>>();
  room.onReadmissionChange = (email, removed) => {
    if (!email.includes("@")) return;
    const now = Date.now();
    const observed = withDeadline(
      state.controlPlane.read(roomInviteeDecision(room.clientId, room.id, email)).then(
        (decision) => ({ ok: true, decision }) as const,
        (error: unknown) => ({ ok: false, error }) as const,
      ),
      { ok: false, error: new Error("Invitee decision read timed out") },
      1_000,
    );
    // Allocate stamps in host action order, even when the reads or commits finish out of order.
    const prepared = Promise.all([lastDecisionAt.get(email) ?? 0, observed]).then(([previous, found]) => ({
      found,
      at: Math.max(now, previous + 1, found.ok ? (found.decision?.at ?? -1) + 1 : 0),
    }));
    lastDecisionAt.set(email, prepared.then(({ at }) => at));
    void writeSharedRoomState(state, room, "an invitee's readmission decision", async (generation) => {
      const { found, at } = await prepared;
      if (!found.ok) throw found.error;
      if (!found.decision) return true;
      return (await state.controlPlane.commit(updateRoomInvitation(found.decision.meeting, {
        kind: "decide", email, removed, at, generation,
      }))).ok;
    });
  };
};

const makeRouter = async (worker: Worker, channelId: string): Promise<Router> => {
  const making = worker.createRouter({ mediaCodecs: config.routerMediaCodecs });
  const router = await withDeadline<Router | null>(making, null);
  if (router) return router;
  runDetached(`Closing the late router of ${channelId}`, async () => (await making).close());
  throw new RoomOpeningError(channelId, "its router was not made in time");
};

export const reconcileRoomEnding = async (state: SfuState, channelId: string): Promise<void> => {
  if (state.rooms.has(channelId) || !state.roomEndings.forRoom(channelId)) return;
  const generation = await withDeadline(
    state.roomRecovery.recall(channelId).then((record) => record.ranGeneration),
    null,
  );
  state.roomEndings.supersedeRoom(channelId, generation);
};

export const getOrCreateRoom = async (
  state: SfuState,
  requestedClientId: string,
  roomId: string,
): Promise<Room> =>
  (await getOrCreateRoomWithOrigin(state, requestedClientId, roomId)).room;

/**
 * The live room registered for this channel, with its lease renewed, or null
 * when there is none (or it closed while the lease was being renewed). Never
 * creates a room, so callers that may create one apply their own creation
 * checks and know whether they created it.
 */
export const renewLocalRoom = async (
  state: SfuState,
  requestedClientId: string,
  roomId: string,
): Promise<Room | null> => {
  const clientId = canonicalizeClientId(requestedClientId);
  const channelId = getRoomChannelId(clientId, roomId);
  const room = state.rooms.get(channelId);
  if (!room) return null;
  if (room.router.closed) {
    Logger.warn(
      `Discarding stale room with closed router: ${roomId} (${clientId})`,
    );
    handOffRoomState(state, room);
    return null;
  }
  let ownership;
  try {
    ownership = await state.roomRegistry.renewRoom({
      channelId,
      clientId,
      roomId,
    });
  } catch (error) {
    if (!(error instanceof RoomLeaseExpiredError)) throw error;
    keepRoomWithoutConfirmedLease(state, room);
  }
  if (state.rooms.get(channelId) !== room) {
    const successor = state.rooms.get(channelId);
    return successor && !successor.router.closed ? successor : null;
  }
  const reclaiming = ownership
    ? settleOwnership(state, channelId, ownership)
    : reclaims.get(room)?.settled;
  if (ownership && !ownership.ok) {
    Logger.warn(
      `Closing local room ${roomId} (${clientId}) because ownership belongs to ${ownership.owner.instanceId}`,
    );
    handOffRoomState(state, room);
    throw new RoomOwnershipError(ownership.owner);
  }
  if (reclaiming) await reclaiming;
  if (ownership?.ok) noteRoomLeaseConfirmed(state, room);
  // The last client can leave during the renew await, which closes the room
  // and removes it from the map; never hand back a closed room. If another
  // joiner already created its successor, that is the live room.
  const current = state.rooms.get(channelId);
  if (current && !current.router.closed) return current;
  Logger.warn(
    `Room ${roomId} (${clientId}) closed while renewing its lease`,
  );
  return null;
};

/**
 * Like getOrCreateRoom, but also reports whether this call created the room,
 * and if it did, what the recovery record said when it did.
 * `created` is true only for the caller that started the creation; callers
 * that found the room already registered, or joined a creation already in
 * flight, get false.
 */
export const getOrCreateRoomWithOrigin = async (
  state: SfuState,
  requestedClientId: string,
  roomId: string,
  options: { createdBy?: string | null; beforeCreate?: () => void } = {},
): Promise<{ room: Room; created: boolean; recalled: RecalledRoom | null; booking: RoomBooking | null }> => {
  const clientId = canonicalizeClientId(requestedClientId);
  const channelId = getRoomChannelId(clientId, roomId);
  const existing = await renewLocalRoom(state, clientId, roomId);
  if (existing) {
    return { room: existing, created: false, recalled: null, booking: null };
  }

  options.beforeCreate?.();
  const pendingCreation = state.roomCreations.get(channelId);
  if (pendingCreation) {
    return { room: await pendingCreation, created: false, recalled: null, booking: null };
  }

  let recalled: RecalledRoom | null = null;
  let booking: RoomBooking | null = null;
  const creation = (async (): Promise<Room> => {
    const ownership = await state.roomRegistry.claimRoom({
      channelId,
      clientId,
      roomId,
    });
    const reclaiming = settleOwnership(state, channelId, ownership);
    if (!ownership.ok) {
      throw new RoomOwnershipError(ownership.owner);
    }
    if (reclaiming) await reclaiming;
    const generation = ownership.generation;
    const incarnationId = randomUUID();
    let worker: Worker | undefined;
    let router: Router | undefined;
    try {
      // Reopening on the same SFU can reuse the lease generation, so its
      // fence alone cannot distinguish writes from the preceding meeting.
      const preceding = pendingRoomCommits(state, channelId);
      if (preceding.length > 0 && !await withDeadline(
        Promise.allSettled(preceding).then(() => true), false,
      )) {
        throw new RoomOpeningError(channelId, "the previous room's writes did not finish in time");
      }

      const fenced = await withDeadline(
        Promise.all([
          state.roomRecovery.fence(
            { clientId, channelId, incarnationId, takesOverRecordOf: null },
            generation,
            options.createdBy ?? null,
          ),
          fenceRoomBooking(state, clientId, roomId, generation).catch((error: unknown) => {
            Logger.error(`Failed to fence the booking of ${channelId}`, error);
            return false;
          }),
        ]),
        [false, false],
      );
      if (!fenced.every(Boolean)) {
        throw new RoomOpeningError(channelId, "its fences did not land");
      }
      // Read only now that this SFU holds the code, and before the room is in
      // anyone's hands. A room that came and went while this join waited has
      // written its last by now, so the record this room takes over is the
      // newest one.
      const record = await withDeadline<RecalledRoom | null>(
        state.roomRecovery.recall(channelId),
        null,
      );
      if (!record) {
        throw new RoomOpeningError(channelId, "its recovery record was not read in time");
      }
      recalled = record;
      booking = await readRoomBooking(state, clientId, roomId);

      // Reserve the slot before createRouter yields to other room creations.
      worker = getWorker(state.workers, getRoomWorkerLoads(state));
      const reservations = state.workerRoomReservations;
      reservations.set(worker.pid, (reservations.get(worker.pid) ?? 0) + 1);
      router = await makeRouter(worker, channelId);
      const confirmed = await state.roomRegistry.renewRoom({ channelId, clientId, roomId });
      if (!confirmed.ok) {
        throw new RoomOwnershipError(confirmed.owner);
      }
      if (
        confirmed.generation !== generation ||
        !state.roomRegistry.holdsLease(channelId, generation)
      ) {
        throw new RoomOpeningError(channelId, "its lease was claimed again while it was being made");
      }
      if (worker.closed || router.closed) {
        throw new RoomOpeningError(channelId, "its media worker or router closed while it was being made");
      }
      const createdRoom = new Room({
        id: roomId,
        incarnationId,
        router,
        clientId,
        appDocuments: state.appDocuments,
        webRtcServer: getWorkerWebRtcServer(worker),
        workerPid: typeof worker.pid === "number" ? worker.pid : null,
      });
      createdRoom.ownershipGeneration = generation;
      createdRoom.recoveryPassesVoidUntil = record.passesVoidUntil;
      createdRoom.recoveryPassGenerations = record.lost?.passGenerations ?? null;
      createdRoom.earlierPassGenerations = [...(record.lost?.passGenerations ?? [])];
      createdRoom.takesOverRecordOf = record.lastWriter;
      createdRoom.awaitingOpener = { lost: record.lost };
      const waitingPassesByGuest = new Map<string, Set<string>>();
      for (const guest of takeNextMeetingLobby(state, channelId)) {
        createdRoom.addPendingClient(
          guest.userKey,
          guest.userId,
          guest.socket,
          guest.displayName,
          guest.guestProof,
        );
        if (guest.guestIdentity === undefined || guest.guestProof === undefined) continue;
        const passes = waitingPassesByGuest.get(guest.guestIdentity) ?? new Set<string>();
        passes.add(guest.guestProof);
        waitingPassesByGuest.set(guest.guestIdentity, passes);
      }
      for (const passes of waitingPassesByGuest.values()) {
        const [first, ...others] = passes;
        if (first !== undefined && others.length > 0) {
          createdRoom.linkGuestPasses(others.map((guestProof) => ({ guestProof })), first);
        }
      }
      bindScheduledInvitations(state, createdRoom, booking);
      recordRecoverableChanges(state, createdRoom);
      state.roomEndings.clearRoom(channelId);
      state.rooms.set(channelId, createdRoom);
      Logger.success(`Created room: ${roomId} (${clientId})`);
      return createdRoom;
    } catch (error) {
      if (error instanceof RoomOpeningError) Logger.warn(error.message);
      router?.close();
      await state.roomRegistry.releaseRoom(channelId);
      throw error;
    } finally {
      if (worker) {
        const reservations = state.workerRoomReservations;
        const remaining = (reservations.get(worker.pid) ?? 1) - 1;
        if (remaining > 0) reservations.set(worker.pid, remaining);
        else reservations.delete(worker.pid);
      }
    }
  })();

  state.roomCreations.set(channelId, creation);

  try {
    const room = await creation;
    return { room, created: true, recalled, booking };
  } finally {
    if (state.roomCreations.get(channelId) === creation) {
      state.roomCreations.delete(channelId);
    }
  }
};

/**
 * Whether `room` is still the room registered for its channel. A delayed
 * close armed for one room must not touch a newer room that was reopened on
 * the same channel (or a second close of the same room).
 */
export const isCurrentRoom = (
  state: SfuState,
  room: Pick<Room, "channelId">,
): boolean => state.rooms.get(room.channelId) === room;

// Closes exactly this room. Anything that saw a room and then awaited may
// find its channel reopened by a newer room, which this never touches.
const cleanupRoomState = (state: SfuState, room: Room): boolean => {
  if (!isCurrentRoom(state, room)) return false;
  const { channelId } = room;

  const webinarConfig = state.webinarConfigs.get(channelId);
  if (webinarConfig) {
    if (!webinarConfig.scheduledWebinarId) {
      clearWebinarLinkSlug({
        webinarConfig,
        webinarLinks: state.webinarLinks,
        roomChannelId: channelId,
      });
      state.webinarConfigs.delete(channelId);
    }
  }

  const endedWaiters = room.hasEnded
    ? Array.from(room.pendingClients.values(), ({ socket }) => socket)
    : [];
  room.close();
  state.transcriptRelays.stopRoom(room.channelId);
  state.rooms.delete(channelId);
  getUnconfirmedRoomLeases(state).delete(channelId);
  releaseRoomLease(state, channelId);
  for (const socket of endedWaiters) socket.disconnect(true);
  runDetached("Closing the room's shared browser", () => cleanupRoomBrowser(channelId));
  return true;
};

const handOffRoomState = (state: SfuState, room: Room): boolean => {
  if (!isCurrentRoom(state, room)) return false;
  room.beginHandOff();
  if (room.hasEnded) return cleanupRoomState(state, room);
  const seated = new Set(
    [...state.rooms.values()].flatMap((live) => [...live.clients.values()].map((client) => client.socket)),
  );
  const waiting = [...room.pendingClients.values()]
    .map((pending) => pending.socket)
    .filter((socket) => !seated.has(socket));
  if (!cleanupRoomState(state, room)) return false;
  for (const socket of waiting) {
    socket.emit("serverRestarting", {
      roomId: room.id,
      message: ROOM_HANDED_OFF_MESSAGE,
      reconnecting: true,
    });
    socket.disconnect(true);
  }
  return true;
};

export const forceCloseRoom = (state: SfuState, room: Room): boolean => {
  if (!handOffRoomState(state, room)) return false;
  Logger.info(`Force closed room: ${room.id} (${room.clientId})`);
  return true;
};

export const cleanupStaleRoom = (state: SfuState, room: Room): boolean => {
  if (!room.router.closed || !handOffRoomState(state, room)) return false;
  Logger.warn(
    `Discarded stale room with closed router: ${room.id} (${room.clientId})`,
  );
  return true;
};

export const cleanupRoom = (state: SfuState, room: Room): boolean => {
  if (!isCurrentRoom(state, room) || !room.isEmpty()) {
    return false;
  }

  const waiting = [...room.pendingClients.values()].map((request) => ({
    ...request,
    guestProof: room.guestProofOf(request.userKey),
    guestIdentity: room.guestIdentityOf(request.userKey),
  }));
  const retryAt =
    room.restorerState(Date.now()) === "awaited" ? room.restorerDeadline : null;
  if (room.endsWhenEmpty) {
    noteMeetingOver(state, room);
  }
  if (!cleanupRoomState(state, room)) return false;
  if (!room.hasEnded) {
    waitForNextMeeting(state, room, waiting, retryAt);
  }

  Logger.info(`Closed empty room: ${room.id} (${room.clientId})`);
  return true;
};

export const renewRoomOwnerships = async (state: SfuState): Promise<void> => {
  for (const held of state.deferredRoomWrites.values()) {
    if (held.releaseAfter) {
      runDetached("Confirming a closed room's lease", () => renewForConfirmation(state, held.room));
    }
  }
  const rooms = Array.from(state.rooms.values());
  for (const room of rooms) {
    // An earlier room's renewal can take a while. A room that closed in the
    // meantime is no longer this loop's business, even if its channel was
    // reopened by a newer room.
    if (!isCurrentRoom(state, room)) continue;
    if (room.router.closed) {
      Logger.warn(
        `Cleaning up room ${room.id} (${room.clientId}) with closed router during ownership renewal`,
      );
      handOffRoomState(state, room);
      continue;
    }

    let ownership;
    try {
      ownership = await state.roomRegistry.renewRoom({
        channelId: room.channelId,
        clientId: room.clientId,
        roomId: room.id,
      });
    } catch (error) {
      if (error instanceof RoomLeaseExpiredError) {
        keepRoomWithoutConfirmedLease(state, room);
        continue;
      }
      throw error;
    }
    if (!isCurrentRoom(state, room) && state.deferredRoomWrites.get(room.channelId)?.room !== room) continue;
    const reclaiming = settleOwnership(state, room.channelId, ownership);
    if (ownership.ok) {
      if (reclaiming) {
        runDetached(`Keeping room ${room.id} once its lease was claimed again`, async () => {
          await reclaiming;
          noteRoomLeaseConfirmed(state, room);
        });
      } else {
        noteRoomLeaseConfirmed(state, room);
      }
      continue;
    }
    // The room can close during the renewal. Whatever holds its channel
    // now is renewed on its own turn.
    if (!isCurrentRoom(state, room)) continue;

    Logger.warn(
      `Closing room ${room.id} (${room.clientId}) because ownership moved to ${ownership.owner.instanceId}`,
    );
    handOffRoomState(state, room);
  }
  await followMeetingsOpenedElsewhere(state);
};

export const releaseAllRoomOwnerships = async (
  state: SfuState,
): Promise<void> => {
  const releases = Array.from(state.rooms.values()).map((room) =>
    state.roomRegistry.releaseRoom(room.channelId),
  );
  await Promise.allSettled(releases);
};

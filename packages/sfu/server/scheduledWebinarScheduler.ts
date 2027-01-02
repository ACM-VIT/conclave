import type { Server as SocketIOServer } from "socket.io";
import { Logger } from "../utilities/loggers.js";
import { notifyAuthorityPolicy } from "./apps/authority/index.js";
import { canonicalizeClientId } from "./clientIds.js";
import { getRoomChannelId } from "./rooms.js";
import type { ScheduledWebinar } from "../types.js";
import { isConcludedWebinar, isWithinEarlyEntryWindow } from "./scheduledWebinars.js";
import {
  advanceWebinars,
  openWebinars,
  saveLiveWebinarSettings,
  webinarsByIds,
  type LiveWebinarSettings,
  type WebinarSchedule,
} from "./controlPlane/webinarCommands.js";
import type { CommitResult } from "./controlPlane/model.js";
import type { Query } from "./controlPlane/tx.js";
import type { SfuState } from "./state.js";
import { emitWebinarAttendeeCountChanged, emitWebinarConfigChanged } from "./webinarNotifications.js";
import { settleWebinarAudience } from "./webinarAudience.js";
import { settleWebinarMode } from "./webinarMode.js";
import {
  clearWebinarLinkSlug,
  getOrCreateWebinarRoomConfig,
  normalizeHostEmail,
  resolveWebinarLinkTarget,
  setCustomWebinarLinkSlug,
  setWebinarInviteCodeHash,
  UNREADABLE_INVITE_CODE_HASH,
  type WebinarRoomConfig,
} from "./webinar.js";

const DEFAULT_TICK_MS = 10_000;

/** Room controls a schedule seeds and the host can then change live. */
type ScheduledRoomControls = {
  status: ScheduledWebinar["status"];
  isTurnedOff: boolean;
  publicAccess: boolean;
  maxAttendees: number;
  waitingRoomEnabled: boolean;
  qaEnabled: boolean;
  inviteCodeHash: string | null;
  linkSlug: string;
};

/**
 * The schedule values last copied into each room config. The schedule is
 * re-applied on every panelist join, on the scheduler tick and on schedule
 * edits; only values the schedule itself changed since then are copied
 * again, so a host's live lock, Q&A toggle or attendee cap is not reverted
 * by the next join. A delayed result cannot replace a newer revision.
 */
const appliedSchedule = new WeakMap<WebinarRoomConfig, {
  rev: number;
  controls: ScheduledRoomControls | null;
}>();

const isTerminalWebinarStatus = (status: ScheduledWebinar["status"]): boolean =>
  status === "ended" || status === "cancelled";

const isOnInSchedule = ({ status, isTurnedOff }: ScheduledRoomControls): boolean =>
  !isTerminalWebinarStatus(status) && !isTurnedOff;

const applyScheduledRoomControls = (
  webinarConfig: WebinarRoomConfig,
  webinar: ScheduledWebinar,
): { previous: ScheduledRoomControls | undefined; next: ScheduledRoomControls } => {
  const next: ScheduledRoomControls = {
    status: webinar.status,
    isTurnedOff: webinar.isTurnedOff === true,
    publicAccess: webinar.publicAccess,
    maxAttendees: webinar.maxAttendees,
    waitingRoomEnabled: webinar.waitingRoomEnabled,
    qaEnabled: webinar.qaEnabled,
    inviteCodeHash: webinar.requiresInviteCode
      ? webinar.inviteCodeHash || UNREADABLE_INVITE_CODE_HASH
      : null,
    linkSlug: webinar.linkSlug,
  };
  const previous =
    webinarConfig.scheduledWebinarId === webinar.id
      ? appliedSchedule.get(webinarConfig)?.controls ?? undefined
      : undefined;

  const wasOpen = previous ? !isTerminalWebinarStatus(previous.status) : false;
  const isOpen = !isTerminalWebinarStatus(next.status);
  if (isOpen && !wasOpen) {
    webinarConfig.locked = false;
  } else if (!isOpen && previous?.status !== next.status) {
    webinarConfig.locked = true;
  }
  if (!previous || isOnInSchedule(previous) !== isOnInSchedule(next)) {
    settleWebinarMode(webinarConfig, isOnInSchedule(next));
  }
  if (!previous || previous.publicAccess !== next.publicAccess) {
    webinarConfig.publicAccess = next.publicAccess;
  }
  if (!previous || previous.maxAttendees !== next.maxAttendees) {
    webinarConfig.maxAttendees = next.maxAttendees;
  }
  if (!previous || previous.waitingRoomEnabled !== next.waitingRoomEnabled) {
    webinarConfig.waitingRoomEnabled = next.waitingRoomEnabled;
  }
  if (!previous || previous.qaEnabled !== next.qaEnabled) {
    webinarConfig.qaEnabled = next.qaEnabled;
  }
  if (!previous || previous.inviteCodeHash !== next.inviteCodeHash) {
    setWebinarInviteCodeHash(webinarConfig, next.inviteCodeHash);
  }
  return { previous, next };
};

const applyScheduledWebinarToConfig = (
  state: SfuState,
  channelId: string,
  webinarConfig: WebinarRoomConfig,
  webinar: ScheduledWebinar,
  rev: number,
): void => {
  const { previous, next } = applyScheduledRoomControls(webinarConfig, webinar);
  webinarConfig.scheduledWebinarId = webinar.id;

  const scheduleSlugChanged = !previous || previous.linkSlug !== webinar.linkSlug;
  if (scheduleSlugChanged && webinarConfig.linkSlug !== webinar.linkSlug) {
    try {
      setCustomWebinarLinkSlug({
        webinarConfig,
        webinarLinks: state.webinarLinks,
        room: {
          channelId,
          id: webinar.roomId,
          clientId: webinar.clientId,
        },
        slug: webinar.linkSlug,
      });
    } catch (error) {
      next.linkSlug = previous?.linkSlug ?? "";
      Logger.warn(
        `Failed to bind webinar link slug ${webinar.linkSlug}: ${(error as Error).message}`,
      );
    }
  }

  const nextForcedHosts = new Set<string>();
  if (webinar.hostEmail) {
    nextForcedHosts.add(normalizeHostEmail(webinar.hostEmail));
  }
  for (const cohost of webinar.coHosts) {
    nextForcedHosts.add(normalizeHostEmail(cohost.email));
  }
  webinarConfig.forcedHostEmails = nextForcedHosts;
  appliedSchedule.set(webinarConfig, { rev, controls: next });
};

const releaseRemovedSchedule = (
  state: SfuState,
  channelId: string,
  webinarConfig: WebinarRoomConfig,
): void => {
  clearWebinarLinkSlug({
    webinarConfig,
    webinarLinks: state.webinarLinks,
    roomChannelId: channelId,
  });
  settleWebinarMode(webinarConfig, false);
  webinarConfig.forcedHostEmails = new Set();
  webinarConfig.scheduledWebinarId = null;
};

export type WebinarConfigNotify = (channelId: string) => void;

const deferredRoomNotices = new WeakSet<WebinarRoomConfig>();

export const deferWebinarRoomNotice = (state: SfuState, channelId: string): void => {
  const config = state.webinarConfigs.get(channelId);
  if (config) deferredRoomNotices.add(config);
};

export const takeDeferredWebinarRoomNotice = (state: SfuState, channelId: string): boolean => {
  const config = state.webinarConfigs.get(channelId);
  return config !== undefined && deferredRoomNotices.delete(config);
};

export const notifyRoomConfig =
  (state: SfuState, getIo: () => SocketIOServer | null, changedBy = "server"): WebinarConfigNotify =>
  (channelId) => {
    const io = getIo();
    const room = state.rooms.get(channelId);
    if (!io || !room) return;
    settleWebinarAudience(io, state, room, changedBy);
    if (state.rooms.get(channelId) !== room) return;
    emitWebinarConfigChanged(io, state, room);
    emitWebinarAttendeeCountChanged(io, state, room);
  };

const settingsOf = (config: WebinarRoomConfig | undefined): string =>
  config ? JSON.stringify({ ...config, forcedHostEmails: [...config.forcedHostEmails].sort() }) : "";

export const changeWebinarRoom = (
  state: SfuState,
  channelId: string,
  change: () => void,
  notify: WebinarConfigNotify,
): void => {
  const before = settingsOf(state.webinarConfigs.get(channelId));
  change();
  const changed = settingsOf(state.webinarConfigs.get(channelId)) !== before;
  if (changed) notifyAuthorityPolicy(state, channelId);
  const deferred = takeDeferredWebinarRoomNotice(state, channelId);
  if (changed || deferred) notify(channelId);
};

const channelOf = (webinar: Pick<ScheduledWebinar, "clientId" | "roomId">): string =>
  getRoomChannelId(webinar.clientId, webinar.roomId);

type SavedWebinar = { id: string; rev: number; value: ScheduledWebinar | null };

const applySavedWebinar = (state: SfuState, channelId: string, { id, rev, value }: SavedWebinar): void => {
  const current = state.webinarConfigs.get(channelId);
  if (value ? channelOf(value) !== channelId : current?.scheduledWebinarId !== id) return;
  if (current && rev < (appliedSchedule.get(current)?.rev ?? -1)) return;
  const config = current ?? getOrCreateWebinarRoomConfig(state.webinarConfigs, channelId);
  if (value) {
    applyScheduledWebinarToConfig(state, channelId, config, value, rev);
  } else {
    releaseRemovedSchedule(state, channelId, config);
    appliedSchedule.set(config, { rev, controls: null });
  }
};

const settleWebinarRoom = (
  state: SfuState,
  channelId: string,
  saved: SavedWebinar,
  notify: WebinarConfigNotify,
): void => changeWebinarRoom(state, channelId, () => applySavedWebinar(state, channelId, saved), notify);

export const invalidateWebinarPublicationReads = (state: SfuState): void => {
  state.webinarPublicationEpoch += 1;
};

const readForPublication = async <T, R>(
  state: SfuState,
  query: Query<T>,
  publish: (result: T) => R,
): Promise<R> => {
  while (true) {
    const publicationEpoch = state.webinarPublicationEpoch;
    const result = await state.controlPlane.read(query);
    // A concluded or deleted webinar may have no room config to retain its revision.
    if (publicationEpoch === state.webinarPublicationEpoch) return publish(result);
  }
};

export const isWebinarRunningHere = (state: SfuState, webinar: ScheduledWebinar): boolean =>
  state.webinarConfigs.get(channelOf(webinar))?.scheduledWebinarId === webinar.id;

export const attendeeRoomIdOf = (
  state: Pick<SfuState, "webinarLinks">,
  webinar: ScheduledWebinar | null,
  slug: string,
  clientId: string,
): string | null =>
  webinar && canonicalizeClientId(webinar.clientId) === canonicalizeClientId(clientId)
    ? webinar.roomId
    : resolveWebinarLinkTarget(state.webinarLinks, slug, clientId)?.roomId ?? null;

export const readWebinarScheduleForJoin = <T>(
  state: SfuState,
  query: Query<WebinarSchedule | null>,
  notify: WebinarConfigNotify,
  use: (schedule: WebinarSchedule | null) => { result: T; publish: boolean },
): Promise<T> =>
  readForPublication(state, query, (schedule) => {
    const { result, publish } = use(schedule);
    if (schedule && publish) {
      settleWebinarRoom(state, channelOf(schedule.value), { id: schedule.value.id, ...schedule }, notify);
    }
    return result;
  });

const reconcileWebinarRooms = (
  state: SfuState,
  roomsByWebinar: ReadonlyMap<string, string>,
  notify: WebinarConfigNotify,
): Promise<void> =>
  readForPublication(state, webinarsByIds([...roomsByWebinar.keys()]), (records) => {
    for (const [id, channelId] of roomsByWebinar) {
      const record = records.get(id);
      if (!record) continue;
      if (record.value === null) invalidateWebinarPublicationReads(state);
      settleWebinarRoom(state, channelId, { id, ...record }, notify);
    }
  });

export const refreshWebinarRoomConfig = (
  state: SfuState,
  webinar: Pick<ScheduledWebinar, "id" | "clientId" | "roomId">,
  notify: WebinarConfigNotify,
): Promise<void> => reconcileWebinarRooms(state, new Map([[webinar.id, channelOf(webinar)]]), notify);

export const saveLiveWebinarChange = async (
  state: SfuState,
  webinarId: string,
  settings: LiveWebinarSettings,
  alongside: () => void,
  notify: WebinarConfigNotify,
): Promise<CommitResult<ScheduledWebinar>> => {
  const saved = await state.controlPlane.commit(saveLiveWebinarSettings(webinarId, settings));
  if (!saved.ok) return saved;
  const { rev, value } = saved;
  const channelId = channelOf(value);
  changeWebinarRoom(state, channelId, () => {
    applySavedWebinar(state, channelId, { id: webinarId, rev, value });
    const config = state.webinarConfigs.get(channelId);
    const controls = config && appliedSchedule.get(config)?.controls;
    if (config && settings.isOn !== undefined) {
      settleWebinarMode(config, Boolean(controls && isOnInSchedule(controls)));
    }
    alongside();
  }, notify);
  return saved;
};

export const publishDeletedWebinar = (
  state: SfuState,
  webinar: Pick<ScheduledWebinar, "id" | "clientId" | "roomId">,
  rev: number,
  notify: WebinarConfigNotify,
): void => {
  invalidateWebinarPublicationReads(state);
  settleWebinarRoom(state, channelOf(webinar), { id: webinar.id, rev, value: null }, notify);
};

export const advanceScheduledWebinars = async (
  state: SfuState,
  now: number,
  notify: WebinarConfigNotify,
): Promise<ScheduledWebinar[]> => {
  const advanced = await state.controlPlane.commit(advanceWebinars);
  const changed = advanced.ok ? advanced.value : [];
  if (changed.some(isConcludedWebinar)) invalidateWebinarPublicationReads(state);
  const roomsByWebinar = new Map<string, string>();
  for (const webinar of changed) {
    const channelId = channelOf(webinar);
    if (webinar.status === "live" || state.webinarConfigs.has(channelId)) {
      roomsByWebinar.set(webinar.id, channelId);
    }
  }
  for (const { value: webinar } of await state.controlPlane.read(openWebinars)) {
    if (webinar.status === "live" || (webinar.status === "scheduled" && isWithinEarlyEntryWindow(webinar, now))) {
      roomsByWebinar.set(webinar.id, channelOf(webinar));
    }
  }
  for (const [channelId, { scheduledWebinarId: id }] of state.webinarConfigs) {
    if (id && !roomsByWebinar.has(id)) roomsByWebinar.set(id, channelId);
  }
  if (roomsByWebinar.size > 0) {
    await reconcileWebinarRooms(state, roomsByWebinar, notify);
  }
  return changed;
};

export const startScheduledWebinarTimer = (
  state: SfuState,
  notify: WebinarConfigNotify,
  intervalMs = DEFAULT_TICK_MS,
): void => {
  if (state.scheduledWebinarTimer) return;
  state.scheduledWebinarTimer = setInterval(() => {
    advanceScheduledWebinars(state, Date.now(), notify).catch((error) => {
      Logger.error("scheduled webinar tick failed", error);
    });
  }, intervalMs);
  if (state.scheduledWebinarTimer.unref) {
    state.scheduledWebinarTimer.unref();
  }
};

export const stopScheduledWebinarTimer = (state: SfuState): void => {
  if (!state.scheduledWebinarTimer) return;
  clearInterval(state.scheduledWebinarTimer);
  state.scheduledWebinarTimer = null;
};

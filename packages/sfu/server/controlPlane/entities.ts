import { normalizeStoredMeeting } from "../scheduledMeetings.js";
import { normalizeStoredWebinar } from "../scheduledWebinars.js";
import {
  encodeStoredCalendar,
  normalizeStoredCalendar,
  normalizeStoredEventType,
  normalizeStoredHours,
  normalizeStoredProfile,
} from "../scheduling.js";
import { decodeInviteeState } from "./inviteeState.js";
import { asRecord } from "../../utilities/untrusted.js";
import {
  DATA_KINDS,
  LEGACY_DOMAINS,
  LEGACY_IMPORT_ID,
  isActiveMeeting,
  isOpenWebinar,
  tags,
  uniqueKeys,
  type DataKind,
  type EntityMap,
  type Kind,
  type LegacyCopy,
  type LegacyDomain,
  type Deleted,
  type LegacyImportState,
  type Removal,
  type UniqueIndex,
  type CalendarTask,
  type CalendarEventToDelete,
  type CalendarToEnd,
  type DeletionTask,
} from "./model.js";

export type EntitySpec<K extends Kind> = {
  id: (value: EntityMap[K]) => string;
  identity?: (value: EntityMap[K]) => string;
  unique: (value: EntityMap[K]) => Array<[UniqueIndex, string]>;
  tags: (value: EntityMap[K]) => string[];
  encode: (value: EntityMap[K]) => unknown;
  decode: (raw: unknown) => EntityMap[K] | null;
};

type Registry = { [K in Kind]: EntitySpec<K> };

const same = <T>(value: T): T => value;

const decodeLegacyCopy = (raw: unknown): LegacyCopy | null => {
  const record = asRecord(raw);
  const { key, kind, id, hash, stamp } = record;
  if (typeof key !== "string" || typeof id !== "string" || typeof hash !== "string") return null;
  if (!DATA_KINDS.includes(kind as DataKind) || typeof stamp !== "number") return null;
  const source = typeof record.source === "string" ? record.source : "";
  return { key, source, kind: kind as DataKind, id, hash, stamp };
};

const decodeDeleted = (raw: unknown): Deleted | null => {
  const { identity, hash } = asRecord(raw);
  return typeof identity === "string" && typeof hash === "string" ? { identity, hash } : null;
};

const decodeRemoval = (raw: unknown): Removal | null => {
  const record = asRecord(raw);
  const { key, kind, id } = record;
  if (typeof key !== "string" || typeof id !== "string" || !DATA_KINDS.includes(kind as DataKind)) return null;
  const deleted = (Array.isArray(record.deleted) ? record.deleted : [])
    .map(decodeDeleted)
    .filter((entry): entry is Deleted => entry !== null);
  return { key, kind: kind as DataKind, id, deleted };
};

const decodeLegacyImport = (raw: unknown): LegacyImportState | null => {
  const record = asRecord(raw);
  if (record.id !== LEGACY_IMPORT_ID || typeof record.ticket !== "number") return null;
  const sources: Partial<Record<LegacyDomain, string>> = {};
  for (const [domain, source] of Object.entries(asRecord(record.sources))) {
    if (LEGACY_DOMAINS.includes(domain as LegacyDomain) && typeof source === "string") {
      sources[domain as LegacyDomain] = source;
    }
  }
  const completed = typeof record.completed === "number" ? record.completed : 0;
  const applied: Record<string, string> = {};
  for (const [key, order] of Object.entries(asRecord(record.applied))) {
    if (typeof order === "string") applied[key] = order;
  }
  return { id: LEGACY_IMPORT_ID, ticket: record.ticket, completed, sources, applied };
};

const CALENDAR_TASK_ACTIONS = ["create", "delete"] as const;
const CALENDAR_TASK_STATES = ["open", "failed", "linked"] as const;

const decodeCalendarTask = (raw: unknown): CalendarTask | null => {
  const record = asRecord(raw);
  const strings = ["id", "meetingId", "profileId", "grantId", "eventId", "appOrigin", "timeZone"] as const;
  const numbers = ["startAt", "endAt", "attempts", "nextAttemptAt", "createdAt", "updatedAt"] as const;
  if (strings.some((field) => typeof record[field] !== "string")) return null;
  if (numbers.some((field) => typeof record[field] !== "number" || !Number.isFinite(record[field]))) return null;
  if (!CALENDAR_TASK_ACTIONS.includes(record.action as CalendarTask["action"])) return null;
  if (!CALENDAR_TASK_STATES.includes(record.state as CalendarTask["state"])) return null;
  if (record.lastError !== null && typeof record.lastError !== "string") return null;
  if (record.awaitingCreate !== undefined && typeof record.awaitingCreate !== "boolean") return null;
  return record as unknown as CalendarTask;
};

const decodeEventToDelete = (raw: unknown): CalendarEventToDelete | null => {
  const { id, awaitingCreate } = asRecord(raw);
  return typeof id === "string" && typeof awaitingCreate === "boolean" ? { id, awaitingCreate } : null;
};

const decodeCalendarToEnd = (raw: unknown): CalendarToEnd | null => {
  const record = asRecord(raw);
  const connection = normalizeStoredCalendar(record.connection);
  if (!connection || !Array.isArray(record.events)) return null;
  const events = record.events.map(decodeEventToDelete).filter((event) => event !== null);
  return events.length === record.events.length ? { connection, events } : null;
};

const decodeDeletionTask = (raw: unknown): DeletionTask | null => {
  const { id, action, lease, attempts, nextAttemptAt } = asRecord(raw);
  if (typeof id !== "string" || typeof attempts !== "number" || typeof nextAttemptAt !== "number") return null;
  if (lease !== null && typeof lease !== "string") return null;
  const task = { id, lease, attempts, nextAttemptAt };
  const { kind, email, meetingId, recipient, startAt, timeZone, calendars, tenants } = asRecord(action);
  if (kind === "ownership" && typeof email === "string" && Array.isArray(tenants) &&
      tenants.every((tenant) => typeof tenant === "string")) {
    return { ...task, action: { kind, email, tenants } };
  }
  if (kind === "cancellation" && typeof meetingId === "string" && typeof recipient === "string" &&
      typeof startAt === "number" && typeof timeZone === "string") {
    return { ...task, action: { kind, meetingId, recipient, startAt, timeZone } };
  }
  if (kind === "calendars" && Array.isArray(calendars)) {
    const decoded = calendars.map(decodeCalendarToEnd).filter((calendar) => calendar !== null);
    if (decoded.length === calendars.length) return { ...task, action: { kind, calendars: decoded } };
  }
  return null;
};

export const entities: Registry = {
  deletionTask: {
    id: (task) => task.id,
    unique: () => [],
    tags: () => [],
    encode: (task) => task.action.kind === "calendars"
      ? { ...task, action: { ...task.action, calendars: task.action.calendars.map(({ connection, events }) =>
        ({ connection: encodeStoredCalendar(connection), events })) } }
      : task,
    decode: decodeDeletionTask,
  },
  profile: {
    id: (profile) => profile.id,
    unique: (profile) => [
      ["profileUser", uniqueKeys.profileUser(profile.clientId, profile.userId)],
      ["profileUsername", uniqueKeys.profileUsername(profile.clientId, profile.username)],
    ],
    tags: () => [],
    encode: same,
    decode: normalizeStoredProfile,
  },
  hours: {
    id: (hours) => hours.profileId,
    unique: () => [],
    tags: () => [],
    encode: same,
    decode: (raw) => normalizeStoredHours(raw),
  },
  eventType: {
    id: (eventType) => eventType.id,
    unique: (eventType) => [
      ["eventSlug", uniqueKeys.eventSlug(eventType.profileId, eventType.slug)],
    ],
    tags: (eventType) => [tags.profileEventTypes(eventType.profileId)],
    encode: same,
    decode: normalizeStoredEventType,
  },
  calendar: {
    id: (calendar) => calendar.profileId,
    identity: (calendar) => calendar.id,
    unique: () => [],
    tags: () => [],
    encode: encodeStoredCalendar,
    decode: normalizeStoredCalendar,
  },
  meeting: {
    id: (meeting) => meeting.id,
    unique: (meeting) =>
      isActiveMeeting(meeting)
        ? [["meetingCode", uniqueKeys.meetingCode(meeting.clientId, meeting.roomCode)]]
        : [],
    tags: (meeting) => [
      tags.meetingCode(meeting.clientId, meeting.roomCode),
      ...(isActiveMeeting(meeting) ? [tags.activeMeetings] : []),
    ],
    encode: same,
    decode: normalizeStoredMeeting,
  },
  webinar: {
    id: (webinar) => webinar.id,
    unique: (webinar) => [
      ["webinarSlug", uniqueKeys.webinarSlug(webinar.linkSlug)],
      ["webinarRoom", uniqueKeys.webinarRoom(webinar.clientId, webinar.roomId)],
      ...(webinar.coHostInviteTokenHash
        ? [["cohostToken", uniqueKeys.cohostToken(webinar.coHostInviteTokenHash)] as [
            UniqueIndex,
            string,
          ]]
        : []),
    ],
    tags: (webinar) => (isOpenWebinar(webinar) ? [tags.openWebinars] : []),
    encode: same,
    decode: normalizeStoredWebinar,
  },
  legacyCopy: {
    id: (copy) => copy.key,
    unique: () => [],
    tags: () => [],
    encode: same,
    decode: decodeLegacyCopy,
  },
  legacyImport: {
    id: (state) => state.id,
    unique: () => [],
    tags: () => [],
    encode: same,
    decode: decodeLegacyImport,
  },
  removal: {
    id: (removal) => removal.key,
    unique: () => [],
    tags: () => [],
    encode: same,
    decode: decodeRemoval,
  },
  inviteeState: {
    id: (state) => state.meetingId,
    unique: () => [],
    tags: () => [],
    encode: same,
    decode: decodeInviteeState,
  },
  calendarTask: {
    id: (task) => task.id,
    unique: () => [],
    tags: (task) => [
      tags.meetingCalendarTasks(task.meetingId),
      ...(task.state === "linked" ? [] : [task.state === "open" ? tags.openCalendarTasks : tags.failedCalendarTasks]),
    ],
    encode: same,
    decode: decodeCalendarTask,
  },
};

export const identityOf = <K extends Kind>(kind: K, value: EntityMap[K]): string => {
  const spec = specOf(kind);
  return (spec.identity ?? spec.id)(value);
};

export const specOf = <K extends Kind>(kind: K): EntitySpec<K> => entities[kind];

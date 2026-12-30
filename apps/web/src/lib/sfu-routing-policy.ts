import { roomEntrySchema, type RoomEntry } from "@conclave/meeting-core/room-entry";
import type { JoinMode } from "@conclave/meeting-core/types";

const ROOM_ENTRY_TIMEOUT_MS = 1_500;
const ROOM_ENTRY_ATTEMPTS = 2;

export type SfuUnavailableReason =
  | "all-draining"
  | "placement-unavailable"
  | "unsafe-local-registry";

export type RoutedSfu = {
  url: string;
  directUrl: string | null;
  roomId: string;
  rtpCapabilities: RoomEntry["rtpCapabilities"];
};

export type RoutedSfuResolution =
  | ({ ok: true } & RoutedSfu)
  | { ok: false; reason: SfuUnavailableReason };

type RoomEntryQuestion = {
  candidateSfuUrls: readonly string[];
  directSfuUrls: readonly string[];
  secret: string;
  clientId: string;
  roomId: string;
  joinMode: JoinMode;
  reserve: boolean;
};

const normalizeHttpOrigin = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
};

export const resolveConfiguredOwnerSfuUrl = (
  ownerUrl: unknown,
  candidateSfuUrls: readonly string[],
): string | null => {
  const ownerOrigin = normalizeHttpOrigin(ownerUrl);
  if (!ownerOrigin) return null;

  for (const candidateSfuUrl of candidateSfuUrls) {
    const candidateOrigin = normalizeHttpOrigin(candidateSfuUrl);
    if (candidateOrigin === ownerOrigin) {
      return candidateOrigin;
    }
  }

  return null;
};

class SfuRefusedRoom extends Error {
  constructor(readonly reason: SfuUnavailableReason) {
    super(`This SFU cannot take the room: ${reason}`);
  }
}

const readEntryUrl = (
  entry: RoomEntry,
  askedUrl: string,
  { candidateSfuUrls, reserve }: RoomEntryQuestion,
): string => {
  const { assignment } = entry;
  if (assignment) {
    const url =
      resolveConfiguredOwnerSfuUrl(assignment.instanceUrl, candidateSfuUrls) ??
      (entry.local ? askedUrl : null);
    if (url) return url;
    throw new SfuRefusedRoom("placement-unavailable");
  }
  if (candidateSfuUrls.length > 1 && entry.registryMode !== "redis") {
    throw new SfuRefusedRoom("unsafe-local-registry");
  }
  if (entry.accepting && !reserve) return askedUrl;
  throw new SfuRefusedRoom(entry.draining ? "all-draining" : "placement-unavailable");
};

const askForEntry = async (
  sfuUrl: string,
  question: RoomEntryQuestion,
  answered: AbortSignal,
): Promise<RoutedSfu> => {
  const { clientId, roomId, joinMode, reserve, candidateSfuUrls, secret } = question;
  const response = await fetch(
    `${sfuUrl}/routing/entries/${encodeURIComponent(clientId)}/` +
      `${encodeURIComponent(roomId)}?joinMode=${joinMode}`,
    {
      method: "POST",
      headers: {
        "x-sfu-secret": secret,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ reserve, sharedRegistryOnly: candidateSfuUrls.length > 1 }),
      cache: "no-store",
      signal: AbortSignal.any([answered, AbortSignal.timeout(ROOM_ENTRY_TIMEOUT_MS)]),
    },
  );
  if (!response.ok) throw new Error(`Room entry failed with ${response.status}`);
  const entry = roomEntrySchema.parse(await response.json());
  return {
    url: readEntryUrl(entry, sfuUrl, question),
    directUrl: resolveConfiguredOwnerSfuUrl(entry.directUrl, question.directSfuUrls),
    roomId: entry.roomId,
    rtpCapabilities: entry.rtpCapabilities,
  };
};

const askEverySfu = async (question: RoomEntryQuestion): Promise<RoutedSfu> => {
  const answered = new AbortController();
  try {
    return await Promise.any(
      question.candidateSfuUrls.map((sfuUrl) => askForEntry(sfuUrl, question, answered.signal)),
    );
  } finally {
    answered.abort();
  }
};

const reasonFor = (refusals: readonly unknown[]): SfuUnavailableReason => {
  const reasons = refusals.map((refusal) =>
    refusal instanceof SfuRefusedRoom ? refusal.reason : "placement-unavailable",
  );
  if (reasons.includes("unsafe-local-registry")) return "unsafe-local-registry";
  return reasons.length > 0 && reasons.every((reason) => reason === "all-draining")
    ? "all-draining"
    : "placement-unavailable";
};

export const findRoomSfu = async (question: RoomEntryQuestion): Promise<RoutedSfuResolution> => {
  let refusals: readonly unknown[] = [];
  for (let attempt = 0; attempt < ROOM_ENTRY_ATTEMPTS; attempt += 1) {
    try {
      return { ok: true, ...(await askEverySfu(question)) };
    } catch (error) {
      refusals = error instanceof AggregateError ? error.errors : [error];
      if (refusals.every((refusal) => refusal instanceof SfuRefusedRoom)) break;
    }
  }
  const reason = reasonFor(refusals);
  console.warn(`[SFU Join] No SFU can take the room: ${reason}`);
  return { ok: false, reason };
};

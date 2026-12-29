import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { resolveHostGrant } from "@conclave/meeting-core";
import type { JoinMode } from "@conclave/meeting-core/types";
import { publicUserKey } from "@conclave/meeting-core/meeting-identity.server";
import { resolveConclaveMinNativeVersion } from "@/app/lib/site-version";
import { auth } from "@/lib/auth";
import { resolveGuestJoinIdentity } from "@/lib/guest-pass";
import {
  canonicalizeSfuClientId,
  resolveServerSfuClientId,
} from "@/lib/sfu-client-id";
import { lookupScheduledWebinarByRoomId } from "@/lib/sfu-user-auth";
import { isSfuSuperAdminEmail } from "@/lib/sfu-super-admin";
import {
  normalizeSfuUrl,
  resolveSfuUrls,
} from "@/lib/sfu-url";
import {
  resolveConfiguredOwnerSfuUrl,
  resolveReservedSfuUrl,
  selectPreOwnerSfu,
  type PreOwnerSfuSelection,
  type SfuPlacementResponse,
  type SfuRoomAssignment,
  type SfuRoutingCandidate,
} from "@/lib/sfu-routing-policy";
import { z } from "zod";


let loggedSecretFingerprint = false;
const logSecretFingerprint = (secret: string): void => {
  if (loggedSecretFingerprint) return;
  loggedSecretFingerprint = true;
  if (process.env.SFU_DEBUG_SECRET === "0") return;
  const fp = createHash("sha256").update(secret).digest("hex").slice(0, 12);
  const source = process.env.SFU_SECRET
    ? "process.env (loaded by Next.js)"
    : "fallback literal";
  console.info(
    `[SFU join] signing JWTs with secret source: ${source}; fingerprint: ${fp}`,
  );
};

type JoinRequestBody = {
  roomId?: string;
  sessionId?: string;
  /**
   * Sending this field at all, with any value, marks a client that takes its
   * guest identity from the join token instead of deriving
   * `guest-<sessionId>` itself. The server picks the pass.
   */
  guestId?: string | null;
  guestGrant?: string | null;
  /** Ids of the passes this tab has joined under. A hint, never a proof. */
  guestJoinedAs?: string[] | null;
  joinMode?: "meeting" | "webinar_attendee";
  user?: {
    id?: string | null;
    email?: string | null;
    name?: string | null;
  };
  isHost?: boolean;
  isAdmin?: boolean;
  isGhost?: boolean;
  ghost?: boolean;
  allowRoomCreation?: boolean;
  createsMeeting?: boolean;
  clientId?: string;
};

type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

type CloudflareTurnCredentialsResponse = {
  iceServers?: IceServer[];
};

const DEFAULT_PUBLIC_STUN_URLS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun2.l.google.com:19302",
];
const CLOUDFLARE_TURN_CREDENTIALS_URL =
  "https://rtc.live.cloudflare.com/v1/turn/keys";
const CLOUDFLARE_TURN_DEFAULT_TTL_SECONDS = 86400;
const CLOUDFLARE_TURN_MAX_TTL_SECONDS = 86400;
const CLOUDFLARE_TURN_REQUEST_TIMEOUT_MS = 1500;
const SFU_ROUTING_REQUEST_TIMEOUT_MS = 1000;
const SFU_STATUS_REQUEST_TIMEOUT_MS = 1000;
const SFU_PLACEMENT_REQUEST_TIMEOUT_MS = 1500;

const routedRoomSchema = z.object({ roomId: z.string().min(1) });

type RoutedSfu = { url: string; roomId: string };

type RoomRoutingResponse = {
  registryMode?: "local" | "redis";
  local?: boolean;
  owner?: {
    instanceId?: string;
    instanceUrl?: string;
  } | null;
  placement?: SfuRoomAssignment | null;
};

type SfuStatusResponse = {
  instanceId?: string;
  region?: string | null;
  draining?: boolean;
  healthy?: boolean;
  rooms?: number;
};

const splitUrls = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

const firstNonEmpty = (...values: Array<string | undefined>): string | undefined => {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
};

const normalizeEmail = (
  value: string | null | undefined,
): string | undefined => {
  const normalized = value?.trim().toLowerCase();
  return normalized || undefined;
};

const isScheduledRoomId = (value: string): boolean =>
  /^sched-[a-f0-9]{8}$/i.test(value);

let roomRoutingWarningLogged = false;
let sfuStatusWarningLogged = false;

const fetchWithTimeout = async (
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> => {
  const deadline = AbortSignal.timeout(timeoutMs);
  return fetch(input, {
    ...init,
    signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  });
};

const resolveRoomOwner = async (options: {
  candidateSfuUrls: string[];
  secret: string;
  clientId: string;
  roomId: string;
  joinMode: JoinMode;
}): Promise<RoutedSfu | null> => {
  const lookups = await Promise.allSettled(
    options.candidateSfuUrls.map(async (candidateSfuUrl) => {
      const routingUrl =
        `${candidateSfuUrl}/routing/rooms/` +
        `${encodeURIComponent(options.clientId)}/` +
        `${encodeURIComponent(options.roomId)}?joinMode=${options.joinMode}`;
      const response = await fetchWithTimeout(
        routingUrl,
        {
          method: "GET",
          headers: {
            "x-sfu-secret": options.secret,
            accept: "application/json",
          },
          cache: "no-store",
        },
        SFU_ROUTING_REQUEST_TIMEOUT_MS,
      );
      if (!response.ok) {
        return null;
      }

      const answer: unknown = await response.json();
      const { roomId } = routedRoomSchema.parse(answer);
      const data = answer as RoomRoutingResponse;
      const assignment = data.owner ?? data.placement;
      if (
        data.placement &&
        options.candidateSfuUrls.length > 1 &&
        data.registryMode !== "redis"
      ) {
        return null;
      }
      const ownerUrl = resolveConfiguredOwnerSfuUrl(
        assignment?.instanceUrl,
        options.candidateSfuUrls,
      );
      if (ownerUrl) {
        return { url: ownerUrl, roomId };
      }
      if (assignment && data.local) {
        return { url: candidateSfuUrl, roomId };
      }
      return null;
    }),
  );

  let sawFailure = false;
  for (const lookup of lookups) {
    if (lookup.status === "rejected") {
      sawFailure = true;
      continue;
    }
    if (lookup.value) {
      return lookup.value;
    }
  }

  if (sawFailure && !roomRoutingWarningLogged) {
    console.warn(
      "[SFU Join] Some room routing lookups failed; continuing with available SFUs.",
    );
    roomRoutingWarningLogged = true;
  }

  return null;
};

const resolveNonDrainingSfuUrl = async (options: {
  candidateSfuUrls: string[];
  secret: string;
  routingKey: string;
}): Promise<PreOwnerSfuSelection> => {
  const statuses = await Promise.allSettled(
    options.candidateSfuUrls.map(async (candidateSfuUrl, index) => {
      const startedAt = Date.now();
      const response = await fetchWithTimeout(
        `${candidateSfuUrl}/status`,
        {
          method: "GET",
          headers: {
            "x-sfu-secret": options.secret,
            accept: "application/json",
          },
          cache: "no-store",
        },
        SFU_STATUS_REQUEST_TIMEOUT_MS,
      );
      if (!response.ok) {
        return {
          index,
          url: candidateSfuUrl,
          availability: "unknown",
          latencyMs: Date.now() - startedAt,
        } satisfies SfuRoutingCandidate;
      }

      const status = (await response.json()) as SfuStatusResponse | null;

      return {
        index,
        url: candidateSfuUrl,
        availability:
          status && typeof status === "object"
            ? status.healthy === false
              ? "unhealthy"
              : status.draining === true
              ? "draining"
              : "healthy"
            : "unknown",
        ...(typeof status?.instanceId === "string" && status.instanceId.trim()
          ? { instanceId: status.instanceId.trim() }
          : {}),
        ...(typeof status?.region === "string" && status.region.trim()
          ? { region: status.region.trim() }
          : {}),
        latencyMs: Date.now() - startedAt,
      } satisfies SfuRoutingCandidate;
    }),
  );

  const candidates = statuses.map((status, index) => {
    if (status.status === "rejected") {
      return {
        index,
        url: options.candidateSfuUrls[index] ?? "",
        availability: "unknown",
      } satisfies SfuRoutingCandidate;
    }
    return status.value;
  });

  const selection = selectPreOwnerSfu(candidates, options.routingKey);
  return selection;
};

type SfuUnavailable = {
  ok: false;
  reason: "all-draining" | "placement-unavailable" | "unsafe-local-registry";
};
type RoutedSfuResolution = ({ ok: true } & RoutedSfu) | SfuUnavailable;

const reserveRoomPlacement = async (options: {
  candidate: SfuRoutingCandidate;
  candidateSfuUrls: string[];
  secret: string;
  clientId: string;
  roomId: string;
  joinMode: JoinMode;
}): Promise<RoutedSfuResolution> => {
  const placementUrl =
    `${options.candidate.url}/routing/placements/` +
    `${encodeURIComponent(options.clientId)}/` +
    `${encodeURIComponent(options.roomId)}?joinMode=${options.joinMode}`;

  let response: Response;
  try {
    response = await fetchWithTimeout(
      placementUrl,
      {
        method: "POST",
        headers: {
          "x-sfu-secret": options.secret,
          accept: "application/json",
        },
        cache: "no-store",
      },
      SFU_PLACEMENT_REQUEST_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: "placement-unavailable" };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: response.status === 409 ? "all-draining" : "placement-unavailable",
    };
  }

  let payload: SfuPlacementResponse;
  let roomId: string;
  try {
    const answer: unknown = await response.json();
    roomId = routedRoomSchema.parse(answer).roomId;
    payload = answer as SfuPlacementResponse;
  } catch {
    return { ok: false, reason: "placement-unavailable" };
  }

  const reserved = resolveReservedSfuUrl({
    response: payload,
    selectedCandidate: options.candidate,
    candidateSfuUrls: options.candidateSfuUrls,
  });
  if (!reserved.ok) {
    return {
      ok: false,
      reason:
        reserved.reason === "unsafe-local-registry"
          ? "unsafe-local-registry"
          : "placement-unavailable",
    };
  }
  return { ok: true, url: reserved.url, roomId };
};

const resolveRoutedSfuUrl = async (options: {
  candidateSfuUrls: string[];
  secret: string;
  clientId: string;
  roomId: string;
  joinMode: JoinMode;
}): Promise<RoutedSfuResolution> => {
  const candidateSfuUrls = options.candidateSfuUrls
    .map((url) => normalizeSfuUrl(url))
    .filter(Boolean);
  const [owner, selection] = await Promise.all([
    resolveRoomOwner({
      candidateSfuUrls,
      secret: options.secret,
      clientId: options.clientId,
      roomId: options.roomId,
      joinMode: options.joinMode,
    }),
    resolveNonDrainingSfuUrl({
      candidateSfuUrls,
      secret: options.secret,
      routingKey: `${options.clientId}:${options.roomId}`,
    }),
  ]);
  if (owner) {
    return { ok: true, ...owner };
  }
  if (selection.kind === "selected") {
    if (selection.availability === "unknown" && !sfuStatusWarningLogged) {
      console.warn(
        "[SFU Join] No healthy SFU status response was available; using a deterministic unknown SFU and excluding explicitly draining instances.",
      );
      sfuStatusWarningLogged = true;
    }
    let everyAttemptWasDraining = true;
    const reservationCandidates = [
      selection.candidate,
      ...selection.alternatives,
    ];
    for (const candidate of reservationCandidates) {
      const reservation = await reserveRoomPlacement({
        candidate,
        candidateSfuUrls,
        secret: options.secret,
        clientId: options.clientId,
        roomId: options.roomId,
        joinMode: options.joinMode,
      });
      if (reservation.ok) {
        return reservation;
      }
      if (reservation.reason === "unsafe-local-registry") {
        return reservation;
      }
      if (reservation.reason !== "all-draining") {
        everyAttemptWasDraining = false;
      }
    }
    return {
      ok: false,
      reason: everyAttemptWasDraining
        ? "all-draining"
        : "placement-unavailable",
    };
  }
  if (selection.kind === "all-draining") {
    if (!sfuStatusWarningLogged) {
      console.warn(
        "[SFU Join] Every configured SFU is draining; refusing to route a new room.",
      );
      sfuStatusWarningLogged = true;
    }
    return { ok: false, reason: "all-draining" };
  }
  return { ok: false, reason: "placement-unavailable" };
};

let turnCredentialWarningLogged = false;

const resolveStunIceServers = (): IceServer[] => {
  const configuredStunUrls = splitUrls(
    firstNonEmpty(
      process.env.STUN_URLS,
      process.env.STUN_URL,
      process.env.NEXT_PUBLIC_STUN_URLS,
      process.env.NEXT_PUBLIC_STUN_URL,
    ),
  );
  const stunUrls =
    configuredStunUrls.length > 0 ? configuredStunUrls : DEFAULT_PUBLIC_STUN_URLS;

  if (stunUrls.length === 0) return [];

  return [
    {
      urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls,
    },
  ];
};

const normalizeIceServerUrls = (urls: IceServer["urls"] | undefined): string[] => {
  if (!urls) return [];
  return (Array.isArray(urls) ? urls : [urls])
    .map((url) => url.trim())
    .filter(Boolean)
    .filter((url) => !/^turns?:turn\.cloudflare\.com:53[/?]/i.test(url))
    .filter((url) => !/^stun:stun\.cloudflare\.com:53$/i.test(url));
};

const normalizeIceServers = (iceServers: IceServer[] | undefined): IceServer[] => {
  const normalized: IceServer[] = [];

  for (const iceServer of iceServers ?? []) {
    const urls = normalizeIceServerUrls(iceServer.urls);
    if (urls.length === 0) continue;

    normalized.push({
      urls: urls.length === 1 ? urls[0] : urls,
      ...(iceServer.username ? { username: iceServer.username } : {}),
      ...(iceServer.credential ? { credential: iceServer.credential } : {}),
    });
  }

  return normalized;
};

const resolveCloudflareTurnTtl = (): number => {
  const configured = Number(
    firstNonEmpty(
      process.env.CLOUDFLARE_TURN_TTL_SECONDS,
      process.env.CF_TURN_TTL_SECONDS,
    ),
  );
  if (
    Number.isInteger(configured) &&
    configured > 0 &&
    configured <= CLOUDFLARE_TURN_MAX_TTL_SECONDS
  ) {
    return configured;
  }
  return CLOUDFLARE_TURN_DEFAULT_TTL_SECONDS;
};

const resolveCloudflareTurnIceServers = async (): Promise<IceServer[]> => {
  const turnTokenId = firstNonEmpty(
    process.env.CLOUDFLARE_TURN_TOKEN_ID,
    process.env.CLOUDFLARE_TURN_KEY_ID,
    process.env.CF_TURN_TOKEN_ID,
    process.env.CF_TURN_KEY_ID,
  );
  const turnApiToken = firstNonEmpty(
    process.env.CLOUDFLARE_TURN_API_TOKEN,
    process.env.CLOUDFLARE_TURN_KEY_API_TOKEN,
    process.env.CF_TURN_API_TOKEN,
    process.env.CF_TURN_KEY_API_TOKEN,
  );

  if (!turnTokenId && !turnApiToken) return [];
  if (!turnTokenId || !turnApiToken) {
    if (!turnCredentialWarningLogged) {
      console.warn(
        "[SFU Join] Cloudflare TURN configuration is incomplete; using STUN-only ICE servers.",
      );
      turnCredentialWarningLogged = true;
    }
    return [];
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    CLOUDFLARE_TURN_REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(
      `${CLOUDFLARE_TURN_CREDENTIALS_URL}/${encodeURIComponent(turnTokenId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${turnApiToken}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ ttl: resolveCloudflareTurnTtl() }),
        cache: "no-store",
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      throw new Error(`Cloudflare TURN credential request failed with ${response.status}`);
    }

    const payload = (await response.json()) as CloudflareTurnCredentialsResponse;
    return normalizeIceServers(payload.iceServers);
  } catch (error) {
    console.warn(
      "[SFU Join] Cloudflare TURN credentials unavailable; using STUN-only ICE servers.",
      error,
    );
    return [];
  } finally {
    clearTimeout(timeout);
  }
};

const resolveIceServers = async (): Promise<{
  iceServers: IceServer[];
  ttlSeconds?: number;
}> => {
  const cloudflareTurnIceServers = await resolveCloudflareTurnIceServers();
  if (cloudflareTurnIceServers.length > 0) {
    return {
      iceServers: cloudflareTurnIceServers,
      ttlSeconds: resolveCloudflareTurnTtl(),
    };
  }

  return { iceServers: resolveStunIceServers() };
};

const resolveClientId = (request: Request, body?: JoinRequestBody) => {
  const headerClientId = canonicalizeSfuClientId(
    request.headers.get("x-sfu-client"),
  );
  const bodyClientId = canonicalizeSfuClientId(body?.clientId);
  return headerClientId || bodyClientId || resolveServerSfuClientId();
};

export async function POST(request: Request) {
  let body: JoinRequestBody;
  try {
    body = (await request.json()) as JoinRequestBody;
  } catch (_error) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (body?.isGhost === true || body?.ghost === true) {
    return NextResponse.json(
      { error: "Ghost mode is not supported." },
      { status: 410 },
    );
  }

  const roomId = body?.roomId?.trim();
  const sessionId = body?.sessionId?.trim();

  if (!roomId) {
    return NextResponse.json({ error: "Missing room ID" }, { status: 400 });
  }

  if (!sessionId) {
    return NextResponse.json({ error: "Missing session ID" }, { status: 400 });
  }

  const iceServersPromise = resolveIceServers();
  const clientId = resolveClientId(request, body);
  const joinMode =
    body?.joinMode === "webinar_attendee" ? "webinar_attendee" : "meeting";
  const session = await auth.api
    .getSession({
      headers: request.headers,
    })
    .catch(() => null);
  const sessionUser = session?.user;
  const sessionEmail = sessionUser?.email?.trim() || undefined;
  const email = sessionEmail;
  const name =
    sessionUser?.name?.trim() || body?.user?.name?.trim() || undefined;
  const normalizedSessionEmail = normalizeEmail(sessionEmail);
  const providedId = sessionUser?.id?.trim() || undefined;
  const secret = process.env.SFU_SECRET || "development-secret";
  const guest =
    email || providedId
      ? null
      : resolveGuestJoinIdentity({
          sfuSecret: secret,
          seat: { clientId, roomId, sessionId },
          request,
          body,
        });
  if (guest && !guest.ok) {
    return NextResponse.json({ error: guest.error }, { status: guest.status });
  }
  const isWebinarAttendeeJoin = joinMode === "webinar_attendee";
  const isScheduledHostRoom = isScheduledRoomId(roomId);
  const isSuperAdmin = isSfuSuperAdminEmail(normalizedSessionEmail);
  const isForcedHost = !isWebinarAttendeeJoin && isSuperAdmin;
  const requestedHost = Boolean(body?.isHost ?? body?.isAdmin);

  let scheduledRoomHostMatch = false;
  if (isScheduledHostRoom && !isWebinarAttendeeJoin && normalizedSessionEmail) {
    const scheduled = await lookupScheduledWebinarByRoomId(clientId, roomId);
    if (scheduled) {
      if (
        scheduled.hostEmail === normalizedSessionEmail ||
        scheduled.coHostEmails.includes(normalizedSessionEmail)
      ) {
        scheduledRoomHostMatch = true;
      }
    }
  }

  const { isHost, allowRoomCreation, createsCode } = resolveHostGrant({
    isWebinarAttendeeJoin,
    isForcedHost,
    scheduledRoomHostMatch,
    isScheduledHostRoom,
    requestedHost,
    bodyAllowRoomCreation: Boolean(body?.allowRoomCreation),
    bodyCreatesMeeting: body?.createsMeeting === true,
    signedIn: Boolean(normalizedSessionEmail),
  });

  const routedSfu = await resolveRoutedSfuUrl({
    candidateSfuUrls: resolveSfuUrls(),
    secret,
    clientId,
    roomId,
    joinMode,
  });
  if (!routedSfu.ok) {
    const allDraining = routedSfu.reason === "all-draining";
    const unsafeLocalRegistry =
      routedSfu.reason === "unsafe-local-registry";
    return NextResponse.json(
      {
        error: allDraining
          ? "Meeting servers are draining. Try again shortly."
          : unsafeLocalRegistry
            ? "Meeting placement requires the shared room registry. Try again shortly."
            : "Meeting placement is temporarily unavailable. Try again shortly.",
      },
      {
        status: 503,
        headers: { "Retry-After": allDraining ? "5" : "2" },
      },
    );
  }
  const routedSfuUrl = routedSfu.url;
  logSecretFingerprint(secret);
  const userId = normalizedSessionEmail
    ? publicUserKey(secret, { clientId, roomId: routedSfu.roomId }, normalizedSessionEmail)
    : providedId || guest?.userKey;
  const token = jwt.sign(
    {
      userId,
      email,
      name,
      isForcedHost,
      isSuperAdmin,
      isHost,
      isAdmin: isHost,
      allowRoomCreation,
      ...(createsCode ? { createsCode: true } : {}),
      clientId,
      sessionId,
      joinMode,
      ...guest?.claims,
    },
    secret,
    { expiresIn: "12h" },
  );

  const { iceServers, ttlSeconds: iceServersTtlSeconds } =
    await iceServersPromise;

  const response = NextResponse.json({
    token,
    sfuUrl: routedSfuUrl,
    ...(iceServers.length > 0 ? { iceServers } : {}),
    ...(iceServersTtlSeconds ? { iceServersTtlSeconds } : {}),
    minNativeVersion: resolveConclaveMinNativeVersion(process.env),
    ...guest?.issued,
  });
  if (guest?.setCookie) {
    response.headers.append("Set-Cookie", guest.setCookie);
  }
  return response;
}

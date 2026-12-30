import type { Socket } from "socket.io";
import { APP_DOCUMENT_UPDATE_BUDGET } from "@conclave/apps-sdk/limits";

/**
 * A small, dependency-free token-bucket rate limiter applied per-socket.
 *
 * Each named bucket refills continuously at `refillPerSec` tokens/second up to a
 * `capacity` ceiling, and each accepted event consumes one token. When the
 * bucket is empty, `take()` returns false and the caller is expected to DROP /
 * IGNORE the event (optionally acking an error); never throw or crash.
 *
 * Buckets are lazily created and stored on the socket itself, so they are
 * garbage-collected together with the socket on disconnect (no global registry,
 * no leak across reconnects).
 */

export type TokenBucketOptions = {
  /** Maximum number of tokens the bucket can hold (burst allowance). */
  capacity: number;
  /** Sustained refill rate in tokens per second. */
  refillPerSec: number;
};

type BucketState = {
  capacity: number;
  refillPerSec: number;
  tokens: number;
  lastRefillMs: number;
};

type RateLimitedSocket = Socket & {
  __rateLimitBuckets?: Map<string, BucketState>;
};

const getBucketStore = (socket: Socket): Map<string, BucketState> => {
  const limited = socket as RateLimitedSocket;
  if (!limited.__rateLimitBuckets) {
    limited.__rateLimitBuckets = new Map<string, BucketState>();
  }
  return limited.__rateLimitBuckets;
};

const refill = (bucket: BucketState, nowMs: number): void => {
  if (nowMs <= bucket.lastRefillMs) {
    return;
  }
  const elapsedSec = (nowMs - bucket.lastRefillMs) / 1000;
  bucket.tokens = Math.min(
    bucket.capacity,
    bucket.tokens + elapsedSec * bucket.refillPerSec,
  );
  bucket.lastRefillMs = nowMs;
};

/**
 * Attempt to consume a single token from the named per-socket bucket.
 *
 * @returns true when the event is within budget (proceed), false when the
 * bucket is exhausted (the caller must drop/ignore the event).
 */
export const takeToken = (
  socket: Socket,
  key: string,
  options: TokenBucketOptions,
  cost = 1,
): boolean => {
  const store = getBucketStore(socket);
  const nowMs = Date.now();

  let bucket = store.get(key);
  if (!bucket) {
    bucket = {
      capacity: options.capacity,
      refillPerSec: options.refillPerSec,
      // Start full so a legitimate burst on first use is not penalized.
      tokens: options.capacity,
      lastRefillMs: nowMs,
    };
    store.set(key, bucket);
  } else {
    // Keep the live config in sync if limits are ever changed at runtime.
    bucket.capacity = options.capacity;
    bucket.refillPerSec = options.refillPerSec;
    refill(bucket, nowMs);
  }

  if (bucket.tokens >= cost) {
    bucket.tokens -= cost;
    return true;
  }

  return false;
};

export const refundToken = (socket: Socket, key: string, options: TokenBucketOptions): void => {
  const bucket = getBucketStore(socket).get(key);
  if (!bucket) return;
  refill(bucket, Date.now());
  bucket.tokens = Math.min(options.capacity, bucket.tokens + 1);
};

export const msUntilToken = (
  socket: Socket,
  key: string,
  options: TokenBucketOptions,
): number => {
  const bucket = getBucketStore(socket).get(key);
  if (!bucket) return 0;
  refill(bucket, Date.now());
  if (bucket.tokens >= 1) return 0;
  return Math.ceil(((1 - bucket.tokens) / options.refillPerSec) * 1000);
};

/**
 * Centralized, named rate-limit profiles for the high-frequency socket events.
 * Capacity = burst allowance; refillPerSec = sustained rate.
 */
export const RATE_LIMITS = {
  // Model lists are cached per room, but personal-key lookups still need a cap.
  aiModels: { capacity: 12, refillPerSec: 0.5 },
  // Awareness updates are the chattiest (cursor moves, presence). ~20/s sustained.
  appsAwareness: { capacity: 40, refillPerSec: 20 },
  // Presenting, closing or clearing an app measures the document leaving the
  // stage; hosts change the stage a few times a minute.
  appsStage: { capacity: 10, refillPerSec: 1 },
  // Full Yjs sync can encode a large document; keep request bursts modest.
  appsYjsSync: { capacity: 10, refillPerSec: 2 },
  // Yjs document updates: bursty while typing, so allow a generous burst.
  appsYjsUpdate: APP_DOCUMENT_UPDATE_BUDGET,
  appsNoopCheck: { capacity: 20, refillPerSec: 10 },
  appsRefusalLog: { capacity: 5, refillPerSec: 1 },
  // Chat messages: ~5/s sustained, small burst.
  chat: { capacity: 10, refillPerSec: 5 },
  // Image uploads are much heavier than text messages; authorize a small burst.
  chatImageUpload: { capacity: 6, refillPerSec: 0.2 },
  // Assistant answer authorization is user-triggered and should stay sparse.
  conclaveAuthorize: { capacity: 4, refillPerSec: 0.2 },
  // Conclave AI answer relay: streamed in throttled chunks, so allow a higher
  // sustained rate and burst than normal chat.
  conclave: { capacity: 30, refillPerSec: 10 },
  // Transcript token minting is user-triggered but should tolerate reconnects.
  transcriptToken: { capacity: 8, refillPerSec: 1 },
  // SFU transcript relay start/stop is heavier because it opens mediasoup consumers.
  transcriptRelay: { capacity: 4, refillPerSec: 0.5 },
  // Reactions: ~5/s sustained, small burst.
  reaction: { capacity: 10, refillPerSec: 5 },
  // Chat message reactions are click-driven (not held), so a tighter sustained
  // rate than floating reactions is fine while still allowing a quick burst.
  chatReaction: { capacity: 10, refillPerSec: 3 },
  // Hand raise toggles: low frequency.
  hand: { capacity: 5, refillPerSec: 2 },
  // Webinar Q&A submissions: a short burst, then one question every ~10s.
  webinarQa: { capacity: 3, refillPerSec: 0.1 },
  // Webinar Q&A upvote toggles.
  webinarQaVote: { capacity: 10, refillPerSec: 2 },
  // Display-name changes broadcast room-wide and should be rare.
  displayName: { capacity: 5, refillPerSec: 1 },
  // Admin socket actions can snapshot or mutate many room members.
  adminAction: { capacity: 40, refillPerSec: 8 },
  adminBulkAction: { capacity: 8, refillPerSec: 1 },
  // Transport creation: roughly once per kind, allow a small retry burst.
  transportCreate: { capacity: 3, refillPerSec: 1 },
  // Automatic network adaptation changes this at a slow, hysteretic cadence.
  // The burst covers a reconnect plus one superseding profile decision.
  producerTransportProfile: { capacity: 8, refillPerSec: 2 },
  // Producer allocation is expensive enough to reject rapid churn.
  mediaProduce: { capacity: 12, refillPerSec: 2 },
  senderPacketCounts: { capacity: 6, refillPerSec: 1 },
  ownPacketCounts: { capacity: 6, refillPerSec: 1 },
  // Capabilities are stable per WebRTC handler; permit one refinement/retry,
  // but prevent a client from repeatedly churning the room codec policy.
  mediaCapabilities: { capacity: 2, refillPerSec: 0.05 },
  // A browser may disprove optimistic VP9 SVC support once per connection.
  mediaCodecFailure: { capacity: 1, refillPerSec: 0 },
  // ICE restarts are useful for recovery but allocate new ICE credentials.
  iceRestart: { capacity: 6, refillPerSec: 0.5 },
  // Consumer resume/preference/keyframe controls: recovery can be bursty.
  consumerControl: { capacity: 30, refillPerSec: 10 },
  // A publisher-side source switch fans a key-frame request out to every live
  // video consumer. Allow normal adaptation/recovery bursts without permitting
  // a client to create a room-wide PLI storm.
  producerKeyFrame: { capacity: 4, refillPerSec: 1 },
  // Batched preference updates are bounded by item count; keep event bursts modest.
  consumerControlBatch: { capacity: 8, refillPerSec: 2 },
  // Shared browser controls proxy to a separate service; keep them coalesced.
  sharedBrowserControl: { capacity: 10, refillPerSec: 2 },
  sharedBrowserInput: { capacity: 180, refillPerSec: 120 },
  sharedBrowserWatch: { capacity: 10, refillPerSec: 0.5 },
  // Capability checks may reach a managed browser API. Allow reconnect retries,
  // but keep custom clients from turning readiness into an outbound request loop.
  sharedBrowserCapabilities: { capacity: 3, refillPerSec: 1 / 30 },
  // Game moves (answers, votes): tapping should feel instant, abuse should not.
  gameMove: { capacity: 20, refillPerSec: 8 },
  // Game lifecycle (start/end/state): low frequency, admin-driven.
  gameControl: { capacity: 10, refillPerSec: 2 },
  // Authority app actions. Each action also has its own per-person limit;
  // this is the ceiling for one socket across every app and action.
  appsAuthorityAct: { capacity: 60, refillPerSec: 20 },
  // Capability and subscribe requests: once per join, reconnect or panel open.
  appsAuthorityControl: { capacity: 20, refillPerSec: 4 },
  // One-shot reads such as an export. They can encode up to a megabyte.
  appsAuthorityQuery: { capacity: 6, refillPerSec: 1 },
} as const satisfies Record<string, TokenBucketOptions>;

export const REPORT_LIMITS = {
  tab: { burst: 5, perSecond: 1 / 30 },
  person: { burst: 10, perSecond: 1 / 180 },
  room: { burst: 20, perSecond: 1 / 60 },
  server: { burst: 60, perSecond: 1 / 30 },
};

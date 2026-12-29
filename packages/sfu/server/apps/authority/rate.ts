import type { RateLimit } from "@conclave/apps-sdk/authority/server";

type Bucket = {
  tokens: number;
  refilledAt: number;
  /** When it is back at its full burst, or never if it does not refill. */
  fullAt: number;
};

export type RateVerdict = { ok: true } | { ok: false; retryAfterMs: number };

export type RateClaim = readonly [key: string, limit: RateLimit];

/**
 * Token buckets keyed by whatever the caller limits: a subject and action, or
 * a whole app instance. Per-socket limits already exist; these follow the
 * person across tabs, which a per-socket limit cannot.
 */
export class RateBuckets {
  private readonly buckets = new Map<string, Bucket>();
  /** No bucket has refilled before this moment, so none is looked for. */
  private cleanAfter = 0;

  /** `cleanAt` is how many buckets there are before the refilled ones go. */
  constructor(
    private readonly cleanAt: number,
    private readonly most = Number.POSITIVE_INFINITY,
  ) {}

  get size(): number {
    return this.buckets.size;
  }

  has(key: string, limit: RateLimit, now: number): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket) return limit.burst >= 1;
    const refill = (Math.max(0, now - bucket.refilledAt) / 1000) * limit.perSecond;
    return Math.min(limit.burst, bucket.tokens + refill) >= 1;
  }

  take(key: string, limit: RateLimit, now: number): RateVerdict {
    return this.takeAll([[key, limit]], now);
  }

  takeAll(claims: readonly RateClaim[], now: number): RateVerdict {
    if (
      this.buckets.size >= this.cleanAt &&
      now >= this.cleanAfter &&
      claims.some(([key]) => !this.buckets.has(key))
    ) {
      this.clean(now);
    }
    if (this.buckets.size + claims.length > this.most) this.makeRoomFor(claims.map(([key]) => key));
    const claimed = claims.map(([key, limit]) => ({
      bucket: this.refilled(key, limit, now),
      limit,
    }));
    const waits = claimed
      .filter(({ bucket }) => bucket.tokens < 1)
      .map(({ bucket, limit }) =>
        Math.ceil(((1 - bucket.tokens) / limit.perSecond) * 1000),
      );
    for (const { bucket, limit } of claimed) {
      if (waits.length === 0) bucket.tokens -= 1;
      const short = limit.burst - bucket.tokens;
      bucket.fullAt =
        short <= 0
          ? now
          : limit.perSecond > 0
            ? now + (short / limit.perSecond) * 1000
            : Number.POSITIVE_INFINITY;
      this.cleanAfter = Math.min(this.cleanAfter, bucket.fullAt);
    }
    return waits.length === 0
      ? { ok: true }
      : { ok: false, retryAfterMs: Math.max(...waits) };
  }

  private refilled(key: string, limit: RateLimit, now: number): Bucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: limit.burst, refilledAt: now, fullAt: now };
      this.buckets.set(key, bucket);
    } else if (now > bucket.refilledAt) {
      const refill = ((now - bucket.refilledAt) / 1000) * limit.perSecond;
      bucket.tokens = Math.min(limit.burst, bucket.tokens + refill);
      bucket.refilledAt = now;
    }
    return bucket;
  }

  /**
   * Drops every bucket that has refilled. Such a bucket and no bucket answer
   * alike, with the full burst, so dropping it changes nothing.
   *
   * A bucket still short of its burst is a cooldown in progress, and it
   * stays however many there are. Dropping one would hand its owner a full
   * burst early: someone who had used up their questions could ask again
   * after a pause of a second. So `cleanAt` is where cleaning starts, not a
   * ceiling. What can pile up past it is one bucket for each person and
   * action still cooling down, which the room's size bounds.
   */
  private clean(now: number): void {
    let next = Number.POSITIVE_INFINITY;
    for (const [key, bucket] of this.buckets) {
      if (bucket.fullAt <= now) this.buckets.delete(key);
      else next = Math.min(next, bucket.fullAt);
    }
    this.cleanAfter = next;
  }

  private makeRoomFor(keys: readonly string[]): void {
    const kept = new Set(keys);
    const added = [...kept].filter((key) => !this.buckets.has(key)).length;
    for (let over = this.buckets.size + added - this.most; over > 0; over -= 1) this.dropSoonestFull(kept);
  }

  private dropSoonestFull(kept: ReadonlySet<string>): void {
    let soonest: string | undefined;
    let fullAt = Number.POSITIVE_INFINITY;
    for (const [key, bucket] of this.buckets) {
      if (kept.has(key) || (soonest !== undefined && bucket.fullAt >= fullAt)) continue;
      soonest = key;
      fullAt = bucket.fullAt;
    }
    if (soonest !== undefined) this.buckets.delete(soonest);
  }
}

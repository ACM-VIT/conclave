import { HUM_MS, HUM_RETRY_MS, TURN_SILENT_MS } from "../constants";
import type { VoiceReading } from "./voice-activity";

export type HumVerdict = "send" | "end turn" | "start hold" | "hold";

class QuietRun<Carrier> {
  readonly carriers = new Set<Carrier>();
  providerSpoke = false;
  private sentMs = 0;
  private playbackEndsAt = 0;

  constructor(public lastAt: number, readonly withheldUntil = 0) {}

  sent(carrier: Carrier, durationMs: number, playsAt: number): void {
    this.carriers.add(carrier);
    this.sentMs += durationMs;
    this.playbackEndsAt = Math.max(this.playbackEndsAt, playsAt) + durationMs;
  }

  heardMs(now: number): number {
    return this.sentMs - Math.max(0, this.playbackEndsAt - now);
  }
}

export class HumGate<Carrier> {
  private readonly runs = new Map<string, QuietRun<Carrier>>();

  check(key: string, voice: VoiceReading, at: number): HumVerdict {
    if (voice !== "quiet") {
      this.runs.delete(key);
      return "send";
    }
    const now = Date.now();
    const run = this.runs.get(key);
    if (!run || at - run.lastAt > TURN_SILENT_MS || (run.withheldUntil > 0 && now >= run.withheldUntil)) {
      this.runs.set(key, new QuietRun(at));
      return "send";
    }
    run.lastAt = at;
    if (now < run.withheldUntil) return "hold";
    if (run.heardMs(now) < HUM_MS) return "send";
    this.runs.set(key, new QuietRun(at, run.providerSpoke ? 0 : now + HUM_RETRY_MS));
    return run.providerSpoke ? "end turn" : "start hold";
  }

  sent(key: string | null, carrier: Carrier, durationMs: number, playsAt: number): void {
    if (key !== null) this.runs.get(key)?.sent(carrier, durationMs, playsAt);
  }

  providerSpoke(key: string | null): void {
    const run = key === null ? undefined : this.runs.get(key);
    if (run) run.providerSpoke = true;
  }

  forgetCarrier(key: string | null, carrier: Carrier): void {
    if (key !== null && this.runs.get(key)?.carriers.has(carrier)) this.runs.delete(key);
  }
}

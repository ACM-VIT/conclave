import type { TranscriptSpeaker } from "@conclave/meeting-core/transcript-types";
import { PROVIDER_RETRY_WAITS_MS } from "../constants";
import { speakerKey } from "../utils";
import type { SocketBudget, SocketBudgetMember } from "./socket-budget";

export interface Lane {
  readonly key: string | null;
  readonly usable: boolean;
  readonly evictable: boolean;
  readonly freeSince: number | null;
  readonly alive: boolean;
  claim(key: string, speaker: TranscriptSpeaker): void;
  finish(): void;
  close(): void;
}

export class LanePool<SpeakerLane extends Lane> implements SocketBudgetMember {
  readonly lanes = new Set<SpeakerLane>();
  private readonly accepting = new Map<string, SpeakerLane>();
  private readonly waits = new Map<string, { attempts: number; until: number }>();
  private spare: SpeakerLane | null = null;
  private closed = false;

  constructor(
    private readonly budget: SocketBudget,
    private readonly hooks: {
      open: (key: string, speaker: TranscriptSpeaker) => SpeakerLane;
      onReady: () => void;
      onForget: (lane: SpeakerLane) => void;
    },
  ) {
    budget.join(this);
  }

  addSpare(lane: SpeakerLane): void {
    this.spare = lane;
    this.lanes.add(lane);
  }

  acceptingFor(speaker: TranscriptSpeaker): SpeakerLane | undefined {
    return this.accepting.get(speakerKey(speaker));
  }

  accepts(lane: SpeakerLane): boolean {
    return lane.key !== null && this.accepting.get(lane.key) === lane;
  }

  allAccepting(): SpeakerLane[] {
    return Array.from(this.accepting.values());
  }

  laneFor(speaker: TranscriptSpeaker): SpeakerLane | null {
    const key = speakerKey(speaker);
    const current = this.accepting.get(key);
    if (current || this.closed) return current ?? null;
    const waiting = this.waits.get(key);
    if (waiting && Date.now() < waiting.until) return null;
    let lane = this.spare;
    if (lane?.usable) {
      this.spare = null;
      lane.claim(key, speaker);
    } else {
      if (!this.budget.take(this)) return null;
      lane = this.hooks.open(key, speaker);
      this.lanes.add(lane);
    }
    this.accepting.set(key, lane);
    return lane;
  }

  stopAccepting(lane: SpeakerLane): void {
    if (lane.key !== null && this.accepts(lane)) this.accepting.delete(lane.key);
  }

  answered(lane: SpeakerLane): void {
    if (lane.key !== null) this.waits.delete(lane.key);
  }

  drop(lane: SpeakerLane): void {
    this.forget(lane);
    if (lane.key !== null && !lane.alive) this.waitBeforeReopening(lane.key);
  }

  forget(lane: SpeakerLane): void {
    if (!this.lanes.delete(lane)) return;
    if (this.spare === lane) this.spare = null;
    this.stopAccepting(lane);
    this.hooks.onForget(lane);
    lane.close();
    this.budget.give();
  }

  releaseSpare(): boolean {
    const [oldest] = Array.from(this.lanes)
      .filter((lane) => lane.evictable)
      .sort((left, right) => (left.freeSince ?? -1) - (right.freeSince ?? -1));
    if (!oldest) return false;
    oldest.finish();
    this.forget(oldest);
    return true;
  }

  wake(): void {
    if (!this.closed) this.hooks.onReady();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const lane of Array.from(this.lanes)) this.forget(lane);
    this.budget.leave(this);
  }

  private waitBeforeReopening(key: string): void {
    const known = this.waits.get(key);
    if (known && Date.now() < known.until) return;
    const attempts = (known?.attempts ?? 0) + 1;
    const delay = PROVIDER_RETRY_WAITS_MS[Math.min(attempts, PROVIDER_RETRY_WAITS_MS.length) - 1];
    this.waits.set(key, { attempts, until: Date.now() + delay });
    setTimeout(() => this.wake(), delay);
  }
}

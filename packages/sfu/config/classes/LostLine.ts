export class LostLine {
  isClosed = false;
  silentSince: number | null = null;
  private readonly timers = new Map<"listen" | "stopWaiting" | "endSeat", NodeJS.Timeout>();

  constructor(readonly reason: string) {}

  get isAway(): boolean {
    return this.silentSince !== null;
  }

  after(step: "listen" | "stopWaiting" | "endSeat", delayMs: number, act: () => void): void {
    this.cancel(step);
    this.timers.set(step, setTimeout(act, Math.max(0, delayMs)));
  }

  cancel(step: "listen" | "stopWaiting" | "endSeat"): void {
    clearTimeout(this.timers.get(step));
    this.timers.delete(step);
  }

  end(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

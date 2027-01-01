import type { MediaKind } from "mediasoup/types";

export class HostTurnOffs {
  private pingsSent = 0;
  private readonly toldAfterPing = new Map<MediaKind, number>();

  get kinds(): MediaKind[] {
    return [...this.toldAfterPing.keys()];
  }

  add(kind: MediaKind): void {
    this.toldAfterPing.set(kind, this.pingsSent);
  }

  delete(kind: MediaKind): void {
    this.toldAfterPing.delete(kind);
  }

  pingSent(): void {
    this.pingsSent += 1;
  }

  pingAnswered(): void {
    for (const [kind, ping] of this.toldAfterPing) {
      if (ping < this.pingsSent) this.toldAfterPing.delete(kind);
    }
  }
}

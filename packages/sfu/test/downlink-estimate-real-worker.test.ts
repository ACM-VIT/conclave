import { setTimeout as sleep } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { startListenerOnALink } from "./support/listenerOnALink.js";

const WEAK_LINK_BITRATE = 56_000;
const AUDIO_PACKETS_PER_SECOND = 50;
const FULL_SIZE_PACKETS_PER_SECOND = 75;
const WATCHED_SECONDS = 5;

it(
  "a real mediasoup worker sends the full size camera again after a weak link opens, and keeps the sound going while it is weak",
  { timeout: 90_000 },
  async () => {
    const listener = await startListenerOnALink();
    const videoPacketsInASecond = async () => {
      const before = listener.arrivedPackets().video;
      await sleep(1_000);
      return listener.arrivedPackets().video - before;
    };
    const waitForFullSizeCamera = (timeout: number) =>
      vi.waitFor(
        async () =>
          expect(await videoPacketsInASecond()).toBeGreaterThan(
            FULL_SIZE_PACKETS_PER_SECOND,
          ),
        { timeout },
      );
    try {
      await waitForFullSizeCamera(15_000);

      listener.setLink(WEAK_LINK_BITRATE);
      await sleep(12_000);
      const sentBefore = listener.sentBytes();
      const audioBefore = listener.arrivedPackets().audio;
      await sleep(WATCHED_SECONDS * 1_000);
      const weakBitrate =
        ((listener.sentBytes() - sentBefore) * 8) / WATCHED_SECONDS;
      const audioPerSecond =
        (listener.arrivedPackets().audio - audioBefore) / WATCHED_SECONDS;
      expect(weakBitrate).toBeLessThan(WEAK_LINK_BITRATE * 2);
      expect(audioPerSecond).toBeGreaterThan(AUDIO_PACKETS_PER_SECOND * 0.8);

      listener.setLink(Number.POSITIVE_INFINITY);
      await waitForFullSizeCamera(40_000);
    } finally {
      listener.close();
    }
  },
);

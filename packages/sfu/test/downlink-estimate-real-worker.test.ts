import { setTimeout as sleep } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { startListenerOnALink } from "./support/listenerOnALink.js";

const WEAK_LINK_BITRATE = 56_000;

it(
  "a real mediasoup worker sends the camera again after a weak link opens, and does not push the link while it is weak",
  { timeout: 75_000 },
  async () => {
    const listener = await startListenerOnALink();
    try {
      await vi.waitFor(() => expect(listener.isCameraArriving()).toBe(true), {
        timeout: 15_000,
      });

      listener.setLink(WEAK_LINK_BITRATE);
      await sleep(12_000);
      const sentBefore = listener.sentBytes();
      await sleep(5_000);
      const weakBitrate = ((listener.sentBytes() - sentBefore) * 8) / 5;
      expect(listener.isCameraArriving()).toBe(false);
      expect(weakBitrate).toBeLessThan(WEAK_LINK_BITRATE * 1.4);
      expect(await listener.readEstimate()).toBeLessThan(
        WEAK_LINK_BITRATE * 1.4,
      );

      listener.setLink(Number.POSITIVE_INFINITY);
      await vi.waitFor(() => expect(listener.isCameraArriving()).toBe(true), {
        timeout: 30_000,
      });
    } finally {
      listener.close();
    }
  },
);

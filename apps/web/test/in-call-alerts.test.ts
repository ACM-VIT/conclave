import { expect, it } from "vitest";
import { deriveInCallAlerts } from "../src/app/lib/in-call-alerts";
import type { MediaPathHealth } from "../src/app/lib/media-path-recovery";

const receiveBlocked: MediaPathHealth = { producer: "healthy", consumer: "blocked" };

const healthy: MediaPathHealth = { producer: "healthy", consumer: "healthy" };
const quiet = { meetError: null, mediaPathHealth: healthy, isCallCutOff: false };

it("keeps the blocked warning after an unmute clears the error", () => {
  expect(deriveInCallAlerts({ ...quiet, mediaPathHealth: receiveBlocked })).toEqual({
    mediaBlocked: true,
    isReconnecting: false,
    error: null,
  });
});

it("keeps the blocked warning next to an error from a device change", () => {
  const mediaError = { code: "MEDIA_ERROR" as const, message: "Camera is in use.", recoverable: true };

  expect(
    deriveInCallAlerts({ ...quiet, meetError: mediaError, mediaPathHealth: receiveBlocked }),
  ).toEqual({ mediaBlocked: true, isReconnecting: false, error: mediaError });
});

it("shows no blocked warning while both directions are healthy or recovering", () => {
  expect(
    deriveInCallAlerts({
      ...quiet,
      mediaPathHealth: { producer: "recovering", consumer: "healthy" },
    }).mediaBlocked,
  ).toBe(false);
});

it("says the call is reconnecting while nothing is heard from the server", () => {
  expect(deriveInCallAlerts(quiet).isReconnecting).toBe(false);
  expect(deriveInCallAlerts({ ...quiet, isCallCutOff: true })).toEqual({
    mediaBlocked: false,
    isReconnecting: true,
    error: null,
  });
});

it("says one thing at a time: a network known to block the call is not reconnecting", () => {
  expect(
    deriveInCallAlerts({ ...quiet, isCallCutOff: true, mediaPathHealth: receiveBlocked }),
  ).toMatchObject({ mediaBlocked: true, isReconnecting: false });
});

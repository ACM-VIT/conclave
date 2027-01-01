import { afterEach, expect, it, vi } from "vitest";
import { buildMeetingPath } from "../src/lib/meeting-links";
import { androidMeetingHref, meetingAppBanner, storeAppPath } from "../src/lib/native-app-links";

afterEach(() => vi.unstubAllEnvs());

const path = buildMeetingPath({ roomCode: "abc-defg-hij", clientId: "conclave" })!;

it("opens the meeting in the Android app, or its Play page without the app", () => {
  const href = androidMeetingHref(path);
  expect(href.startsWith("intent://abc-defg-hij?clientId=conclave#Intent;scheme=conclave;package=com.acmvit.conclave;")).toBe(true);
  expect(decodeURIComponent(href.match(/S\.browser_fallback_url=([^;]+);end$/)![1])).toBe("https://play.google.com/store/apps/details?id=com.acmvit.conclave");
});

it("gives Safari's app banner the meeting, and no banner without one", () => {
  expect(new URL(String((meetingAppBanner(path).itunes as { appArgument: string }).appArgument)).pathname).toBe("/abc-defg-hij");
  expect(meetingAppBanner(null)).toEqual({});
});

it("sends only meetings of Conclave's own live site to the store apps", () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://conclave.acmvit.in");
  expect(storeAppPath(path, "conclave")).toBe(path);
  expect(storeAppPath("/abc-defg-hij?clientId=acme", "acme")).toBeNull();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://staging.conclave.acmvit.in");
  expect(storeAppPath(path, "conclave")).toBeNull();
});

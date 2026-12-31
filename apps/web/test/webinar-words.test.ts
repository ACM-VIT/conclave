import { describe, expect, it } from "vitest";
import {
  askForRecording,
  gettingReady,
  webinarByline,
  webinarCountdown,
} from "../src/app/lib/webinar-words";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("the time until a webinar", () => {
  it.each([
    [2 * DAY + 5 * HOUR, "2 days"],
    [DAY, "1 day"],
    [DAY - SECOND, "23:59:59"],
    [HOUR, "1:00:00"],
    [HOUR - 1, "59:59"],
    [9 * SECOND, "0:09"],
    [0, "0:00"],
    [-MINUTE, "0:00"],
  ])("%i ms reads %s", (msToStart, words) => {
    expect(webinarCountdown(msToStart)).toBe(words);
  });
});

describe("naming the host of a webinar", () => {
  it("uses the name when there is one", () => {
    expect(gettingReady("Samuel")).toBe("Samuel is getting ready.");
    expect(askForRecording("Samuel")).toBe("Ask Samuel for a recording.");
    expect(webinarByline({ title: "T", hostName: "Samuel", startsAt: 0 })).toMatch(/^Samuel, \S/);
  });

  it("says the host when there is none, and leaves the byline to the date", () => {
    expect(gettingReady(undefined)).toBe("The host is getting ready.");
    expect(askForRecording("")).toBe("Ask the host for a recording.");
    expect(webinarByline({ title: "T", hostName: "", startsAt: 0 })).not.toMatch(/^,/);
  });

  it("counts the people waiting only when someone else waits too", () => {
    expect(gettingReady("Samuel", 1)).toBe("Samuel is getting ready.");
    expect(gettingReady("Samuel", 12)).toBe("Samuel is getting ready. 12 people are waiting.");
  });
});

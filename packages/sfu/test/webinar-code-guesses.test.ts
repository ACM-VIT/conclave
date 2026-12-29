import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRecordedCalls, durable, startSfu, type Sfu } from "./support/recordedCall.js";
import {
  account,
  CODE,
  guestWithPass,
  hostOf,
  NEEDS_CODE,
  scheduled,
  watchAs,
  WATCHING,
  webinar,
  WRONG_CODE,
  type Viewer,
} from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(async () => {
  vi.useRealTimers();
  await closeRecordedCalls();
});

const TOO_MANY = { error: "Too many wrong codes. Try again in a minute." };
const MINUTE_MS = 60_000;

const guesses = async (sfu: Sfu, slug: string, count: number, viewer: (index: number) => Viewer) => {
  const given = [];
  for (let index = 0; index < count; index += 1) {
    const { seat, answer } = await watchAs(sfu, slug, viewer(index), `guess-${index}`);
    seat.leave();
    given.push(answer);
  }
  return given;
};

const answerTo = async (sfu: Sfu, slug: string, viewer: Viewer, code?: string) => {
  const { answer } = await watchAs(sfu, slug, viewer, code);
  return answer;
};

describe("guessing a webinar's code", () => {
  it("stops after ten wrong codes on any number of connections, until a minute has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { sfu, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    const mal = (index: number) => account("Mal", `tab-${index}`);

    expect(await guesses(sfu, slug, 11, mal)).toEqual([...Array(10).fill(WRONG_CODE), TOO_MANY]);
    expect(await answerTo(sfu, slug, mal(11))).toEqual(NEEDS_CODE);
    expect(await answerTo(sfu, slug, mal(12), CODE)).toEqual(TOO_MANY);
    expect(await answerTo(sfu, slug, account("Eve"), CODE)).toMatchObject(WATCHING);

    vi.setSystemTime(Date.now() + MINUTE_MS);
    expect(await guesses(sfu, slug, 2, mal)).toEqual([WRONG_CODE, TOO_MANY]);
    vi.setSystemTime(Date.now() + MINUTE_MS);
    expect(await answerTo(sfu, slug, mal(13), CODE)).toMatchObject(WATCHING);
  });

  it("costs nothing with the right code", async () => {
    const { sfu, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    for (let visit = 0; visit < 12; visit += 1) {
      const { seat, answer } = await watchAs(sfu, slug, account("Ben", `tab-${visit}`), CODE);
      expect(answer).toMatchObject(WATCHING);
      seat.leave();
    }
  });

  it("stops for guests who take a new pass each time, without shutting out other networks or accounts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { sfu, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    const from = (address: string, name: string): Viewer => ({ ...guestWithPass(name, slug), from: address });
    const spoofed = (index: number) => from(`198.51.100.${index}, 203.0.113.9`, `mal${index}`);

    const given = await guesses(sfu, slug, 102, spoofed);

    expect(given.findIndex((answer) => answer.error === TOO_MANY.error)).toBe(100);
    expect(await answerTo(sfu, slug, from("203.0.113.9", "zoe"), CODE)).toEqual(TOO_MANY);
    expect(await answerTo(sfu, slug, { ...account("Eve"), from: "203.0.113.9" }, CODE)).toMatchObject(WATCHING);
    expect(await answerTo(sfu, slug, from("203.0.113.10", "lee"), CODE)).toMatchObject(WATCHING);
  });

  it("is counted per guest too, so one guest leaves room for others on their network", async () => {
    const { sfu, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    const mal = (index: number) => ({ ...guestWithPass("mal", slug), sessionId: `tab-${index}` });

    expect(await guesses(sfu, slug, 11, mal)).toEqual([...Array(10).fill(WRONG_CODE), TOO_MANY]);
    expect(await answerTo(sfu, slug, guestWithPass("lee", slug), CODE)).toMatchObject(WATCHING);
  });

  it("keeps its count while nobody is hosting yet, and apart from other webinars", async () => {
    const stores = durable();
    const sfu = await startSfu(stores);
    const { linkSlug, roomId } = await scheduled(stores, { inviteCode: CODE });
    const mal = (index: number) => account("Mal", `tab-${index}`);

    expect(await guesses(sfu, linkSlug, 11, mal)).toEqual([...Array(10).fill(WRONG_CODE), TOO_MANY]);
    const other = await scheduled(stores, { inviteCode: CODE, linkSlug: "other-launch" });
    await hostOf(sfu, roomId);
    expect(await answerTo(sfu, linkSlug, mal(12), CODE)).toEqual(TOO_MANY);
    expect(await answerTo(sfu, other.linkSlug, mal(13), CODE)).toMatchObject(WATCHING);
  });
});

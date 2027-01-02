import { describe, expect, it } from "vitest";
import {
  askLine,
  askLineAfterWaking,
  hearLine,
  isCutOff,
  isWake,
  LINE_ANSWER_MS,
  LINE_PATIENCE_MS,
  LINE_QUIET_MS,
  listenToPath,
  readPathCounters,
  shouldAskLine,
  shouldGiveUpLine,
  type PathHearing,
  type PathTick,
} from "../src/app/lib/call-hearing";

type Second = { asked?: number; heard?: number; state?: string; tookMs?: number; transportId?: string };

const ROUND_TRIP_MS = 30;
const quietSecond = (index: number): Second =>
  index % 3 === 2 ? { asked: 1, heard: 1 } : {};
const healthyCall = (seconds: number) => Array.from({ length: seconds }, (_, index) => quietSecond(index));
const deadAir = (seconds: number): Second[] => [
  ...[{}, {}, { asked: 8 }].slice(0, seconds),
  ...Array.from({ length: Math.max(0, seconds - 3) }, () => ({ asked: 16 })),
];

const listen = (
  seconds: Second[],
  { from = null, roundTripMs = ROUND_TRIP_MS }: { from?: PathHearing | null; roundTripMs?: number } = {},
) => {
  let path: PathHearing | null = from;
  const silent: boolean[] = [];
  let tick: PathTick = {
    transportId: from?.transportId ?? "t1",
    at: from?.at ?? 0,
    counters: from?.counters ?? { asked: 0, heard: 0, roundTripMs },
    connectionState: "connected",
  };
  for (const { asked = 0, heard = 0, state = "connected", tookMs = 1_000, transportId } of seconds) {
    const isReplaced = transportId !== undefined && transportId !== tick.transportId;
    tick = {
      transportId: transportId ?? tick.transportId,
      at: tick.at + tookMs,
      counters: isReplaced
        ? { asked, heard, roundTripMs: 0 }
        : { asked: tick.counters.asked + asked, heard: tick.counters.heard + heard, roundTripMs },
      connectionState: state,
    };
    path = listenToPath(path, tick);
    silent.push(path.isSilent);
  }
  return { path: path!, silent };
};

const OPEN = listen(healthyCall(10)).path;
const firstSilentSecond = (silent: boolean[]) => silent.indexOf(true) + 1;

describe("hearing that a media path went silent", () => {
  const reading = (chosen: string | undefined, inUse: object, spare: object) => [
    { type: "transport", id: "T", selectedCandidatePairId: chosen },
    { type: "candidate-pair", id: "in use", ...inUse },
    { type: "candidate-pair", id: "spare", ...spare },
    { type: "inbound-rtp", id: "R", bytesReceived: 9_000 },
  ];

  it("counts the questions of the pair in use, and what any pair heard", () => {
    const inUse = { requestsSent: 4, responsesReceived: 3, bytesReceived: 100, currentRoundTripTime: 0.2 };
    const spare = { requestsSent: 20, responsesReceived: 1, currentRoundTripTime: 0.9 };
    expect(readPathCounters(reading("in use", inUse, spare))).toEqual({ asked: 4, heard: 104, roundTripMs: 200 });
    expect(readPathCounters(reading(undefined, inUse, spare))).toEqual({ asked: 24, heard: 104, roundTripMs: 900 });
    expect(readPathCounters(reading("gone", inUse, spare))).toEqual({ asked: 24, heard: 104, roundTripMs: 900 });
  });

  const listenToPairs = (seconds: Array<{ chosen?: string; inUse: [number, number]; spare: [number, number] }>) => {
    const sent = ([requestsSent, responsesReceived]: [number, number]) => ({ requestsSent, responsesReceived });
    let path: PathHearing | null = null;
    return seconds.map(({ chosen, inUse, spare }, index) => {
      path = listenToPath(path, {
        transportId: "t1",
        at: index * 1_000,
        counters: readPathCounters(reading(chosen, sent(inUse), sent(spare))),
        connectionState: "connected",
      });
      return path.isSilent;
    });
  };

  it("does not take a spare pair nobody can reach for a silence while the pair in use rests", () => {
    const silent = listenToPairs([
      { chosen: "in use", inUse: [1, 1], spare: [0, 0] },
      { chosen: "in use", inUse: [1, 1], spare: [3, 0] },
      { chosen: "in use", inUse: [1, 1], spare: [6, 0] },
      { chosen: "in use", inUse: [2, 1], spare: [9, 0] },
      { chosen: "in use", inUse: [2, 2], spare: [12, 0] },
    ]);
    expect(silent).not.toContain(true);
  });

  it("hears the path while the browser changes to another pair, and its silence after that", () => {
    const silent = listenToPairs([
      { chosen: "in use", inUse: [10, 10], spare: [1, 0] },
      { inUse: [14, 10], spare: [2, 1] },
      { inUse: [18, 10], spare: [3, 2] },
      { chosen: "spare", inUse: [20, 10], spare: [4, 3] },
      { chosen: "spare", inUse: [20, 10], spare: [5, 3] },
      { chosen: "spare", inUse: [20, 10], spare: [12, 3] },
      { chosen: "spare", inUse: [20, 10], spare: [28, 3] },
    ]);
    expect(silent).toEqual([false, false, false, false, false, false, true]);
  });

  it("knows within four seconds, before the browser says anything", () => {
    const { silent } = listen(deadAir(6), { from: OPEN });
    expect(firstSilentSecond(silent)).toBeGreaterThan(0);
    expect(firstSilentSecond(silent)).toBeLessThanOrEqual(4);
  });

  it.each(["disconnected", "failed"])("takes the browser's word when it says %s", (state) => {
    expect(listen([{ state }], { from: OPEN }).silent).toEqual([true]);
  });

  it("is never fooled by an hour in which only a connectivity check is answered every few seconds", () => {
    expect(listen(healthyCall(3_600), { from: OPEN }).silent).not.toContain(true);
  });

  it("does not call one or two lost checks a silence", () => {
    const lossy = Array.from({ length: 300 }, (_, index) =>
      index % 9 === 8 ? { asked: 1, heard: 1 } : index % 3 === 2 ? { asked: 1 } : {},
    );
    expect(listen(lossy, { from: OPEN }).silent).not.toContain(true);
  });

  it("gives a slow line time to answer", () => {
    const slowAnswers = [{}, { asked: 16 }, { asked: 16 }, { asked: 16 }, { asked: 16, heard: 20 }];
    expect(listen(slowAnswers, { from: OPEN, roundTripMs: 1_500 }).silent).not.toContain(true);
  });

  it("starts over after the laptop hung, because nothing could be heard meanwhile", () => {
    const hang = [{ asked: 30, tookMs: 4_000 }, { asked: 1 }, { asked: 1, heard: 2 }];
    expect(listen(hang, { from: OPEN }).silent).toEqual([false, false, false]);
  });

  it("does not judge a path that never opened", () => {
    const opening = Array.from({ length: 20 }, () => ({ asked: 16, state: "connecting" }));
    expect(listen(opening).silent).not.toContain(true);
    expect(listen([...opening, { state: "failed" }]).silent).not.toContain(true);
  });

  it("keeps the verdict until something is heard, also over a hang", () => {
    const { silent } = listen(
      [...deadAir(5), {}, { tookMs: 30_000 }, {}, { heard: 1 }],
      { from: OPEN },
    );
    expect(silent.slice(3)).toEqual([true, true, true, true, true, false]);
  });

  it("carries the verdict over to a rebuilt transport and drops it once that one connects", () => {
    const cut = listen(deadAir(5), { from: OPEN }).path;
    const { silent } = listen(
      [
        { transportId: "t2", state: "connecting" },
        { transportId: "t2", state: "connecting" },
        { transportId: "t2", state: "connected" },
      ],
      { from: cut },
    );
    expect(silent).toEqual([true, true, false]);
  });
});

describe("what is known of the whole call", () => {
  const SILENT = listen(deadAir(6), { from: OPEN }).path;
  const quietLine = hearLine(0);

  it("is cut off as soon as one open path went silent, whatever the server line says", () => {
    expect(isCutOff({ paths: [OPEN, SILENT], line: hearLine(1_000) }, 1_000)).toBe(true);
    expect(isCutOff({ paths: [OPEN, OPEN], line: hearLine(1_000) }, 1_000)).toBe(false);
  });

  it("is never cut off by a slow server while sound and picture are heard", () => {
    const call = { paths: [OPEN], line: askLine(quietLine, LINE_QUIET_MS) };
    const muchLater = LINE_QUIET_MS + 10 * LINE_PATIENCE_MS;
    expect(isCutOff(call, muchLater)).toBe(false);
    expect(shouldGiveUpLine(call, muchLater)).toBe(false);
  });

  it("asks the server only when no media is heard and a server ping is overdue", () => {
    expect(shouldAskLine({ paths: [], line: quietLine }, LINE_QUIET_MS - 1)).toBe(false);
    expect(shouldAskLine({ paths: [], line: quietLine }, LINE_QUIET_MS)).toBe(true);
    expect(shouldAskLine({ paths: [SILENT], line: quietLine }, LINE_QUIET_MS)).toBe(true);
    expect(shouldAskLine({ paths: [OPEN], line: quietLine }, 60_000)).toBe(false);
    expect(shouldAskLine({ paths: [], line: askLine(quietLine, LINE_QUIET_MS) }, 60_000)).toBe(false);
  });

  it("is cut off for a person without media once the server leaves a question unanswered", () => {
    const call = { paths: [], line: askLine(quietLine, 7_000) };
    expect(isCutOff(call, 7_000 + LINE_ANSWER_MS - 1)).toBe(false);
    expect(isCutOff(call, 7_000 + LINE_ANSWER_MS)).toBe(true);
    expect(isCutOff({ paths: [], line: hearLine(12_000) }, 12_000)).toBe(false);
  });

  it("gives the line up only after a long unanswered question, sooner after waking, and never without one", () => {
    const asked = { paths: [SILENT], line: askLine(quietLine, 7_000) };
    expect(shouldGiveUpLine(asked, 7_000 + LINE_PATIENCE_MS - 1)).toBe(false);
    expect(shouldGiveUpLine(asked, 7_000 + LINE_PATIENCE_MS)).toBe(true);

    const woke = { paths: [SILENT], line: askLineAfterWaking(7_000) };
    expect(shouldGiveUpLine(woke, 7_000 + LINE_ANSWER_MS - 1)).toBe(false);
    expect(shouldGiveUpLine(woke, 7_000 + LINE_ANSWER_MS)).toBe(true);

    expect(shouldGiveUpLine({ paths: [SILENT], line: quietLine }, 600_000)).toBe(false);
  });

  it("does not push the deadline of an open question back when it is asked again", () => {
    const once = askLine(quietLine, 7_000);
    expect(askLine(once, 9_000)).toBe(once);
  });
});

describe("telling a wake from a tab the browser slowed down", () => {
  it.each([
    ["a visible page that ticks every second", 1_000, false, false],
    ["a visible page that stood still for some seconds", 6_000, false, true],
    ["a hidden tab whose timers run once a minute", 60_000, true, false],
    ["a hidden tab on a laptop that slept", 600_000, true, true],
  ])("%s", (_name, gapMs, isHidden, expected) => {
    expect(isWake(gapMs, isHidden)).toBe(expected);
  });
});

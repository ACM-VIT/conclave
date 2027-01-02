import { describe, expect, it, vi } from "vitest";
import type { Server as SocketIOServer } from "socket.io";
import {
  interruptUnfinishedConclaveAnswers,
  trackConclaveAnswerPacket,
  type UnfinishedConclaveAnswers,
} from "../server/socket/conclaveRelayLifecycle.js";
import { stageChannelOf } from "../server/socket/stageChannel.js";

type Emitted = { channelId: string; event: string; payload: unknown };

const fakeIo = () => {
  const emitted: Emitted[] = [];
  const io = {
    to: (channelId: string) => ({
      emit: (event: string, payload: unknown) => {
        emitted.push({ channelId, event, payload });
      },
    }),
  } as unknown as SocketIOServer;
  return { io, emitted };
};

describe("Conclave relay lifecycle", () => {
  it("broadcasts an errored terminal packet when an active asker disconnects", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-11T12:00:00.000Z"));
    const { io, emitted } = fakeIo();
    const unfinishedAnswers: UnfinishedConclaveAnswers = new Map();

    trackConclaveAnswerPacket(unfinishedAnswers, {
      id: "answer-1",
      channelId: "room:one",
      done: false,
    });
    interruptUnfinishedConclaveAnswers(io, unfinishedAnswers);

    expect(emitted).toEqual([
      {
        channelId: stageChannelOf("room:one"),
        event: "conclaveMessage",
        payload: {
          id: "answer-1",
          userId: "conclave-assistant",
          displayName: "Conclave",
          content: "Conclave was interrupted.",
          timestamp: Date.now(),
          done: true,
          errored: true,
        },
      },
    ]);
    expect(unfinishedAnswers.size).toBe(0);
    vi.useRealTimers();
  });

  it("does not interrupt an answer that already relayed a done packet", () => {
    const { io, emitted } = fakeIo();
    const unfinishedAnswers: UnfinishedConclaveAnswers = new Map();

    trackConclaveAnswerPacket(unfinishedAnswers, {
      id: "answer-1",
      channelId: "room:one",
      done: false,
    });
    trackConclaveAnswerPacket(unfinishedAnswers, {
      id: "answer-1",
      channelId: "room:one",
      done: true,
    });
    interruptUnfinishedConclaveAnswers(io, unfinishedAnswers);

    expect(emitted).toEqual([]);
  });

  it("clears active answers so repeated cleanup cannot emit duplicates", () => {
    const { io, emitted } = fakeIo();
    const unfinishedAnswers: UnfinishedConclaveAnswers = new Map();

    trackConclaveAnswerPacket(unfinishedAnswers, {
      id: "answer-1",
      channelId: "room:one",
      done: false,
    });
    interruptUnfinishedConclaveAnswers(io, unfinishedAnswers);
    interruptUnfinishedConclaveAnswers(io, unfinishedAnswers);

    expect(emitted).toHaveLength(1);
  });
});

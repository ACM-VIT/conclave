import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createChessThinker, type ChessThinker, type ChessThinkerOptions } from "../server/games/chessThinker.js";

const scripted = new URL("./fixtures/scripted-chess-worker.ts", import.meta.url);
const MATE_IN_ONE = "7k/1R6/8/8/8/8/8/R3K3 w - - 0 1";

let started = 0;
const countWorker = () => {
  started += 1;
};

const thinkerWith = (options: ChessThinkerOptions = {}) =>
  createChessThinker({ workerUrl: scripted, answerMs: 20_000, ...options });

const ask = (thinker: ChessThinker, fen: string, signal = new AbortController().signal) =>
  thinker.think({ fen, level: "hard", seed: 1, recentFens: [] }, signal);

const echoed = (fen: string) => ({ from: fen, to: fen });

describe("ADR 0060: the chess bot thinks in a worker", () => {
  beforeEach(() => {
    started = 0;
    process.on("worker", countWorker);
  });

  afterEach(() => {
    process.off("worker", countWorker);
  });

  it("finds the bot's move in the shipped worker", async () => {
    expect(await ask(createChessThinker(), MATE_IN_ONE)).toEqual({ from: "a1", to: "a8", promotion: undefined });
  });

  it("starts no worker until the first question, then shares one", async () => {
    const thinker = thinkerWith();
    expect(started).toBe(0);
    expect(await Promise.all([ask(thinker, "a"), ask(thinker, "b"), ask(thinker, "c")])).toEqual(["a", "b", "c"].map(echoed));
    expect(started).toBe(1);
  });

  it.each(["crash", "exit"])("gives up on a question that makes the worker %s, and answers the ones behind it", async (fen) => {
    const thinker = thinkerWith();
    expect(await Promise.all([ask(thinker, fen), ask(thinker, "next")])).toEqual([null, echoed("next")]);
    expect(started).toBe(2);
  });

  it("replaces a worker that never answers", async () => {
    const thinker = thinkerWith({ answerMs: 1_500 });
    expect(await Promise.all([ask(thinker, "stall"), ask(thinker, "next")])).toEqual([null, echoed("next")]);
  });

  it("answers null when the worker cannot start, and tries again for the next question", async () => {
    const thinker = thinkerWith({ workerUrl: new URL("./fixtures/no-such-worker.ts", import.meta.url) });
    expect(await Promise.all([ask(thinker, "a"), ask(thinker, "b")])).toEqual([null, null]);
    expect(started).toBe(1);
    expect(await ask(thinker, "c")).toBeNull();
    expect(started).toBe(2);
  });

  it("never sends a question that was withdrawn while it waited", async () => {
    const thinker = thinkerWith();
    const withdrawn = new AbortController();
    const first = ask(thinker, "a");
    const second = ask(thinker, "crash", withdrawn.signal);
    withdrawn.abort();
    expect(await Promise.all([first, second, ask(thinker, "b")])).toEqual([echoed("a"), null, echoed("b")]);
    expect(started).toBe(1);
  });

  it("does not keep a finished process alive", async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", fileURLToPath(new URL("./fixtures/one-chess-question.ts", import.meta.url)), MATE_IN_ONE],
      { timeout: 15_000 },
    );
    expect(stdout.trim()).toBe("moved");
  }, 20_000);

  it("lets an idle worker go and starts another when a game needs it", async () => {
    const thinker = thinkerWith({ idleMs: 0 });
    expect(await ask(thinker, "a")).toEqual(echoed("a"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await ask(thinker, "b")).toEqual(echoed("b"));
    expect(started).toBe(2);
  });
});

import { Worker } from "node:worker_threads";
import { Logger } from "../../utilities/loggers.js";
import type { BotLevel, BotMove } from "./chessBot.js";

export type ChessQuestion = { fen: string; level: BotLevel; seed: number; recentFens: readonly string[] };

export type FromChessWorker = { type: "ready" } | { type: "answer"; move: BotMove | null };

export type ChessThinker = {
  think: (question: ChessQuestion, signal: AbortSignal) => Promise<BotMove | null>;
};

type Job = { question: ChessQuestion; settle: (move: BotMove | null) => void };

export type ChessThinkerOptions = {
  workerUrl?: URL;
  bootMs?: number;
  answerMs?: number;
  idleMs?: number;
};

const HEAP = { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 };

export const createChessThinker = ({
  workerUrl = new URL("./chessWorker.ts", import.meta.url),
  bootMs = 10_000,
  answerMs = 2_000,
  idleMs = 5 * 60_000,
}: ChessThinkerOptions = {}): ChessThinker => {
  let worker: Worker | null = null;
  let ready = false;
  let running: Job | null = null;
  let waiting: Job[] = [];
  let timer: NodeJS.Timeout | undefined;

  const arm = (ms: number, act: () => void): void => {
    clearTimeout(timer);
    timer = setTimeout(act, ms);
    timer.unref();
  };

  const retire = (): void => {
    clearTimeout(timer);
    const old = worker;
    worker = null;
    ready = false;
    void old?.terminate();
  };

  const fail = (why: string, error?: unknown): void => {
    Logger.error(`[Games] Chess worker ${why}`, error);
    const lost = ready ? [] : waiting.splice(0);
    if (running) lost.push(running);
    running = null;
    retire();
    for (const job of lost) job.settle(null);
    pump();
  };

  const start = (): void => {
    let started: Worker;
    try {
      started = new Worker(workerUrl, { resourceLimits: HEAP });
    } catch (error) {
      fail("could not start", error);
      return;
    }
    worker = started;
    started.unref();
    started.on("message", (message: FromChessWorker) => {
      if (worker !== started) return;
      if (message.type === "ready") {
        ready = true;
      } else {
        const job = running;
        running = null;
        job?.settle(message.move);
      }
      pump();
    });
    started.on("error", (error) => {
      if (worker === started) fail("crashed", error);
    });
    started.on("exit", () => {
      if (worker === started) fail("exited");
    });
    arm(bootMs, () => fail("did not start in time"));
  };

  const pump = (): void => {
    if (running) return;
    if (!worker) {
      if (waiting.length > 0) start();
      return;
    }
    if (!ready) return;
    const job = waiting.shift();
    if (!job) {
      arm(idleMs, retire);
      return;
    }
    running = job;
    arm(answerMs, () => fail("did not answer in time"));
    worker.postMessage(job.question);
  };

  return {
    think: (question, signal) =>
      new Promise((settle) => {
        const job: Job = { question, settle };
        signal.addEventListener("abort", () => {
          waiting = waiting.filter((other) => other !== job);
          settle(null);
        }, { once: true });
        waiting.push(job);
        pump();
      }),
  };
};

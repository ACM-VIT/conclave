import { Worker } from "node:worker_threads";
import type {
  EngineAnswers,
  EngineNews,
  EngineOrder,
  EngineQuestion,
  EngineSettings,
  FromEngine,
  ToEngine,
} from "./engineProtocol.js";

const HEAP = { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64 };
const ANSWER_WITHIN_MS = 60_000;

export type EngineLine = { post: (message: ToEngine) => void; hangUp: () => void };

export type OpenEngineLine = (
  settings: EngineSettings,
  heard: { onMessage: (message: FromEngine) => void; onLost: (reason: string) => void },
) => EngineLine;

const openWorkerLine: OpenEngineLine = (settings, { onMessage, onLost }) => {
  const worker = new Worker(new URL("./engineWorker.ts", import.meta.url), {
    workerData: settings,
    resourceLimits: HEAP,
  });
  worker.on("message", onMessage);
  worker.on("error", (error) => onLost(error instanceof Error ? error.message : String(error)));
  worker.on("exit", (code) => onLost(`the worker exited (${code})`));
  worker.unref();
  return {
    post: (message) => worker.postMessage(message),
    hangUp: () => void worker.terminate(),
  };
};

type Waiting = { settle: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class EngineLink {
  private line: EngineLine | null = null;
  private readonly waiting = new Map<number, Waiting>();
  private lastCall = 0;

  constructor(
    private readonly settings: () => EngineSettings,
    private readonly events: { onNews: (news: EngineNews) => void; onLost: (reason: string) => void },
    private readonly openLine: OpenEngineLine = openWorkerLine,
  ) {}

  order(order: EngineOrder): void {
    this.line?.post(order);
  }

  async ask<Question extends EngineQuestion>(question: Question): Promise<EngineAnswers[Question["type"]]> {
    const line = (this.line ??= this.open());
    const call = (this.lastCall += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(call);
        reject(new Error("The shared browser did not answer in time"));
      }, ANSWER_WITHIN_MS);
      this.waiting.set(call, { settle: resolve as (value: unknown) => void, reject, timer });
      line.post({ ...question, call });
    });
  }

  close(): void {
    this.lose("it was closed");
  }

  private open(): EngineLine {
    const line = this.openLine(this.settings(), {
      onMessage: (message) => {
        if (this.line === line) this.hear(message);
      },
      onLost: (reason) => {
        if (this.line !== line) return;
        this.lose(reason);
        this.events.onLost(reason);
      },
    });
    return line;
  }

  private lose(reason: string): void {
    this.line?.hangUp();
    this.line = null;
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(new Error(`The shared browser engine stopped: ${reason}`));
    }
    this.waiting.clear();
  }

  private hear(message: FromEngine): void {
    if (message.type !== "answer" && message.type !== "failure") {
      this.events.onNews(message);
      return;
    }
    const waiting = this.waiting.get(message.call);
    if (!waiting) return;
    this.waiting.delete(message.call);
    clearTimeout(waiting.timer);
    if (message.type === "answer") waiting.settle(message.value);
    else waiting.reject(new Error(message.message));
  }
}

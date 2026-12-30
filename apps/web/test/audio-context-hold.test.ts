import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIO_CONTEXT_IDLE_MS, holdAudioContext } from "../src/app/lib/audio-context-hold";

const ENGINE_DELAY_MS = 40;

class FakeContext {
  state: AudioContextState = "suspended";
  calls: string[] = [];
  resumeWorks = true;
  suspendWorks = true;
  delay = ENGINE_DELAY_MS;
  private queue: Promise<void> = Promise.resolve();

  private change(call: string, state: AudioContextState, works: () => boolean) {
    this.calls.push(call);
    const done = this.queue.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, this.delay));
      if (!works()) throw new Error(`${call} refused`);
      if (this.state !== "closed") this.state = state;
    });
    this.queue = done.catch(() => {});
    return done;
  }

  resume() {
    return this.change("resume", "running", () => this.resumeWorks);
  }

  suspend() {
    return this.change("suspend", "suspended", () => this.suspendWorks);
  }
}

const setUp = () => {
  const context = new FakeContext();
  return { context, hold: () => holdAudioContext(context as unknown as AudioContext) };
};

const settle = () => vi.advanceTimersByTimeAsync(ENGINE_DELAY_MS * 4);
const beIdle = () => vi.advanceTimersByTimeAsync(AUDIO_CONTEXT_IDLE_MS + ENGINE_DELAY_MS * 4);

describe("holding the sound engine awake", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sleeps after the last hold goes, and only after the idle time", async () => {
    const { context, hold } = setUp();
    const first = hold();
    const second = hold();
    await settle();
    first.release();
    first.release();
    await beIdle();
    expect(context.state).toBe("running");

    second.release();
    await vi.advanceTimersByTimeAsync(AUDIO_CONTEXT_IDLE_MS - 1);
    expect(context.calls).not.toContain("suspend");
    await beIdle();
    expect(context.state).toBe("suspended");
  });

  it("is running before a sound after a long silence is told to start", async () => {
    const { context, hold } = setUp();
    hold().release();
    await beIdle();
    expect(context.state).toBe("suspended");

    const states: string[] = [];
    void hold().ready.then(() => states.push(context.state));
    await settle();
    expect(states).toEqual(["running"]);
  });

  it("waits for the wake-up when a sound arrives while the engine is falling asleep", async () => {
    const { context, hold } = setUp();
    const first = hold();
    await settle();
    first.release();
    await vi.advanceTimersByTimeAsync(AUDIO_CONTEXT_IDLE_MS);
    expect(context.state).toBe("running");
    expect(context.calls.at(-1)).toBe("suspend");

    let readyAt = 0;
    const start = Date.now();
    const second = hold();
    void second.ready.then(() => {
      readyAt = Date.now() - start;
    });
    await settle();
    expect(readyAt).toBe(ENGINE_DELAY_MS * 2);
    expect(context.state).toBe("running");
    await beIdle();
    expect(context.state).toBe("running");
  });

  it("keeps the engine awake when another sound starts within the idle time", async () => {
    const { context, hold } = setUp();
    const first = hold();
    await settle();
    first.release();
    await vi.advanceTimersByTimeAsync(AUDIO_CONTEXT_IDLE_MS - 1);
    hold();
    await beIdle();
    expect(context.state).toBe("running");
    expect(context.calls).toEqual(["resume"]);
  });

  it("tries again after the browser refused to wake it", async () => {
    const { context, hold } = setUp();
    context.resumeWorks = false;
    const refused = hold();
    const outcome = refused.ready.then(
      () => "ready",
      () => "refused",
    );
    await settle();
    expect(await outcome).toBe("refused");
    refused.release();

    context.resumeWorks = true;
    const next = hold();
    await settle();
    await expect(next.ready).resolves.toBeUndefined();
    expect(context.state).toBe("running");
  });

  it("sleeps again when the browser wakes it after the last hold has gone", async () => {
    const { context, hold } = setUp();
    context.delay = AUDIO_CONTEXT_IDLE_MS * 2;
    hold().release();
    await vi.advanceTimersByTimeAsync(context.delay);
    expect(context.state).toBe("running");
    context.delay = ENGINE_DELAY_MS;
    await beIdle();
    expect(context.state).toBe("suspended");
    expect(context.calls).toEqual(["resume", "suspend"]);
  });

  it("does not take a refused sleep for a sleeping engine", async () => {
    const { context, hold } = setUp();
    context.suspendWorks = false;
    hold().release();
    await beIdle();
    expect(context.calls).toEqual(["resume", "suspend"]);
    hold();
    await settle();
    expect(context.calls).toEqual(["resume", "suspend"]);
  });

  it("leaves a closed engine alone", async () => {
    const { context, hold } = setUp();
    const first = hold();
    await settle();
    first.release();
    context.state = "closed";
    await beIdle();
    expect(context.calls).toEqual(["resume"]);
  });
});

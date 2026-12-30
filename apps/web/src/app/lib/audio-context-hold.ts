export const AUDIO_CONTEXT_IDLE_MS = 3_000;

type HoldState = {
  holds: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  putToSleep: boolean;
};

export type AudioContextHold = {
  ready: Promise<void>;
  release: () => void;
};

const holdStates = new WeakMap<AudioContext, HoldState>();

const getHoldState = (context: AudioContext) => {
  let state = holdStates.get(context);
  if (!state) {
    state = { holds: 0, idleTimer: null, putToSleep: false };
    holdStates.set(context, state);
  }
  return state;
};

const sleepWhenIdle = (context: AudioContext, state: HoldState) => {
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    if (context.state !== "running") return;
    state.putToSleep = true;
    context.suspend().catch(() => {
      state.putToSleep = false;
    });
  }, AUDIO_CONTEXT_IDLE_MS);
};

const wake = async (context: AudioContext, state: HoldState) => {
  if (context.state === "running" && !state.putToSleep) return;
  await context.resume();
  state.putToSleep = false;
  if (state.holds === 0 && state.idleTimer === null) sleepWhenIdle(context, state);
};

export const holdAudioContext = (context: AudioContext): AudioContextHold => {
  const state = getHoldState(context);
  state.holds += 1;
  if (state.idleTimer !== null) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
  let released = false;
  return {
    ready: wake(context, state),
    release: () => {
      if (released) return;
      released = true;
      state.holds -= 1;
      if (state.holds === 0) sleepWhenIdle(context, state);
    },
  };
};

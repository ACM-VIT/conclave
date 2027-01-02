import { microphoneKey } from "./device-changes";
import { openMicrophoneTap } from "./microphone-tap";

const CHECK_MS = 250;
const SILENT_MS = 5_000;
const SILENT_GATE_MS = 60_000;
const STALLED_MS = 2_000;
const PAUSES_OF_A_GATE = 3;
const PAUSES_WITHIN_MS = 30_000;

export type MicrophoneSound = "heard" | "silent" | "unknown";

type Habit = { pausedAt: number[]; patienceMs: number };

const habits = new Map<string, Habit>();

const habitOf = (microphone: string): Habit => habits.get(microphone) ?? { pausedAt: [], patienceMs: SILENT_MS };

const afterSilence = ({ pausedAt, patienceMs }: Habit, silentMs: number): Habit => {
  if (patienceMs > SILENT_MS) return { pausedAt, patienceMs: Math.max(patienceMs, 2 * silentMs) };
  if (silentMs >= SILENT_MS) return { pausedAt, patienceMs };
  const now = performance.now();
  const recent = [...pausedAt.filter((at) => now - at < PAUSES_WITHIN_MS), now];
  return { pausedAt: recent, patienceMs: recent.length < PAUSES_OF_A_GATE ? SILENT_MS : SILENT_GATE_MS };
};

export const watchSilentMicrophone = (
  microphone: MediaStreamTrack,
  onChange: (sound: MicrophoneSound) => void,
): (() => void) => {
  const tap = openMicrophoneTap(microphone);
  const key = microphoneKey(microphone);
  let silentMs = 0;
  let stalledMs = 0;
  let last: MicrophoneSound | null = null;

  const judge = (): MicrophoneSound | null => {
    const samples = microphone.muted ? null : tap.read();
    if (!samples?.length) {
      stalledMs += CHECK_MS;
      if (stalledMs < STALLED_MS) return null;
      silentMs = 0;
      return microphone.muted ? "silent" : "unknown";
    }
    stalledMs = 0;
    if (samples.some((sample) => sample !== 0)) {
      if (silentMs > 0) habits.set(key, afterSilence(habitOf(key), silentMs));
      silentMs = 0;
      return "heard";
    }
    silentMs += CHECK_MS;
    return silentMs >= habitOf(key).patienceMs ? "silent" : null;
  };

  const timer = window.setInterval(() => {
    const sound = judge();
    if (sound === null || sound === last) return;
    last = sound;
    onChange(sound);
  }, CHECK_MS);
  return () => {
    window.clearInterval(timer);
    tap.close();
  };
};

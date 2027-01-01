import { openMicrophoneTap } from "./microphone-tap";

const CHECK_MS = 250;
const SILENT_MS = 5_000;
const HALTED_MS = 2_000;
const PAUSES_OF_A_GATE = 3;

const pausesByMicrophone = new Map<string, number>();

export const watchSilentMicrophone = (
  microphone: MediaStreamTrack,
  onChange: (isSilent: boolean) => void,
): (() => void) => {
  const tap = openMicrophoneTap(microphone);
  let silentMs = 0;
  let haltedMs = 0;
  let wasSilent: boolean | null = null;

  const judge = (): boolean | null => {
    haltedMs = microphone.muted ? haltedMs + CHECK_MS : 0;
    if (microphone.muted) return haltedMs >= HALTED_MS || null;
    const samples = tap.read();
    if (!samples?.length) return null;
    const pauses = pausesByMicrophone.get(microphone.label) ?? 0;
    if (samples.some((sample) => sample !== 0)) {
      if (silentMs > 0 && silentMs < SILENT_MS) pausesByMicrophone.set(microphone.label, pauses + 1);
      silentMs = 0;
      return false;
    }
    silentMs += CHECK_MS;
    return (silentMs >= SILENT_MS && pauses < PAUSES_OF_A_GATE) || null;
  };

  const timer = window.setInterval(() => {
    const isSilent = document.hidden ? null : judge();
    if (isSilent === null || isSilent === wasSilent) return;
    wasSilent = isSilent;
    onChange(isSilent);
  }, CHECK_MS);
  return () => {
    window.clearInterval(timer);
    tap.close();
  };
};

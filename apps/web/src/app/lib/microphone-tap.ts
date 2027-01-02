import { captureGeneration, holdClone } from "./media-captures";
import { getNoiseCancellationContext } from "./noise-cancellation";

const WINDOW = 32_768;

export type MicrophoneTap = {
  read: () => Float32Array | null;
  close: () => void;
};

const openSilentContext = (sampleRate: number | undefined): AudioContext => {
  const options: AudioContextOptions & { sinkId: { type: "none" } } = {
    latencyHint: "playback",
    sampleRate,
    sinkId: { type: "none" },
  };
  return new AudioContext(options);
};

export const openMicrophoneTap = (microphone: MediaStreamTrack, sampleRate?: number): MicrophoneTap => {
  const ear = holdClone(microphone, captureGeneration());
  const closing = [() => ear.stop()];
  const close = () => closing.splice(0).forEach((undo) => undo());
  try {
    ear.enabled = true;
    const callContext = getNoiseCancellationContext(microphone);
    const context = callContext ?? openSilentContext(sampleRate);
    if (!callContext) closing.push(() => void context.close().catch(() => {}));
    const analyser = context.createAnalyser();
    analyser.fftSize = WINDOW;
    const source = context.createMediaStreamSource(new MediaStream([ear]));
    closing.push(() => source.disconnect());
    source.connect(analyser);

    const wake = () => {
      if (context.state !== "running" && context.state !== "closed") void context.resume().catch(() => {});
    };
    context.addEventListener("statechange", wake);
    microphone.addEventListener("unmute", wake);
    closing.push(() => {
      context.removeEventListener("statechange", wake);
      microphone.removeEventListener("unmute", wake);
    });
    wake();

    const latest = new Float32Array(WINDOW);
    const now = () => Math.round(context.currentTime * context.sampleRate);
    let readUntil = now();
    return {
      read: () => {
        if (context.state !== "running" || ear.readyState === "ended") return null;
        const end = now();
        const fresh = Math.min(WINDOW, end - readUntil);
        readUntil = end;
        analyser.getFloatTimeDomainData(latest);
        return latest.slice(WINDOW - fresh);
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
};

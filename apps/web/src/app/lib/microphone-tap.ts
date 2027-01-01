import { captureGeneration, holdClone } from "./media-captures";

const WINDOW = 32_768;

export type MicrophoneTap = {
  read: () => Float32Array | null;
  close: () => void;
};

export const openMicrophoneTap = (microphone: MediaStreamTrack, sampleRate?: number): MicrophoneTap => {
  const ear = holdClone(microphone, captureGeneration());
  ear.enabled = true;
  const options: AudioContextOptions & { sinkId: { type: "none" } } = {
    latencyHint: "playback",
    sampleRate,
    sinkId: { type: "none" },
  };
  const context = new AudioContext(options);
  const analyser = context.createAnalyser();
  analyser.fftSize = WINDOW;
  context.createMediaStreamSource(new MediaStream([ear])).connect(analyser);
  void context.resume().catch(() => {});

  const latest = new Float32Array(WINDOW);
  let readUntil = 0;
  return {
    read: () => {
      if (context.state !== "running" || ear.readyState === "ended") return null;
      const end = Math.round(context.currentTime * context.sampleRate);
      const fresh = Math.min(WINDOW, end - readUntil);
      readUntil = end;
      analyser.getFloatTimeDomainData(latest);
      return latest.slice(WINDOW - fresh);
    },
    close: () => {
      ear.stop();
      void context.close().catch(() => {});
    },
  };
};

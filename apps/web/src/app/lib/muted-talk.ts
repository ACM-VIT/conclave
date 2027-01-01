import { openMicrophoneTap } from "./microphone-tap";
import { loadSpeechProbability } from "./speech-probability";
import { createTalkDetector, TALK_SAMPLE_RATE } from "./talk-detector";

const CHECK_MS = 100;

export const watchMutedTalk = (
  microphone: MediaStreamTrack,
  loudspeakerLevel: () => number,
  onTalk: () => void,
): (() => void) => {
  let stop = () => {};
  let isStopped = false;
  void loadSpeechProbability()
    .then((speechProbability) => {
      if (isStopped) return;
      const tap = openMicrophoneTap(microphone, TALK_SAMPLE_RATE);
      const isTalking = createTalkDetector(speechProbability);
      const timer = window.setInterval(() => {
        const samples = document.hidden ? null : tap.read();
        if (samples && isTalking(samples, loudspeakerLevel())) onTalk();
      }, CHECK_MS);
      stop = () => {
        window.clearInterval(timer);
        tap.close();
      };
    })
    .catch((error: unknown) => console.warn("[Meets] Nobody is told about talking while muted:", error));
  return () => {
    isStopped = true;
    stop();
  };
};

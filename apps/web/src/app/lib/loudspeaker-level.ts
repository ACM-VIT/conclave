export const createLoudspeakerMeter = () => {
  const lastPlayed = new WeakMap<RTCRtpReceiver, number>();
  return (receivers: readonly RTCRtpReceiver[]): number =>
    receivers.reduce((loudest, receiver) => {
      const [playing] = receiver.getSynchronizationSources();
      if (!playing || lastPlayed.get(receiver) === playing.rtpTimestamp) return loudest;
      lastPlayed.set(receiver, playing.rtpTimestamp);
      return Math.max(loudest, playing.audioLevel ?? 0);
    }, 0);
};

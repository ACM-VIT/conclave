export type CameraFrames = { read: () => number | null; close: () => void };

type TrackWithStats = MediaStreamTrack & { stats?: { totalFrames?: number } | null };

const countOf = (track: TrackWithStats): number | null => track.stats?.totalFrames ?? null;

let hasCountedOnVideo = false;

const countOnVideo = (track: MediaStreamTrack): CameraFrames => {
  const video = document.createElement("video");
  if (!video.requestVideoFrameCallback) return { read: () => null, close: () => {} };
  let frames = 0;
  let isRendered = false;
  const onFrame = () => {
    frames += 1;
    frameRequest = video.requestVideoFrameCallback(onFrame);
  };
  const onRender = () => {
    isRendered = true;
  };
  let frameRequest = video.requestVideoFrameCallback(onFrame);
  let renderRequest = requestAnimationFrame(onRender);
  const play = () => void video.play().catch(() => {});
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  play();

  return {
    read: () => {
      hasCountedOnVideo ||= frames > 0;
      if (!isRendered) return null;
      isRendered = false;
      renderRequest = requestAnimationFrame(onRender);
      if (video.paused && !track.muted) {
        play();
        return null;
      }
      return track.enabled && (hasCountedOnVideo || track.muted) ? frames : null;
    },
    close: () => {
      video.cancelVideoFrameCallback(frameRequest);
      cancelAnimationFrame(renderRequest);
      video.srcObject = null;
    },
  };
};

export const countCameraFrames = (track: MediaStreamTrack): CameraFrames =>
  countOf(track) === null
    ? countOnVideo(track)
    : { read: () => (track.enabled ? countOf(track) : null), close: () => {} };

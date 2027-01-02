"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  effectsWithoutPicture,
  getBackgroundPicture,
  isBackgroundPictureMissing,
  loadBackgroundPicture,
  subscribeToBackgroundPictures,
} from "../lib/background-pictures";
import { keepTrying } from "../lib/keep-trying";
import type { VideoEffectsState } from "../lib/video-effects";

export function useEffectsToRun(chosen: VideoEffectsState): VideoEffectsState {
  const { background, customBackgroundId, customBackgroundDataUrl } = chosen;
  const picture = useMemo(
    () => getBackgroundPicture({ background, customBackgroundId, customBackgroundDataUrl }),
    [background, customBackgroundId, customBackgroundDataUrl],
  );
  const readMissing = () => isBackgroundPictureMissing(picture);
  const isMissing = useSyncExternalStore(subscribeToBackgroundPictures, readMissing, readMissing);

  useEffect(() => {
    if (picture) return keepTrying(() => loadBackgroundPicture(picture));
  }, [picture]);

  return useMemo(() => (isMissing ? effectsWithoutPicture(chosen) : chosen), [chosen, isMissing]);
}

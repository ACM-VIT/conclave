"use client";

import { useCallback, useEffect, useEffectEvent, useState, type RefObject } from "react";
import {
  CAMERA_CHECK_MS,
  createCameraWatch,
  type CameraSight,
  type CameraWatch,
  type WatchedCall,
} from "../lib/camera-watch";
import { isLikelyMobileOrTabletNavigator } from "../lib/network-information";

export const NO_PICTURE_FROM_CAMERA = "No picture from your camera";

export type StoppedCamera = {
  isStopped: boolean;
  isTold: boolean;
  isShown: boolean;
  hasOtherCamera: boolean;
  tryAgain: () => void;
  dismiss: () => void;
};

const countCameras = async (): Promise<number> => {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(({ kind, deviceId }) => kind === "videoinput" && deviceId).length;
};

const isPutAwayOnPhone = () => document.hidden && isLikelyMobileOrTabletNavigator();

export function useStoppedCamera({
  watchRef,
  isCameraOn,
  ...call
}: Omit<WatchedCall, "onSight"> & {
  watchRef: RefObject<CameraWatch | null>;
  isCameraOn: boolean;
}): StoppedCamera {
  const [sight, setSight] = useState<CameraSight>("fine");
  const [isDismissed, setIsDismissed] = useState(false);
  const [hasOtherCamera, setHasOtherCamera] = useState(false);
  const mayLook = useEffectEvent(() => call.mayLook() && !isPutAwayOnPhone());
  const camera = useEffectEvent(call.camera);
  const isOpeningElsewhere = useEffectEvent(call.isOpeningElsewhere);
  const letGo = useEffectEvent(call.letGo);
  const open = useEffectEvent(call.open);
  const isStillWanted = useEffectEvent(call.isStillWanted);
  const discard = useEffectEvent(call.discard);
  const take = useEffectEvent(call.take);
  const onOpenFailed = useEffectEvent(call.onOpenFailed);

  useEffect(() => {
    if (!isCameraOn) return;
    const watch = createCameraWatch({
      mayLook: () => mayLook(),
      camera: () => camera(),
      isOpeningElsewhere: () => isOpeningElsewhere(),
      letGo: (stopped) => letGo(stopped),
      open: () => open(),
      isStillWanted: (track) => isStillWanted(track),
      discard: (track) => discard(track),
      take: (track) => take(track),
      onOpenFailed: (error) => onOpenFailed(error),
      onSight: (next) => {
        setSight(next);
        if (next === "fine") setIsDismissed(false);
        else countCameras().then((count) => setHasOtherCamera(count > 1), () => {});
      },
    });
    const interval = window.setInterval(watch.check, CAMERA_CHECK_MS);
    let isAway = false;
    const leave = () => {
      isAway = true;
    };
    const lookIfBack = () => {
      if (document.hidden) return leave();
      if (isAway) watch.wake();
      isAway = false;
    };
    window.addEventListener("blur", leave);
    window.addEventListener("focus", lookIfBack);
    document.addEventListener("visibilitychange", lookIfBack);
    watchRef.current = watch;
    return () => {
      watchRef.current = null;
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", lookIfBack);
      document.removeEventListener("visibilitychange", lookIfBack);
      window.clearInterval(interval);
      watch.close();
    };
  }, [isCameraOn, watchRef]);

  const tryAgain = useCallback(() => watchRef.current?.retry(), [watchRef]);
  const dismiss = useCallback(() => setIsDismissed(true), []);
  const isTold = sight === "told";
  return { isStopped: sight !== "fine", isTold, isShown: isTold && !isDismissed, hasOtherCamera, tryAgain, dismiss };
}

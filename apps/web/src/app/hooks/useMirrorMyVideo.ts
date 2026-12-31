"use client";

import { useSyncExternalStore } from "react";
import {
  readMirrorMyVideo,
  subscribeMirrorMyVideo,
} from "../lib/mirror-my-video";

const getServerSnapshot = () => true;

export const useMirrorMyVideo = (): boolean =>
  useSyncExternalStore(
    subscribeMirrorMyVideo,
    readMirrorMyVideo,
    getServerSnapshot,
  );

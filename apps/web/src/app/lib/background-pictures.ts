import {
  BACKGROUND_ASSET_PATHS,
  LOST_BACKGROUND,
  type VideoEffectsState,
} from "./video-effects";

const LATE_AFTER_MS = 5000;

export type BackgroundPicture = { key: string; src: string | null };

type PictureChoice = Pick<
  VideoEffectsState,
  "background" | "customBackgroundId" | "customBackgroundDataUrl"
>;

type PictureEntry = {
  image: HTMLImageElement | null;
  loading: Promise<void> | null;
  isMissing: boolean;
};

const entries = new Map<string, PictureEntry>();
const listeners = new Set<() => void>();

const setMissing = (entry: PictureEntry, isMissing: boolean) => {
  entry.isMissing = isMissing;
  listeners.forEach((listener) => listener());
};

const hashString = (value: string) => {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
};

export const subscribeToBackgroundPictures = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getBackgroundPicture = ({
  background,
  customBackgroundId,
  customBackgroundDataUrl: src,
}: PictureChoice): BackgroundPicture | null => {
  if (background === "custom") {
    const name = customBackgroundId ?? (src ? `${src.length}:${hashString(src)}` : "unknown");
    return { key: `custom:${name}`, src };
  }
  const path = (BACKGROUND_ASSET_PATHS as Partial<Record<string, string>>)[background];
  return path ? { key: path, src: path } : null;
};

export const isBackgroundPictureMissing = (picture: BackgroundPicture | null) =>
  picture !== null && (picture.src === null || entries.get(picture.key)?.isMissing === true);

export const getLoadedBackgroundPicture = (picture: BackgroundPicture | null) =>
  (picture && entries.get(picture.key)?.image) ?? null;

export const loadBackgroundPicture = ({ key, src }: BackgroundPicture): Promise<void> => {
  if (src === null || typeof window === "undefined") return Promise.resolve();
  const entry = entries.get(key) ?? { image: null, loading: null, isMissing: false };
  entries.set(key, entry);
  if (entry.image) return Promise.resolve();
  if (entry.loading) return entry.loading;

  const image = new Image();
  image.decoding = "async";
  image.loading = "eager";
  const late = setTimeout(() => setMissing(entry, true), LATE_AFTER_MS);
  entry.loading = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`The background picture ${key} did not load.`));
    image.src = src;
  })
    .then(() => image.decode())
    .then(
      () => {
        entry.image = image;
        setMissing(entry, false);
      },
      (error) => {
        setMissing(entry, true);
        throw error;
      },
    )
    .finally(() => {
      clearTimeout(late);
      entry.loading = null;
    });
  return entry.loading;
};

export const effectsWithoutPicture = (effects: VideoEffectsState): VideoEffectsState => ({
  ...effects,
  background: LOST_BACKGROUND,
});

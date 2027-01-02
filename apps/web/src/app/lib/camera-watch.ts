import { countCameraFrames, type CameraFrames } from "./camera-frames";

export const CAMERA_CHECK_MS = 500;

const WITHOUT_PICTURES_MS = 5_000;
const STEADY_MS = 10_000;
const PAGE_SLEPT_MS = 3_000;
const UNJUDGED_MS = 1_000;
const NOT_GIVING_MS = 1_500;
const WAITS_MS = [2_000, 5_000, 10_000, 20_000, 40_000];

export type CameraSight = "fine" | "stopped" | "told";

export type WatchedCall = {
  mayLook: () => boolean;
  camera: () => MediaStreamTrack | null;
  isOpeningElsewhere: () => boolean;
  letGo: (stopped: MediaStreamTrack | null) => void;
  open: () => Promise<MediaStreamTrack>;
  isStillWanted: (track: MediaStreamTrack) => boolean;
  discard: (track: MediaStreamTrack) => void;
  take: (track: MediaStreamTrack) => void;
  onOpenFailed: (error: unknown) => void;
  onSight: (sight: CameraSight) => void;
};

export type CameraWatch = {
  check: () => void;
  wake: () => void;
  retry: () => void;
  givesPictures: () => boolean;
  close: () => void;
};

type Watched = {
  track: MediaStreamTrack;
  counter: CameraFrames;
  frames: number;
  isJudged: boolean;
  openedAtMs: number;
  pictureAtMs: number;
};

type Outage = {
  toldFromMs: number;
  nextTryMs: number;
  attempt: symbol | null;
  opened: Watched | null;
};

const watchTrack = (track: MediaStreamTrack, now: number): Watched => ({
  track,
  counter: countCameraFrames(track),
  frames: 0,
  isJudged: false,
  openedAtMs: now,
  pictureAtMs: now,
});

const judgedAtMs = (opened: Watched | null): number => (opened ? opened.openedAtMs + WITHOUT_PICTURES_MS : 0);

const look = (watched: Watched, now: number): void => {
  const frames = watched.counter.read();
  watched.isJudged = frames !== null;
  if (frames === null || frames > watched.frames) watched.pictureAtMs = now;
  watched.frames = frames ?? watched.frames;
};

export const createCameraWatch = (call: WatchedCall): CameraWatch => {
  let watched: Watched | null = null;
  let outage: Outage | null = null;
  let tries = 0;
  let checkedAtMs = performance.now();
  let sight: CameraSight = "fine";

  const show = (next: CameraSight) => {
    if (next === sight) return;
    sight = next;
    call.onSight(next);
  };

  const waitAfterTries = () => (tries === 0 ? 0 : (WAITS_MS[tries - 1] ?? Number.POSITIVE_INFINITY));

  const discardOpened = (current: Outage) => {
    if (!current.opened) return;
    current.opened.counter.close();
    call.discard(current.opened.track);
    current.opened = null;
  };

  const resumeWith = (next: Watched | null) => {
    if (outage && outage.opened !== next) discardOpened(outage);
    outage = null;
    watched = next;
    show("fine");
  };

  const tryAgain = (current: Outage) => {
    discardOpened(current);
    tries += 1;
    const attempt = Symbol();
    current.attempt = attempt;
    current.nextTryMs = Number.POSITIVE_INFINITY;
    const isWanted = () => outage === current && current.attempt === attempt;
    const settle = (opened: Watched | null) => {
      current.attempt = null;
      current.opened = opened;
      current.nextTryMs = Math.max(performance.now() + waitAfterTries(), judgedAtMs(opened));
    };
    call.open().then(
      (track) => {
        if (!isWanted()) {
          call.discard(track);
          return;
        }
        settle(watchTrack(track, performance.now()));
        check();
      },
      (error: unknown) => {
        if (!isWanted()) return;
        settle(null);
        call.onOpenFailed(error);
      },
    );
  };

  const stop = (now: number) => {
    const stopped = watched?.track ?? null;
    watched?.counter.close();
    watched = null;
    outage = { toldFromMs: now + WITHOUT_PICTURES_MS, nextTryMs: now + waitAfterTries(), attempt: null, opened: null };
    call.letGo(stopped);
    show("stopped");
  };

  const watchCamera = (camera: MediaStreamTrack, now: number, hasSlept: boolean) => {
    if (watched?.track !== camera) {
      watched?.counter.close();
      watched = watchTrack(camera, now);
    }
    look(watched, now);
    if (hasSlept) watched.pictureAtMs = now;
    if (now - watched.openedAtMs >= STEADY_MS && watched.pictureAtMs === now) tries = 0;
    if (now - watched.pictureAtMs >= WITHOUT_PICTURES_MS) stop(now);
  };

  const handleOutage = (current: Outage, now: number) => {
    if (current.opened && !call.isStillWanted(current.opened.track)) {
      discardOpened(current);
      current.nextTryMs = now;
    }
    const { opened } = current;
    if (opened) {
      look(opened, now);
      const mayBeGood = !opened.track.muted && now - opened.openedAtMs >= UNJUDGED_MS;
      if (opened.isJudged ? opened.frames > 0 : mayBeGood) {
        resumeWith(opened);
        call.take(opened.track);
        return;
      }
    }
    if (now >= current.nextTryMs) tryAgain(current);
    if (now >= current.toldFromMs) show("told");
  };

  const check = () => {
    if (!call.mayLook()) return;
    const now = performance.now();
    const hasSlept = now - checkedAtMs > PAGE_SLEPT_MS;
    checkedAtMs = now;
    const camera = call.camera();
    if (camera) {
      if (outage) resumeWith(null);
      watchCamera(camera, now, hasSlept);
    } else if (call.isOpeningElsewhere()) {
      return;
    } else if (!outage) {
      stop(now);
    }
    if (outage) handleOutage(outage, now);
  };

  return {
    check,
    wake: () => {
      if (!outage || outage.attempt) return;
      outage.nextTryMs = Math.min(outage.nextTryMs, Math.max(performance.now(), judgedAtMs(outage.opened)));
      check();
    },
    retry: () => {
      if (!outage) return;
      const now = performance.now();
      tries = 0;
      outage.toldFromMs = now + WITHOUT_PICTURES_MS;
      outage.nextTryMs = now;
      show("stopped");
      check();
    },
    givesPictures: () => !watched?.isJudged || performance.now() - watched.pictureAtMs < NOT_GIVING_MS,
    close: () => {
      watched?.counter.close();
      resumeWith(null);
    },
  };
};

import { z } from "zod";

export interface RejoinMedia {
  isMicOn: boolean;
  isCameraOn: boolean;
  isAudioOnly: boolean;
  joinsAtOnce?: boolean;
  microphoneId?: string;
  cameraId?: string;
}

export type RejoinIntent = RejoinMedia & {
  by: "press" | "reload";
  personId: string;
};

export type RejoinTarget = { roomId: string; clientId: string };

const REJOIN_STORAGE_KEY = "conclave:rejoin";
export const REJOIN_MAX_AGE_MS = 60 * 1000;

const StoredRejoinIntent = z.object({
  by: z.enum(["press", "reload"]),
  personId: z.string().min(1),
  roomId: z.string(),
  clientId: z.string(),
  savedAt: z.number(),
  isMicOn: z.boolean(),
  isCameraOn: z.boolean(),
  isAudioOnly: z.boolean(),
  joinsAtOnce: z.boolean().optional(),
  microphoneId: z.string().optional(),
  cameraId: z.string().optional(),
});

type RejoinStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const sessionStore = (): RejoinStorage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

const isReloadedPage = (): boolean => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry !== undefined && "type" in entry && entry.type === "reload";
};

const sameRoom = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim().length > 0;

export function saveRejoinIntent(
  target: RejoinTarget,
  intent: RejoinIntent,
  storage: RejoinStorage | null = sessionStore(),
  now = Date.now(),
): void {
  try {
    storage?.setItem(
      REJOIN_STORAGE_KEY,
      JSON.stringify({ ...target, savedAt: now, ...intent }),
    );
  } catch {}
}

export function readRejoinIntent(
  target: RejoinTarget,
  storage: RejoinStorage | null = sessionStore(),
  now = Date.now(),
  isReload = isReloadedPage(),
): RejoinIntent | null {
  let value: unknown;
  try {
    const raw = storage?.getItem(REJOIN_STORAGE_KEY);
    if (!raw) return null;
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = StoredRejoinIntent.safeParse(value);
  if (!parsed.success) return null;
  const intent = parsed.data;
  if (intent.by === "reload" && !isReload) return null;
  const age = now - intent.savedAt;
  if (age < 0 || age > REJOIN_MAX_AGE_MS) return null;
  if (!sameRoom(intent.roomId, target.roomId) || intent.clientId !== target.clientId) return null;
  return {
    by: intent.by,
    personId: intent.personId,
    isMicOn: intent.isMicOn,
    isCameraOn: intent.isCameraOn && !intent.isAudioOnly,
    isAudioOnly: intent.isAudioOnly,
    joinsAtOnce: intent.joinsAtOnce,
    microphoneId: intent.microphoneId,
    cameraId: intent.cameraId,
  };
}

export function clearRejoinIntent(storage: RejoinStorage | null = sessionStore()): void {
  try {
    storage?.removeItem(REJOIN_STORAGE_KEY);
  } catch {}
}

export type RejoinMediaControls = {
  canRestore: () => boolean;
  isAudioOnly: () => boolean;
  isMicOn: () => boolean;
  isCameraOn: () => boolean;
  turnOnAudioOnly: () => void;
  turnOnMic: () => Promise<unknown>;
  turnOnCamera: () => Promise<unknown>;
};

export async function applyRejoinMedia(
  media: RejoinMedia,
  controls: RejoinMediaControls,
): Promise<void> {
  if (media.isAudioOnly && controls.canRestore() && !controls.isAudioOnly()) controls.turnOnAudioOnly();
  if (media.isMicOn && controls.canRestore() && !controls.isMicOn()) await controls.turnOnMic();
  if (media.isCameraOn && controls.canRestore() && !controls.isAudioOnly() && !controls.isCameraOn()) {
    await controls.turnOnCamera();
  }
}

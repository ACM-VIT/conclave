import { isMissingDeviceError } from "./utils";

export type InputKind = "audio" | "video";
export type PickReplacement = { kind: InputKind; missingId: string; deviceId: string };

const pickIn = (constraints: MediaStreamConstraints) => {
  const kind: InputKind = constraints.audio ? "audio" : "video";
  if (constraints.audio && constraints.video) return null;
  const track = constraints[kind];
  if (typeof track !== "object" || typeof track.deviceId !== "object") return null;
  const { deviceId, ...anyDevice } = track;
  if (Array.isArray(deviceId) || typeof deviceId.exact !== "string") return null;
  return { kind, missingId: deviceId.exact, anyDevice };
};

export async function captureOrDefault(
  constraints: MediaStreamConstraints,
  capture: (constraints: MediaStreamConstraints) => Promise<MediaStream>,
  stillWanted: () => boolean,
): Promise<{ stream: MediaStream; replacement: PickReplacement | null }> {
  try {
    return { stream: await capture(constraints), replacement: null };
  } catch (error) {
    const pick = isMissingDeviceError(error) ? pickIn(constraints) : null;
    if (!pick || !stillWanted()) throw error;
    const { kind, missingId, anyDevice } = pick;
    const stream = await capture({ [kind]: anyDevice });
    const deviceId = stream.getTracks()[0]?.getSettings().deviceId;
    return { stream, replacement: deviceId ? { kind, missingId, deviceId } : null };
  }
}

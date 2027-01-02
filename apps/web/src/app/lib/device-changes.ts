export type ConnectedDevice = { label: string; microphoneId?: string; speakerId?: string };

const isSystemEntry = (deviceId: string): boolean => deviceId === "default" || deviceId === "communications";

export const followsSystem = (pickedId: string | undefined): boolean => !pickedId || isSystemEntry(pickedId);

export const systemMicrophone = (
  microphones: readonly MediaDeviceInfo[],
  pickedId: string | undefined,
): MediaDeviceInfo | undefined =>
  microphones.find(({ deviceId }) => deviceId === (pickedId || "default")) ?? microphones[0];

export const deviceBehind = ({ deviceId, groupId, label }: MediaDeviceInfo): string =>
  isSystemEntry(deviceId) ? groupId || label : deviceId;

export const runsOn = (track: MediaStreamTrack, device: MediaDeviceInfo): boolean => {
  const { deviceId, groupId } = track.getSettings();
  if (isSystemEntry(device.deviceId) && groupId && device.groupId) return groupId === device.groupId;
  return !deviceId || deviceId === device.deviceId;
};

export const microphoneKey = (track: MediaStreamTrack): string => {
  const { deviceId, groupId } = track.getSettings();
  return [deviceId, groupId, track.label].join(" ");
};

const identity = ({ kind, deviceId, groupId }: MediaDeviceInfo): string => `${kind} ${deviceId} ${groupId}`;

export const isSameDeviceList = (before: readonly MediaDeviceInfo[], now: readonly MediaDeviceInfo[]): boolean =>
  before.length === now.length && before.every((device, index) => identity(device) === identity(now[index]));

const spokenLabel = (label: string): string =>
  label.replace(/ \((?:[0-9a-f]{4}:[0-9a-f]{4}|bluetooth|built-in)\)$/i, "");

export const connectedDevice = (
  known: readonly MediaDeviceInfo[],
  devices: readonly MediaDeviceInfo[],
  offers: { microphone: boolean; speaker: boolean },
  taken: readonly (string | null | undefined)[],
): ConnectedDevice | null => {
  const added = (kind: MediaDeviceKind) =>
    devices.filter(
      (device) =>
        device.kind === kind &&
        device.label &&
        device.deviceId &&
        !isSystemEntry(device.deviceId) &&
        !taken.includes(device.deviceId) &&
        !known.some((other) => other.kind === kind && other.deviceId === device.deviceId),
    );
  const [microphone] = offers.microphone ? added("audioinput") : [];
  const speakers = offers.speaker ? added("audiooutput") : [];
  const speaker = microphone ? speakers.find(({ groupId }) => groupId && groupId === microphone.groupId) : speakers[0];
  const device = microphone ?? speaker;
  return device
    ? { label: spokenLabel(device.label), microphoneId: microphone?.deviceId, speakerId: speaker?.deviceId }
    : null;
};

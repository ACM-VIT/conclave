import type { MeetMediaDevice } from "./types";

type RetryDevice = Exclude<MeetMediaDevice, "both">;

interface PublishingProducer {
  closed: boolean;
  paused: boolean;
  track: MediaStreamTrack | null;
}

export function isDevicePublishing({
  intendedOn,
  producer,
}: {
  intendedOn: boolean;
  producer: PublishingProducer | null | undefined;
}): boolean {
  if (!intendedOn || !producer || producer.closed || producer.paused) return false;
  return producer.track?.readyState === "live" && producer.track.enabled;
}

interface RetryFailedMediaDevicesOptions {
  device: MeetMediaDevice;
  isOn: (device: RetryDevice) => boolean;
  turnOn: (device: RetryDevice) => Promise<void>;
  markRecovered: (device: RetryDevice) => void;
  stillAsked?: (device: RetryDevice) => boolean;
}

export async function retryFailedMediaDevices({
  device,
  isOn,
  turnOn,
  markRecovered,
  stillAsked = () => true,
}: RetryFailedMediaDevicesOptions): Promise<void> {
  const devices: RetryDevice[] =
    device === "both" ? ["microphone", "camera"] : [device];
  for (const next of devices) {
    if (!stillAsked(next)) continue;
    if (isOn(next)) markRecovered(next);
    else await turnOn(next);
  }
}

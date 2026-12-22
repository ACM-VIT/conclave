import type { Device, DeviceIntentStore } from "./device-intent";
import { captureGeneration } from "./media-captures";

export type DeviceClaim = { device: Device; request: number; generation: number };

const NO_REQUEST = -1;

export const deviceClaims = (store: DeviceIntentStore) => {
  const claimDevice = (device: Device, startCapture = false): DeviceClaim => {
    const generation = captureGeneration();
    const intents = startCapture ? store.dispatch({ type: "capture", device }) : store.get();
    return { device, request: intents[device].request, generation };
  };

  const claimIdleDevice = (device: Device): DeviceClaim => {
    const claim = claimDevice(device);
    return store.get()[device].capturing ? { ...claim, request: NO_REQUEST } : claim;
  };

  const claimIsCurrent = ({ device, request, generation }: DeviceClaim): boolean =>
    generation === captureGeneration() && store.get()[device].request === request;

  const claimHolds = (claim: DeviceClaim): boolean =>
    claimIsCurrent(claim) && store.get()[claim.device].chosen;

  const settleClaim = ({ device, request }: Pick<DeviceClaim, "device" | "request">, chosen: boolean): void => {
    store.dispatch({ type: "settle", device, request, chosen });
  };

  return { claimDevice, claimIdleDevice, claimIsCurrent, claimHolds, settleClaim };
};

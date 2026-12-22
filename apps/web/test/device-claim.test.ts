import { describe, expect, it } from "vitest";
import { deviceClaims, type DeviceClaim } from "../src/app/lib/device-claim";
import { createDeviceIntentStore, type DeviceIntentAction } from "../src/app/lib/device-intent";
import { releaseAllCaptures } from "../src/app/lib/media-captures";

const BOTH_ON: DeviceIntentAction = { type: "set", audio: true, video: true };

const storeWith = (...actions: DeviceIntentAction[]) => {
  const store = createDeviceIntentStore();
  actions.forEach((action) => store.dispatch(action));
  return { store, ...deviceClaims(store) };
};

describe("a claim is current until something newer asks for the device", () => {
  it.each<[string, DeviceIntentAction[], { audio: boolean; video: boolean }]>([
    ["nothing happens", [], { audio: true, video: true }],
    ["the camera is turned off", [{ type: "choose", device: "video", chosen: false }], { audio: true, video: false }],
    [
      "the camera is turned off and back on",
      [
        { type: "choose", device: "video", chosen: false },
        { type: "choose", device: "video", chosen: true },
      ],
      { audio: true, video: false },
    ],
    ["the microphone is muted", [{ type: "choose", device: "audio", chosen: false }], { audio: false, video: true }],
    ["a press repeats the current choice", [{ type: "choose", device: "video", chosen: true }], { audio: true, video: true }],
    ["another capture starts for the camera", [{ type: "capture", device: "video" }], { audio: true, video: false }],
    ["the join card hands over again", [BOTH_ON], { audio: false, video: false }],
    ["the call releases its devices", [{ type: "release" }], { audio: false, video: false }],
  ])("after %s", (_name, later, expected) => {
    const { store, claimDevice, claimIsCurrent } = storeWith(BOTH_ON);
    const claims = { audio: claimDevice("audio"), video: claimDevice("video") };
    later.forEach((action) => store.dispatch(action));
    expect({ audio: claimIsCurrent(claims.audio), video: claimIsCurrent(claims.video) }).toEqual(expected);
  });

  it("stays current but no longer holds once its own request settles the device off", () => {
    const { claimDevice, claimIsCurrent, claimHolds, settleClaim, store } = storeWith(BOTH_ON);
    const claim = claimDevice("video");
    expect(claimHolds(claim)).toBe(true);
    settleClaim(claim, false);
    expect(store.get().video.chosen).toBe(false);
    expect(claimIsCurrent(claim)).toBe(true);
    expect(claimHolds(claim)).toBe(false);
  });

  it("settles nothing once a newer press owns the device", () => {
    const { claimDevice, settleClaim, store } = storeWith(BOTH_ON);
    const older = claimDevice("video");
    store.dispatch({ type: "choose", device: "video", chosen: false });
    store.dispatch({ type: "choose", device: "video", chosen: true });
    settleClaim(older, false);
    expect(store.get().video.chosen).toBe(true);
  });

  it("covers nothing once the call has released its captures", () => {
    const { claimDevice, claimIsCurrent } = storeWith(BOTH_ON);
    const claims: DeviceClaim[] = [claimDevice("audio"), claimDevice("video")];
    releaseAllCaptures();
    expect(claims.map(claimIsCurrent)).toEqual([false, false]);
  });
});

describe("claiming a device only if nothing is already opening it", () => {
  it("claims an idle device like any other request", () => {
    const { claimIdleDevice, claimDevice } = storeWith(BOTH_ON);
    expect(claimIdleDevice("video")).toEqual(claimDevice("video"));
  });

  it("never covers a device a press was already opening, even after that press settles", () => {
    const { store, claimDevice, claimIdleDevice, claimIsCurrent, settleClaim } = storeWith(BOTH_ON);
    const press = claimDevice("video", true);
    const request = claimIdleDevice("video");
    expect(claimIsCurrent(request)).toBe(false);
    settleClaim(request, false);
    expect(store.get().video).toMatchObject({ chosen: true, capturing: true });
    settleClaim(press, true);
    expect(claimIsCurrent(request)).toBe(false);
    expect(claimIsCurrent(claimIdleDevice("audio"))).toBe(true);
  });
});

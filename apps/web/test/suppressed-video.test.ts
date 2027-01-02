import { expect, it } from "vitest";
import { createSuppressedVideo } from "../src/app/lib/suppressed-video";
import type { ProducerInfo } from "../src/app/lib/types";

const producer = (producerId: string, producerUserId: string, type: ProducerInfo["type"]): ProducerInfo => ({
  producerId,
  producerUserId,
  kind: "video",
  type,
});

const startAudioOnly = () => {
  const call = { isAudioOnly: true, hiddenPresenter: null as string | null, time: 0 };
  const video = createSuppressedVideo(
    () => call.isAudioOnly,
    (share) => {
      call.hiddenPresenter = share?.producerUserId ?? null;
    },
    () => call.time,
  );
  return { call, video };
};

it("names the presenter in audio-only mode and lets only the screen through that was asked for", () => {
  const { call, video } = startAudioOnly();
  const camera = producer("camera", "omar", "webcam");
  const screen = producer("screen", "priya", "screen");

  expect([screen, camera].map(video.hide)).toEqual([true, true]);
  expect(call.hiddenPresenter).toBe("priya");

  expect(video.releaseShare()).toBe(screen);
  expect(call.hiddenPresenter).toBeNull();
  expect([screen, camera].map(video.hide)).toEqual([false, true]);

  call.isAudioOnly = false;
  expect(video.releaseAll()).toEqual([camera]);
  call.isAudioOnly = true;
  expect(video.hide(screen)).toBe(true);
});

it("keeps showing the screen when the presenter republishes or somebody takes over", () => {
  const { call, video } = startAudioOnly();
  video.hide(producer("first", "priya", "screen"));
  video.releaseShare();

  video.remove("first");
  call.time += 4000;
  expect(video.hide(producer("republished", "priya", "screen"))).toBe(false);
  expect(video.hide(producer("taken-over", "amara", "screen"))).toBe(false);
  video.remove("republished");
  call.time += 60_000;
  video.clear();
  expect(video.hide(producer("taken-over", "amara", "screen"))).toBe(false);
  expect(call.hiddenPresenter).toBeNull();
});

it("hides the next screen once nobody has been presenting", () => {
  const { call, video } = startAudioOnly();
  video.hide(producer("first", "priya", "screen"));
  video.releaseShare();

  video.prune(({ producerUserId }) => producerUserId === "priya");
  call.time += 60_000;

  expect(video.hide(producer("later", "ben", "screen"))).toBe(true);
  expect(call.hiddenPresenter).toBe("ben");
});

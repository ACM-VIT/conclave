import { expect, it } from "vitest";
import { createSuppressedVideo } from "../src/app/lib/suppressed-video";
import type { ProducerInfo } from "../src/app/lib/types";

const producer = (producerId: string, producerUserId: string, type: ProducerInfo["type"]): ProducerInfo => ({
  producerId,
  producerUserId,
  kind: "video",
  type,
});

it("names the presenter in audio-only mode and downloads only the screen that was asked for", () => {
  let audioOnly = true;
  let presenter: string | null = null;
  const video = createSuppressedVideo(
    () => audioOnly,
    (share) => {
      presenter = share?.producerUserId ?? null;
    },
  );
  const camera = producer("camera", "omar", "webcam");
  const first = producer("first-share", "priya", "screen");
  const second = producer("second-share", "priya", "screen");

  for (const info of [first, camera]) {
    expect(video.applies(info)).toBe(true);
    video.add(info);
  }
  expect(presenter).toBe("priya");

  expect(video.releaseShare()).toBe(first);
  expect(presenter).toBeNull();
  expect(video.applies(first)).toBe(false);
  expect(video.applies(camera)).toBe(true);

  expect(video.applies(second)).toBe(true);
  video.add(second);
  expect(presenter).toBe("priya");
  video.remove("second-share");
  expect(presenter).toBeNull();

  audioOnly = false;
  expect(video.releaseAll()).toEqual([camera]);
  audioOnly = true;
  expect(video.applies(first)).toBe(true);
});

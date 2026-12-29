import type { Producer, Transport } from "mediasoup-client/types";
import { describe, expect, it, vi } from "vitest";
import {
  CAMERA_FRAME_RATE_OPTIONS,
  CAMERA_QUALITY_PRESETS,
  resolveCameraPublishSettings,
} from "../src/app/lib/media-quality-settings";
import {
  applyWebcamProducerNetworkProfile,
  produceWebcamTrack,
  setWebcamTopLayerParked,
} from "../src/app/lib/webcam-codec";

type VideoQuality = Parameters<typeof produceWebcamTrack>[0]["quality"];

const CAMERA_FPS = 60;

const settingsAt = (frameRate: number) =>
  resolveCameraPublishSettings({
    ...CAMERA_QUALITY_PRESETS.auto,
    preset: "custom",
    frameRate,
  });

const frameRateOf = (encoding: RTCRtpEncodingParameters) =>
  encoding.maxFramerate ?? CAMERA_FPS;

const layersChromeKeeps = (pictureHeight: number) =>
  pictureHeight >= 540 ? 3 : 2;

const requiresEncoderReset = (
  before: RTCRtpEncodingParameters[],
  after: RTCRtpEncodingParameters[],
) => {
  const overallMaximum = Math.max(...after.map(frameRateOf));
  return after.some((next, index) => {
    const previous = before[index]!;
    if (next.active === false) return false;
    return (
      previous.active === false ||
      next.scaleResolutionDownBy !== previous.scaleResolutionDownBy ||
      (frameRateOf(next) !== frameRateOf(previous) &&
        frameRateOf(next) !== overallMaximum)
    );
  });
};

const startCameraWithEncoderModel = async (
  options: Pick<
    Parameters<typeof produceWebcamTrack>[0],
    "quality" | "networkProfile" | "publishSettings"
  >,
  pictureHeight: number,
) => {
  const keptByChrome = (encodings: RTCRtpEncodingParameters[]) =>
    encodings.slice(0, layersChromeKeeps(pictureHeight));
  const track = {
    readyState: "live",
    getSettings: () => ({
      width: (pictureHeight * 16) / 9,
      height: pictureHeight,
    }),
  } as MediaStreamTrack;
  let written: RTCRtpEncodingParameters[] = [];
  let working: number[] = [];
  const produce = vi.fn(async ({ encodings = [] }) => {
    written = structuredClone(encodings);
    working = keptByChrome(written).map(frameRateOf);
    return {
      id: "camera",
      kind: "video",
      closed: false,
      track,
      rtpSender: {
        getParameters: () => ({ encodings: structuredClone(written) }),
        setParameters: async (next: RTCRtpSendParameters) => {
          const encodings = keptByChrome(next.encodings);
          if (requiresEncoderReset(keptByChrome(written), encodings)) {
            working = encodings.map(frameRateOf);
          }
          written = structuredClone(next.encodings);
        },
      },
      rtpParameters: {
        codecs: [{ mimeType: "video/VP8" }],
        encodings: written.map(({ rid }) => ({ rid })),
      },
    } as unknown as Producer;
  });
  const producer = await produceWebcamTrack({
    transport: { produce } as unknown as Transport,
    track,
    paused: false,
    forceSimulcast: true,
    ...options,
  });
  return {
    producer,
    sendsWhatWasAsked: () =>
      keptByChrome(written).every(
        (encoding, index) =>
          encoding.active === false || frameRateOf(encoding) === working[index],
      ),
    framesPerSecond: (cameraFps: number) =>
      keptByChrome(written).map(({ active }, index) =>
        active === false ? 0 : Math.min(cameraFps, working[index]!),
      ),
  };
};

const bestFrameRate = (
  cameraFps: number,
  quality: VideoQuality,
  pictureHeight: number,
) =>
  quality === "standard" && layersChromeKeeps(pictureHeight) < 3
    ? Math.min(cameraFps, 30)
    : cameraFps;

const networkStates = [
  "good",
  "only viewer",
  "fair",
  "poor",
  "emergency",
] as const;

const applyNetworkState = (
  producer: Producer,
  quality: VideoQuality,
  state: (typeof networkStates)[number],
  publishSettings: ReturnType<typeof settingsAt>,
) =>
  applyWebcamProducerNetworkProfile(
    producer,
    quality,
    state === "only viewer" ? "good" : state,
    { optimizeForSingleReceiver: state === "only viewer", publishSettings },
  );

const cameras = [720, 360].flatMap((pictureHeight) =>
  (["standard", "low"] as const).flatMap((quality) =>
    CAMERA_FRAME_RATE_OPTIONS.map(
      (frameRate) => [pictureHeight, quality, frameRate] as const,
    ),
  ),
);

describe("VP8 simulcast frame rate recovery", () => {
  it.each(cameras)(
    "a %ip %s camera at %i fps is as smooth after a rough patch as before",
    async (pictureHeight, quality, frameRate) => {
      const publishSettings = settingsAt(frameRate);
      const camera = await startCameraWithEncoderModel(
        { quality, networkProfile: "good", publishSettings },
        pictureHeight,
      );
      const before = camera.framesPerSecond(frameRate);
      expect(Math.max(...before)).toBe(
        bestFrameRate(frameRate, quality, pictureHeight),
      );
      for (const patch of ["fair", "poor", "emergency"] as const) {
        await applyNetworkState(camera.producer, quality, patch, publishSettings);
        await applyNetworkState(camera.producer, quality, "good", publishSettings);
        expect(camera.framesPerSecond(frameRate), patch).toEqual(before);
      }
    },
  );

  it.each(cameras)(
    "a %ip %s camera at %i fps sends what each network state asks for, whichever came before",
    async (pictureHeight, quality, frameRate) => {
      const publishSettings = settingsAt(frameRate);
      const camera = await startCameraWithEncoderModel(
        { quality, networkProfile: "good", publishSettings },
        pictureHeight,
      );
      const ignored: string[] = [];
      for (const from of networkStates) {
        for (const to of networkStates) {
          await applyNetworkState(camera.producer, quality, from, publishSettings);
          await applyNetworkState(camera.producer, quality, to, publishSettings);
          if (!camera.sendsWhatWasAsked()) ignored.push(`${from} to ${to}`);
        }
      }
      expect(ignored).toEqual([]);
    },
  );

  it("returns to full smoothness when the top layer was parked meanwhile", async () => {
    const publishSettings = settingsAt(15);
    const camera = await startCameraWithEncoderModel(
      { quality: "standard", networkProfile: "good", publishSettings },
      720,
    );
    await setWebcamTopLayerParked(camera.producer, true);
    for (const state of ["fair", "good"] as const) {
      await applyNetworkState(camera.producer, "standard", state, publishSettings);
    }
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.framesPerSecond(15)).toEqual([15, 15, 15]);
  });

  it.each(
    [720, 360].flatMap((pictureHeight) =>
      [
        [15, 30],
        [24, 30],
        [30, 60],
      ].map(([from, to]) => [pictureHeight, from!, to!] as const),
    ),
  )(
    "a %ip camera raised from %i to %i fps in a call is as smooth as one that started there",
    async (pictureHeight, from, to) => {
      const startAt = (frameRate: number) =>
        startCameraWithEncoderModel(
          {
            quality: "standard",
            networkProfile: "good",
            publishSettings: settingsAt(frameRate),
          },
          pictureHeight,
        );
      const camera = await startAt(from);
      await applyNetworkState(camera.producer, "standard", "good", settingsAt(to));
      const startedThere = (await startAt(to)).framesPerSecond(to);
      camera.framesPerSecond(to).forEach((framesPerSecond, layer) => {
        expect(framesPerSecond).toBeGreaterThanOrEqual(startedThere[layer]!);
      });
    },
  );
});

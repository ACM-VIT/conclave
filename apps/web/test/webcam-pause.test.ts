import { Device } from "mediasoup-client";
import * as fakeParameters from "mediasoup-client/fakeParameters";
import { FakeHandler } from "mediasoup-client/handlers/FakeHandler";
import type { RtpCodecCapability } from "mediasoup-client/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { produceWebcamTrack } from "../src/app/lib/webcam-codec";

const cameraTrack = () =>
  Object.assign(new EventTarget(), {
    id: "camera",
    kind: "video",
    enabled: true,
    readyState: "live",
    getSettings: () => ({ width: 1280, height: 720 }),
    stop: () => {},
  }) as unknown as MediaStreamTrack;

const withVp9 = <Capabilities extends { codecs?: RtpCodecCapability[] }>(
  capabilities: Capabilities,
): Capabilities => ({
  ...capabilities,
  codecs: [
    ...(capabilities.codecs ?? []),
    {
      kind: "video",
      mimeType: "video/VP9",
      preferredPayloadType: 120,
      clockRate: 90_000,
      parameters: { "profile-id": 0 },
      rtcpFeedback: [{ type: "nack" }],
    },
  ],
});

const startCamera = async (
  options: (device: Device) => Partial<Parameters<typeof produceWebcamTrack>[0]>,
) => {
  const stopSending = vi.spyOn(FakeHandler.prototype, "pauseSending");
  const startSending = vi.spyOn(FakeHandler.prototype, "resumeSending");
  const device = await Device.factory({
    handlerFactory: FakeHandler.createFactory({
      ...fakeParameters,
      generateNativeRtpCapabilities: () =>
        withVp9(fakeParameters.generateNativeRtpCapabilities()),
    }),
  });
  await device.load({
    routerRtpCapabilities: withVp9(fakeParameters.generateRouterRtpCapabilities()),
  });
  const transport = device.createSendTransport(
    fakeParameters.generateTransportRemoteParameters(),
  );
  transport.on("connect", (_parameters, done) => done());
  transport.on("produce", (_parameters, done) => done({ id: "producer" }));
  const track = cameraTrack();
  const producer = await produceWebcamTrack({
    transport,
    track,
    quality: "standard",
    paused: false,
    ...options(device),
  });
  return { track, producer, stopSending, startSending };
};


afterEach(() => {
  vi.restoreAllMocks();
});

describe("pausing the camera producer", () => {
  it.each<[string, Parameters<typeof startCamera>[0]]>([
    ["simulcast", () => ({ forceSimulcast: true })],
    ["single layer", () => ({ forceSingleLayer: true })],
    [
      "VP9",
      (device) => ({
        codecPolicy: { codec: "vp9", mimeType: "video/VP9" },
        preferredCodec: device.recvRtpCapabilities.codecs?.find(
          ({ mimeType }) => mimeType === "video/VP9",
        ),
      }),
    ],
  ])("stops a %s sender and leaves the self view running", async (_name, options) => {
    const { track, producer, stopSending, startSending } = await startCamera(options);
    expect(producer.paused).toBe(false);

    producer.pause();
    await vi.waitFor(() => expect(stopSending).toHaveBeenCalledTimes(1));
    expect(track.enabled).toBe(true);

    producer.resume();
    await vi.waitFor(() => expect(startSending).toHaveBeenCalledTimes(1));
  });
});

import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createWorker } from "mediasoup";
import type {
  Consumer,
  PlainTransport,
  Producer,
  Router,
  RtpCapabilities,
  WebRtcServer,
  WebRtcTransport,
} from "mediasoup/types";
import {
  PacketStatus,
  RecvDelta,
  RtcpPacketConverter,
  RtcpPayloadSpecificFeedback,
  RtcpSenderInfo,
  RtcpSrPacket,
  RtcpTransportLayerFeedback,
  RtpHeader,
  RtpPacket,
  RunLengthChunk,
  TransportWideCC,
  ntpTime,
} from "werift";
import { Room } from "../../config/classes/Room.js";

const LOOPBACK = "127.0.0.1";
const AUDIO_PAYLOAD_TYPE = 100;
const VIDEO_PAYLOAD_TYPE = 101;
const RTX_PAYLOAD_TYPE = 102;
const AUDIO_CLOCK_RATE = 48_000;
const VIDEO_CLOCK_RATE = 90_000;
const PACKET_OVERHEAD_BYTES = 28;
const LINK_QUEUE_PACKETS = 60;
const FEEDBACK_INTERVAL_MS = 100;
const TRANSPORT_CC_URI =
  "http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01";
const LAYERS = [
  { bitrate: 78_000, fps: 15 },
  { bitrate: 250_000, fps: 24 },
  { bitrate: 1_250_000, fps: 30 },
];

type Send = (packet: Buffer) => void;

class RtpStream {
  readonly ssrc = Math.floor(Math.random() * 0xffffffff);
  private sequenceNumber = Math.floor(Math.random() * 0x7fff);
  private packetCount = 0;
  private octetCount = 0;

  constructor(
    private readonly payloadType: number,
    private readonly clockRate: number,
    private readonly send: Send,
  ) {}

  private timestamp(): number {
    return Math.floor((performance.now() / 1_000) * this.clockRate) >>> 0;
  }

  sendFrame(packets: Buffer[]): void {
    const timestamp = this.timestamp();
    packets.forEach((payload, index) => {
      this.sequenceNumber = (this.sequenceNumber + 1) & 0xffff;
      this.packetCount += 1;
      this.octetCount += payload.length;
      const header = new RtpHeader({
        payloadType: this.payloadType,
        sequenceNumber: this.sequenceNumber,
        timestamp,
        ssrc: this.ssrc,
        marker: index === packets.length - 1,
      });
      this.send(new RtpPacket(header, payload).serialize());
    });
  }

  sendReport(): void {
    const senderInfo = new RtcpSenderInfo({
      ntpTimestamp: ntpTime(),
      rtpTimestamp: this.timestamp(),
      packetCount: this.packetCount,
      octetCount: this.octetCount,
    });
    this.send(new RtcpSrPacket({ ssrc: this.ssrc, senderInfo }).serialize());
  }
}

class CameraLayer {
  readonly rtp: RtpStream;
  private frame = 0;
  private keyFrameNumber = 0;
  private keyFrameWanted = true;

  constructor(
    private readonly bitrate: number,
    readonly fps: number,
    send: Send,
  ) {
    this.rtp = new RtpStream(VIDEO_PAYLOAD_TYPE, VIDEO_CLOCK_RATE, send);
  }

  requestKeyFrame(): void {
    this.keyFrameWanted = true;
  }

  sendFrame(): void {
    const isKeyFrame = this.keyFrameWanted;
    this.keyFrameWanted = false;
    const temporalLayer = isKeyFrame ? 0 : this.frame % 2;
    if (temporalLayer === 0) this.keyFrameNumber += 1;
    const frameBytes =
      (this.bitrate / 8 / this.fps) *
      (isKeyFrame ? 4 : temporalLayer === 0 ? 1.2 : 0.8);
    const packets: Buffer[] = [];
    for (let left = Math.round(frameBytes); left > 0; left -= 1_100) {
      const payload = Buffer.alloc(7 + Math.min(1_100, left));
      payload[0] =
        0x80 |
        (temporalLayer > 0 ? 0x20 : 0) |
        (packets.length === 0 ? 0x10 : 0);
      payload[1] = 0x80 | 0x40 | 0x20;
      payload.writeUInt16BE(0x8000 | (this.frame & 0x7fff), 2);
      payload[4] = this.keyFrameNumber & 0xff;
      payload[5] = temporalLayer << 6;
      payload[6] = isKeyFrame ? 0x10 : 0x11;
      packets.push(payload);
    }
    this.frame += 1;
    this.rtp.sendFrame(packets);
  }
}

const twoBytes = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value & 0xffff);
  return bytes;
};

class LinkFeedback {
  private arrivals = new Map<number, number>();
  private newest: number | null = null;
  private nextToReport: number | null = null;
  private reports = 0;

  constructor(
    private readonly mediaSourceSsrc: number,
    private readonly send: Send,
  ) {}

  arrived(sequenceNumber: number): void {
    const newest = this.newest ?? sequenceNumber;
    const step = twoBytes(sequenceNumber - newest).readInt16BE();
    this.newest = Math.max(newest, newest + step);
    this.arrivals.set(newest + step, performance.now());
  }

  report(): void {
    const received = [...this.arrivals].sort(([a], [b]) => a - b);
    this.arrivals = new Map();
    const [earliest, latest] = [received[0], received.at(-1)];
    if (!earliest || !latest) return;
    const base = Math.min(this.nextToReport ?? earliest[0], earliest[0]);
    this.nextToReport = latest[0] + 1;
    const arrivedAt = new Map(received);
    const referenceTime = Math.floor(earliest[1] / 64) - 1;
    let previousUs = referenceTime * 64_000;
    const recvDeltas: RecvDelta[] = [];
    const packetChunks: RunLengthChunk[] = [];
    for (let sequence = base; sequence <= latest[0]; sequence += 1) {
      const atMs = arrivedAt.get(sequence);
      let packetStatus: PacketStatus = PacketStatus.TypeTCCPacketNotReceived;
      if (atMs !== undefined) {
        const atUs = Math.round(atMs * 4) * 250;
        const delta = new RecvDelta({ delta: atUs - previousUs });
        delta.parseDelta();
        previousUs = atUs;
        recvDeltas.push(delta);
        packetStatus =
          delta.type ?? PacketStatus.TypeTCCPacketReceivedLargeDelta;
      }
      const run = packetChunks.at(-1);
      if (run?.packetStatus === packetStatus) run.runLength += 1;
      else
        packetChunks.push(new RunLengthChunk({ packetStatus, runLength: 1 }));
    }
    const feedback = new TransportWideCC({
      senderSsrc: 1,
      mediaSourceSsrc: this.mediaSourceSsrc,
      baseSequenceNumber: base & 0xffff,
      packetStatusCount: latest[0] - base + 1,
      referenceTime: referenceTime & 0xffffff,
      fbPktCount: this.reports++ & 0xff,
      packetChunks,
      recvDeltas,
    });
    this.send(new RtcpTransportLayerFeedback({ feedback }).serialize());
  }
}

const asConnectedWebRtcTransport = (
  transport: PlainTransport,
): WebRtcTransport =>
  ({
    id: transport.id,
    observer: transport.observer,
    iceState: "completed",
    dtlsState: "connected",
    get closed() {
      return transport.closed;
    },
    getStats: () => transport.getStats(),
    setMaxOutgoingBitrate: (bitrate: number) =>
      transport.setMaxOutgoingBitrate(bitrate),
  }) as unknown as WebRtcTransport;

const receiveCapabilities = (router: Router): RtpCapabilities => ({
  codecs: [
    {
      kind: "audio",
      mimeType: "audio/opus",
      preferredPayloadType: AUDIO_PAYLOAD_TYPE,
      clockRate: AUDIO_CLOCK_RATE,
      channels: 2,
      rtcpFeedback: [{ type: "transport-cc" }],
    },
    {
      kind: "video",
      mimeType: "video/VP8",
      preferredPayloadType: VIDEO_PAYLOAD_TYPE,
      clockRate: VIDEO_CLOCK_RATE,
      rtcpFeedback: [
        { type: "nack" },
        { type: "nack", parameter: "pli" },
        { type: "transport-cc" },
      ],
    },
    {
      kind: "video",
      mimeType: "video/rtx",
      preferredPayloadType: RTX_PAYLOAD_TYPE,
      clockRate: VIDEO_CLOCK_RATE,
      parameters: { apt: VIDEO_PAYLOAD_TYPE },
      rtcpFeedback: [],
    },
  ],
  headerExtensions: router.rtpCapabilities.headerExtensions?.filter(
    ({ uri }) => uri === TRANSPORT_CC_URI,
  ),
});

const connectListener = async (closers: (() => void)[]) => {
  const worker = await createWorker({ logLevel: "error" });
  closers.push(() => worker.close());
  const router = await worker.createRouter({
    mediaCodecs: [
      {
        kind: "audio",
        mimeType: "audio/opus",
        preferredPayloadType: AUDIO_PAYLOAD_TYPE,
        clockRate: AUDIO_CLOCK_RATE,
        channels: 2,
      },
      {
        kind: "video",
        mimeType: "video/VP8",
        preferredPayloadType: VIDEO_PAYLOAD_TYPE,
        clockRate: VIDEO_CLOCK_RATE,
      },
    ],
  });
  const listenInfo = { protocol: "udp", ip: LOOPBACK } as const;
  const upload = await router.createPlainTransport({
    listenInfo,
    comedia: true,
  });
  const download = await router.createPlainTransport({
    listenInfo,
    initialAvailableOutgoingBitrate: 4_000_000,
  });
  const speaker = createSocket("udp4");
  closers.push(() => speaker.close());
  const listener = createSocket("udp4");
  closers.push(() => listener.close());
  listener.bind(0, LOOPBACK);
  await once(listener, "listening");
  await download.connect({ ip: LOOPBACK, port: listener.address().port });

  const sendToServer: Send = (packet) =>
    speaker.send(packet, upload.tuple.localPort, LOOPBACK);
  const microphone = new RtpStream(
    AUDIO_PAYLOAD_TYPE,
    AUDIO_CLOCK_RATE,
    sendToServer,
  );
  const layers = LAYERS.map(
    ({ bitrate, fps }) => new CameraLayer(bitrate, fps, sendToServer),
  );
  const audioProducer: Producer = await upload.produce({
    kind: "audio",
    rtpParameters: {
      mid: "audio",
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: AUDIO_PAYLOAD_TYPE,
          clockRate: AUDIO_CLOCK_RATE,
          channels: 2,
        },
      ],
      encodings: [{ ssrc: microphone.ssrc }],
    },
  });
  const videoProducer: Producer = await upload.produce({
    kind: "video",
    rtpParameters: {
      mid: "video",
      codecs: [
        {
          mimeType: "video/VP8",
          payloadType: VIDEO_PAYLOAD_TYPE,
          clockRate: VIDEO_CLOCK_RATE,
          rtcpFeedback: [{ type: "nack", parameter: "pli" }],
        },
      ],
      encodings: layers.map(({ rtp }) => ({
        ssrc: rtp.ssrc,
        scalabilityMode: "L1T2",
      })),
    },
  });

  const every = (intervalMs: number, run: () => void) => {
    let nextAtMs = performance.now() + intervalMs;
    const timer = setInterval(() => {
      for (; nextAtMs <= performance.now(); nextAtMs += intervalMs) run();
    }, 4);
    closers.push(() => clearInterval(timer));
  };
  every(20, () => microphone.sendFrame([Buffer.alloc(80, 1)]));
  for (const layer of layers) {
    every(1_000 / layer.fps, () => layer.sendFrame());
  }
  every(1_000, () => {
    for (const rtp of [microphone, ...layers.map((layer) => layer.rtp)]) {
      rtp.sendReport();
    }
  });
  speaker.on("message", (message) => {
    for (const packet of RtcpPacketConverter.deSerialize(message)) {
      if (!(packet instanceof RtcpPayloadSpecificFeedback)) continue;
      const { mediaSsrc } = packet.feedback as { mediaSsrc?: number };
      layers.find((layer) => layer.rtp.ssrc === mediaSsrc)?.requestKeyFrame();
    }
  });

  const room = new Room({
    id: "room",
    router: {
      createWebRtcTransport: async () => asConnectedWebRtcTransport(download),
    } as unknown as Router,
    webRtcServer: {} as WebRtcServer,
    clientId: "client",
    workerPid: null,
  });
  room.addSystemProducer(videoProducer, "speaker", "webcam");
  await room.createWebRtcTransport("consumer");
  const rtpCapabilities = receiveCapabilities(router);
  const audio = await download.consume({
    producerId: audioProducer.id,
    rtpCapabilities,
  });
  const camera: Consumer = await download.consume({
    producerId: videoProducer.id,
    rtpCapabilities,
    paused: true,
  });
  await camera.setPreferredLayers({ spatialLayer: LAYERS.length - 1 });

  const extensionId = audio.rtpParameters.headerExtensions?.find(
    ({ uri }) => uri === TRANSPORT_CC_URI,
  )?.id;
  const feedback = new LinkFeedback(
    audio.rtpParameters.encodings?.[0]?.ssrc ?? 0,
    (packet) => listener.send(packet, download.tuple.localPort, LOOPBACK),
  );
  let linkBitrate = Number.POSITIVE_INFINITY;
  let linkFreeAtMs = 0;
  let queued = 0;
  const arrived = { audio: 0, video: 0 };
  let sentBytes = 0;
  listener.on("message", (message) => {
    const isRtcp = message[1] >= 192 && message[1] <= 223;
    const bytes = message.length + PACKET_OVERHEAD_BYTES;
    sentBytes += bytes;
    if (queued >= LINK_QUEUE_PACKETS) return;
    const nowMs = performance.now();
    linkFreeAtMs =
      Math.max(linkFreeAtMs, nowMs) + (bytes * 8 * 1_000) / linkBitrate;
    queued += 1;
    setTimeout(() => {
      queued -= 1;
      if (isRtcp) return;
      const { extensions, payloadType } = RtpHeader.deSerialize(message);
      if (payloadType === AUDIO_PAYLOAD_TYPE) arrived.audio += 1;
      if (payloadType === VIDEO_PAYLOAD_TYPE) arrived.video += 1;
      const wideSequence = extensions.find(({ id }) => id === extensionId);
      if (wideSequence) feedback.arrived(wideSequence.payload.readUInt16BE());
    }, linkFreeAtMs - nowMs);
  });
  every(FEEDBACK_INTERVAL_MS, () => feedback.report());
  await camera.resume();

  return {
    arrivedPackets: () => ({ ...arrived }),
    setLink: (bitrate: number) => {
      linkBitrate = bitrate;
      linkFreeAtMs = Math.min(linkFreeAtMs, performance.now());
    },
    sentBytes: () => sentBytes,
  };
};

export const startListenerOnALink = async () => {
  const closers: (() => void)[] = [];
  const close = () => {
    for (const closeOne of closers.splice(0).reverse()) closeOne();
  };
  try {
    return { ...(await connectListener(closers)), close };
  } catch (error) {
    close();
    throw error;
  }
};

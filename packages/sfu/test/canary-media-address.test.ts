import { spawn } from "node:child_process";
import { createSocket, type RemoteInfo } from "node:dgram";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { expect, test } from "vitest";

const canary = fileURLToPath(new URL("../scripts/canary-call.ts", import.meta.url));

const hostAddress = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find((address) => address.family === "IPv4" && !address.internal)?.address;

const mediaSourceFor = async (candidateIp: string): Promise<string> => {
  const media = createSocket("udp4");
  media.bind(0, "0.0.0.0");
  await once(media, "listening");
  const sendTransport = {
    id: "send",
    iceParameters: { usernameFragment: "loopback", password: "loopback-password-0123456789", iceLite: true },
    iceCandidates: [
      {
        foundation: "udpcandidate",
        priority: 1,
        ip: "192.0.2.10",
        address: "192.0.2.10",
        protocol: "udp",
        port: media.address().port,
        type: "host",
      },
    ],
    dtlsParameters: {
      role: "auto",
      fingerprints: [{ algorithm: "sha-256", value: Array.from({ length: 32 }, () => "AB").join(":") }],
    },
  };
  const answers: Record<string, object> = {
    joinRoom: {
      status: "joined",
      rtpCapabilities: {
        codecs: [
          { kind: "audio", mimeType: "audio/opus", preferredPayloadType: 100, clockRate: 48_000, channels: 2 },
        ],
        headerExtensions: [],
      },
    },
    connectProducerTransport: { success: true },
    produce: { producerId: "audio" },
  };
  const http = createServer((request, response) => {
    request.resume();
    response.setHeader("content-type", "application/json");
    response.end('{"instanceId":"loopback"}');
  });
  const io = new Server(http);
  io.on("connection", (socket) => {
    socket.on("createProducerTransport", (ack: (answer: object) => void) => ack(sendTransport));
    for (const [event, answer] of Object.entries(answers)) {
      socket.on(event, (_payload: unknown, ack: (answer: object) => void) => ack(answer));
    }
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const { port } = http.address() as AddressInfo;
  const child = spawn(
    process.execPath,
    ["--import", "tsx", canary, "--url", `http://127.0.0.1:${port}`, "--candidate-ip", candidateIp],
    { env: { ...process.env, SFU_SECRET: "local-canary-test-secret" }, stdio: "ignore" },
  );
  const exited = once(child, "exit");
  try {
    const [, from] = (await once(media, "message", { signal: AbortSignal.timeout(10_000) })) as [Buffer, RemoteInfo];
    return from.address;
  } finally {
    child.kill();
    await exited;
    media.close();
    await io.close();
  }
};

test.skipIf(!hostAddress)(
  "the canary sends media from the address its candidate answers on",
  async () => {
    expect(await mediaSourceFor("127.0.0.1")).toBe("127.0.0.1");
    expect(await mediaSourceFor(hostAddress!)).toBe(hostAddress);
  },
  25_000,
);

import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { io } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import { closeLine, openSfuSocket } from "../src/app/lib/sfu-socket";

const OPEN = `0${JSON.stringify({ sid: "line", upgrades: [], pingInterval: 25_000, pingTimeout: 20_000, maxPayload: 1_000_000 })}`;
const ADMITTED = `40${JSON.stringify({ sid: "seat" })}`;

let server: Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

const startServerThatStopsAnswering = async () => {
  const answers = [OPEN, ADMITTED];
  const waiting: ServerResponse[] = [];
  let posts = 0;
  server = createServer((request, response) => {
    if (request.method === "POST") {
      posts += 1;
      if (posts === 1) response.end("ok");
      else waiting.push(response);
      return;
    }
    const answer = answers.shift();
    if (answer) response.end(answer);
    else waiting.push(response);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    unansweredPosts: () => posts - 1,
  };
};

describe("a line over plain requests whose last message is never answered", () => {
  it("is closed at once, as a lost connection and not as a leave", async () => {
    const { url, unansweredPosts } = await startServerThatStopsAnswering();
    const pollingOnly = ((address: string, options: object) =>
      io(address, { ...options, transports: ["polling"] })) as typeof io;
    const socket = await openSfuSocket({
      io: pollingOnly,
      url,
      token: "token",
      signal: new AbortController().signal,
    });
    const reasons: string[] = [];
    socket.on("disconnect", (reason) => reasons.push(reason));
    socket.emit("getProducers", () => {});
    while (unansweredPosts() === 0) await new Promise((resolve) => setTimeout(resolve, 5));

    closeLine(socket);
    expect(socket.connected).toBe(false);
    expect(reasons).toEqual(["transport close"]);
  });
});

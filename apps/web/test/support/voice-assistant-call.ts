import { vi } from "vitest";

type Handler = (...args: unknown[]) => void;

export const sentTo: { company: "meeting" | "openai"; what: string; body: string }[] = [];
export const joinAnswer = { wait: null as Promise<void> | null, movedTo: null as string | null };
export const handshake = { wait: null as Promise<void> | null, sockets: [] as { connected: boolean }[] };
export const channel = {
  readyState: "open",
  sent: [] as string[],
  onmessage: null as null | ((event: { data: string }) => void),
  send(data: string) {
    this.sent.push(data);
    sentTo.push({ company: "openai", what: "message", body: data });
  },
  close() {},
};
export const published: MediaStreamTrack[] = [];

export const io = () => {
  const handlers = new Map<string, Handler>();
  const socket = {
    connected: false,
    on: (event: string, handler: Handler) => {
      handlers.set(event, handler);
      if (event === "connect") {
        void Promise.resolve(handshake.wait).then(() => {
          socket.connected = true;
          handler();
        });
      }
    },
    off: () => {},
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      handlers.get("disconnect")?.("io client disconnect");
    },
    emit: async (event: string, ...args: unknown[]) => {
      sentTo.push({ company: "meeting", what: event, body: JSON.stringify(args[0] ?? null) });
      if (event === "joinRoom") await joinAnswer.wait;
      const { movedTo } = joinAnswer;
      if (event === "joinRoom" && movedTo) {
        joinAnswer.movedTo = null;
        (args.at(-1) as Handler)({ error: "This room moved.", redirectUrl: movedTo });
        return;
      }
      (args.at(-1) as Handler)(event === "joinRoom" ? { status: "joined", rtpCapabilities: {} } : {});
    },
  };
  handshake.sockets.push(socket);
  return Object.assign(socket, { once: socket.on });
};

export class Device {
  load = async () => {};
  createSendTransport = () => ({
    closed: false,
    on() {},
    close() {},
    produce: async ({ track }: { track: MediaStreamTrack }) => {
      published.push(track);
      await Promise.resolve();
      return { closed: false, close() {} };
    },
  });
}

export const stubVoiceAssistantCall = () => {
  sentTo.length = 0;
  channel.sent.length = 0;
  published.length = 0;
  joinAnswer.wait = null;
  joinAnswer.movedTo = null;
  handshake.wait = null;
  handshake.sockets.length = 0;
  const node = { connect() {}, disconnect() {}, gain: { value: 1 } };
  const track = { kind: "audio", stop() {}, addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      destination = node;
      createMediaStreamDestination = () => ({
        ...node,
        stream: { getAudioTracks: () => [track], getTracks: () => [track] },
      });
      createMediaStreamSource = () => node;
      createGain = () => node;
      resume = async () => {};
      close = async () => {};
    },
  );
  vi.stubGlobal(
    "RTCPeerConnection",
    class {
      ontrack: ((event: object) => void) | null = null;
      createDataChannel = () => channel;
      addTrack() {}
      createOffer = async () => ({ type: "offer", sdp: "offer" });
      setLocalDescription = async () => {};
      setRemoteDescription = async () => this.ontrack?.({ streams: [], track });
      close() {}
    },
  );
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const isJoin = url === "/api/sfu/join";
    sentTo.push({ company: isJoin ? "meeting" : "openai", what: url, body: String(init.body) });
    if (isJoin) return Response.json({ token: "seat", sfuUrl: "http://sfu.example" });
    return url.endsWith("/realtime/calls")
      ? new Response("answer")
      : Response.json({ value: "secret" });
  });
};

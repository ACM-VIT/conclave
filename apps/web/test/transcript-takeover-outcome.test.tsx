// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMeetingTranscript } from "../src/app/hooks/useMeetingTranscript";

type Sent = { type: string; language?: string; requestId?: string };

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 1;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  sent: Sent[] = [];
  constructor() {
    FakeSocket.instances.push(this);
    void Promise.resolve().then(() => this.onopen?.());
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  frame(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const liveSession = {
  roomId: "room",
  status: "live",
  language: "en",
  transcriptModel: "gpt-live-transcribe",
  qaModel: "gpt-6.1-sol",
  transportMode: "sfu",
  controller: { userId: "host" },
  startedAt: 1,
  updatedAt: 1,
};

let root: Root;
let controller!: ReturnType<typeof useMeetingTranscript>;
let startRelay: ReturnType<typeof vi.fn>;
let relayStatus: ReturnType<typeof vi.fn>;

async function mount(confirmNotesStart: () => Promise<boolean> = async () => true) {
  const token = async () => ({
    roomId: "room",
    workerUrl: "https://transcript.test",
    token: "fixture",
    expiresAt: Date.now() + 60_000,
    capabilities: { ask: true, start: true, stop: true, takeover: true },
  });
  const participants = new Map();
  function Harness() {
    controller = useMeetingTranscript({
      roomId: "room",
      isJoined: true,
      currentUserId: "host",
      currentDisplayName: "Host",
      isMuted: true,
      localStream: null,
      participants,
      activeSpeakerId: null,
      resolveDisplayName: () => "Host",
      getTranscriptToken: token,
      getTranscriptSfuRelayStatus: relayStatus,
      startTranscriptSfuRelay: startRelay,
      confirmNotesStart,
    });
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Harness />));
  return FakeSocket.instances[0];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "fixture" })));
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.instances = [];
  relayStatus = vi.fn(async () => ({
    status: "available",
    mode: "sfu",
    available: true,
    updatedAt: Date.now(),
  }));
  startRelay = vi.fn(async () => ({
    success: true,
    status: "running",
    updatedAt: Date.now(),
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a live caption language switch", () => {
  it("keeps the worker's reason and the running session when the switch is refused", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.takeover({ language: "hi" });
    });
    const reason = "Room AI settings could not be loaded. Please reconnect and try again.";
    await act(async () => socket.frame({ type: "error", message: reason }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await result).toBe(false);
    expect(controller.error).toBe(reason);
    expect(controller.session.language).toBe("en");
    expect(socket.sent.map(({ type }) => type)).not.toContain("session.relayFailed");
    expect(startRelay).not.toHaveBeenCalled();
  });

  it("starts the relay only after the worker accepts the switch", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.takeover({ language: "hi" });
    });
    expect(startRelay).not.toHaveBeenCalled();
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, status: "starting", language: "hi" } }),
    );
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, language: "hi", updatedAt: 2 } }),
    );
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );

    expect(await result).toBe(true);
    expect(startRelay).toHaveBeenCalledWith({ relayStartToken: "relay" });
    expect(controller.session.language).toBe("hi");
  });
});

describe("overlapping notes requests", () => {
  const requestIdFor = (socket: FakeSocket, language: string) =>
    socket.sent.find((message) => message.language === language)?.requestId;

  it("starts one relay, for the switch the worker accepted", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let hindi!: Promise<boolean>;
    let tamil!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
      tamil = controller.takeover({ language: "ta" });
    });
    const hindiId = requestIdFor(socket, "hi");
    const tamilId = requestIdFor(socket, "ta");
    expect(hindiId).toBeTruthy();
    expect(tamilId).not.toBe(hindiId);
    await act(async () =>
      socket.frame({
        type: "session.state",
        session: { ...liveSession, status: "starting", language: "hi", requestId: hindiId },
      }),
    );
    await act(async () =>
      socket.frame({ type: "error", message: "Notes changed while connecting.", requestId: tamilId }),
    );
    await act(async () =>
      socket.frame({
        type: "session.state",
        session: { ...liveSession, language: "hi", requestId: hindiId, updatedAt: 2 },
      }),
    );
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect([await hindi, await tamil]).toEqual([true, false]);
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("finishes a start whose acceptance was lost when the socket reconnected", async () => {
    const socket = await mount();
    await act(async () =>
      socket.frame({ type: "snapshot", session: { ...liveSession, status: "idle" } }),
    );

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.start({ language: "hi", transportMode: "sfu" });
    });
    const requestId = socket.sent.find((message) => message.type === "session.start")?.requestId;
    expect(requestId).toBeTruthy();
    await act(async () => socket.close());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    const reconnected = FakeSocket.instances.at(-1)!;
    expect(reconnected).not.toBe(socket);
    await act(async () =>
      reconnected.frame({
        type: "snapshot",
        session: { ...liveSession, language: "hi", requestId },
      }),
    );
    await act(async () =>
      reconnected.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );

    expect(await result).toBe(true);
    expect(controller.error).toBeNull();
  });

  it("does not let an older worker's single acceptance settle two overlapping requests", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let hindi!: Promise<boolean>;
    let tamil!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
      tamil = controller.takeover({ language: "ta" });
    });
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, status: "starting", language: "hi" } }),
    );
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, language: "hi", updatedAt: 2 } }),
    );
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });

    expect([await hindi, await tamil]).toEqual([false, false]);
    expect(startRelay.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe("requests that are replaced or recovered", () => {
  const requestIdFor = (socket: FakeSocket, language: string) =>
    socket.sent.find((message) => message.language === language)?.requestId;
  const token = (automatic?: boolean) => ({
    type: "sfu.relayStartToken",
    token: "relay",
    expiresAt: Date.now() + 60_000,
    ...(automatic ? { automatic: true } : {}),
  });
  const rebound = { userId: "host", connectionId: "conn-2" };
  const dropAndReconnect = async (socket: FakeSocket) => {
    await act(async () => socket.close());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    const reconnected = FakeSocket.instances.at(-1)!;
    expect(reconnected).not.toBe(socket);
    return reconnected;
  };

  it("settles a switch replaced by a newer one from the same controller without an error", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let hindi!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
    });
    const hindiId = requestIdFor(socket, "hi");
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, status: "starting", language: "hi", requestId: hindiId } }),
    );
    let tamil!: Promise<boolean>;
    await act(async () => {
      tamil = controller.takeover({ language: "ta" });
    });
    const tamilId = requestIdFor(socket, "ta");
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, status: "starting", language: "ta", requestId: tamilId } }),
    );
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, language: "ta", requestId: tamilId, updatedAt: 3 } }),
    );
    await act(async () => socket.frame(token()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });

    expect([await hindi, await tamil]).toEqual([false, true]);
    expect(controller.error).toBeNull();
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("counts an older worker's recovered start as a success after a socket drop", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "snapshot", session: { ...liveSession, status: "idle" } }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.start({ language: "hi", transportMode: "sfu" });
    });
    const reconnected = await dropAndReconnect(socket);
    await act(async () =>
      reconnected.frame({
        type: "snapshot",
        viewerConnectionId: "conn-2",
        session: { ...liveSession, language: "hi", controller: rebound },
      }),
    );
    await act(async () => reconnected.frame(token(true)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await result).toBe(true);
    expect(controller.error).toBeNull();
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("keeps the running relay when a reconnect shows the switch live and brings no new token", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.takeover({ language: "hi" });
    });
    const requestId = requestIdFor(socket, "hi");
    const reconnected = await dropAndReconnect(socket);
    await act(async () =>
      reconnected.frame({
        type: "snapshot",
        viewerConnectionId: "conn-2",
        session: { ...liveSession, language: "hi", requestId, controller: rebound },
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await result).toBe(true);
    expect(reconnected.sent.map(({ type }) => type)).not.toContain("session.relayFailed");
    expect(startRelay).not.toHaveBeenCalled();
  });

  it("starts the relay once for an automatic recovery token", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.takeover({ language: "hi" });
    });
    const requestId = requestIdFor(socket, "hi");
    const reconnected = await dropAndReconnect(socket);
    await act(async () =>
      reconnected.frame({
        type: "snapshot",
        viewerConnectionId: "conn-2",
        session: { ...liveSession, language: "hi", requestId, controller: rebound },
      }),
    );
    await act(async () => reconnected.frame(token(true)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await result).toBe(true);
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("reports a failed relay start to the request even when the recovery token also arrived", async () => {
    startRelay.mockResolvedValue({ success: false, status: "error", reason: "relay down", updatedAt: 1 });
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));

    let result!: Promise<boolean>;
    await act(async () => {
      result = controller.takeover({ language: "hi" });
    });
    const requestId = requestIdFor(socket, "hi");
    const reconnected = await dropAndReconnect(socket);
    await act(async () => reconnected.frame(token(true)));
    await act(async () =>
      reconnected.frame({
        type: "snapshot",
        viewerConnectionId: "conn-2",
        session: { ...liveSession, language: "hi", requestId, controller: rebound },
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await result).toBe(false);
    expect(reconnected.sent.map(({ type }) => type)).toContain("session.relayFailed");
    expect(startRelay).toHaveBeenCalledTimes(3);
  });
});

describe("two quick language picks, the second sent before the first is acknowledged", () => {
  const requestIdFor = (socket: FakeSocket, language: string) =>
    socket.sent.find((message) => message.language === language)?.requestId;
  const state = (status: string, language: string, requestId?: string) => ({
    type: "session.state",
    session: { ...liveSession, status, language, requestId, updatedAt: 9 },
  });
  const pickBoth = async (socket: FakeSocket) => {
    let hindi!: Promise<boolean>;
    let tamil!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120);
      tamil = controller.takeover({ language: "ta" });
    });
    return {
      hindi,
      tamil,
      hindiId: requestIdFor(socket, "hi"),
      tamilId: requestIdFor(socket, "ta"),
    };
  };

  it("lets the second pick win without an error when the worker applies both in turn", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const { hindi, tamil, hindiId, tamilId } = await pickBoth(socket);

    await act(async () => socket.frame(state("starting", "hi", hindiId)));
    await act(async () => socket.frame(state("starting", "ta", tamilId)));
    await act(async () => socket.frame(state("live", "ta", tamilId)));
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });

    expect([await hindi, await tamil]).toEqual([false, true]);
    expect(controller.error).toBeNull();
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("keeps the first pick when the worker refuses the second", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const { hindi, tamil, hindiId, tamilId } = await pickBoth(socket);

    await act(async () => socket.frame(state("starting", "hi", hindiId)));
    await act(async () =>
      socket.frame({ type: "error", message: "Notes changed while connecting.", requestId: tamilId }),
    );
    await act(async () => socket.frame(state("live", "hi", hindiId)));
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect([await hindi, await tamil]).toEqual([true, false]);
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("drops a late refusal of the first pick once the second is live", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const { hindi, tamil, hindiId, tamilId } = await pickBoth(socket);

    await act(async () => socket.frame(state("starting", "ta", tamilId)));
    await act(async () => socket.frame(state("live", "ta", tamilId)));
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );
    await act(async () =>
      socket.frame({ type: "error", requestId: hindiId, message: "Notes changed while connecting. Please try again." }),
    );

    expect([await hindi, await tamil]).toEqual([false, true]);
    expect(controller.session.language).toBe("ta");
    expect(controller.error).toBeNull();
    expect(startRelay).toHaveBeenCalledTimes(1);
  });

  it("settles a refused first pick as replaced while the second is still pending", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const { hindi, tamil, hindiId, tamilId } = await pickBoth(socket);

    await act(async () =>
      socket.frame({ type: "error", requestId: hindiId, message: "Notes changed while connecting. Please try again." }),
    );
    expect(controller.error).toBeNull();
    await act(async () => socket.frame(state("starting", "ta", tamilId)));
    await act(async () => socket.frame(state("live", "ta", tamilId)));
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: "relay", expiresAt: Date.now() + 60_000 }),
    );

    expect([await hindi, await tamil]).toEqual([false, true]);
    expect(controller.error).toBeNull();
  });
});

describe("restarting notes", () => {
  it("starts a fresh relay when notes restart within a second with the same token", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "snapshot", session: { ...liveSession, status: "idle" } }));
    const runNotes = async () => {
      let result!: Promise<boolean>;
      await act(async () => {
        result = controller.start({ language: "hi", transportMode: "sfu" });
      });
      const requestId = socket.sent.filter((message) => message.type === "session.start").at(-1)?.requestId;
      await act(async () =>
        socket.frame({ type: "session.state", session: { ...liveSession, status: "starting", requestId } }),
      );
      await act(async () =>
        socket.frame({ type: "session.state", session: { ...liveSession, requestId, updatedAt: 5 } }),
      );
      await act(async () =>
        socket.frame({ type: "sfu.relayStartToken", token: "same-second-token", expiresAt: Date.now() + 60_000 }),
      );
      return result;
    };

    expect(await runNotes()).toBe(true);
    await act(async () => {
      await controller.stop();
    });
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, status: "idle", requestId: undefined } }),
    );
    expect(await runNotes()).toBe(true);

    expect(startRelay).toHaveBeenCalledTimes(2);
  });
});

describe("caption language support", () => {
  it("follows what the worker says it supports", async () => {
    const socket = await mount();
    await act(async () =>
      socket.frame({ type: "snapshot", session: { ...liveSession, status: "idle" } }),
    );
    expect(controller.supportsCaptionLanguage).toBe(false);

    await act(async () =>
      socket.frame({
        type: "snapshot",
        session: { ...liveSession, status: "idle" },
        supportsCaptionLanguage: true,
      }),
    );
    expect(controller.supportsCaptionLanguage).toBe(true);
  });
});

describe("a relay start this tab no longer wants", () => {
  const superseded = {
    mode: "sfu",
    success: false,
    status: "error",
    reason: "A newer SFU transcript relay start superseded this request.",
    updatedAt: 1,
  };
  const holdFirstRelayStart = () => {
    let answer!: (response: unknown) => void;
    startRelay.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    return (response: unknown) => answer(response);
  };
  const acceptSwitch = async (socket: FakeSocket, language: string, updatedAt: number, relayToken: string) => {
    const requestId = socket.sent.filter((message) => message.language === language).at(-1)?.requestId;
    await act(async () =>
      socket.frame({
        type: "session.state",
        session: { ...liveSession, status: "starting", language, requestId },
      }),
    );
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, language, requestId, updatedAt } }),
    );
    await act(async () =>
      socket.frame({ type: "sfu.relayStartToken", token: relayToken, expiresAt: Date.now() + 60_000 }),
    );
  };

  it("stays silent and never retries when the SFU answers a start this tab replaced as superseded", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const answerFirst = holdFirstRelayStart();

    let hindi!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
    });
    await acceptSwitch(socket, "hi", 2, "relay-hi");
    expect(startRelay).toHaveBeenCalledTimes(1);

    let tamil!: Promise<boolean>;
    await act(async () => {
      tamil = controller.takeover({ language: "ta" });
    });
    await acceptSwitch(socket, "ta", 3, "relay-ta");
    expect(await tamil).toBe(true);

    await act(async () => answerFirst(superseded));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await hindi).toBe(false);
    expect(startRelay.mock.calls.map(([request]) => request)).toEqual([
      { relayStartToken: "relay-hi" },
      { relayStartToken: "relay-ta" },
    ]);
    expect(controller.error).toBeNull();
    expect(controller.sfuRelayStatus?.available).toBe(true);
    expect(socket.sent.map(({ type }) => type)).not.toContain("session.relayFailed");
  });

  it("stays silent when a start's answer arrives after Stop", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const answerFirst = holdFirstRelayStart();

    let hindi!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
    });
    await acceptSwitch(socket, "hi", 2, "relay-hi");
    await act(async () => {
      void controller.stop();
    });
    await act(async () => answerFirst(superseded));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await hindi).toBe(false);
    expect(startRelay).toHaveBeenCalledTimes(1);
    expect(controller.error).toBeNull();
    expect(socket.sent.map(({ type }) => type)).not.toContain("session.relayFailed");
  });

  it("keeps the relay status it had at Stop when a start's success arrives afterwards", async () => {
    const socket = await mount();
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    const answerFirst = holdFirstRelayStart();

    let hindi!: Promise<boolean>;
    await act(async () => {
      hindi = controller.takeover({ language: "hi" });
    });
    await acceptSwitch(socket, "hi", 2, "relay-hi");
    await act(async () => {
      void controller.stop();
    });
    const statusAtStop = controller.sfuRelayStatus;
    await act(async () => answerFirst({ mode: "sfu", success: true, status: "running", updatedAt: 9 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(await hindi).toBe(false);
    expect(startRelay).toHaveBeenCalledTimes(1);
    expect(controller.sfuRelayStatus).toEqual(statusAtStop);
  });
});

describe("picking the notes up again without a click", () => {
  const dropped = {
    type: "session.state",
    globalProviderKeysAvailable: { openai: true },
    session: {
      ...liveSession,
      status: "takeover_needed",
      controller: { userId: "host", connectionId: "gone" },
      updatedAt: 2,
    },
  };
  const takeovers = (socket: FakeSocket) =>
    socket.sent.filter(({ type }) => type === "session.takeover").length;
  const settle = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

  it("waits for the person's answer and stays off when they refuse", async () => {
    let answer!: (accepted: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const socket = await mount(confirm);
    await act(async () => socket.frame(dropped));
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(takeovers(socket)).toBe(0);
    await act(async () => answer(false));
    await settle();
    expect(takeovers(socket)).toBe(0);
  });

  it("resumes at once when the person already accepted the companies in use", async () => {
    const socket = await mount(async () => true);
    await act(async () => socket.frame(dropped));
    await settle();
    expect(takeovers(socket)).toBe(1);
  });

  it("does not take the notes from someone who resumed them during the question", async () => {
    let answer!: (accepted: boolean) => void;
    const socket = await mount(() => new Promise<boolean>((resolve) => (answer = resolve)));
    await act(async () => socket.frame(dropped));
    await act(async () =>
      socket.frame({ type: "session.state", session: { ...liveSession, controller: { userId: "sam" }, updatedAt: 3 } }),
    );
    await act(async () => answer(true));
    await settle();
    expect(takeovers(socket)).toBe(0);
  });
});

describe("asking before captions start or move to another connection", () => {
  const requests = (socket: FakeSocket) =>
    socket.sent.map(({ type }) => type).filter((type) => type === "session.start" || type === "session.takeover");
  const holdAnswer = () => {
    const answers: ((accepted: boolean) => void)[] = [];
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)));
    return { confirm, answer: (accepted: boolean) => act(async () => answers.shift()!(accepted)) };
  };
  const live = async (confirm: () => Promise<boolean>) => {
    const socket = await mount(confirm);
    await act(async () => socket.frame({ type: "session.state", session: liveSession }));
    return socket;
  };
  const switchLanguage = async () => {
    const settled = vi.fn();
    await act(async () => {
      void controller.takeover({ language: "hi" }).then(settled);
    });
    return settled;
  };

  it.each([true, false])("sends a language switch only after a yes (%s)", async (accepted) => {
    const { confirm, answer } = holdAnswer();
    const socket = await live(confirm);
    const settled = await switchLanguage();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(requests(socket)).toEqual([]);
    await answer(accepted);
    expect(requests(socket)).toEqual(accepted ? ["session.takeover"] : []);
    if (!accepted) expect(settled).toHaveBeenCalledWith(false);
  });

  it("asks about the models it is about to start", async () => {
    const { confirm, answer } = holdAnswer();
    const socket = await mount(confirm);
    await act(async () => socket.frame({ type: "snapshot", session: { ...liveSession, status: "idle" } }));
    await act(async () => {
      void controller.start({ transcriptModel: "saaras:v3", qaModel: "claude-haiku-5-5", transportMode: "sfu" });
    });
    expect(confirm).toHaveBeenCalledWith({ transcriptModel: "saaras:v3", qaModel: "claude-haiku-5-5" });
    expect(requests(socket)).toEqual([]);
    await answer(true);
    expect(requests(socket)).toEqual(["session.start"]);
  });

  it("asks last, so a company changed during the other checks is asked about", async () => {
    let relayAnswers!: () => void;
    const { confirm } = holdAnswer();
    await live(confirm);
    relayStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          relayAnswers = () => resolve({ status: "available", mode: "sfu", available: true, updatedAt: 1 });
        }),
    );
    await switchLanguage();
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => relayAnswers());
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("asks again after the notes connection was lost during the question", async () => {
    const { confirm, answer } = holdAnswer();
    const socket = await live(confirm);
    await switchLanguage();
    await act(async () => socket.close());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const next = FakeSocket.instances.at(-1)!;
    expect(next).not.toBe(socket);
    await act(async () => next.close());
    await answer(true);
    const last = FakeSocket.instances.at(-1)!;
    expect(requests(last)).toEqual([]);
    expect(confirm).toHaveBeenCalledTimes(2);
    await answer(true);
    expect(requests(last)).toEqual(["session.takeover"]);
  });

  it.each([
    ["they stopped the notes", () => void controller.stop()],
    [
      "someone else took the notes over",
      (socket: FakeSocket) =>
        socket.frame({ type: "session.state", session: { ...liveSession, controller: { userId: "sam" }, updatedAt: 3 } }),
    ],
    [
      "the notes ended",
      (socket: FakeSocket) =>
        socket.frame({ type: "session.state", session: { ...liveSession, status: "idle", controller: null, startedAt: null } }),
    ],
  ])("sends nothing after a yes when %s during the question", async (_, happen) => {
    const { confirm, answer } = holdAnswer();
    const socket = await live(confirm);
    const settled = await switchLanguage();
    await act(async () => happen(socket));
    await answer(true);
    expect(requests(socket)).toEqual([]);
    expect(settled).toHaveBeenCalledWith(false);
  });
});

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMeetRefs } from "../src/app/hooks/useMeetRefs";
import { useMeetSocket } from "../src/app/hooks/useMeetSocket";
import { participantReducer } from "../src/app/lib/participant-reducer";

type Options = Parameters<typeof useMeetSocket>[0];
type JoinInfo = Awaited<ReturnType<Options["getJoinInfo"]>>;

const tokenFor = (roomId: string) => `token-for-${roomId}`;

// The socket hook with a fake socket.io. `adoptJoinIdentity` stands in for
// the page: it answers whether the token names an identity the page has not
// taken yet.
const createHarness = (
  overrides: Partial<Options> & {
    getJoinInfo?: Options["getJoinInfo"];
  } = {},
) => {
  const handlers = new Map<string, (...args: never[]) => void>();
  const socket = {
    io: { on: vi.fn(), engine: { transport: { close: vi.fn() } } },
    connected: false,
    on: vi.fn((event: string, handler: (...args: never[]) => void) => handlers.set(event, handler)),
    emit: vi.fn(),
    disconnect: vi.fn(() => {
      socket.connected = false;
    }),
  };
  const io = vi.fn((_url: string, _options: { auth: { token: string } }) => socket);
  const getJoinInfo = vi.fn(
    overrides.getJoinInfo ??
      (async (roomId: string): Promise<JoinInfo> => ({
        token: tokenFor(roomId),
        sfuUrl: "http://localhost:3031",
      })),
  );
  let api!: ReturnType<typeof useMeetSocket>;
  function Harness() {
    const refs = useMeetRefs();
    (overrides as { captureRefs?: (captured: typeof refs) => void }).captureRefs?.(refs);
    const noop = () => {};
    const supplied = {
      refs, roomId: "room-a", userId: "guest-before#session", localStream: null,
      prewarm: { io, Device: (overrides as { Device?: unknown }).Device ?? null, isReady: true },
      isMuted: true, isCameraOff: true, displayNameInput: "Viewer",
      primeAudioOutput: noop,
      chat: { setChatMessages: noop, setChatOverlayMessages: noop, setUnreadCount: noop, isChatOpenRef: { current: false } },
      ...overrides,
      getJoinInfo,
    };
    const options = new Proxy(supplied, {
      get: (target, key) => key in target ? Reflect.get(target, key) : typeof key === "string" && (key.startsWith("set") || key === "dispatchParticipants" || key === "clearReactions" || key === "stopLocalTrack") ? noop : undefined,
    }) as unknown as Options;
    api = useMeetSocket(options);
    return null;
  }
  renderToString(createElement(Harness));
  // Starts a connection and, once the hook has opened a socket, lets it connect.
  const connect = async (roomId: string, opened: number) => {
    const pending = api.connectSocket(roomId);
    await vi.waitFor(() => expect(io).toHaveBeenCalledTimes(opened));
    socket.connected = true;
    handlers.get("connect")?.(...([] as never[]));
    await pending;
  };
  const tokenOfSocket = (call: number) => io.mock.calls[call][1].auth.token;
  return { api, socket, io, getJoinInfo, connect, tokenOfSocket, handlers };
};

beforeEach(() => {
  vi.stubGlobal("window", { setTimeout, clearTimeout, setInterval, clearInterval });
});
afterEach(() => vi.unstubAllGlobals());

describe("the identity a socket is opened as", () => {
  it("is never one the page has not taken: the connect stops, and the same token is used once it has", async () => {
    const adoptJoinIdentity = vi.fn<(token: string, roomId: string) => boolean>(() => true);
    const h = createHarness({ adoptJoinIdentity });

    await expect(h.api.connectSocket("room-a")).rejects.toThrow("another identity");
    expect(adoptJoinIdentity).toHaveBeenCalledWith(tokenFor("room-a"), "room-a");
    expect(h.io).not.toHaveBeenCalled();

    adoptJoinIdentity.mockReturnValue(false);
    await h.connect("room-a", 1);

    expect(h.tokenOfSocket(0)).toBe(tokenFor("room-a"));
    expect(h.getJoinInfo).toHaveBeenCalledTimes(1);
  });

  it("is not a provisional one after the token could not be fetched", async () => {
    const adoptJoinIdentity = vi.fn(() => false);
    let fail = true;
    const h = createHarness({
      adoptJoinIdentity,
      getJoinInfo: async (roomId) => {
        if (fail) throw new Error("join route unreachable");
        return { token: tokenFor(roomId), sfuUrl: "http://localhost:3031" };
      },
    });

    await expect(h.api.connectSocket("room-a")).rejects.toThrow("join route unreachable");
    expect(h.io).not.toHaveBeenCalled();
    expect(adoptJoinIdentity).not.toHaveBeenCalled();

    fail = false;
    await h.connect("room-a", 1);
    expect(adoptJoinIdentity).toHaveBeenCalledWith(tokenFor("room-a"), "room-a");
  });
});

describe("an answer that came before the click and names another identity", () => {
  it("is asked for again when its server is gone by the time the page has that identity", async () => {
    let refs!: ReturnType<typeof useMeetRefs>;
    const adoptJoinIdentity = vi.fn(() => true);
    const joinInfo = { token: tokenFor("room-a"), sfuUrl: "http://localhost:3031" };
    const find = vi.fn().mockResolvedValue(null);
    find.mockResolvedValueOnce({ joinInfo, receivedAt: Date.now(), takeSocket: () => null });
    const h = createHarness({
      adoptJoinIdentity,
      earlyConnections: { find, drop: vi.fn() },
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    refs.connectSocketRef.current = h.api.connectSocket;
    await expect(h.api.connectSocket("room-a")).rejects.toThrow("another identity");
    expect(h.getJoinInfo).not.toHaveBeenCalled();

    adoptJoinIdentity.mockReturnValue(false);
    const joining = h.api.connectSocket("room-a");
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(1));
    h.handlers.get("connect_error")?.(...([new Error("websocket error")] as never[]));
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(2));
    h.socket.connected = true;
    h.handlers.get("connect")?.(...([] as never[]));
    await joining;
    expect(h.getJoinInfo).toHaveBeenCalledTimes(1);
  });
});

describe("a join that adopts the identity its token names", () => {
  it("shows no connection error and logs none, and only a failed retry is an error (Astra)", async () => {
    const adoptJoinIdentity = vi.fn<(token: string, roomId: string) => boolean>(() => true);
    const setMeetError = vi.fn();
    const setConnectionState = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let fetches = 0;
    const h = createHarness({
      adoptJoinIdentity,
      setMeetError,
      setConnectionState,
      getJoinInfo: async (roomId: string): Promise<JoinInfo> => {
        fetches += 1;
        if (fetches === 2) throw new Error("join route 503");
        return { token: tokenFor(roomId), sfuUrl: "http://localhost:3031" };
      },
    });
    const connectionFailed = expect.objectContaining({ code: "CONNECTION_FAILED" }) as unknown;

    await expect(h.api.connectSocket("room-a")).rejects.toThrow("another identity");

    expect(setMeetError).not.toHaveBeenCalledWith(connectionFailed);
    expect(setConnectionState).not.toHaveBeenCalledWith("error");
    expect(consoleError).not.toHaveBeenCalled();

    adoptJoinIdentity.mockReturnValue(false);
    await h.connect("room-a", 1);
    expect(setMeetError).not.toHaveBeenCalledWith(connectionFailed);

    h.socket.connected = false;
    await expect(h.api.connectSocket("room-b")).rejects.toThrow("join route 503");
    expect(setMeetError).toHaveBeenCalledWith(connectionFailed);
    expect(setConnectionState).toHaveBeenCalledWith("error");
    consoleError.mockRestore();
  });
});

describe("a waiting tab that the host approves twice", () => {
  it("joins once (Greptile)", async () => {
    let refs!: ReturnType<typeof useMeetRefs>;
    const h = createHarness({
      adoptJoinIdentity: () => false,
      joinMode: "webinar_attendee",
      bypassMediaPermissions: true,
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    await h.connect("room-a", 1);
    refs.currentRoomIdRef.current = "room-a";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const joinsStarted = () =>
      info.mock.calls.filter(([message]) => message === "[Meets] Join approved! Re-attempting join...").length;

    h.handlers.get("joinApproved")?.(...([] as never[]));
    h.handlers.get("joinApproved")?.(...([] as never[]));
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(joinsStarted()).toBe(1);
    expect(info).toHaveBeenCalledWith("[Meets] Join already approved; ignoring a repeated approval.");
    info.mockRestore();
    error.mockRestore();
  });
});

describe("a waiting tab approved while its meeting runs on another SFU", () => {
  it("follows the redirect to that SFU and asks to join there", async () => {
    let refs!: ReturnType<typeof useMeetRefs>;
    const setMeetError = vi.fn();
    const h = createHarness({
      adoptJoinIdentity: () => false,
      joinMode: "webinar_attendee",
      bypassMediaPermissions: true,
      setMeetError,
      Device: class {
        handlerName = "Chrome111";
      },
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    await h.connect("room-a", 1);
    refs.currentRoomIdRef.current = "room-a";
    refs.connectSocketRef.current = h.api.connectSocket;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const joins: string[] = [];
    h.socket.emit.mockImplementation((event: string, ...args: unknown[]) => {
      if (event !== "joinRoom") return;
      const answer = args.at(-1) as (response: unknown) => void;
      joins.push(String(h.io.mock.calls.at(-1)?.[0]));
      answer(
        joins.length === 1
          ? {
              error: "Room is hosted by another SFU instance.",
              roomId: "room-a",
              redirectInstanceId: "sfu-b",
              redirectUrl: "https://sfu-b.example.test",
            }
          : { error: "Stopped here." },
      );
    });

    h.handlers.get("joinApproved")?.(...([] as never[]));
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(2));
    h.socket.connected = true;
    h.handlers.get("connect")?.(...([] as never[]));
    await vi.waitFor(() => expect(joins).toHaveLength(2));
    await vi.waitFor(() => expect(error).toHaveBeenCalled());

    expect(h.io.mock.calls[1][0]).toBe("https://sfu-b.example.test");
    expect(joins[1]).toBe("https://sfu-b.example.test");
    expect(setMeetError).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Stopped here." }));
    info.mockRestore();
    error.mockRestore();
  });
});

describe("a host tab whose guest lost its host rights", () => {
  it("stops acting as a host once the room's host list leaves it out (Daybreak)", async () => {
    const setIsAdmin = vi.fn();
    let refs!: ReturnType<typeof useMeetRefs>;
    const h = createHarness({
      adoptJoinIdentity: () => false,
      setIsAdmin,
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    await h.connect("room-a", 1);
    refs.currentRoomIdRef.current = "room-a";

    h.handlers.get("adminUsersChanged")?.(...([{ roomId: "room-a", hostUserIds: ["guest-before#session", "host#h"] }] as never[]));
    expect(setIsAdmin).not.toHaveBeenCalledWith(false);

    h.handlers.get("adminUsersChanged")?.(...([{ roomId: "room-a", hostUserIds: ["host#h"] }] as never[]));
    expect(setIsAdmin).toHaveBeenCalledWith(false);
  });
});

describe("the stay a person is listed under", () => {
  it("is the one the SFU names, also when their departure was never heard", async () => {
    let people: ReturnType<typeof participantReducer> = new Map();
    const h = createHarness({
      adoptJoinIdentity: () => false,
      playNotificationSound: () => {},
      dispatchParticipants: (action) => {
        people = participantReducer(people, action);
      },
    });
    await h.connect("room-a", 1);
    const hears = (event: string, payload: object) => h.handlers.get(event)?.(...([payload] as never[]));
    const stay = () => people.get("sam#tab")?.stayId;

    hears("userJoined", { userId: "sam#tab", stayId: "first", displayName: "Sam" });
    expect(stay()).toBe("first");
    hears("displayNameSnapshot", { users: [{ userId: "sam#tab", stayId: "second", displayName: "Sam" }] });
    expect(stay()).toBe("second");
    hears("userJoined", { userId: "sam#tab", stayId: "third", displayName: "Sam" });
    expect(stay()).toBe("third");
  });
});

describe("a socket that is still open after a join failed", () => {
  it("is reused for the same room", async () => {
    const h = createHarness({ adoptJoinIdentity: () => false });
    await h.connect("room-a", 1);

    await h.api.connectSocket("room-a");

    expect(h.io).toHaveBeenCalledTimes(1);
    expect(h.getJoinInfo).toHaveBeenCalledTimes(1);
  });

  it("is replaced, with that room's own token, when the room code is corrected", async () => {
    const adoptJoinIdentity = vi.fn(() => false);
    const h = createHarness({ adoptJoinIdentity });
    await h.connect("room-a", 1);

    await h.connect("room-b", 2);

    expect(h.socket.disconnect).toHaveBeenCalled();
    expect(h.tokenOfSocket(1)).toBe(tokenFor("room-b"));
    expect(adoptJoinIdentity).toHaveBeenLastCalledWith(tokenFor("room-b"), "room-b");
  });
});

describe("a join that starts over under the identity its token named", () => {
  class PageStream {
    constructor(private readonly tracks: Array<{ kind: string }> = []) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((track) => track.kind === "audio");
    }
    getVideoTracks() {
      return this.tracks.filter((track) => track.kind === "video");
    }
  }
  beforeEach(() => vi.stubGlobal("MediaStream", PageStream));

  const capture = (id: string) => {
    const track = { id, kind: "audio", readyState: "live", stop: vi.fn() };
    const stream = {
      id,
      getTracks: () => [track],
      getAudioTracks: () => [track],
      getVideoTracks: () => [],
    } as unknown as MediaStream;
    return { track, stream };
  };

  it("asks for the microphone once, and leaves no capture outside the page's stream", async () => {
    const adoptJoinIdentity = vi.fn(() => false).mockReturnValueOnce(true);
    const answerCapture: Array<(stream: MediaStream) => void> = [];
    const captures = [capture("first"), capture("second")];
    const requestMediaPermissions = vi.fn(
      () => new Promise<MediaStream>((resolve) => answerCapture.push(resolve)),
    );
    let pageStream: MediaStream | null = null;
    const setLocalStream = vi.fn((next: MediaStream | null | ((current: MediaStream | null) => MediaStream | null)) => {
      pageStream = typeof next === "function" ? next(pageStream) : next;
    });
    const stopLocalTrack = vi.fn();
    const h = createHarness({ adoptJoinIdentity, requestMediaPermissions, setLocalStream, stopLocalTrack });

    await h.api.joinRoomById("room-a");
    expect(answerCapture).toHaveLength(1);
    const rejoined = h.api.joinRoomById("room-a");
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(1));
    answerCapture.forEach((answer, index) => answer(captures[index].stream));
    await vi.waitFor(() => expect(setLocalStream).toHaveBeenCalled());
    const failSocket = h.socket.on.mock.calls.find(([name]) => name === "connect_error")?.[1];
    failSocket?.(...([new Error("the signaling connection closed")] as never[]));
    await rejoined;

    expect(requestMediaPermissions).toHaveBeenCalledTimes(1);
    expect(stopLocalTrack).toHaveBeenCalledWith(captures[0].track);
    expect(pageStream).toBeNull();
  });
});

describe("a reconnect that starts over under the identity its token named", () => {
  it("keeps the codes and the name the meeting was joined with", async () => {
    const adoptJoinIdentity = vi.fn(() => false).mockReturnValueOnce(true);
    let refs!: ReturnType<typeof useMeetRefs>;
    const h = createHarness({
      adoptJoinIdentity,
      joinMode: "webinar_attendee",
      bypassMediaPermissions: true,
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    refs.joinOptionsRef.current = {
      joinMode: "webinar_attendee",
      displayName: "Asha",
      webinarInviteCode: "webinar-code",
      meetingInviteCode: "meeting-code",
    };

    // The reconnect asks for a token, which names another identity.
    await expect(h.api.connectSocket("room-a")).rejects.toThrow("another identity");
    // The page has taken that identity and joins again.
    void h.api.joinRoomById("room-a");
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(1));

    expect(refs.joinOptionsRef.current).toEqual(
      expect.objectContaining({
        joinMode: "webinar_attendee",
        displayName: "Asha",
        webinarInviteCode: "webinar-code",
        meetingInviteCode: "meeting-code",
      }),
    );
  });

  it("does not carry the codes into a join that is not a restart", async () => {
    let refs!: ReturnType<typeof useMeetRefs>;
    const h = createHarness({
      adoptJoinIdentity: () => false,
      joinMode: "webinar_attendee",
      bypassMediaPermissions: true,
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as Partial<Options>);
    refs.joinOptionsRef.current = { joinMode: "webinar_attendee", webinarInviteCode: "code-of-another-meeting" };

    void h.api.joinRoomById("room-b");
    await vi.waitFor(() => expect(h.io).toHaveBeenCalledTimes(1));

    expect(refs.joinOptionsRef.current?.webinarInviteCode).toBeUndefined();
  });
});

describe("a tab that follows a redirect to another SFU", () => {
  const sockets: Array<{
    url: string;
    connected: boolean;
    handlers: Map<string, (...args: never[]) => void>;
    joins: number;
    on: ReturnType<typeof vi.fn>;
    emit: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  const io = vi.fn((url: string) => {
    const handlers = new Map<string, (...args: never[]) => void>();
    const socket = {
      io: { on: vi.fn(), engine: { transport: { close: vi.fn() } } },
      url,
      connected: false,
      handlers,
      joins: 0,
      on: vi.fn((event: string, handler: (...args: never[]) => void) => handlers.set(event, handler)),
      emit: vi.fn((event: string, ...args: unknown[]) => {
        if (event !== "joinRoom") return;
        socket.joins += 1;
        const answer = args.at(-1) as (response: unknown) => void;
        answer(
          url === "https://sfu-b.example.test"
            ? { error: "Stopped here." }
            : {
                error: "Room is hosted by another SFU instance.",
                roomId: "room-a",
                redirectInstanceId: "sfu-b",
                redirectUrl: "https://sfu-b.example.test",
              },
        );
      }),
      disconnect: vi.fn(() => {
        if (!socket.connected) return;
        socket.connected = false;
        handlers.get("disconnect")?.(...(["io client disconnect"] as never[]));
      }),
    };
    sockets.push(socket);
    return socket;
  });
  const open = (index: number) => {
    sockets[index].connected = true;
    sockets[index].handlers.get("connect")?.(...([] as never[]));
  };

  it.each([
    ["a waiting tab the host approved", "approval"],
    ["a tab that reconnects", "reconnect"],
  ] as const)("joins there once: %s", async (_name, path) => {
    sockets.length = 0;
    io.mockClear();
    let refs!: ReturnType<typeof useMeetRefs>;
    const h = createHarness({
      adoptJoinIdentity: () => false,
      joinMode: "webinar_attendee",
      bypassMediaPermissions: true,
      prewarm: { io, Device: class { handlerName = "Chrome111"; }, isReady: true },
      captureRefs: (captured: ReturnType<typeof useMeetRefs>) => {
        refs = captured;
      },
    } as unknown as Partial<Options>);
    const connected = h.api.connectSocket("room-a");
    await vi.waitFor(() => expect(io).toHaveBeenCalledTimes(1));
    open(0);
    await connected;
    refs.currentRoomIdRef.current = "room-a";
    refs.connectSocketRef.current = h.api.connectSocket;
    const reconnectsStarted = vi.fn();
    refs.handleReconnectRef.current = reconnectsStarted;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    if (path === "approval") {
      sockets[0].handlers.get("joinApproved")?.(...([] as never[]));
    } else {
      void h.api.retryReconnect();
    }
    await vi.waitFor(() => expect(io).toHaveBeenCalledTimes(2));
    open(1);
    await vi.waitFor(() => expect(sockets[1].joins).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(sockets[0].disconnect).toHaveBeenCalled();
    expect(reconnectsStarted).not.toHaveBeenCalled();
    expect(io).toHaveBeenCalledTimes(2);
    expect(sockets[0].joins).toBe(1);
    expect(sockets[1].joins).toBe(1);
    info.mockRestore();
    error.mockRestore();
    warn.mockRestore();
  }, 10_000);
});

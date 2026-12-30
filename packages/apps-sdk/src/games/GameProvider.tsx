import { AI_GENERATION_LIMITS } from "@conclave/ai/limits";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Socket } from "socket.io-client";
import type {
  GameAiConsent,
  GameCatalogEntry,
  GameConfig,
  GameContextValue,
  GameMoveResult,
  GamePublicState,
  GameUser,
  GameVote,
} from "./types";

const ACK_TIMEOUT_MS = 8_000;
const START_GAME_ACK_TIMEOUT_MS = AI_GENERATION_LIMITS.gameAckTimeoutMs;

const GameContext = createContext<GameContextValue | null>(null);

const isPublicState = (value: unknown): value is GamePublicState => {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.gameId === "string" &&
    typeof record.phase === "string" &&
    Array.isArray(record.players)
  );
};

const emitWithAck = <T,>(
  socket: Socket,
  event: string,
  payload: unknown,
  fallback: T,
  timeoutMs = ACK_TIMEOUT_MS,
  options: {signal?: AbortSignal; interrupted?: T} = {},
): Promise<T> =>
  new Promise((resolve) => {
    const {signal} = options;
    let settled = false;
    const done = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("disconnect", interrupted);
      signal?.removeEventListener("abort", interrupted);
      resolve(value);
    };
    const interrupted = () => done(options.interrupted ?? fallback);
    const timer = setTimeout(() => done(fallback), timeoutMs);
    const ack = (response: T) => {
      clearTimeout(timer);
      done(response);
    };
    socket.on("disconnect", interrupted);
    signal?.addEventListener("abort", interrupted, { once: true });
    if (!socket.connected || signal?.aborted) {
      interrupted();
      return;
    }
    if (payload === undefined) {
      socket.emit(event, ack);
    } else {
      socket.emit(event, payload, ack);
    }
  });

export type GameProviderProps = {
  socket: Socket | null;
  user?: GameUser;
  isAdmin?: boolean;
  isReadOnly?: boolean;
  aiConsent?: GameAiConsent;
  children: React.ReactNode;
};

export function GameProvider({
  socket,
  user,
  isAdmin = false,
  isReadOnly = false,
  aiConsent,
  children,
}: GameProviderProps) {
  const [catalog, setCatalog] = useState<GameCatalogEntry[]>([]);
  const [publicState, setPublicState] = useState<GamePublicState | null>(null);
  const [view, setView] = useState<unknown>(null);
  const [vote, setVote] = useState<GameVote | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const activeGameRef = useRef<GamePublicState | null>(null);
  const pendingStart = useRef<{ attempt: AbortController; isAsking: boolean } | null>(null);
  useEffect(() => () => {
    pendingStart.current?.attempt.abort();
    pendingStart.current = null;
  }, [socket]);

  const userId = selfId ?? user?.id ?? null;

  const showGame = useCallback((game: GamePublicState) => {
    activeGameRef.current = game;
    setPublicState(game);
    if (!game.finished && pendingStart.current?.isAsking) pendingStart.current.attempt.abort();
  }, []);

  const applySnapshot = useCallback((state: unknown) => {
    if (!state || typeof state !== "object") return;
    const record = state as {
      active?: boolean;
      public?: unknown;
      view?: unknown;
      vote?: unknown;
      selfId?: unknown;
    };
    if (typeof record.selfId === "string" && record.selfId) {
      setSelfId(record.selfId);
    }
    if (record.active && isPublicState(record.public)) {
      showGame(record.public);
      setView(record.view ?? null);
    } else {
      activeGameRef.current = null;
      setPublicState(null);
      setView(null);
    }
    setVote((record.vote as GameVote | null) ?? null);
  }, [showGame]);

  const refresh = useCallback(() => {
    if (!socket) return;
    socket.emit("game:getState", (state: unknown) => {
      applySnapshot(state);
    });
    socket.emit("game:list", (entries: unknown) => {
      if (Array.isArray(entries)) {
        setCatalog(entries as GameCatalogEntry[]);
      }
    });
  }, [socket, applySnapshot]);

  useEffect(() => {
    if (!socket) {
      setPublicState(null);
      setView(null);
      setVote(null);
      setSelfId(null);
      activeGameRef.current = null;
      return;
    }

    const onSnapshot = (state: unknown) => applySnapshot(state);

    const onState = (state: unknown) => {
      if (isPublicState(state)) showGame(state);
    };
    const onView = (payload: unknown) => {
      if (!payload || typeof payload !== "object") return;
      const record = payload as { gameId?: unknown; view?: unknown };
      if (
        typeof record.gameId === "string" &&
        record.gameId === activeGameRef.current?.gameId
      ) {
        setView(record.view ?? null);
      }
    };
    const onEnded = () => {
      activeGameRef.current = null;
      setPublicState(null);
      setView(null);
      setVote(null);
    };
    const onVote = (payload: unknown) => {
      setVote((payload as GameVote | null) ?? null);
    };

    socket.on("game:state", onState);
    socket.on("game:view", onView);
    socket.on("game:snapshot", onSnapshot);
    socket.on("game:ended", onEnded);
    socket.on("game:vote", onVote);
    socket.on("connect", refresh);
    refresh();

    return () => {
      socket.off("game:state", onState);
      socket.off("game:view", onView);
      socket.off("game:snapshot", onSnapshot);
      socket.off("game:ended", onEnded);
      socket.off("game:vote", onVote);
      socket.off("connect", refresh);
    };
  }, [socket, refresh, applySnapshot, showGame]);

  const startGame = useCallback(
    async (gameId: string, options?: GameConfig): Promise<GameMoveResult> => {
      if (isReadOnly) {
        return { success: false, error: "Observer mode is read-only" };
      }
      if (!socket?.connected) return { success: false, error: "Not connected" };
      if (pendingStart.current) return { success: false, error: "A game is already starting" };
      const attempt = new AbortController();
      const start = { attempt, isAsking: false };
      pendingStart.current = start;
      try {
        for (;;) {
          const agreedCompanies = aiConsent?.questionCompanies();
          const response = await emitWithAck<GameMoveResult>(
            socket,
            "game:start",
            { gameId, options, agreedCompanies },
            { success: false, error: "Timed out" },
            START_GAME_ACK_TIMEOUT_MS,
            {signal: attempt.signal, interrupted: {success: false, error: "Game start interrupted. Try again."}},
          );
          if (response.success || !aiConsent || !agreedCompanies) return response;
          start.isAsking = true;
          const answer = await aiConsent.agreeToStart(response, agreedCompanies, attempt.signal);
          start.isAsking = false;
          if (answer === "not_asked") return response;
          if (answer === "declined") return { success: false, cancelled: true };
        }
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : "Something went wrong",
        };
      } finally {
        if (pendingStart.current === start) pendingStart.current = null;
      }
    },
    [aiConsent, socket, isReadOnly],
  );

  const endGame = useCallback(async (): Promise<GameMoveResult> => {
    if (isReadOnly) {
      return { success: false, error: "Observer mode is read-only" };
    }
    if (!socket) return { success: false, error: "Not connected" };
    const attempt = pendingStart.current?.attempt;
    const result = await emitWithAck<GameMoveResult>(
      socket,
      "game:end",
      undefined,
      { success: false, error: "Timed out" },
    );
    if (result.success) attempt?.abort();
    return result;
  }, [socket, isReadOnly]);

  const joinGame = useCallback(async (): Promise<GameMoveResult> => {
    if (isReadOnly) {
      return { success: false, error: "Observer mode is read-only" };
    }
    if (!socket) return { success: false, error: "Not connected" };
    return emitWithAck<GameMoveResult>(
      socket,
      "game:join",
      undefined,
      { success: false, error: "Timed out" },
    );
  }, [socket, isReadOnly]);

  const move = useCallback(
    async (type: string, payload?: unknown): Promise<GameMoveResult> => {
      if (isReadOnly) {
        return { success: false, error: "Observer mode is read-only" };
      }
      if (!socket) return { success: false, error: "Not connected" };
      const game = activeGameRef.current;
      if (!game) return { success: false, error: "No active game" };
      return emitWithAck<GameMoveResult>(
        socket,
        "game:move",
        {
          gameId: game.gameId,
          type,
          payload,
          agreedCompanies: game.answersGoTo && aiConsent?.answerCompanies(game.instanceId),
        },
        { success: false, error: "Timed out" },
      );
    },
    [aiConsent, socket, isReadOnly],
  );

  const openVote = useCallback(
    async (candidateIds?: string[]): Promise<GameMoveResult> => {
      if (isReadOnly) {
        return { success: false, error: "Observer mode is read-only" };
      }
      if (!socket) return { success: false, error: "Not connected" };
      return emitWithAck<GameMoveResult>(
        socket,
        "game:vote:open",
        { candidates: candidateIds },
        { success: false, error: "Timed out" },
      );
    },
    [socket, isReadOnly],
  );

  const castVote = useCallback(
    async (gameId: string): Promise<GameMoveResult> => {
      if (isReadOnly) {
        return { success: false, error: "Observer mode is read-only" };
      }
      if (!socket) return { success: false, error: "Not connected" };
      return emitWithAck<GameMoveResult>(
        socket,
        "game:vote:cast",
        { gameId },
        { success: false, error: "Timed out" },
      );
    },
    [socket, isReadOnly],
  );

  const cancelVote = useCallback(async (): Promise<GameMoveResult> => {
    if (isReadOnly) {
      return { success: false, error: "Observer mode is read-only" };
    }
    if (!socket) return { success: false, error: "Not connected" };
    return emitWithAck<GameMoveResult>(
      socket,
      "game:vote:cancel",
      undefined,
      { success: false, error: "Timed out" },
    );
  }, [socket, isReadOnly]);

  const value = useMemo<GameContextValue>(
    () => ({
      catalog,
      publicState,
      view,
      vote,
      isActive: publicState !== null,
      isAdmin: isReadOnly ? false : isAdmin,
      isReadOnly,
      userId,
      startGame,
      endGame,
      joinGame,
      move,
      openVote,
      castVote,
      cancelVote,
      refresh,
    }),
    [
      catalog,
      publicState,
      view,
      vote,
      isAdmin,
      isReadOnly,
      userId,
      startGame,
      endGame,
      joinGame,
      move,
      openVote,
      castVote,
      cancelVote,
      refresh,
    ],
  );

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export const useGame = (): GameContextValue => {
  const context = useContext(GameContext);
  if (!context) {
    throw new Error("useGame must be used within a GameProvider");
  }
  return context;
};

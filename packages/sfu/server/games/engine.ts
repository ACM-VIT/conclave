import { randomUUID } from "node:crypto";
import type { AiConsentCompany } from "@conclave/meeting-core/ai-consent";
import { Logger } from "../../utilities/loggers.js";
import { createRng, createSeed } from "./rng.js";
import {
  GameMoveError,
  type GameBackgroundResult,
  type GameConfig,
  type GameContext,
  type GameDecider,
  type GamePendingMove,
  type GameModule,
  type GameOptionSpec,
  type GamePlayer,
  type GamePublicState,
  type GameRng,
} from "./types.js";

export const MAX_MOVE_HOLD_MS = 8_000;

export type GameMoveResult = { ok: true } | { ok: false; error: string; changed: boolean };

type RunningTask = {
  key: string;
  controller: AbortController;
  result: GameBackgroundResult | null;
};

export class GameSession {
  readonly instanceId = randomUUID();
  readonly module: GameModule;
  readonly hostId: string;
  private readonly topicCompanies: readonly AiConsentCompany[] | null;
  private players: GamePlayer[];
  private activePlayers: GamePlayer[];
  private reconnectingIds = new Set<string>();
  private readonly playerIds: Set<string>;
  private readonly rng: GameRng;
  private adminIds: Set<string>;
  private readonly config: GameConfig;
  private readonly content: unknown | null;
  private state: unknown;
  private finished = false;
  private readonly prepareCache = new Map<string, unknown>();
  private readonly pendingMoves = new Map<string, number>();
  private pendingJoiners: GamePlayer[] = [];
  private task: RunningTask | null = null;

  constructor(options: {
    module: GameModule;
    players: GamePlayer[];
    adminIds: Iterable<string>;
    hostId: string;
    config?: GameConfig;
    content?: unknown | null;
    topicCompanies?: readonly AiConsentCompany[] | null;
    seed?: number;
  }) {
    this.module = options.module;
    this.players = dedupePlayers(options.players);
    this.playerIds = new Set(this.players.map((player) => player.id));
    this.activePlayers = this.players.slice();
    this.adminIds = new Set(options.adminIds);
    this.hostId = options.hostId;
    this.config = options.config ?? {};
    this.content = options.content ?? null;
    this.topicCompanies = options.topicCompanies ?? null;
    this.rng = createRng(options.seed ?? createSeed());
    this.commit(this.module.setup(this.context()));
  }

  close(): void {
    this.task?.controller.abort();
    this.task = null;
  }

  private commit(next: unknown): void {
    this.state = next;
    this.finished = this.module.isFinished?.(next) ?? false;
    const wanted = this.finished ? null : (this.module.background?.(next) ?? null);
    if (wanted && wanted.key === this.task?.key) return;
    this.close();
    if (!wanted) return;
    const task: RunningTask = { key: wanted.key, controller: new AbortController(), result: null };
    this.task = task;
    wanted.run(task.controller.signal).then(
      (value) => {
        task.result = { value };
      },
      (error: unknown) => {
        Logger.warn(`[Games] background work for ${this.module.id} failed`, error);
        task.result = { value: null };
      },
    );
  }

  topicMayGoTo(company: AiConsentCompany): boolean {
    return this.topicCompanies?.includes(company) ?? true;
  }

  get gameId(): string {
    return this.module.id;
  }

  get tickMs(): number | null {
    return this.module.tickMs ?? null;
  }

  isFinished(): boolean {
    return this.finished;
  }

  hasPlayer(playerId: string): boolean {
    return this.playerIds.has(playerId);
  }

  getPlayers(): GamePlayer[] {
    return this.players.slice();
  }

  updateRoomMembership(options: {
    players: GamePlayer[];
    adminIds: Iterable<string>;
    reconnectingIds: Iterable<string>;
  }): void {
    const roomPlayers = dedupePlayers(options.players);
    const roomPlayerIds = new Set(roomPlayers.map((player) => player.id));
    this.pendingJoiners = this.pendingJoiners.filter((player) =>
      roomPlayerIds.has(player.id),
    );
    this.activePlayers = roomPlayers.filter((player) =>
      this.playerIds.has(player.id),
    );
    this.adminIds = new Set(options.adminIds);
    this.reconnectingIds = new Set(options.reconnectingIds);
  }

  private context(now: number = Date.now(), moverId?: string): GameContext {
    return {
      players: this.players.slice(),
      activePlayers: this.activePlayers.slice(),
      reconnectingPlayers: this.activePlayers.filter(
        (player) => player.id !== moverId && this.reconnectingIds.has(player.id),
      ),
      rng: this.rng,
      config: this.config,
      content: this.content,
      now,
      isAdmin: (playerId: string) => this.adminIds.has(playerId),
    };
  }

  get spectatable(): boolean {
    return this.module.spectatable !== false;
  }

  hasPendingPlayer(playerId: string): boolean {
    return this.pendingJoiners.some((player) => player.id === playerId);
  }

  private phasesSeatingPendingJoiners(now: number = Date.now()): string[] {
    const phases = this.module.seatPendingJoinersOnPhaseEntry;
    if (!phases) return [];
    if (typeof phases === "function") {
      return phases(this.state, this.context(now));
    }
    return phases;
  }

  requestSeat(
    player: GamePlayer,
  ): { ok: true } | { ok: false; error: string } {
    if (this.finished) {
      return { ok: false, error: "Game has ended" };
    }
    if (this.hasPlayer(player.id)) {
      return { ok: false, error: "You are already in this game" };
    }
    if (this.hasPendingPlayer(player.id)) {
      return { ok: true };
    }
    if (this.module.getPhase(this.state) === "lobby") {
      if (this.players.length >= this.module.maxPlayers) {
        return { ok: false, error: "Game is full" };
      }
      this.playerIds.add(player.id);
      this.players.push({ id: player.id, name: player.name });
      this.activePlayers.push({ id: player.id, name: player.name });
      return { ok: true };
    }
    if (this.phasesSeatingPendingJoiners().length === 0) {
      return { ok: false, error: "This game does not support joining mid-game" };
    }
    if (
      this.players.length + this.pendingJoiners.length >=
      this.module.maxPlayers
    ) {
      return { ok: false, error: "Game is full" };
    }
    this.pendingJoiners.push({ id: player.id, name: player.name });
    return { ok: true };
  }

  private seatPendingIfBoundary(previousPhase: string): void {
    if (this.pendingJoiners.length === 0 || this.finished) return;
    const phases = this.phasesSeatingPendingJoiners();
    if (phases.length === 0) return;
    const phase = this.module.getPhase(this.state);
    if (phase === previousPhase || !phases.includes(phase)) return;
    for (const joiner of this.pendingJoiners) {
      if (this.playerIds.has(joiner.id)) continue;
      this.playerIds.add(joiner.id);
      this.players.push({ id: joiner.id, name: joiner.name });
      this.activePlayers.push({ id: joiner.id, name: joiner.name });
    }
    this.pendingJoiners = [];
  }

  async prepareMove(
    playerId: string,
    type: string,
    payload: unknown,
    options: {
      decide: GameDecider | null;
      company?: AiConsentCompany | null;
      signal: AbortSignal;
      receivedAt?: number;
      onError?: (error: unknown) => void;
    },
  ): Promise<{ ok: true; verified: unknown } | { ok: false; error: string }> {
    if (this.finished) return { ok: false, error: "Game has ended" };
    if (!this.hasPlayer(playerId)) {
      return { ok: false, error: "You are not a player in this game" };
    }
    if (!this.module.prepareMove) return { ok: true, verified: null };
    if (this.pendingMoves.has(playerId)) {
      return { ok: false, error: "Still checking your last answer" };
    }
    const now = options.receivedAt ?? Date.now();
    this.pendingMoves.set(playerId, now);
    try {
      const verified = await this.module.prepareMove(
        this.state,
        { playerId, type, payload, receivedAt: now },
        {
          players: this.players.slice(),
          activePlayers: this.activePlayers.slice(),
          config: this.config,
          now,
          decide: options.decide,
          company: options.company ?? null,
          signal: options.signal,
          cache: this.prepareCache,
          isAdmin: (id: string) => this.adminIds.has(id),
        },
      );
      return { ok: true, verified: verified ?? null };
    } catch (error) {
      if (error instanceof GameMoveError) return { ok: false, error: error.message };
      options.onError?.(error);
      return { ok: true, verified: null };
    } finally {
      this.pendingMoves.delete(playerId);
    }
  }

  pendingMoveCount(): number {
    return this.pendingMoves.size;
  }

  private heldPendingMoves(now: number): GamePendingMove[] {
    const held: GamePendingMove[] = [];
    for (const [playerId, receivedAt] of this.pendingMoves) {
      if (now - receivedAt < MAX_MOVE_HOLD_MS) held.push({ playerId, receivedAt });
    }
    return held;
  }

  applyMove(
    playerId: string,
    type: string,
    payload: unknown,
    extras: { verified?: unknown; receivedAt?: number } = {},
  ): GameMoveResult {
    if (this.finished) {
      return { ok: false, error: "Game has ended", changed: false };
    }
    const now = Date.now();
    const changed = this.advance(Math.min(extras.receivedAt ?? now, now), playerId);
    if (this.finished) {
      return { ok: false, error: "Game has ended", changed };
    }
    if (!this.hasPlayer(playerId)) {
      return { ok: false, error: "You are not a player in this game", changed };
    }
    const previousPhase = this.module.getPhase(this.state);
    try {
      const next = this.module.onMove(
        this.state,
        {
          playerId,
          type,
          payload,
          ...(extras.verified !== undefined && extras.verified !== null ? { verified: extras.verified } : {}),
          ...(typeof extras.receivedAt === "number" ? { receivedAt: extras.receivedAt } : {}),
        },
        this.context(now, playerId),
      );
      this.commit(next);
      this.seatPendingIfBoundary(previousPhase);
      return { ok: true };
    } catch (error) {
      if (error instanceof GameMoveError) {
        return { ok: false, error: error.message, changed };
      }
      throw error;
    }
  }

  tick(now: number = Date.now()): boolean {
    return this.advance(now);
  }

  private advance(now: number, moverId?: string): boolean {
    if (this.finished || !this.module.onTick) return false;
    const ctx = this.context(now, moverId);
    const held = this.heldPendingMoves(now);
    if (held.length > 0 && this.module.holdTick?.(this.state, held, ctx)) {
      return false;
    }
    const previousPhase = this.module.getPhase(this.state);
    const next = this.module.onTick(this.state, ctx, this.task?.result ?? null);
    if (next === this.state) return false;
    this.commit(next);
    this.seatPendingIfBoundary(previousPhase);
    return true;
  }

  getPublicState(now: number = Date.now()): Omit<GamePublicState, "instanceId"> {
    const ctx = this.context(now);
    const seatingPhases = this.phasesSeatingPendingJoiners(now);
    return {
      gameId: this.module.id,
      name: this.module.name,
      phase: this.module.getPhase(this.state),
      players: this.players.slice(),
      hostId: this.hostId,
      view: this.module.publicView(this.state, ctx),
      finished: this.finished,
      hasLeaderboard: Boolean(this.module.hasLeaderboard),
      config: publicRematchConfig(this.module.options, this.config),
      pendingJoiners: this.pendingJoiners.slice(),
      canJoinLate:
        !this.finished &&
        (this.module.getPhase(this.state) === "lobby" ||
          seatingPhases.length > 0) &&
        this.players.length + this.pendingJoiners.length <
          this.module.maxPlayers,
    };
  }

  getPlayerView(playerId: string, now: number = Date.now()): unknown {
    return this.module.playerView(this.state, playerId, this.context(now));
  }
}

const dedupePlayers = (players: GamePlayer[]): GamePlayer[] => {
  const seen = new Set<string>();
  const out: GamePlayer[] = [];
  for (const player of players) {
    if (!player?.id || seen.has(player.id)) continue;
    seen.add(player.id);
    out.push({ id: player.id, name: player.name });
  }
  return out;
};

const publicRematchConfig = (
  options: GameOptionSpec[] | undefined,
  config: GameConfig,
): GameConfig => {
  const safe: GameConfig = {};
  for (const opt of options ?? []) {
    const value = config[opt.id];
    if (opt.type === "number") {
      if (typeof value === "number") safe[opt.id] = value;
    } else if (opt.type === "select") {
      if (typeof value === "string") safe[opt.id] = value;
    }
  }
  return safe;
};

import type { AiEnvironment } from "@conclave/ai/models";
import type { DecisionAnswer, DecisionQuestion } from "@conclave/ai/decisions";
import type { AiConsentCompany, AiConsentRefusal } from "@conclave/meeting-core/ai-consent";

export type GamePlayer = {
  id: string;
  name: string;
};

export type GameRng = {
  next(): number;
  int(maxExclusive: number): number;
  shuffle<T>(items: readonly T[]): T[];
  pick<T>(items: readonly T[]): T;
};

type GameOptionCondition = {
  id: string;
  equals: string[];
};

export type GameOptionSpec =
  | {
      id: string;
      type: "number";
      label: string;
      min: number;
      max: number;
      default: number;
      presets?: number[];
      suffix?: string;
      showWhen?: GameOptionCondition;
    }
  | {
      id: string;
      type: "select";
      label: string;
      default: string;
      choices: { value: string; label: string }[];
      showWhen?: GameOptionCondition;
    }
  | {
      id: string;
      type: "text";
      label: string;
      default: string;
      placeholder?: string;
      maxLength?: number;
      showWhen?: GameOptionCondition;
    };

export type GameConfig = Record<string, number | string>;

export type GameContext = {
  players: GamePlayer[];
  activePlayers: GamePlayer[];
  reconnectingPlayers: GamePlayer[];
  rng: GameRng;
  config: GameConfig;
  content: unknown | null;
  now: number;
  isAdmin(playerId: string): boolean;
};

type GameContentContext = {
  signal?: AbortSignal;
  aiEnvironment?: AiEnvironment;
  players: GamePlayer[];
  config: GameConfig;
  now: number;
};

export type GameMove = {
  playerId: string;
  type: string;
  payload: unknown;
  verified?: unknown;
  receivedAt?: number;
};

export type GameDecisionRequest = {
  state: unknown;
  questions: Record<string, DecisionQuestion>;
  signal?: AbortSignal;
};

export type GamePendingMove = { playerId: string; receivedAt: number };

export type GameDecider = (request: GameDecisionRequest) => Promise<Record<string, DecisionAnswer>>;

export type GamePrepareContext = {
  players: GamePlayer[];
  activePlayers: GamePlayer[];
  config: GameConfig;
  now: number;
  decide: GameDecider | null;
  company: AiConsentCompany | null;
  signal: AbortSignal;
  cache: Map<string, unknown>;
  isAdmin(playerId: string): boolean;
};

export type GameBackgroundTask = {
  key: string;
  run(signal: AbortSignal): Promise<unknown>;
};

export type GameBackgroundResult = { value: unknown };

type SeatingPhasesResolver<S> = {
  bivarianceHack(state: S, ctx: GameContext): string[];
}["bivarianceHack"];

export type GameScoreboardRow = { id: string; name: string; score: number };

type PublicView<S, View> = {
  publicView(state: S, ctx: GameContext): View;
};

type ScoredGame<S> = { hasLeaderboard: true } & PublicView<S, { scoreboard: GameScoreboardRow[] }>;

type UnscoredGame<S> = { hasLeaderboard?: false } & PublicView<S, unknown>;

export type GameModule<S = unknown> = {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  tickMs?: number;
  options?: GameOptionSpec[];
  seatPendingJoinersOnPhaseEntry?: string[] | SeatingPhasesResolver<S>;
  spectatable?: boolean;

  generateContent?(ctx: GameContentContext): Promise<unknown | null>;
  checksGeneratedContent?: boolean;
  setup(ctx: GameContext): S;
  prepareMove?(state: S, move: GameMove, ctx: GamePrepareContext): Promise<unknown>;
  holdTick?(state: S, pending: GamePendingMove[], ctx: GameContext): boolean;
  onMove(state: S, move: GameMove, ctx: GameContext): S;
  background?(state: S): GameBackgroundTask | null;
  onTick?(state: S, ctx: GameContext, background?: GameBackgroundResult | null): S;

  getPhase(state: S): string;
  playerView(state: S, playerId: string, ctx: GameContext): unknown;
  isFinished?(state: S): boolean;
} & (ScoredGame<S> | UnscoredGame<S>);

export class GameMoveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameMoveError";
  }
}

export type GameCatalogEntry = {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  options: GameOptionSpec[];
  hasLeaderboard: boolean;
};


export type GameStartData = {
  gameId?: unknown;
  options?: unknown;
  agreedCompanies?: unknown;
};

export type GameStartResponse = {
  success: boolean;
  gameId?: string;
  error?: string;
} & Partial<AiConsentRefusal>;

export type GameMoveData = {
  gameId?: unknown;
  type?: unknown;
  payload?: unknown;
  agreedCompanies?: unknown;
};

export type GameMoveResponse = {
  success: boolean;
  error?: string;
};

export type GameEndResponse = {
  success: boolean;
  error?: string;
};

export type GameJoinResponse = {
  success: boolean;
  error?: string;
};

export type GamePublicState = {
  gameId: string;
  instanceId: string;
  name: string;
  phase: string;
  players: GamePlayer[];
  hostId: string | null;
  view: unknown;
  finished: boolean;
  hasLeaderboard: boolean;
  pendingJoiners: GamePlayer[];
  canJoinLate: boolean;
  config: GameConfig;
  answersGoTo?: AiConsentCompany;
};

export type GameStateResponse = {
  active: boolean;
  public?: GamePublicState;
  view?: unknown;
  vote?: GameVoteState | null;
  selfId?: string;
};


export type GameVoteState = {
  candidates: GameCatalogEntry[];
  tally: Record<string, number>;
  votes: Record<string, string>;
  totalPlayers: number;
};

export type GameVoteOpenData = { candidates?: unknown };
export type GameVoteCastData = { gameId?: unknown };
export type GameVoteResponse = { success: boolean; error?: string };

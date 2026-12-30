import type { GameContext } from "./types.js";

export const allActivePlayersActed = (
  ctx: GameContext,
  hasActed: (playerId: string) => boolean,
): boolean => {
  const reconnecting = new Set(ctx.reconnectingPlayers.map((player) => player.id));
  const connected = ctx.activePlayers.filter((player) => !reconnecting.has(player.id));
  return connected.length > 0 && connected.every((player) => hasActed(player.id));
};

export type CollectPhase<S> = {
  name: string;
  hasActed: (state: S, playerId: string) => boolean;
  onEnter: (state: S, ctx: GameContext) => S;
};

type RevealPhase<S> = {
  name: string;
  onEnter: (state: S, ctx: GameContext) => S;
} & ({ advance: "timed"; durationMs: number } | { advance: "manual" });

export type RoundDeadline = number | null;

export type RoundLoopSpec<S> = {
  getPhase: (state: S) => string;
  getDeadline: (state: S) => RoundDeadline;
  withDeadline: (state: S, deadline: RoundDeadline) => S;
  collectPhases: CollectPhase<S>[];
  reveal: RevealPhase<S>;
  isLastRound: (state: S) => boolean;
  startNextRound: (state: S, ctx: GameContext) => S;
  toResults: (state: S) => S;
};

export const createRoundLoop = <S>(spec: RoundLoopSpec<S>) => {
  const collectPhaseByName = new Map<string, CollectPhase<S>>();
  for (const phase of spec.collectPhases) {
    collectPhaseByName.set(phase.name, phase);
  }

  const enterReveal = (state: S, ctx: GameContext): S =>
    spec.withDeadline(
      spec.reveal.onEnter(state, ctx),
      spec.reveal.advance === "timed" ? ctx.now + spec.reveal.durationMs : null,
    );

  const isDue = (state: S, ctx: GameContext): boolean => {
    const deadline = spec.getDeadline(state);
    return deadline !== null && ctx.now >= deadline;
  };

  const recordAction = (state: S, ctx: GameContext): S => {
    const phase = collectPhaseByName.get(spec.getPhase(state));
    if (!phase) return state;
    const everyone = allActivePlayersActed(ctx, (playerId) =>
      phase.hasActed(state, playerId),
    );
    return everyone ? spec.withDeadline(state, ctx.now) : state;
  };

  const tick = (state: S, ctx: GameContext): S => {
    const phaseName = spec.getPhase(state);

    const collectIndex = spec.collectPhases.findIndex(
      (phase) => phase.name === phaseName,
    );
    if (collectIndex >= 0) {
      const phase = spec.collectPhases[collectIndex];
      const settled = allActivePlayersActed(ctx, (playerId) => phase.hasActed(state, playerId));
      if (!isDue(state, ctx) && !settled) return state;
      const next = spec.collectPhases[collectIndex + 1];
      return next ? next.onEnter(state, ctx) : enterReveal(state, ctx);
    }

    if (phaseName === spec.reveal.name) {
      if (!isDue(state, ctx)) return state;
      if (spec.isLastRound(state)) return spec.toResults(state);
      return spec.startNextRound(state, ctx);
    }

    return state;
  };

  return { recordAction, tick };
};

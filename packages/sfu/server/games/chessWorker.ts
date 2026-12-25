import { parentPort } from "node:worker_threads";
import { pickBotMove } from "#games/chessBot";
import { createRng } from "#games/rng";
import type { ChessQuestion, FromChessWorker } from "./chessThinker.js";

const port = parentPort!;

port.postMessage({ type: "ready" } satisfies FromChessWorker);

port.on("message", ({ fen, level, seed, recentFens }: ChessQuestion) => {
  const move = pickBotMove(fen, level, createRng(seed), recentFens);
  port.postMessage({ type: "answer", move } satisfies FromChessWorker);
});

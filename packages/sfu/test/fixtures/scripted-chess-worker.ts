import { parentPort } from "node:worker_threads";
import type { ChessQuestion, FromChessWorker } from "../../server/games/chessThinker.js";

const port = parentPort!;

port.postMessage({ type: "ready" } satisfies FromChessWorker);

port.on("message", ({ fen }: ChessQuestion) => {
  if (fen === "crash") throw new Error("scripted crash");
  if (fen === "exit") process.exit(1);
  if (fen === "stall") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  port.postMessage({ type: "answer", move: { from: fen, to: fen } } satisfies FromChessWorker);
});

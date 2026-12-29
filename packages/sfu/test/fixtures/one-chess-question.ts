import { createChessThinker } from "../../server/games/chessThinker.js";

const hold = setTimeout(() => {}, 60_000);
const move = await createChessThinker().think(
  { fen: process.argv[2], level: "easy", seed: 1, recentFens: [] },
  new AbortController().signal,
);
clearTimeout(hold);
console.log(move ? "moved" : "gave up");

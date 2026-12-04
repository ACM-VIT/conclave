#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = 'Usage: node packages/sfu/scripts/new-game.mjs <kebab-id> "Display Name"';

const insertOnce = (text, pattern, replacement, file) => {
  if (!pattern.test(text)) throw new Error(`${file}: cannot find ${pattern}; update new-game.mjs to match the file`);
  return text.replace(pattern, replacement);
};

const moduleSource = ({ id, name, camel, Pascal }) => `import { GameMoveError, type GameModule, type GameMove } from "../types.js";

type ${Pascal}State = {
  phase: "lobby" | "active" | "results";
};

export type ${Pascal}Move = { type: "start" } | { type: "finish" };

const decode${Pascal}Move = (move: GameMove): ${Pascal}Move => {
  switch (move.type) {
    case "start":
    case "finish":
      return { type: move.type };
    default:
      throw new GameMoveError(\`Unknown move: \${move.type}\`);
  }
};

export const ${camel}Module: GameModule<${Pascal}State> = {
  id: ${JSON.stringify(id)},
  name: ${JSON.stringify(name)},
  description: ${JSON.stringify(name)},
  minPlayers: 1,
  maxPlayers: 24,

  setup(): ${Pascal}State {
    return { phase: "lobby" };
  },

  onMove(state, move, ctx): ${Pascal}State {
    const decoded = decode${Pascal}Move(move);
    if (!ctx.isAdmin(move.playerId)) throw new GameMoveError("Only the host can do that");
    switch (decoded.type) {
      case "start":
        if (state.phase !== "lobby") throw new GameMoveError("Already running");
        return { ...state, phase: "active" };
      case "finish":
        if (state.phase !== "active") throw new GameMoveError("Not running");
        return { ...state, phase: "results" };
    }
  },

  getPhase: (state) => state.phase,

  publicView(state, ctx) {
    return { phase: state.phase, totalPlayers: ctx.activePlayers.length };
  },

  playerView() {
    return {};
  },

  isFinished: (state) => state.phase === "results",
};
`;

const rendererSource = ({ id, name, Pascal }) => `"use client";

import { createTypedMove } from "@conclave/apps-sdk";
import { color } from "@conclave/ui-tokens";
import { GameLobby, PrimaryButton, type GameViewProps } from "./gameUi";
import type { ${Pascal}Move } from "./moves";

type ${Pascal}Public = { phase: "lobby" | "active" | "results"; totalPlayers: number };

export default function ${Pascal}Game({
  pub,
  players,
  userId,
  isAdmin,
  readOnly = false,
  move,
}: GameViewProps<${Pascal}Public>) {
  const send = createTypedMove<${Pascal}Move>(move);

  if (pub.phase === "lobby") {
    return (
      <GameLobby
        gameId=${JSON.stringify(id)}
        title={${JSON.stringify(name)}}
        blurb={${JSON.stringify(name)}}
        players={players}
        userId={userId}
        isAdmin={isAdmin}
        readOnly={readOnly}
        onStart={() => {
          void send({ type: "start" });
        }}
      />
    );
  }

  if (pub.phase === "active") {
    return (
      <div style={{ textAlign: "center", padding: "12px 4px" }}>
        <p style={{ fontSize: 13, color: color.textMuted, margin: "0 0 16px" }}>
          {pub.totalPlayers} playing
        </p>
        {isAdmin && !readOnly ? (
          <PrimaryButton
            full
            onClick={() => {
              void send({ type: "finish" });
            }}
          >
            Finish
          </PrimaryButton>
        ) : null}
      </div>
    );
  }

  return <p style={{ fontSize: 13, color: color.textMuted }}>Game over</p>;
}
`;

export const scaffoldGame = ({ root, id, name = id }) => {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id ?? "")) throw new Error(USAGE);
  const camel = id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
  const Pascal = camel.charAt(0).toUpperCase() + camel.slice(1);
  const names = { id, name, camel, Pascal };

  const paths = {
    module: `packages/sfu/server/games/modules/${camel}.ts`,
    renderer: `apps/web/src/app/components/games/${Pascal}Game.tsx`,
    serverRegistry: "packages/sfu/server/games/registry.ts",
    webRegistry: "apps/web/src/app/components/games/registry.tsx",
    webMoves: "apps/web/src/app/components/games/moves.ts",
  };
  const at = (file) => resolve(root, file);
  const read = (file) => readFileSync(at(file), "utf8");

  for (const file of [paths.module, paths.renderer]) {
    if (existsSync(at(file))) throw new Error(`Refusing to overwrite ${file}`);
  }

  let server = read(paths.serverRegistry);
  if (new RegExp(`\\b${camel}Module\\b`).test(server)) throw new Error(`${paths.serverRegistry} already registers ${camel}Module`);
  server = insertOnce(
    server,
    /^(import type \{ GameCatalogEntry)/m,
    `import { ${camel}Module } from "./modules/${camel}.js";\n$1`,
    paths.serverRegistry,
  );
  server = insertOnce(server, /(\n\];\n\nconst REGISTRY)/, `\n  ${camel}Module,$1`, paths.serverRegistry);

  let web = read(paths.webRegistry);
  web = insertOnce(
    web,
    /((?:^import \w+ from "\.\/\w+Game";\n)+)/m,
    `$1import ${Pascal}Game from "./${Pascal}Game";\n`,
    paths.webRegistry,
  );
  web = insertOnce(
    web,
    /(\n};\n\nexport const getGameRenderer)/,
    `\n  ${JSON.stringify(id)}: ${Pascal}Game as React.ComponentType<GameViewProps>,$1`,
    paths.webRegistry,
  );

  const moves = read(paths.webMoves);
  if (moves.includes(`export type ${Pascal}Move `)) throw new Error(`${paths.webMoves} already declares ${Pascal}Move`);
  const movesNext = `${moves.trimEnd()}\n\nexport type ${Pascal}Move = { type: "start" } | { type: "finish" };\n`;

  writeFileSync(at(paths.module), moduleSource(names));
  writeFileSync(at(paths.renderer), rendererSource(names));
  writeFileSync(at(paths.serverRegistry), server);
  writeFileSync(at(paths.webRegistry), web);
  writeFileSync(at(paths.webMoves), movesNext);

  const manifestScript = at("packages/sfu/scripts/gen-source-manifest.mjs");
  if (existsSync(manifestScript)) execFileSync(process.execPath, [manifestScript], { stdio: "inherit" });

  return paths;
};

const main = () => {
  const [, , id, ...nameParts] = process.argv;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  try {
    const paths = scaffoldGame({ root, id, name: nameParts.join(" ") || id });
    console.log(`Created game "${id}":`);
    for (const file of Object.values(paths)) console.log(`  ${file}`);
    console.log("Write packages/sfu/test/<module>.test.ts for its rules, then read packages/sfu/server/games/README.md.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

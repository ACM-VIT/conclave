FROM node:22.24.0-trixie-slim

WORKDIR /app

RUN npm install --global pnpm@12.30.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY packages/shared-browser/package.json packages/shared-browser/package.json
RUN pnpm install --filter @conclave/shared-browser... --frozen-lockfile --node-linker=isolated

COPY packages/shared-browser/tsconfig.json packages/shared-browser/tsconfig.json
COPY packages/shared-browser/src packages/shared-browser/src
RUN pnpm -C packages/shared-browser --config.verify-deps-before-run=false run build

EXPOSE 3040

CMD ["node", "packages/shared-browser/dist/server.js"]

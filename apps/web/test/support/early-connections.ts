import type { EarlyConnections } from "../../src/app/lib/early-connection";

export const NO_EARLY_CONNECTIONS: EarlyConnections = {
  getReady: () => {},
  keepOnly: () => {},
  find: async () => null,
  drop: () => {},
};

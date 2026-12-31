import type { EarlyConnections } from "../../src/app/lib/early-connection";

export const NO_EARLY_CONNECTIONS: EarlyConnections = {
  getReady: () => {},
  isHeld: () => false,
  keepOnly: () => {},
  find: async () => null,
  drop: () => {},
};

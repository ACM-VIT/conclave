import type { RtpCapabilities } from "mediasoup/types";
import { config } from "../config/config.js";
import { Logger } from "../utilities/loggers.js";
import type { SfuState } from "./state.js";

const known = new WeakMap<SfuState, Promise<RtpCapabilities | null>>();

const readFromANewRouter = async (state: SfuState): Promise<RtpCapabilities | null> => {
  const worker = state.workers.find((candidate) => !candidate.closed);
  if (!worker) return null;
  const router = await worker.createRouter({ mediaCodecs: config.routerMediaCodecs });
  const { rtpCapabilities } = router;
  router.close();
  return rtpCapabilities;
};

export const readRouterCapabilities = (state: SfuState): Promise<RtpCapabilities | null> => {
  const reading = known.get(state);
  if (reading) return reading;
  const fresh = readFromANewRouter(state)
    .catch((error: unknown) => {
      Logger.warn("Could not read the router capabilities ahead of a join", error);
      return null;
    })
    .then((capabilities) => {
      if (!capabilities) known.delete(state);
      return capabilities;
    });
  known.set(state, fresh);
  return fresh;
};

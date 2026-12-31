import type { RtpCapabilities } from "mediasoup/types";
import { config } from "../config/config.js";
import { Logger } from "../utilities/loggers.js";
import type { SfuState } from "./state.js";

const ANSWER_WITHIN_MS = 500;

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
  let timer: NodeJS.Timeout | undefined;
  const fresh = readFromANewRouter(state)
    .catch((error: unknown) => {
      Logger.warn("Could not read the router capabilities ahead of a join", error);
      return null;
    })
    .then((capabilities) => {
      clearTimeout(timer);
      if (capabilities) known.set(state, fresh);
      else known.delete(state);
      return capabilities;
    });
  const answer = Promise.race([
    fresh,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        Logger.warn("The media worker is slow to give the router capabilities");
        resolve(null);
      }, ANSWER_WITHIN_MS);
    }),
  ]);
  known.set(state, answer);
  return answer;
};

import type { WebinarRoomConfig } from "./webinar.js";

const closings = new WeakMap<WebinarRoomConfig, number>();
const turns = new WeakMap<WebinarRoomConfig, Promise<unknown>>();

export const settleWebinarMode = (config: WebinarRoomConfig, isOn: boolean): void => {
  config.enabled = isOn && !closings.get(config);
};

export const closeWebinar = (config: WebinarRoomConfig): (() => void) => {
  closings.set(config, (closings.get(config) ?? 0) + 1);
  config.enabled = false;
  return () => {
    closings.set(config, closings.get(config)! - 1);
  };
};

export const inWebinarTurn = <T>(config: WebinarRoomConfig, change: () => Promise<T>): Promise<T> => {
  const turn = (turns.get(config) ?? Promise.resolve()).then(change);
  turns.set(config, turn.catch(() => undefined));
  return turn;
};

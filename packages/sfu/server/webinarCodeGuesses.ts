import { isIP, isIPv6 } from "node:net";
import type { Socket } from "socket.io";
import { RateBuckets } from "./apps/authority/rate.js";

const FOR_ONE_PERSON = { burst: 10, perSecond: 1 / 60 };
const FOR_GUESTS_OF_ONE_NETWORK = { burst: 100, perSecond: 1 / 6 };
const BUDGETS_CLEANED_AT = 1_000;
const MOST_BUDGETS = 10_000;

export const TOO_MANY_WRONG_CODES = "Too many wrong codes. Try again in a minute.";

export type CodeGuesser = { account: string } | { guestProof: string | undefined; network: string };

export type CodeAnswer = "right" | "wrong" | "wait";

const withoutMapping = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, "");

const isLoopback = (address: string): boolean => address === "::1" || address.startsWith("127.");

const addressOf = ({ handshake }: Pick<Socket, "handshake">): string => {
  const peer = withoutMapping(handshake.address);
  if (!isLoopback(peer)) return peer;
  const header = handshake.headers["x-forwarded-for"];
  const forwarded = withoutMapping(String(header ?? "").split(",").at(-1)?.trim() ?? "");
  return isIP(forwarded) ? forwarded : peer;
};

export const networkOf = (socket: Pick<Socket, "handshake">): string => {
  const address = addressOf(socket);
  if (!isIPv6(address)) return address;
  const [left, right = ""] = address.split("::").map((half) => (half ? half.split(":") : []));
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right].slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
};

export type WebinarCodeGuesses = {
  answer: (roomChannelId: string, guesser: CodeGuesser, isRight: () => boolean, now?: number) => CodeAnswer;
};

export const createWebinarCodeGuesses = (): WebinarCodeGuesses => {
  const budgets = new RateBuckets(BUDGETS_CLEANED_AT, MOST_BUDGETS);
  const budgetsOf = (guesser: CodeGuesser) => {
    if ("account" in guesser) return [{ who: `account ${guesser.account}`, limit: FOR_ONE_PERSON }];
    const { guestProof, network } = guesser;
    return [
      ...(guestProof === undefined ? [] : [{ who: `guest ${guestProof}`, limit: FOR_ONE_PERSON }]),
      { who: `network ${network}`, limit: FOR_GUESTS_OF_ONE_NETWORK },
    ];
  };
  return {
    answer: (roomChannelId, guesser, isRight, now = Date.now()) => {
      const spent = budgetsOf(guesser).map(({ who, limit }) => ({ key: `${roomChannelId} ${who}`, limit }));
      if (spent.some(({ key, limit }) => !budgets.has(key, limit, now))) return "wait";
      if (isRight()) return "right";
      for (const { key, limit } of spent) budgets.take(key, limit, now);
      return "wrong";
    },
  };
};

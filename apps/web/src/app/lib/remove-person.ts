import type { Socket } from "socket.io-client";
import { readAckError } from "./admissions";

export interface PersonInCall {
  userId: string;
  stayId: string;
  name: string;
  isHost: boolean;
}

const REMOVE_ACK_TIMEOUT_MS = 10000;

const wordsOf = (name: string): string[] => {
  const folded = name.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const words = folded.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [folded.trim()];
  return words.filter(Boolean);
};

const hasOwnWordForEach = (
  asked: readonly string[],
  words: readonly string[],
  fits: (word: string, wanted: string) => boolean,
): boolean => {
  const left = [...words];
  return asked.every((wanted) => {
    const index = left.findIndex((word) => fits(word, wanted));
    if (index >= 0) left.splice(index, 1);
    return index >= 0;
  });
};

export const peopleCalled = (
  name: string,
  people: readonly PersonInCall[],
): PersonInCall[] => {
  const asked = wordsOf(name).sort((a, b) => b.length - a.length);
  if (asked.length === 0) return [];
  const candidates = people.map((person) => ({ person, words: wordsOf(person.name) }));
  const exact = candidates.filter(({ words }) => hasOwnWordForEach(asked, words, (word, wanted) => word === wanted));
  return exact.length > 0
    ? exact.map(({ person }) => person)
    : candidates
        .filter(({ words }) =>
          (asked.length === 1 && words.join("") === asked[0]) ||
          hasOwnWordForEach(asked, words, (word, wanted) => word.startsWith(wanted)),
        )
        .map(({ person }) => person);
};

export const whyNotRemovable = (
  person: PersonInCall,
  people: readonly PersonInCall[],
  isHost: boolean,
): string | null => {
  if (!isHost) return "You’re not a host any more. Nobody was removed.";
  const isHostNow = people.some(
    ({ userId, isHost }) => userId === person.userId && isHost,
  );
  if (isHostNow && !person.isHost)
    return `${person.name} is a host now. Nobody was removed.`;
  return null;
};

export const removeFromCall = (
  socket: Socket | null,
  { userId, stayId }: PersonInCall,
): Promise<string | null> => {
  if (!socket?.connected) return Promise.resolve("You’re offline.");
  return new Promise((resolve) => {
    socket
      .timeout(REMOVE_ACK_TIMEOUT_MS)
      .emit(
        "kickUser",
        { userId, stayId, keepOut: true },
        (timeoutError: Error | null, response: unknown) => {
          resolve(
            timeoutError
              ? "The meeting did not answer."
              : readAckError(response, "The meeting refused."),
          );
        },
      );
  });
};

import type { Socket } from "socket.io-client";
import { readAckError } from "./admissions";
import { formatDisplayName } from "./utils";

export interface PersonInCall {
  userId: string;
  name: string;
  isHost: boolean;
}

const REMOVE_ACK_TIMEOUT_MS = 10000;

const wordsOf = (name: string): string[] => {
  const folded = name.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const words = folded.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [folded.trim()];
  return [...words, words.join("")].filter(Boolean);
};

export const peopleCalled = (
  name: string,
  people: readonly PersonInCall[],
): PersonInCall[] => {
  const asked = wordsOf(name);
  if (asked.length === 0) return [];
  const matching = (fits: (word: string, wanted: string) => boolean) =>
    people.filter((person) => {
      const words = [
        ...wordsOf(person.name),
        ...wordsOf(formatDisplayName(person.name)),
      ];
      return asked.every((wanted) => words.some((word) => fits(word, wanted)));
    });
  const exact = matching((word, wanted) => word === wanted);
  return exact.length > 0
    ? exact
    : matching((word, wanted) => word.startsWith(wanted));
};

export const whyNotRemovable = (
  person: PersonInCall,
  people: readonly PersonInCall[],
  isHost: boolean,
): string | null => {
  if (!isHost) return "You’re not a host any more. Nobody was removed.";
  const now = people.find(({ userId }) => userId === person.userId);
  if (!now) return `${person.name} left since you asked. Nobody was removed.`;
  if (now.isHost && !person.isHost)
    return `${person.name} is a host now. Nobody was removed.`;
  return null;
};

export const removeFromCall = (
  socket: Socket | null,
  userId: string,
): Promise<string | null> => {
  if (!socket?.connected) return Promise.resolve("You’re offline.");
  return new Promise((resolve) => {
    socket
      .timeout(REMOVE_ACK_TIMEOUT_MS)
      .emit(
        "kickUser",
        { userId },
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

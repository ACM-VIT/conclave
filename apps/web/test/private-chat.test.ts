import { describe, expect, it } from "vitest";
import { findPrivateRecipient, getMentionTokenForParticipant } from "../src/app/lib/private-chat";
import { parseChatDestination } from "../../../packages/sfu/server/socket/chatDestination";

const person = (userId: string, displayName: string) => ({
  userId,
  displayName,
  mentionToken: getMentionTokenForParticipant(userId, displayName),
});
const people = [person("person_1#web", "Tara Singh"), person("person_2#web", "राहुल")];

describe("who a message in the field will reach", () => {
  it.each([
    ["@tarasingh can you hear me?", "Tara Singh"],
    ["  @TaraSingh: can you hear me?", "Tara Singh"],
    ["/dm tarasingh are you there", "Tara Singh"],
    ["@person_2 hello", "राहुल"],
    ["@conclave what did we decide?", null],
    ["@tarasingh ask @conclave", null],
    ["Thanks @tarasingh for the notes", null],
    ["@everyone lunch is here", null],
    ["Lunch is here", null],
  ])("%j is private to %j", (text, name) => {
    expect(findPrivateRecipient(text, people)?.displayName ?? null).toBe(name);
    if (name) expect(parseChatDestination(text).kind).toBe("directMessage");
  });
});

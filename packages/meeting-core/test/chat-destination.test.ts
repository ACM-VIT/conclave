import { describe, expect, it } from "vitest";
import { parseChatDestination, resolveDirectMessageTarget } from "../src/chat-destination";

describe("where a chat message goes", () => {
  it.each(["hello everyone", "write to ada@conclave.dev", "ada@example.com is my address", "/dmitri said hi"])(
    "keeps %j as ordinary text for the room",
    (content) => {
      expect(parseChatDestination(content)).toEqual({ kind: "room" });
    },
  );

  it.each(["@Conclave what did we decide?", "hey @conclave, summarise this", "/dm @conclave help me"])(
    "keeps %j public so the whole room sees the question",
    (content) => {
      expect(parseChatDestination(content)).toEqual({ kind: "publicAssistant" });
    },
  );

  it.each(["@ada, see you at 5", "/dm ada see you at 5", "/DM @ada: see you at 5"])(
    "sends %j to one person",
    (content) => {
      expect(parseChatDestination(content)).toEqual({
        kind: "directMessage",
        targetToken: "ada",
        messageBody: "see you at 5",
      });
    },
  );

  it.each(["@ada", "/dm", "/dm ada", "@, hello"])("asks for a person and a message when given %j", (content) => {
    expect(parseChatDestination(content)).toMatchObject({ kind: "malformedDirectMessage" });
  });
});

describe("who a private message reaches", () => {
  const people = [
    { userId: "person_1#web", displayName: "Alex" },
    { userId: "person_2#web", displayName: "Alex" },
    { userId: "person_3#laptop", displayName: "Tara Singh" },
    { userId: "person_3#phone", displayName: "Tara Singh" },
    { userId: "person_4#web", displayName: "Mary Jane Watson" },
    { userId: "person_5#web", displayName: "person_4" },
    { userId: "person_me#web", displayName: "Omar" },
  ];
  const reach = (token: string) => resolveDirectMessageTarget(people, "person_me#web", token);

  it.each([
    ["maryjanewatson", "person_4#web"],
    ["person_1", "person_1#web"],
    ["person_2#web", "person_2#web"],
    ["person_3#phone", "person_3#phone"],
    ["person_4", "person_4#web"],
  ])("%j reaches %j", (token, userId) => {
    expect(reach(token)).toMatchObject({ userId });
  });

  it.each([
    ["alex", 'Multiple users match "alex". Use a more specific username.'],
    ["person_3", 'Multiple users match "person_3". Use a more specific username.'],
    ["omar", "You cannot private message yourself."],
    ["person_me", "You cannot private message yourself."],
    ["nobody", 'User "nobody" not found for private message.'],
    ["!!", "Invalid private message target."],
  ])("%j reaches nobody", (token, error) => {
    expect(reach(token)).toEqual({ error });
  });
});

import { describe, expect, it } from "vitest";
import { parseChatDestination } from "../server/socket/chatDestination.js";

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

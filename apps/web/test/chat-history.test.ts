import { describe, expect, it } from "vitest";
import { mergeChatHistory } from "../src/app/lib/chat-history";
import type { AssistantChatMessage } from "../src/app/lib/conclave-assistant";
import { unconfirmedMessageId } from "../src/app/lib/public-chat";
import type { ChatMessage } from "../src/app/lib/types";

const said = (id: string, timestamp: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  userId: "tara",
  displayName: "Tara",
  content: id,
  timestamp,
  ...extra,
});
const shown = (messages: ChatMessage[]) => messages.map(({ content }) => content);

describe("the chat after a reconnect", () => {
  it("fills the gap in order, once, and keeps private messages and notes", () => {
    const before = [
      said("before", 1),
      said("just for you", 2, { isDirect: true, dmTargetUserId: "omar" }),
      said("You're already muted.", 3, { userId: "system" }),
      said("after", 6),
    ];

    const after = mergeChatHistory(before, [said("before", 1), said("meet at gate 5", 4), said("after", 6)]);

    expect(shown(after)).toEqual(["before", "just for you", "You're already muted.", "meet at gate 5", "after"]);
  });

  it("shows each of your own messages once when the line dropped before their receipts", () => {
    const [first, second] = [unconfirmedMessageId(), `${unconfirmedMessageId()}-2`];
    const mine = (id: string, sendId: string, timestamp: number) =>
      said(id, timestamp, { userId: "omar", content: "ok", sendId });

    const after = mergeChatHistory([mine(first, first, 1), mine(second, second, 2)], [mine("m2", second, 2)]);

    expect(after.map(({ id }) => id)).toEqual([first, "m2"]);
  });

  it("finishes an answer and brings reactions up to date when you were away", () => {
    const halfWritten = {
      ...said("answer", 1, { content: "The launch is", reactions: [{ emoji: "👍", userIds: ["tara"] }] }),
      isAssistant: true,
      assistantStatus: "streaming",
      reasoning: "Looking at the plan",
      reasoningStatus: "streaming",
      tasks: [{ id: "t1", kind: "answer", status: "running" }],
    } as AssistantChatMessage;

    const [after] = mergeChatHistory([halfWritten], [
      said("answer", 5, { content: "The launch is on Friday.", reactions: [{ emoji: "🎉", userIds: ["ben"] }] }),
    ]);

    expect(after).toMatchObject({
      content: "The launch is on Friday.",
      assistantStatus: "done",
      reasoningStatus: "done",
      tasks: [{ status: "done" }],
      reactions: [{ emoji: "🎉", userIds: ["ben"] }],
    });
  });

  it("leaves a cleared chat cleared", () => {
    const after = mergeChatHistory([], [said("cleared", 1), said("new", 2)], new Set(["cleared"]));

    expect(shown(after)).toEqual(["new"]);
  });
});

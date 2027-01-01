import { describe, expect, it } from "vitest";
import { mergeChatHistory } from "../src/app/lib/chat-history";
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

  it("shows your own message once when the line dropped before its receipt", () => {
    const sending = said(unconfirmedMessageId(), 2, { userId: "omar", content: "I am at the station" });

    const after = mergeChatHistory([said("before", 1), sending], [
      said("before", 1),
      said("m2", 2, { userId: "omar", content: "I am at the station" }),
    ]);

    expect(shown(after)).toEqual(["before", "I am at the station"]);
    expect(after[1].id).toBe("m2");
  });

  it("leaves a cleared chat cleared", () => {
    const after = mergeChatHistory([], [said("cleared", 1), said("new", 2)], new Set(["cleared"]));

    expect(shown(after)).toEqual(["new"]);
  });
});

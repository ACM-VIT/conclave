import { expect, it } from "vitest";
import { publicChatOnly, unconfirmedMessageId } from "../src/app/lib/public-chat";
import type { ChatMessage } from "../src/app/lib/types";

const message = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  userId: "sam",
  displayName: "Sam",
  content: id,
  timestamp: 0,
  ...extra,
});

it("keeps what everyone saw and drops private, local and unconfirmed messages", () => {
  expect(
    publicChatOnly([
      message("public"),
      message("answer", { userId: "conclave-assistant" }),
      message("private", { isDirect: true }),
      message("local-notice", { userId: "system" }),
      message(unconfirmedMessageId()),
    ]).map(({ id }) => id),
  ).toEqual(["public", "answer"]);
});

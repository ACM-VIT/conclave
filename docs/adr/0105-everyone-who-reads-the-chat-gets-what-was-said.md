# 0105. Everyone who reads the chat gets what was said

- Status: Accepted
- Date: 2027-01-02

## Context

The SFU keeps the last 100 public messages of an open meeting. Since 2026-06-21 (29bc7418f, which gives no reason) only hosts received them on a join. A guest who came late, reloaded or lost the network for ten seconds read "No messages yet", or a chat with a silent gap. The privacy policy already promised the messages to people who join later.

No host setting limits this, and a meeting's messages are forgotten when it closes, so a code used again next week starts empty.

## Decision

- Every seat that can read the public chat gets the kept messages each time it joins, reconnects or becomes host. `emitChatHistorySnapshot` decides, and every sender goes through it.
- A webinar viewer does not. No app shows viewers the chat, and their seat may not write in it.
- A person in the waiting room has no seat, so they get nothing until they are let in.
- Private messages are never kept with the public ones, so nobody gets them back after a reload, not even the two people who wrote them. The apps keep the ones they already show through a reconnect.
- History raises no unread count, pop-up, sound or announcement, including messages written while the person was away. The app cannot tell which of them the person has missed after a reload, and a badge of 100 on joining helps nobody.
- The server's copy wins for a message that is already on screen: its text and its reactions replace what the app shows. Only a finished @Conclave answer is kept, so a half-written one becomes finished.
- Every message carries a `sendId` that its sender made. The server keeps it and returns it in the history, only to that sender. When the line drops before the receipt, the history is the receipt: the apps find the message by its `sendId` and put the server's copy in place of the unconfirmed one, or of the warning that it may not have been sent.
- A message sent again with the same `sendId`, as "Retry" on a phone does, is answered with the kept one and is not posted twice.
- A chat cleared with `/clear` stays cleared through a reconnect, messages that were still on their way included. The messages come back only after a reload or a new join.

## Consequences

- A guest who is let in reads up to 100 earlier messages, photos and links included. A host who wants something kept from people who come later must send it privately.
- A private message whose receipt was lost keeps its warning, because the history cannot prove that it arrived.
- Live messages still go to every socket in the room, webinar viewers included, and the apps hide them. Viewers do hear `/tts` messages that way. Limiting live delivery by role would have to keep those.

## Alternatives considered

- **Only people who were there before:** rejected. It fixes the reconnect but leaves late joiners without the link everyone is talking about, against what the policy says.
- **Match a sent message by sender, text, attachment and quote:** rejected. Two messages that both say "ok" cannot be told apart, and once the unconfirmed copy is gone, by `/clear` or by the time limit, nothing is left to compare.
- **Send the private messages back to the two people in them:** rejected for now. The server would have to keep them by person for the whole meeting.

## Code

- `packages/sfu/server/socket/handlers/chatHistory.ts`: `emitChatHistorySnapshot`
- `packages/sfu/server/socket/handlers/chatHandlers.ts`: `sendChat`
- `packages/sfu/config/classes/Room.ts`: `recordChatMessage`, `findSentChatMessage`
- `apps/web/src/app/lib/chat-history.ts`: `mergeChatHistory`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `applyChatHistorySnapshot`
- `packages/sfu/test/chat-history.test.ts`, `apps/web/test/chat-history.test.ts`, `apps/web/test/chat-lost-receipt.test.tsx`, `apps/conclave-skip/Tests/ConclaveTests/ChatHistoryTests.swift`

# 0068. Every AI use asks first, and the server checks the answer

- Status: Accepted
- Date: 2026-12-29

## Context

[ADR 0034](0034-reports-go-out-by-mail-and-ai-companies-are-named-first.md) names a company before live notes and Conclave AI send it anything. Other features sent personal data without a question. The voice assistant sends OpenAI everyone's speech, their names, the public chat and the live notes. A voice sample and every text read with that voice go to ElevenLabs. The topic a host types for a game goes to OpenAI or Anthropic. In Long Shot an answer that is not on the list goes to Cloudflare, TypeSafe or OpenAI. A chat picture goes to OpenAI for a safety check.

Three of them do not fit a question in front of a request:

- The voice assistant hears people who did not start it. With a personal key the browser talks to OpenAI by itself, and so does the released iPhone app, so our server cannot refuse it.
- A text is read with a cloned voice by the browsers that receive it. The owner of the voice is not there when `/api/tts/speech` runs.
- A Long Shot answer has seconds to arrive. A question at that moment would cost the player the round.

## Decision

All uses share the list, the sheet and the refusal of 0034. A yes is kept per use, so one for live notes says nothing about the voice assistant, even when the company is the same.

**Voice assistant**

1. Whoever starts it is asked first, with a room key and with a personal key. `/api/conclave/voice` refuses a request without the yes.
2. Everybody else gets a notice, late joiners included. It follows from the assistant's seat in the meeting and not from a message of the person who started it, so it also appears when a phone starts one. A seat is an assistant when the part of its user ID after `#` starts with `agent-session-`. The display name does not count, because anyone can type it.
3. A person is told once per assistant session, and the one who started it is not told.
4. The assistant takes its seat before it contacts OpenAI, so the notice is on its way to everybody before anything goes out. Nobody has to press OK first.

**Own voice**

5. The checkbox before a recording names ElevenLabs and covers both the copy and the reading. `/api/tts/voices` refuses a sample without it.
6. The yes is inside the encrypted voice token. `/api/tts/speech` reads it there and refuses a token without one, whoever sends it.
7. The owner of an older voice is asked at their next voice message. `/api/tts/voices/agree` then gives them a new token for the same voice. It checks that the token belongs to them. Until then, and after a no, the standard voice reads.

**Game topics and chat pictures**

8. The browser asks only after the server refused. `game:start` and `chat:imageUploadAuthorize` answer with the companies they need, the sheet names them, and the request goes out again after a yes. Whether a company is needed at all depends on the topic, the game, the keys and the room's settings, and only the server knows all of them. No company means no question.
9. The topic question names the company that writes and, for Long Shot, the one that checks the generated answers. It closes when somebody else starts a game in the meantime.
10. The yes for a picture travels in the signed upload token, and `/chat-images` compares it again right before the check. The host can switch the check on between the two requests.

**Long Shot answers**

11. The public state of a game says in `answersGoTo` which company would judge now. The SFU sends the state again when the room's AI settings change.
12. Each player is asked once per company, in the lobby, between rounds or while waiting for a seat, and never while the clock runs. `game:move` carries the list.
13. Without the yes the SFU does not send the answer. It is then a miss, like any answer nobody knows. The game says nothing to the others, so "Play Without" stays private. The player reads that only listed answers count for them, until this game ends.
14. A judge also gets earlier answers of the round, to spot repeats, but only those it accepted itself. `judgedBy` remembers it. Answers another company judged are left out, because their authors agreed to that one only. Listed answers are left out too, because the question says they are not sent. The game itself sees when one is given twice.
15. The yes of a host for the topic does not cover their answers, even when both go to the same company.
16. Questions made from a topic can contain it, and a judge gets the question and its list with every answer. The game therefore keeps the companies its starter agreed to for the topic. Another company does not judge in that game, whoever picked it and whatever the player agreed to: the state has no `answersGoTo`, and unlisted answers are misses. Games from the built-in list hold nobody's words and have no such limit. `answerJudge` is the only place that decides this, for the state and for the move.
17. "Play Without" belongs to one player in one game. The state names the game in `instanceId`, and the tab keeps the choice under that name, also when the player says no in another game. It is stronger than a yes given in another tab, and it is still there after the page loads again.
18. An open question closes when the clock starts, and comes back at the next break.

**A question that closes by itself is not a no.** The meeting can end, the clock can start, or another question can take its place. `askAiUse` then answers `null`, and the person is asked again next time.

## Consequences

- With a wrong key, or when OpenAI does not answer, the assistant is in the meeting for a moment and leaves again. People may read a notice about an assistant that never listened.
- A person who loads the page again in the same tab is not told twice about the same assistant session.
- A voice made before this change is not lost and needs no new recording.
- The released iPhone app starts the assistant without a question. Everybody else is told all the same.
- The first topic and the first picture cost one more round trip.
- After a change of company in the middle of a Long Shot round, answers that are not listed count as misses until the round ends and the player can be asked.
- A new judge may accept an answer that repeats one the old judge accepted under another name.
- When a host picks a company the starter of a topic did not agree to, that game goes on from the list. The next game with a topic asks for the new company.
- Games are not kept over a restart of the SFU, so neither the topic nor the yes for it outlives the game.
- An app that sends no list can still play Long Shot from the list. It cannot start a game with a topic or send a picture that would be checked.

## Alternatives considered

- **Let the starter's browser announce the assistant:** rejected. The released iPhone app sends no such message, and people who join later would miss it.
- **Recognise the assistant by its display name:** rejected. A person can use the same name.
- **Contact OpenAI first and take the seat after that:** rejected. The microphone mix would be open before anybody was told.
- **Send the yes with each request to `/api/tts/speech`:** rejected. The listener's browser makes that request and cannot answer for the owner of the voice.
- **Work out in the browser which company a game or a picture needs:** rejected. It would repeat the server's rules for keys, models and settings, and go wrong when they change.
- **Ask one person for all players of Long Shot:** rejected. A host cannot agree for the others.
- **Keep a player who says no out of the game:** rejected. The built-in list is enough to play.
- **Ask the starter again when the judge changes:** rejected for now. The starter may have left, and it needs a new text. The list is enough to finish the game.
- **Send the choice "Play Without" to the server:** rejected. The server does not send an answer without a yes, so it needs no list of who said no.
- **Tell a player that their answer was not sent:** rejected. In fuse mode everybody sees a miss, so it would tell the others who said no.
- **Have people record their voice again:** rejected. The recording exists, and only the yes is missing.

## Code

- `packages/meeting-core/src/ai-consent.ts`: `AI_CONSENT_COMPANIES`, `VOICE_ASSISTANT_COMPANIES`, `OWN_VOICE_COMPANIES`
- `packages/meeting-core/src/voice-assistant.ts`: `voiceAssistantSession`, `isVoiceAssistantSeat`
- `apps/web/src/app/lib/ai-consent.ts`: `aiConsentCopy`, `voiceAssistantNoticeText`, `readToldAssistants`
- `apps/web/src/app/hooks/useAiConsent.ts`: `askAiUse`, `confirmAiUse`
- `apps/web/src/app/hooks/useSharedVoiceStart.ts`, `apps/web/src/app/hooks/useVoiceAssistantNotice.ts`, `apps/web/src/app/hooks/useVoiceAgentParticipant.ts`
- `apps/web/src/app/api/conclave/voice/route.ts`, `apps/web/src/app/api/tts/voices/route.ts`, `apps/web/src/app/api/tts/voices/agree/route.ts`, `apps/web/src/app/api/tts/speech/route.ts`
- `apps/web/src/lib/tts-voice.ts`, `apps/web/src/app/lib/own-voice.ts`, `apps/web/src/app/hooks/useOwnVoice.ts`
- `packages/sfu/server/socket/handlers/gameHandlers.ts`: `questionCompanies`, `answerJudge`, `publicGameState`, `refreshGameCompany`; `packages/sfu/server/games/engine.ts`: `topicMayGoTo`; `packages/sfu/server/socket/handlers/roomAiHandlers.ts`: `announceRoomAi`
- `packages/sfu/server/games/longShotJudge.ts`, `packages/sfu/server/games/modules/longShot.ts`: `judgedBy`
- `packages/sfu/server/chatImages.ts`: `resolveChatImageCheck`, `createChatImageUploadToken`
- `packages/apps-sdk/src/games/GameProvider.tsx`: `startGame`, `move`
- `apps/web/src/app/components/games/GameAnswersConsent.tsx`, `apps/web/src/app/hooks/useGameAiConsent.ts`: `answerCompanies`, `choose`; `apps/web/src/app/lib/chat-image-upload.ts`
- `packages/sfu/test/game-ai-consent.test.ts`, `packages/sfu/test/room-ai.test.ts`, `apps/web/test/game-ai-consent.test.tsx`, `apps/web/test/chat-image-consent.test.tsx`
- `apps/web/test/voice-assistant-start.test.tsx`, `apps/web/test/voice-assistant-notice.test.tsx`, `apps/web/test/shared-voice-start.test.tsx`, `apps/web/test/own-voice.test.tsx`, `apps/web/test/own-voice-routes.test.ts`

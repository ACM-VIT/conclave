# 0068. Every AI use asks first, and the server checks the answer

- Status: Accepted
- Date: 2026-12-29

## Context

[ADR 0034](0034-reports-go-out-by-mail-and-ai-companies-are-named-first.md) names a company before live notes and Conclave AI send it anything. Other features sent personal data without a question. The voice assistant sends OpenAI everyone's speech, their names, the public chat and the live notes. A voice sample and every text read with that voice go to ElevenLabs.

Two of them do not fit a question in front of a request:

- The voice assistant hears people who did not start it. With a personal key the browser talks to OpenAI by itself, and so does the released iPhone app, so our server cannot refuse it.
- A text is read with a cloned voice by the browsers that receive it. The owner of the voice is not there when `/api/tts/speech` runs.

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

**A question that closes by itself is not a no.** The meeting can end, or another question can take its place. `askAiUse` then answers `null`, and the person is asked again next time.

## Consequences

- With a wrong key, or when OpenAI does not answer, the assistant is in the meeting for a moment and leaves again. People may read a notice about an assistant that never listened.
- A person who loads the page again in the same tab is not told twice about the same assistant session.
- A voice made before this change is not lost and needs no new recording.
- The released iPhone app starts the assistant without a question. Everybody else is told all the same.

## Alternatives considered

- **Let the starter's browser announce the assistant:** rejected. The released iPhone app sends no such message, and people who join later would miss it.
- **Recognise the assistant by its display name:** rejected. A person can use the same name.
- **Contact OpenAI first and take the seat after that:** rejected. The microphone mix would be open before anybody was told.
- **Send the yes with each request to `/api/tts/speech`:** rejected. The listener's browser makes that request and cannot answer for the owner of the voice.
- **Have people record their voice again:** rejected. The recording exists, and only the yes is missing.

## Code

- `packages/meeting-core/src/ai-consent.ts`: `AI_CONSENT_COMPANIES`, `VOICE_ASSISTANT_COMPANIES`, `OWN_VOICE_COMPANIES`
- `packages/meeting-core/src/voice-assistant.ts`: `voiceAssistantSession`, `isVoiceAssistantSeat`
- `apps/web/src/app/lib/ai-consent.ts`: `aiConsentCopy`, `voiceAssistantNoticeText`, `readToldAssistants`
- `apps/web/src/app/hooks/useAiConsent.ts`: `askAiUse`, `confirmAiUse`
- `apps/web/src/app/hooks/useSharedVoiceStart.ts`, `apps/web/src/app/hooks/useVoiceAssistantNotice.ts`, `apps/web/src/app/hooks/useVoiceAgentParticipant.ts`
- `apps/web/src/app/api/conclave/voice/route.ts`, `apps/web/src/app/api/tts/voices/route.ts`, `apps/web/src/app/api/tts/voices/agree/route.ts`, `apps/web/src/app/api/tts/speech/route.ts`
- `apps/web/src/lib/tts-voice.ts`, `apps/web/src/app/lib/own-voice.ts`, `apps/web/src/app/hooks/useOwnVoice.ts`
- `apps/web/test/voice-assistant-start.test.tsx`, `apps/web/test/voice-assistant-notice.test.tsx`, `apps/web/test/shared-voice-start.test.tsx`, `apps/web/test/own-voice.test.tsx`, `apps/web/test/own-voice-routes.test.ts`

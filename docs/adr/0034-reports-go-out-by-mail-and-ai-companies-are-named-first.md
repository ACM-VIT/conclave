# 0034. Reports go out by mail, and AI companies are named before they get anything

- Status: Accepted
- Date: 2026-12-23

## Context

The app stores ask an app with chat and calls for three things: a way to report a person or a message, an answer to that report from the people who run the app, and consent before personal data goes to an AI company.

Conclave has no moderation tool, no database of people and no staff account. A meeting lives in the memory of one SFU and is gone when it ends. A direct message was sent on and never kept, so the SFU could not say later what it had contained. The scheduling mail worker already sends mail from this project.

Live notes send everyone's speech to a transcription company, and the text to the company whose model writes the notes. Conclave AI sends the question with the chat and the notes. Which companies these are depends on the room's settings, and a host can change them during a meeting.

## Decision

**A report is one email, written by the SFU.** `report:submit` names a participant or a message, a reason and optional details. The SFU takes everything else from its own room, so a client cannot invent the text of a message or the name of a person. The mail goes to `REPORT_EMAIL_ADDRESS`, `conclave@acmvit.in` by default, through the scheduling mail worker.

The mail holds the reason, the details, the meeting code, the tenant, the time, and the name and account of both people. The account is the key the SFU holds: the email address of a signed-in person, the pass ID of a guest. That is why the sheet says "account details". It goes into this mail and nowhere else. The seat ID the meeting sees is not used, because it does not say who the person is ([ADR 0037](0037-a-seat-id-never-shows-the-account-behind-it.md)). A report about a message also holds the first 2000 characters of its text, its time, who it was sent to and the kind of attachment. The attachment itself is not sent.

1. The answer is `{ ok: true }` only after the mail worker accepted the mail. Anything else is an error, and the sheet then gives the address to write to.
2. Nobody in the meeting is told, the host included.
3. The SFU keeps the last 500 messages of a room, direct messages included, and the last 200 people who left. It keeps them in memory, for reports only, until the room closes. They are never replayed to a client.
4. A direct message can be reported by the person it was sent to and by nobody else. Anyone else, its author included, gets the answer for a message that does not exist.
5. Reports are limited per browser tab, per person, per room and for the whole server, all at once. A refusal by one limit uses up nothing in the others.
   - A person is an account, or the identity the room keeps for one guest across tabs. A socket and a seat are not people.
   - A guest can throw their pass away and come back as somebody new, so only the room and server limits protect the mailbox from guests.
   - Guests and signed-in people have separate room and server budgets. A flood from throwaway guests cannot keep a signed-in person from being heard.
   - Every refusal says how long to wait in `retryAfterMs`. The sheet then says when to try again and gives the address to write to.

**An AI company is named before it gets anything.** The rules for who gets what are in `lib/ai-consent.ts`, next to the text that names them.

6. Whoever is about to start live notes or ask Conclave AI sees a sheet that names each company in use, once per company and per use on that device. A new company asks again.
7. The sheet before a request takes its names only from settings the SFU has sent. Until those arrive nothing is asked and nothing goes out, because the empty state would name the default company.
8. The server has the last word. Only the server knows which company it is about to use, and a host can change that after any check a client makes. So every request that makes it send speech, chat or notes carries `agreedCompanies`, the companies this person agreed to for that use. The server works out the companies the request needs and compares them with the list, always with `aiConsentRefusal`. If one is missing it sends nothing, changes nothing and answers with a refusal that names every company the request needs.
   - A missing or unreadable list means that the person agreed to nothing.
   - The list goes with `POST /api/conclave/assistant`, `session.start`, `session.takeover`, `session.resume`, `minutes.refresh` and `qa.ask`. A caption language switch and an automatic resume are takeovers, so they cannot skip it.
   - The route answers 403. The worker answers `consent.required`, and only to the person who asked.
   - After a refusal the client shows the sheet with the names it got, and repeats the request after a yes. If the server refuses a company that was already on the list it got, the client shows an error instead of asking again.
   - A yes belongs to the notes, the meeting and the request it was asked for. The refusal names the notes in `notesStartedAt`, or null when there are none, and the repeated request sends that back. The worker refuses it when other notes, or none, are in the room by then. The client also closes the sheet when the notes or the meeting change.
   - When a start, a takeover or a resume goes through, the worker answers the person who asked with `consent.accepted`, which names the companies and the notes. It comes before the news that the notes are on. A resume of notes that somebody else resumed a moment earlier gets the same answer.
   - The worker reads the room's settings from the SFU as the person who asks. For work it does by itself it reads them as anybody who is still in the meeting, because the SFU answers nobody who left. When it cannot read them it writes no minutes, and a person who asked gets an error. Its own keys count only in a meeting that has no settings to read.
   - A yes to live notes also covers the minutes, because its sheet names the company that writes them. A yes to the minutes does not cover speech.
   - What the worker does by itself carries no list: minutes written in the background, a new connection to the same company, a restore after a restart. It continues notes that a person agreed to start, and the notice below names the companies.
9. Each person has one set of companies they have been told about in this meeting. A company joins the set when they press OK on a notice that names it, or when they pick it in the room's AI settings. A `consent.accepted` also counts as told, for its companies and for those notes only. A yes for anything else, such as a chat question or an earlier meeting, does not count. Who controls the notes does not matter: another host can resume them, and the controller can be in a second browser that asked nobody.
   - A pick counts only when the person made it while they knew that these notes were on. After the first notice they do, so a pick made while a notice about another company is open counts too. It is stored at that moment. Settings compared later cannot show when a change was made, or that it was undone.
   - A pick is gone when the notes end, when the room stops using the company, or when the page is loaded again. The person then sees the notice once more, which is the safe mistake.
10. The notice shows while a company in use is missing from that set, and at no other time. It names every company in use and blocks nothing: the microphone and the call controls keep working while it is open.
11. The company that gets speech is that of `hearingModel` in the notes session: the model of the connection that takes audio now, or null when there is none or notes are paused. `transcriptModel` is not enough, because a takeover names the next model while speech still goes to the old one. The transcript worker derives it from the open connection, sends it on every change and never saves it. While live captions reconnect it is null, and the notice stays on `transcriptModel`, because the held speech goes there. The models that write notes and answers follow the room's settings at once, so those are named from the settings.
12. When the browser cannot reach the meeting or the notes worker, the notice keeps the last companies the server named. Speech may still be going there.
13. A question to Conclave AI ends with a named outcome: `posted`, `needs_key`, `needs_approval`, `declined`, `failed` or `cancelled`. It is `posted` only when the answer is finished and the SFU has confirmed that the room has it. "Post recap and end" ends the call on `posted` and on nothing else, however long it takes. Every other outcome leads back to the question, and a recap that is posted later, for example after the host adds a key in chat, does not end the call.
14. Only public chat goes with a question. A direct message never does, not even one the person asking has sent. An answer about a removal stays out as well, see [0065](0065-the-assistant-asks-for-a-removal-the-host-does-it.md). It has no report button, because the SFU never had it.
15. Logs name rooms, seats and message IDs. They hold no message text, no display name and no email address.

## Consequences

- There is no new service, table or login to run. A report can be read by anyone who can read that mailbox.
- If mail is not configured on an SFU, every report fails and says so. Production needs the mail worker's address and secret, even with scheduling mail turned off.
- Each SFU counts reports by itself and forgets the counts when it restarts.
- Guests who flood a room can keep other guests in it waiting for as long as they go on, and guests who flood several rooms can do that to every guest on the server. Those people can still write to the address on the sheet.
- Direct messages now stay in the memory of the SFU until the room closes. The privacy policy has to say so.
- A report about a meeting that ended, or about a message older than the last 500, has to be written by hand. The support page says how.
- Consent is remembered by the browser. Another browser or a cleared one asks again.
- The transcript worker, the web app and the native app have to be released together. A client that sends no list is refused every time, and one that does not know the refusal shows nothing for it.
- A refused question costs one more round trip: the client asks the SFU for a new authorization before it sends the question again.
- A call whose host pressed "Post recap and end" and walked away stays open when the recap fails or hangs.
- The voice assistant, cloned voices, AI in games and the check of a chat picture use the same list and sheet, see [0068](0068-every-ai-use-asks-first-and-the-server-checks.md).
- Revisit when reports arrive faster than one mailbox can be read.

## Alternatives considered

- **Let the client send the message text with the report:** rejected. Anyone could then report words that nobody wrote.
- **Store reports in a database:** rejected. It needs a schema, a tool to read it and a retention rule, for a mailbox's worth of reports.
- **Keep only public messages:** rejected. A direct message is where a person is most likely to be harassed.
- **One budget for everybody in a room:** rejected. Whoever is being reported could use it up with guest passes and silence the whole room.
- **Say yes before the mail worker answers:** rejected. The person would think that somebody will read a report that was lost.
- **One consent for all AI:** rejected. A person who agreed to one company has not agreed to the next one a host picks.
- **Let the client check the settings again right before it sends:** rejected. It makes the gap shorter and never closes it, because the server picks the company after the request arrives.
- **Let only the client close the sheet when the notes change:** rejected. The yes can be on its way while the news about the new notes is still coming.
- **Count whoever controls the notes as told:** rejected. It asks the host who resumed them twice, and it says nothing about which companies that person saw.
- **End the call after 30 seconds without a recap:** rejected. The host asked for a recap, and ending the call for everyone cannot be undone. The host can still press "End now".
- **Keep each person's answers on the server:** rejected. A meeting has no database of people, and a guest has no account to store them under.

## Code

- `packages/meeting-core/src/report.ts`: `reportRequestSchema`, `reportAckSchema`
- `packages/sfu/server/socket/rateLimit.ts`: `REPORT_LIMITS`
- `packages/sfu/server/apps/authority/rate.ts`: `RateBuckets.takeAll`
- `packages/sfu/config/classes/ReportEvidence.ts`: `ReportEvidence`, `messageSeenBy`
- `packages/sfu/server/socket/handlers/reportHandlers.ts`: `registerReportHandlers`
- `packages/sfu/server/reportEmails.ts`: `buildReportEmailMessage`, `reportEmailAddress`
- `packages/sfu/server/emailWorker.ts`: `sendEmailMessages`
- `packages/sfu/test/report-handlers.test.ts`, `packages/sfu/test/meeting-privacy.test.ts`
- `packages/meeting-core/src/ai-consent.ts`: `agreedCompaniesSchema`, `aiConsentRefusal`, `aiConsentRefusalSchema`, `notesConsentRefusalSchema`, `notesConsentAcceptedSchema`
- `packages/meeting-core/src/transcript-types.ts`: `TranscriptSessionState`
- `apps/web/transcript-worker/src/room.ts`: `hearingModel`, `setLiveConnection`, `refuseWithoutConsent`, `refuseForOtherNotes`, `confirmConsent`, `readRoomSettings`, `usesRoomSettings`
- `apps/web/src/app/api/conclave/assistant/route.ts`: `POST`
- `apps/web/src/app/lib/ai-consent.ts`: `companiesInUse`, `selectedNotesCompanies`, `pickedNotesCompanies`, `assistantCompanies`, `aiConsentCopy`, `readToldCompanies`
- `apps/web/src/app/hooks/useAiConsent.ts`: `confirmAiUse`, `agreedCompanies`, `agreeAfterRefusal`
- `apps/web/src/app/hooks/useMeetChat.ts`: `AssistantOutcome`, `requestAnswerOnceAgreed`, `relayFinalConclavePacket`, `currentMeetingRef`
- `packages/sfu/server/socket/handlers/chatHandlers.ts`: `relayConclaveAnswer`
- `apps/web/src/app/hooks/useMeetingRecap.ts`: `useMeetingRecap`
- `apps/web/src/app/components/ReportDialog.tsx`: `waitText`
- `apps/web/src/app/hooks/useMeetingTranscript.ts`: `requestSession`, `repeatOnceAgreed`, `leaveCurrentNotes`, `isSessionKnown`, `agreedNotes`
- `apps/web/src/app/hooks/useRoomAi.ts`: `whenReady`, `onOwnChange`
- `packages/sfu/server/socket/handlers/roomAiHandlers.ts`: `ai:configure`
- `apps/web/src/app/hooks/useLiveNotesNotice.ts`: `useLiveNotesNotice`
- `apps/web/src/app/lib/public-chat.ts`: `isConfirmedPublicMessage`
- `apps/web/src/app/lib/conclave-assistant.ts`: `messagesForAi`
- `packages/meeting-core/test/ai-consent.test.ts`, `apps/web/test/ai-consent-server.test.ts`, `apps/web/test/ai-consent.test.tsx`, `apps/web/test/live-notes-consent.test.tsx`, `apps/web/test/live-notes-notice.test.tsx`, `apps/web/test/transcript-hearing-model.test.ts`, `apps/web/test/transcript-takeover-outcome.test.tsx`, `apps/web/test/assistant-private-chat.test.tsx`, `apps/web/test/assistant-answer-in-room.test.tsx`

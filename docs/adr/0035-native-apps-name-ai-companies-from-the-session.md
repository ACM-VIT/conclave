# 0035. Native apps name the AI companies from the session and ask once for each

- Status: Accepted
- Date: 2026-12-23

## Context

App Store Review Guideline 5.1.2 and Google Play's user data policy want a person to know who receives their speech and text before it is sent. In Conclave the receiver is not fixed. Sarvam or OpenAI writes captions, OpenAI or Anthropic writes notes and answers, a host can bring their own key, and a room can give minutes, questions and the assistant different models.

The transcript session names two models, one for captions and one for text. That is not enough: when a room has separate minutes or questions settings, the worker uses those and the session's text model is only a fallback. The two kinds of model also change at different times. The worker picks its caption connection when notes start or somebody takes over. During a takeover the session already names the next model, while the old connection still hears people. `hearingModel` in the session names the model of the connection that hears people now, and is null when there is none. The worker reads the text settings again before it writes notes or an answer. The SFU sends the room settings through `ai:settings` and `ai:changed`.

## Decision

`AIProviderPolicy` derives company names with the same rules the worker uses. While notes run, captions come from the model that hears people now and text comes from the room settings first. The question before a start uses the room's caption setting, because the next connection will use it. Nothing stores or shows a fixed company name.

`AIConsentStore` remembers one answer for each use (live notes, assistant or minutes) and each company. A yes to live notes also covers the minutes, because its sheet names the company that writes them. `AppState` forgets every answer when the person changes: on sign-out, on account deletion, and when an account or a guest takes over, also from an answer somebody gave while signed out. A sheet appears when any company in the current set has no answer yet, and it names the whole set.

A tap fixes what is sent. While a request waits for the room settings or for an answer, `AIConsentPresenter` holds the captured request and never reads the draft again. The text field is empty and free for the next message. A yes sends the captured request. A no, or a call that can no longer send, puts the message back only if the field is still empty. Requests wait in a queue and show one sheet at a time. A second start, minutes refresh or recap replaces the first, and a question never replaces another question.

The answer is checked where a message leaves the phone, not only where a person taps. `TranscriptService` asks `AIConsentPresenter` before it sends a start, a takeover, a resume, a question, a minutes refresh or the request that lets the room's audio flow. `NativeConclaveAssistantService` asks before it sends a question to the assistant. A reconnect that takes the notes over again uses the same start, so it is silent for companies the person agreed to and asks about a new one. It happens only while the session still names the `requestId` this phone sent, so notes that somebody else started are never taken over without a tap. Stop, pause and a failed audio relay send nothing to a company and are not checked. The checks at the tap stay, because they hold back a chat message before the room sees it and keep the typed text.

The server has the last word (ADR 0034), because a host can change a model after the check on the phone. Every request carries `agreedCompanies`, the companies this person agreed to for that use. If the server or the notes worker needs another one, it sends nothing and names the companies. `NativeConclaveAssistantService` and `TranscriptService` then ask for those names and repeat the same captured request, a question with a new permit from the SFU. If the refusal names only companies that were already on the list, another yes solves nothing, so the app shows an error.

The chat that goes along with a question holds only what the whole room can read. A message the SFU has not confirmed yet may be a private one, and some answers of the assistant are meant for one person. `ConclaveAssistantHistoryPolicy` leaves out the first, `answerIdsKeptFromAI` the second. An answer counts as shared only when the SFU has confirmed the finished text, or sends it back in the chat history after a reconnect. The app sends every finished answer with `postConclaveAnswer` and marks it with `confirmInTheRoom`. Sending the pieces of an answer proves nothing, because the SFU keeps only the finished one and can refuse it. Until the confirmation the answer is readable, but it has no Report button, because the SFU has nothing to quote.

A yes is about the notes it was asked for. The worker says with each refusal when those notes started, and the repeated request sends the same `notesStartedAt` back, so the worker can refuse it when other notes, or none, run by then. On the phone, `applyNotes` closes a sheet and drops a held request as soon as the notes they ask about end or others start. A start, a takeover and a resume also depend on the state of the notes, so they go when that state changes. A chat question is not about the notes and stays. Leaving the meeting drops everything.

`knowsRoom` says whether the room settings of the current connection have arrived. Until then nothing is sent and no company is guessed: `AIConsentPresenter` holds the action and decides when `applyRoom` runs. The app asks for the settings again every second until they come. A request that follows a tap is held for ten seconds or until the panel of that tap closes, so an old tap does not start notes later. The checks in the services follow the same rule. `TranscriptService` and `confirmsAssistant` name the panel that is open when they ask. Only two requests have no panel and wait without a limit, because nobody tapped for them: the takeover after a reconnect (`isAutomatic`) and the audio relay. They go when the notes change. A chat question that was never asked about fails in its row and offers another try, and only a real no removes the row. The last room settings stay readable after a lost connection, but only for the notice.

A start reads the keys from the same room settings. The notes worker holds no opinion for people who come through the SFU: it always answers that there is no shared key, because the keys of the meeting are in the SFU. So `RoomAIPresenter` counts a company as covered when `ai:settings` names a `source` for it, the deployment or a person in the room. A key only the worker has counts for live notes and for nothing else (`notesKeys`). If the room has its own caption model, that model decides which key is needed, because the worker uses it whatever the phone sends. While `knowsRoom` is false a tap on Start is held like every other request, and the keys are looked at when the settings arrive.

When a key is missing, the tap opens one key form, the same one for live notes and the assistant. The key goes to the SFU, which shares it with the room. It never goes to the notes worker with a start, and the phone does not keep it. After that the tap carries on and meets the consent check with the settings of that moment. `RoomAIKeyPolicy` reads the company from the key itself, so an OpenAI key cannot go to Sarvam when another host changes the caption company while the form is open. Ended notes start again with the company that wrote them when its key is there (`listeningModel`).

The live notes notice names every company in use and shows while this person was not told about one of them. Being told happens in two ways. `MeetingNoticeCenter` keeps the companies of each notice the person answered with OK, for the whole meeting. And when the worker acts on their own start, takeover or resume, it answers with `consent.accepted`, the companies and the notes (ADR 0034). `notesAccepted` keeps that answer, and it counts while these notes run. So the yes also counts when somebody else controls the notes, and a yes to a chat question or for earlier notes does not count. A company that leaves or returns says nothing, and the person who started the notes hears about a company somebody else adds. The notice stays until the person taps OK or Leave.

`aiNotice` is not one of the banners that compete for the one banner place. It has its own place above them, so a waiting guest or a lost connection cannot hide it and it hides nothing. When both do not fit above the call controls, they scroll.

Whether speech goes out, and to whom, is read from `captionModelInUse` alone. It is set once for each session message: `hearingModel`, or the session's caption model while the status is live and a lost connection opens again. `sessionStatus` also changes on the phone, for a tap that has no answer yet or for a failed request, and the phase of the notes turns to unavailable when this phone cannot reconnect. The server can still send speech in all of these cases, so none of them may hide the notice. It goes away when the server says that nobody hears people, or when the person leaves the meeting.

"Post recap and end" ends the call only when the finished recap is in the chat. If the recap cannot be sent, is refused, fails, is not confirmed or takes longer than 30 seconds, the call stays open. A banner says so until the host closes it, and its Retry opens the question about ending again, with and without a recap. A recap that arrives after that ends nothing. `RecapCoordinator` holds the 30 seconds while a consent sheet is open and gives the recap all of them after the answer. A no drops the recap and the call goes on.

**Game topics, Long Shot answers, pictures and the voice assistant** follow [ADR 0068](0068-every-ai-use-asks-first-and-the-server-checks.md). They use the same store, queue and sheet, and each has its own kept yes. Four things differ on the phone:

- For a topic and a picture only the server knows the company. `whenAgreed` sends the request with the companies the person already agreed to, asks for the ones the refusal names, and sends the request again. A question that the app closes itself, because somebody else started a game or the clock runs, finishes as `neverAsked`. It is not a no, and the person can be asked again. A question about a topic also closes when the connection is lost. The topic stays in the setup and the host can start again. A start or an end that was on its way at that moment is settled by the game state after the rejoin, so nothing waits for an answer that cannot come.
- The phone uploads a picture as soon as it is picked, so the refusal comes before anybody pressed Send. The composer then shows the picture as ready and keeps the companies in `asksAbout`. The question opens on Send. What the person agrees to is the whole message of that tap: the picture, the caption, the reply and who gets it. `ChatAgreedPhoto` keeps it. A yes uploads the picture and sends exactly that, whatever the composer is set to by then. It clears the caption only in the draft it was written in. If the one person it was for has left, it is not sent. Cancel leaves both where they are.
- A host who starts Long Shot is also a player. Their question about answers waits until the Activities panel has closed, because iOS cannot show a sheet over a panel that is going away. For the same reason no other question opens while a panel is closing, whatever it waited for before.
- The voice assistant's notice has a place of its own, like the one for live notes. `AIConsentStore` keeps the sessions this person was told about, so joining again does not repeat it. Its seat adds this notice and the AI tag on its tile, and nothing else. The device that joins picks the session part of a seat ID, so a person could pick the assistant's. The phone therefore lists the assistant like everybody else, and a host can mute or remove it. It also follows whole seat IDs, so the notice stays when somebody with a copied session part leaves.

## Consequences

- A room can change models during a meeting and the next prompt or notice is still correct.
- A new model family needs a rule in `AIProviderPolicy`, or the app names the wrong company.
- If the room settings cannot be loaded, this phone sends nothing to an AI company, and the notice waits too.
- A new message to an AI company needs its own check in the service that sends it, and it has to carry the list.
- The wire format has one source, `packages/meeting-core/src/ai-consent.ts`. The app decodes and sends what `gen-safety-fixture.mjs` writes from it, so a change there fails `check:native-safety-fixture`, which is part of `pnpm check`, until the file is generated again and the native tests agree with it.
- Webinar attendees do not get the notice, because they cannot speak.

## Alternatives considered

- **One answer for all AI use:** it would let a room move a person's words to a company they never heard of.
- **A check only at each button:** a reconnect, a start that waited for its connection and a room that changed meanwhile all went round it.
- **Send the draft again after a yes:** the person may have typed another message meanwhile, and that one went out instead.
- **A higher priority for the notice among the banners:** it would hide the waiting guest, and each new banner would raise the question again.
- **The session's models until the room settings arrive:** a question could go to a company the person never heard of.
- **End the call without the recap when it fails:** the host asked for a recap, and nobody can write one after the call.
- **The provider field of the start form:** it covers captions only and says nothing to people who join later.
- **Check the settings again right before sending:** it makes the gap shorter and never closes it, because the server picks the company after the request arrives.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentModels.swift`: `AIProviderPolicy`, `AIConsentStore`, `AIConsentRefusal`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentPresenter.swift`: `applyRoom`, `knowsRoom`, `allows`, `settle`, `accept`, `agreed`, `confirmsAssistant`, `limitWait`, `hostDidClose`, `applyNotes`, `notesAccepted`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/NotesRequest.swift`: `NotesRequest`, `isAutomatic`, `NotesMark`, `NotesConsentRefusal`, `NotesConsentAccepted`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/TranscriptService.swift`: `send`, `handleRefusal`, `handleAcceptance`, `startRelay`, `applySession`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/NativeConclaveAssistantService.swift`: `ask`, `ConclaveAssistantHistoryPolicy`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Chat/ConclaveAssistantStore.swift`: `answerIdsKeptFromAI`, `isPrivate`, `confirmInTheRoom`
- `apps/conclave-skip/Sources/Conclave/Core/State/TranscriptState.swift`: `applyServerSession`, `captionModelInUse`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/AI/RoomAIPresenter.swift`: `hasKey`, `notesKeys`, `addRequestedKey`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/AI/RoomAIPolicy.swift`: `RoomAIKeyPolicy`, `listeningModel`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Chat/ChatPresenter.swift`: `allowsQuestion`, `takeReturnedMessage`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptRecap.swift`: `noteAssistantAnswerSettled`, `endFailure`, `holdTime`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `postConclaveAnswer`, `closeConsentForLostConnection`, `finishGameAction`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/SocketIOManager.swift`, `apps/conclave-skip/Sources/Conclave/Skip/SocketIOManager+Android.kt`: `postConclaveAnswer`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `aiNotice`, `toldProviders`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentPresenter.swift`: `whenAgreed`, `ask`, `withdraw`, `isPanelMoving`, `panelsChanged`, `answersCompanies`, `playWithout`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/GameAnswersConsent.swift`: `openQuestion`, `panelsChanged`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Chat/ChatPresenter.swift`: `askAboutPhoto`, `sendAgreedPhoto`, `switchDraft`
- `apps/conclave-skip/Sources/Conclave/Core/Models/VoiceAssistantSeat.swift`
- `packages/meeting-core/scripts/gen-safety-fixture.mjs`, `packages/sfu/scripts/capture-long-shot-fixtures.ts`
- `apps/conclave-skip/Tests/ConclaveTests/AIConsentTests.swift`, `AISendGateTests.swift`, `AIHeldMessageTests.swift`, `AIConsentWireTests.swift`, `LiveNotesNoticeTests.swift`, `LiveNotesToldCompaniesTests.swift`, `AIConsentGamesTests.swift`, `AIConsentImageTests.swift`, `AIConsentReconnectTests.swift`, `VoiceAssistantNoticeTests.swift`, `apps/conclave-skip/Tests/ConclaveTests/Skip/AIConsentUsesBridgeTests.kt`

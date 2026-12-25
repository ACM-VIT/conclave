# 0035. Native apps name the AI companies from the session and ask once for each

- Status: Accepted
- Date: 2026-12-23

## Context

App Store Review Guideline 5.1.2 and Google Play's user data policy want a person to know who receives their speech and text before it is sent. In Conclave the receiver is not fixed. Sarvam or OpenAI writes captions, OpenAI or Anthropic writes notes and answers, a host can bring their own key, and a room can give minutes, questions and the assistant different models.

The transcript session names two models, one for captions and one for text. That is not enough: when a room has separate minutes or questions settings, the worker uses those and the session's text model is only a fallback. The two kinds of model also change at different times. The worker picks its caption connection when notes start or somebody takes over. During a takeover the session already names the next model, while the old connection still hears people. `hearingModel` in the session names the model of the connection that hears people now, and is null when there is none. The worker reads the text settings again before it writes notes or an answer. The SFU sends the room settings through `ai:settings` and `ai:changed`.

## Decision

`AIProviderPolicy` derives company names with the same rules the worker uses. While notes run, captions come from the model that hears people now and text comes from the room settings first. The question before a start uses the room's caption setting, because the next connection will use it. Nothing stores or shows a fixed company name.

`AIConsentStore` remembers one answer for each use (live notes or assistant) and each company. A sheet appears when any company in the current set has no answer yet, and it names the whole set. Accepting repeats the action that was held back, so nothing is typed or tapped twice.

The answer is checked where a message leaves the phone, not only where a person taps. `TranscriptService` asks `AIConsentPresenter` before it sends a start, a takeover, a resume, a question, a minutes refresh or the request that lets the room's audio flow. `NativeConclaveAssistantService` asks before it sends a question to the assistant. A reconnect that takes the notes over again uses the same start, so it is silent for companies the person agreed to and asks about a new one. Stop, pause and a failed audio relay send nothing to a company and are not checked. The checks at the tap stay, because they hold back a chat message before the room sees it and keep the typed text.

`knowsRoom` says whether the room settings of the current connection have arrived. Until then nothing is sent and no company is guessed: `AIConsentPresenter` holds the action and decides when `applyRoom` runs. The app asks for the settings again every second until they come. An action from an open panel is held for ten seconds or until the panel closes, so an old tap does not start notes later. A held start is dropped when the server has changed the session meanwhile. The last room settings stay readable after a lost connection, but only for the notice.

`MeetingNoticeCenter` keeps one set for each meeting: the companies this person was told about. The live notes notice shows while a company in use is missing from that set, and it names every company in use. A company enters the set in two ways. The person taps OK on a notice that names it, or they agreed to it when they last started or resumed the notes. So a company that leaves or returns says nothing, and the person who started the notes hears about a company somebody else adds. The notice stays until the person taps OK or Leave.

Whether speech goes out, and to whom, is read from `captionModelInUse` alone. It is set once for each session message: `hearingModel`, or the session's caption model while the status is live and a lost connection opens again. `sessionStatus` also changes on the phone, for a tap that has no answer yet or for a failed request, and the phase of the notes turns to unavailable when this phone cannot reconnect. The server can still send speech in all of these cases, so none of them may hide the notice. It goes away when the server says that nobody hears people, or when the person leaves the meeting.

A recap before the end of a call has 30 seconds, and then the call ends without it. `RecapCoordinator` holds that time while a consent sheet is open and gives the recap all of it after the answer. A no drops the recap and the call goes on.

## Consequences

- A room can change models during a meeting and the next prompt or notice is still correct.
- A new model family needs a rule in `AIProviderPolicy`, or the app names the wrong company.
- If the room settings cannot be loaded, this phone sends nothing to an AI company, and the notice waits too.
- A new message to an AI company needs its own check in the service that sends it.
- Webinar attendees do not get the notice, because they cannot speak.

## Alternatives considered

- **One answer for all AI use:** it would let a room move a person's words to a company they never heard of.
- **A check only at each button:** a reconnect, a start that waited for its connection and a room that changed meanwhile all went round it.
- **The session's models until the room settings arrive:** a question could go to a company the person never heard of.
- **The provider field of the start form:** it covers captions only and says nothing to people who join later.
- **A company list sent by the server:** it would be simpler for clients, but the server contract was fixed for this release.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentModels.swift`: `AIProviderPolicy`, `AIConsentStore`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentPresenter.swift`: `applyRoom`, `knowsRoom`, `allows`, `accept`, `confirmsAssistant`, `agreedLiveNotes`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/TranscriptService.swift`: `sendSessionStart`, `startRelay`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/NativeConclaveAssistantService.swift`: `ask`
- `apps/conclave-skip/Sources/Conclave/Core/State/TranscriptState.swift`: `applyServerSession`, `captionModelInUse`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptRecap.swift`: `holdTime`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `toldProviders`
- `apps/conclave-skip/Tests/ConclaveTests/AIConsentTests.swift`, `AISendGateTests.swift`, `LiveNotesNoticeTests.swift`, `LiveNotesToldCompaniesTests.swift`

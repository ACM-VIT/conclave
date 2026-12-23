# 0035. Native apps name the AI companies from the session and ask once for each

- Status: Accepted
- Date: 2026-12-23

## Context

App Store Review Guideline 5.1.2 and Google Play's user data policy want a person to know who receives their speech and text before it is sent. In Conclave the receiver is not fixed. Sarvam or OpenAI writes captions, OpenAI or Anthropic writes notes and answers, a host can bring their own key, and a room can give minutes, questions and the assistant different models.

The transcript session names two models, one for captions and one for text. That is not enough: when a room has separate minutes or questions settings, the worker uses those and the session's text model is only a fallback. The two kinds of model also change at different times. The worker picks its caption connection when notes start or somebody takes over, and writes the model it really uses into the session. It reads the text settings again before it writes notes or an answer. The SFU sends the room settings through `ai:settings` and `ai:changed`.

## Decision

`AIProviderPolicy` derives company names with the same rules the worker uses. While notes run, captions come from the session's model and text comes from the room settings first. The question before a start uses the room's caption setting, because the next connection will use it. Nothing stores or shows a fixed company name.

`AIConsentStore` remembers one answer for each use (live notes or assistant) and each company. A sheet appears when any company in the current set has no answer yet, and it names the whole set. Accepting repeats the action that was held back, so nothing is typed or tapped twice.

`MeetingNoticeCenter` keeps one set for each meeting: the companies this person was told about. The live notes notice shows while a company in use is missing from that set, and it names every company in use. A company enters the set in two ways. The person taps OK on a notice that names it, or they agreed to it when they started the notes that now run. So a company that leaves or returns says nothing, and the person who started the notes hears about a company somebody else adds. Whether speech goes out is read from the session's phase alone. The state on the stage also turns to "needs attention" for a problem on this phone, and the speech still goes out then. The notice stays until the person taps OK or Leave.

## Consequences

- A room can change models during a meeting and the next prompt or notice is still correct.
- A new model family needs a rule in `AIProviderPolicy`, or the app names the wrong company.
- If the room settings cannot be loaded, the app falls back to the session models. They are right for every room without separate settings.
- Webinar attendees do not get the notice, because they cannot speak.

## Alternatives considered

- **One answer for all AI use:** it would let a room move a person's words to a company they never heard of.
- **The provider field of the start form:** it covers captions only and says nothing to people who join later.
- **A company list sent by the server:** it would be simpler for clients, but the server contract was fixed for this release.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentModels.swift`: `AIProviderPolicy`, `AIConsentStore`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentPresenter.swift`: `applyRoom`, `allows`, `accept`, `agreedLiveNotes`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `toldProviders`
- `apps/conclave-skip/Tests/ConclaveTests/AIConsentTests.swift`, `LiveNotesNoticeTests.swift`, `LiveNotesToldCompaniesTests.swift`

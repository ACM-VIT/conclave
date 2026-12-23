# 0035. Native apps name the AI companies from the session and ask once for each

- Status: Accepted
- Date: 2026-12-23

## Context

App Store Review Guideline 5.1.2 and Google Play's user data policy want a person to know who receives their speech and text before it is sent. In Conclave the receiver is not fixed. Sarvam or OpenAI writes captions, OpenAI or Anthropic writes notes and answers, a host can bring their own key, and a room can give minutes, questions and the assistant different models.

The transcript session names two models, one for captions and one for text. That is not enough: when a room has separate minutes or questions settings, the worker uses those and the session's text model is only a fallback. The SFU sends the room settings through `ai:settings` and `ai:changed`.

## Decision

`AIProviderPolicy` derives company names from the room settings first and the session models second, with the same fallbacks the worker uses. Nothing stores or shows a fixed company name.

`AIConsentStore` remembers one answer for each use (live notes or assistant) and each company. A sheet appears when any company in the current set has no answer yet, and it names the whole set. Accepting repeats the action that was held back, so nothing is typed or tapped twice.

The live notes notice has the set of companies in its identity. It returns within one meeting only when another company starts to receive the speech. It stays until the person taps OK or Leave, and the person who started the notes does not get it because they have just agreed to the same text.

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
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Safety/AIConsentPresenter.swift`: `applyRoom`, `allows`, `accept`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `liveNotesNoticeId`
- `apps/conclave-skip/Tests/ConclaveTests/AIConsentTests.swift`, `LiveNotesNoticeTests.swift`

# 0039. A key is checked before the room shares it, and models follow the keys

- Status: Accepted
- Date: 2026-12-23

## Context

People add AI keys in the middle of a meeting, often while a feature waits for one. A wrong key used to be accepted and fail later, inside chat or live notes, far from the field it was typed in. A right key could also do nothing, because a feature kept a model of another company until somebody changed it by hand.

[ADR 0003](0003-ai-credentials-stay-on-trusted-servers.md) keeps saved keys away from browsers and phones, so only a server can check one.

## Decision

- The SFU asks the provider about a key before it stores it. The room never holds a key the provider refused or could not confirm.
- A check must not cost money. OpenAI, Anthropic, Cloudflare and TypeSafe are asked for their model lists. Sarvam has no such list, so it gets a language request with an empty body: a wrong key is refused before the body is read, and a right one is told the body is invalid.
- For OpenAI and Anthropic only 401 means a wrong key. 403 and 429 come from keys that are real but limited, and those may still work for the feature that needs them. Cloudflare answers 400 and 404 for a wrong account ID, so those count as wrong too.
- Only an answer that proves the key counts as a yes. An unexpected answer, such as a missing page, counts as "could not confirm".
- A feature nobody chose a model for uses a company that has a key, and a model that key can use. A model somebody chose is never changed.
- A key works for every feature, wherever it was added. Adding one from live notes or the voice assistant only keeps it from picking the chat model.
- The model that came with a key is not a choice. It changes when that key is replaced and goes when the key is removed.
- A saved key, a removal or an ended session drops every check for the same company that started earlier. A check that only started, or failed, drops nothing. Otherwise anyone in the room could block a good key by sending bad ones.
- A company that does one job (Sarvam listens, Cloudflare and TypeSafe judge answers) is used for that job as soon as its key is added, unless somebody chose a model. Nobody adds such a key for another reason.

## Consequences

- A key can be added only while its provider answers.
- Adding or removing a key can change which company a feature uses without a second step.
- Live notes that already run keep the model they started with. If that model's key is swapped for one that cannot use it, notes need a restart.
- The Sarvam check relies on its server looking at the key before the body. If that changes, a wrong key passes the check and fails at first use.

## Alternatives considered

- **Checking the format only:** rejected because most wrong keys are well formed, just expired or copied from another account.
- **A real request per check:** rejected because the person adding the key would pay for it.
- **Asking which model to use after each key:** rejected because it asks a question most people cannot answer, in the middle of a meeting.

## Code

- `packages/ai/src/key-check.ts`: `checkProviderKey`
- `packages/sfu/server/roomAiCredentials.ts`: `effectiveFeatureSettings`
- `packages/sfu/server/socket/handlers/roomAiHandlers.ts`

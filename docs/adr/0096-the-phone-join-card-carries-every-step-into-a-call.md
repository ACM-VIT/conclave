# 0096. The phone join card carries every step into a call

- Status: Accepted
- Date: 2027-01-01

## Context

On the phones, joining, waiting to be let in, a refusal, a lost connection, a removal and a required update each took over the whole screen with a centred logo. The camera preview went away for a page that had one line to say. The owner asked for all of these pages to go, and approved one replacement for web and phones: the join card stays where it is, and only its words and its button change.

ADR 0094 did this on the web. The phones differ in three ways. Two user interfaces, SwiftUI and Compose, draw the same state. The lobby preview and the call each open the camera with an engine of their own. And the call state outlives the lobby page, so an answer from the server can still arrive after someone has pressed Cancel.

## Decision

**One value says what the card shows.** `EntryCardPolicy` turns the entry state into an `EntryCard`: a title, a line, a button, what sits at the top left, and whether Sign in is offered. Both user interfaces draw that value and decide nothing themselves. Screen readers hear a change through `EntryCardPolicy.announcement`, once, and only when the words are new.

**The height is kept by the words that are not shown.** The button reserves room for every label its page can have (`EntryCardButton.possible`). At normal text sizes the title and the line are one line each and shrink a little before they are cut off. A sentence the server wrote is the exception. Its length is unknown, so it gets two lines, and every state keeps the second line free. At the largest text sizes the words wrap, and the tallest fixed text of any state reserves the room. A longer sentence from the server, or a long name, then makes the card taller, because cutting it off would be worse than moving.

**Only a name.** The server says who can let someone in (ADR 0094 made it send that for the web). The app runs the name through `NativeDisplayNameNormalizer.publicName`, which turns an email address into no name, and the card then says "Someone in the call can let you in".

**Being let in changes nothing on the card.** The words for asking stay until the call opens. If that takes more than two seconds the card says so. No state has a minimum time on screen.

**The card does not change while the call opens over it.** Building the call page holds the iPhone's main thread for about 0.3 s, and the card is what people look at in that time. So the presenter keeps the card's last words while the call is the root. The window takes the call's dark appearance only once the call covers the card, and the growing shape is drawn only when it starts to move. Without this the card turned dark, lost its preview and offered "Join" again just before the call.

**Cancel wins.** The socket closes at once, but tidying up takes a moment, and in that moment an answer already on its way would start a second join. `onJoinApproved` and `onJoinRejected` do nothing once the person has left.

**The microphone and camera keep the person's choice until there has been a call.** A choice made while a join is running is written down when the next join starts or the entry ends (`settlePendingEntryMediaIntent`). An entry that ends before the call leaves both switches as they were (`keepsEntryMedia`), whoever ended it. That includes a host who ends the meeting or sends the person to another room. After a call both are off, as before.

**An ended call is a card on Home.** Leaving, a lost connection, an ended meeting, a removal and a required update are one `HomeCard` above the recent meetings. Leaving and a lost connection offer Rejoin. A dropped call that the server does not let back in counts as a lost connection. A meeting that ends while someone is still waiting stays on the join card, because that person never was in it.

**A call belongs to the account that joined it.** Signing out clears the recent meetings on the phone. Someone who signs out during a call is still in it, so that one record moves to memory, and the call can still end with its card and Rejoin. The record is never stored again. A different account that signs in sees no card for that call, however it ended. Signing out after the call takes the Rejoin card away.

**No animation, no sound, no logo in the first frame.** The bundled animations and the entry sound had no page left to play on. Opening the sound's player also blocked the touch thread. Android draws its own first frame and an app cannot remove it, so its icon is transparent.

## Consequences

- A new state is a new case in `EntryCardTitle` or `EntryCardDetail`. Neither app compiles until it has words for it.
- The preview runs from the first moment of the lobby until the call opens. Then the call's engine opens the camera itself, so there is one hand-over, as before this change. Going back to the card after a refusal opens nothing.
- The camera light stays on after a refusal, because the preview is still on.
- While the card is busy, going back means leaving the queue. The iPhone's swipe back is off for that time, so nobody loses their place by accident. Android asks first while someone waits.
- Asking again is an ordinary join. The server's limit answers it, and the card says "You can ask again in a few minutes".
- The webinar page keeps its own layout, with one card for early, waiting for the host and ended.

## Alternatives considered

- **Keep a waiting page and show the preview on it:** rejected. Two pages with the same picture still jump when one replaces the other.
- **Let each user interface choose its own words from the phase:** rejected. That is how the pages drifted apart, and a rule such as "no email" would have to hold in two places.
- **One camera engine for the lobby and the call:** not done here. It would remove the last hand-over, but it changes how both apps capture and send video, which is a change of its own.
- **A share of the old animation for slow joins:** rejected. A line of text says the same and costs nothing to ship.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Lobby/EntryCard.swift`: `EntryCard`, `EntryCardPolicy`
- `apps/conclave-skip/Sources/Conclave/Features/Home/PremeetingContracts.swift`: `HomeCard`, `PremeetingRootPolicy`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `settlePendingEntryMediaIntent`, `endsBeforeTheCall`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/lobby/EntryStatusBlock.kt`: `LobbyCardCopy`
- `apps/conclave-skip/Tests/ConclaveTests/EntryCardTests.swift`, `EntryCardSessionTests.swift`: the words, Cancel against a late answer, the kept choices
- `apps/conclave-skip/Tests/ConclaveTests/Skip/EntryCardBridgeTests.kt`, `AppWords.kt`: the same height in every state at three text sizes

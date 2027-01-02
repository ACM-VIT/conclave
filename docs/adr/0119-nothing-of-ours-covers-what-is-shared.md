# 0119. Nothing of ours covers what is shared

- Status: Accepted
- Date: 2027-01-02

## Context

When somebody shares a screen, the slide is what everyone looks at. On iPad and on a phone held sideways the slide filled the window and the people lay on top of it, in a row along its lower edge or a column along its right edge. With six people on an upright iPad they covered the last lines of a slide. The name of the presenter and a small icon lay on it too. On a phone held sideways the people faded away with the controls and came back with every tap.

The whiteboard, the games and the shared browser had the opposite fault. Room was kept for controls that had already gone, so on a phone held sideways the whiteboard was a narrow strip with black around it.

## Decision

**One rule places everything that is shared.** `SharedStagePolicy` lays out a shared screen, the whiteboard and the other apps, the games and the shared browser, on iPhone, iPad, Android phones and tablets. It gives two areas that never meet, one for what is shared and one for the people.

**The people stand where they cost the slide least.** The rule works out the largest 16:9 picture with the people beside it and with the people below it, and takes the larger. Beside wins on a phone held sideways and on the smaller iPads and tablets held sideways. Below wins on everything upright, on a 13 inch iPad held sideways and on most iPads with a panel open.

**The place follows the window and not the slide.** The true shape of the shared screen is not used. The presenter can change it at any moment by resizing a window, and the people would jump from side to side.

**People use only room that the picture leaves.** Their tiles grow from a smallest size up to a limit, as long as the 16:9 picture does not become smaller. More people than fit are behind the "+3" tile, as before.

**Your own picture stands with the others while something is shared.** A floating picture would lie on the slide.

**The picture stays clean.** No name, icon or ring is drawn on a shared screen. The tile of the presenter says who presents. A zoomed slide may use its own area and no more.

**On a phone held sideways no room is kept for controls that leave by themselves.** They lie on the edge of the picture and on the people for about four seconds after a tap, and then go. When the controls stay, they get their room: with a screen reader or switch control, with "Always show controls", and while you present yourself. Everywhere else the controls have room of their own at all times.

On Android the top bar also holds the banners (ADR 0083), and some of them stay until what they say is over. An activity has its own buttons along its upper edge, such as Leave, so there it keeps the room under the top bar. A shared screen has no buttons and uses it.

**Messages keep off the picture where there is a place for them.** With the people below, a message lies over the people. With the people beside, it lies under the picture and not over the people. On a short window there is no free place, and there it covers the lowest edge of the picture for the few seconds it stays. On Android a banner follows [ADR 0083](0083-android-banners-stay-off-an-open-activity.md).

A lost line is told once, by the banner of the call. A game does not repeat it inside its own area, because the second notice moved the game down and the banner lay on top of it. The whiteboard, the other apps and the shared browser show their own notice only when their own connection is down and the call's is not.

## Consequences

- On a phone held sideways the slide is about an eighth narrower than before, because the people no longer come and go over it.
- On a 13 inch iPad the slide is slightly smaller than the window allows, and all of it can be seen.
- A very tall or very wide shared screen can get a smaller picture than the other place would give it.
- A new kind of shared content gets this layout by being an activity in `StageKind`.

## Alternatives considered

- **Keep the people on the slide and let a tap hide them:** rejected. The hidden part is the one somebody wants to read, and every tap for the controls brings the people back.
- **Always put the people beside the slide:** rejected. On an upright tablet this takes a quarter of the width, while there is empty room below.
- **Leave the people out on a phone held sideways:** rejected. The slide would be larger, and nobody would see who is talking.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/SharedStagePolicy.swift`: `SharedStagePolicy.plan`, `frames`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageLayoutPolicy.swift`: `frames`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageViewportPolicy.swift`: `passingControls`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageOrderPolicy.swift`: `selfRole`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `NoticeLaneGeometryPolicy`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/StageCanvas.kt`: `StageCanvas`
- `apps/conclave-skip/Tests/ConclaveTests/SharedStagePolicyTests.swift`: no overlap in 23 windows, and the width of the picture in each

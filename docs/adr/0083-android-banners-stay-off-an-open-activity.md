# 0083. Android banners stay off an open activity

- Status: Accepted
- Date: 2026-12-30

## Context

A banner lies at the top of the stage. With an activity open, that is where the activity has its own buttons, such as Leave and Queue in Watch together. A banner without a close button, such as "Your audio is paused" during a phone call, covered them for as long as it was true.

## Decision

While an activity is open on Android, a banner goes where the activity is not:

- On an upright phone it lies over the row of tiles under the activity. Messages at the bottom move up above it, so it stays where it is when one arrives.
- On a wide screen the tiles are a narrow column, so it lies in the empty middle of the top bar, between the buttons there, with its own buttons next to the text to stay as low as the bar. When a long meeting name leaves less than 320 dp there, it lies over the name too.

It lies on top of the stage in both places, so nothing moves when it comes or goes.

A shared screen follows the same rule on a wide screen ([ADR 0119](0119-nothing-of-ours-covers-what-is-shared.md)). On an upright phone the screen leaves room above itself, and the banner stays there.

## Consequences

- The banner hides the tiles on an upright phone while it shows.
- A banner taller than the tiles or the bar, such as a long notice from the host or two banners at once, still reaches into the activity. So does any banner on an upright phone with no tiles, which keeps its old place.
- iPhone keeps its banners at the top.

## Alternatives considered

- **Move the activity down to make room:** rejected. Everything would jump back under the finger that taps the banner away.
- **Put it in the top bar on an upright phone too:** rejected. There is no room next to the buttons of the bar.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `NoticeLaneGeometryPolicy.bannerPlace`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/NoticeLanes.kt`: `NoticeLanes`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/NoticeBannerPlacementTests.kt`

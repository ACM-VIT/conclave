# 0110. Call controls keep their place beside a panel

- Status: Accepted
- Date: 2027-01-02

## Context

On iPad and on Android tablets a panel opens beside the stage and takes 360 points from it. The control row was part of the stage and centred in what was left, so it moved 180 points when a panel opened. On an upright 11 inch iPad, Leave moved under the finger that had just opened the chat, and a second tap ended the call.

While the row is inside the stage, it cannot be both centred with no panel open and still when one opens. A row that is centred in an 834 point window and also ends before a 360 point panel can be 112 points wide at most.

iPadOS reports an open inspector as a trailing safe area of the stage. The stage adds the safe area back to draw behind the notch of an iPhone on its side, so on iPad it drew behind the panel, and pictures, captions and notices were centred on the window instead of the stage.

## Decision

**The control row belongs to the window, not to the stage.** It is drawn over the stage and the panel, centred in the window, and takes its width from the window. Opening a panel changes nothing it depends on.

**A panel beside the stage ends above the row.** The space below it has the stage colour and the height of the row. While the keyboard is up the panel uses that space, because the keyboard already covers the row.

**The stage reaches the sides of the window only when the height is compact.** `StageViewportPolicy.iOSStageReachesSides` decides this for the pictures and for the notice lanes, so an inspector is never mistaken for a notch.

## Consequences

- Opening, changing, dragging or closing a panel moves no control, and the row has the same buttons all the time.
- A panel is about 76 points shorter on iPad and 88 on Android.
- Anything new that should follow the stage must stay in the stage layers. Anything that must not move belongs to the window.

## Alternatives considered

- **Keep the row in the stage and lay it out as if a panel were open:** it stood at the left edge of an upright 11 inch iPad with no panel open, and narrow tablets lost buttons.
- **Centre the row in the stage and ignore taps while it moves:** the row still moves, and a slow second tap still ends the call.
- **Put the panel over the stage:** it hides people, and the panel was placed beside the stage to avoid that.
- **Pin only Leave:** the other buttons still move away from the finger.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageChrome+iOS.swift`: `StageControlsLayer`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Panels/NativePanelSheet+iOS.swift`: `PanelFoot`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageViewportPolicy.swift`: `iOSStageReachesSides`, `iOSSideInsets`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/StageChrome.kt`: `StageControls`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/panels/NativePanelHost.kt`: `PanelSidePane`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/NoticeBannerPlacementTests.kt`: `aPanelBesideTheStageEndsAboveTheControlsAndMovesNoneOfThem`

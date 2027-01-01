# 0110. Call controls keep their place beside a panel

- Status: Accepted
- Date: 2027-01-02

## Context

On iPad and on Android tablets a panel opens beside the stage and takes 360 points from it. The control row was centred in what was left, so it moved 180 points when a panel opened. On an upright 11 inch iPad, Leave moved under the finger that had just opened the chat, and a second tap ended the call.

The row also lost buttons when the stage got narrower, so the ones that stayed moved again.

iPadOS reports an open inspector as a trailing safe area of the stage. The stage adds the safe area back to draw behind the notch of an iPhone on its side, so on iPad it drew behind the panel, and the picture was centred on the window instead of the stage.

## Decision

**The row is always laid out as if a panel were open.** `ControlBarPolicy.steadyWidth` takes the panel width from windows that open panels beside the stage. The row has the same buttons and sizes with a panel open or closed.

**The row stands as near to the middle of the window as that width allows.** `ControlBarPolicy.steadyLeading` centres it in the window and moves it toward the leading side only as far as needed to fit beside a panel.

**Side insets count only when the height is compact.** `StageViewportPolicy.iOSSideInsets` is zero otherwise, so an inspector is never mistaken for a notch.

## Consequences

- Opening, changing or closing a panel moves no control.
- On narrow windows the row is not in the middle when no panel is open. It starts at the leading edge on an upright 11 inch iPad.
- Narrow tablet windows show fewer buttons than they could without a panel. The rest are in More.
- A person who drags the iPad panel wider than 360 points can still push the row on a narrow window.
- A new panel width needs no change here, because both sides read `PanelPresentationPolicy.paneWidth`.

## Alternatives considered

- **Centre the row in the stage and ignore taps while it moves:** the row still moves, and a slow second tap still ends the call.
- **Put the panel over the stage:** it hides people, and the panel was placed beside the stage to avoid that.
- **Pin only Leave:** the other buttons still move away from the finger.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Controls/ControlBarPolicy.swift`: `steadyWidth`, `steadyLeading`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Panels/PanelPresentationPolicy.swift`: `stageWidthBesidePanel`, `opensPanelsBesideStage`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageViewportPolicy.swift`: `iOSSideInsets`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/panels/NativePanelHost.kt`: `LocalCallWindow`
- `apps/conclave-skip/Tests/ConclaveTests/ControlsPoliciesTests.swift`: `openingAPanelBesideTheStageNeverMovesLeave`

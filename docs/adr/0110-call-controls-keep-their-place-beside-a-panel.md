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

**A panel on iPad makes room for a keyboard only while one is up.** The side column of iPadOS keeps the height of a keyboard that was last shown upright, and takes it from the panel after the iPad is turned. The message field then hung in the middle of the panel with 340 empty points below it. An app of 70 lines with nothing of Conclave in it shows the same. Closing the keyboard before the turn does not help. The panel and each page of the navigation view in it keep the height on their own, so both ignore it when no keyboard is up. While one is up, the system moves the field as usual.

**The space for the row is room inside each page, and the stage colour is drawn over it.** A view placed below the navigation view is not enough. While the old keyboard height is kept, the navigation view stretches to the edge of the window and lies under that view, with the message field on it. One value, `panelFoot`, carries the height to the pages. It is empty while a keyboard covers the row, and always in a sheet. A keyboard that was folded away with its own key leaves a low bar of 81 points, which is lower than the row and the home bar, so the space for the row stays.

**On a narrow iPad the panel gives way first.** iPadOS lays an inspector over the stage when less than 448 points would be left for it, and on an upright iPad mini that hid half the people. The panel may narrow to 296 points, which is what 744 points leave. A window narrower than that gets the panel as a sheet.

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
- **End typing when Join is pressed, against the kept keyboard height:** tried with the Return key, and the height is still kept.
- **Measure the edge of the keyboard ourselves in the panel:** it works in a full window. The system reports the edge as a place on the screen, so it would be off in a small iPad window.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageChrome+iOS.swift`: `StageControlsLayer`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Panels/NativePanelSheet+iOS.swift`: `NativePanelInspectorHost`, `PanelFoot`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Panels/PanelShell+iOS.swift`: `PanelFootRoom`, `panelDestination`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageViewportPolicy.swift`: `iOSStageReachesSides`, `iOSSideInsets`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/StageChrome.kt`: `StageControls`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/panels/NativePanelHost.kt`: `PanelSidePane`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/NoticeBannerPlacementTests.kt`: `aPanelBesideTheStageEndsAboveTheControlsAndMovesNoneOfThem`

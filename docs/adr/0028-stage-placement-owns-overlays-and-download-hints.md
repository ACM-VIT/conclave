# 0028. One stage placement owns tiles, the self-view overlay and the download hints

- Status: Accepted
- Date: 2026-11-27

## Context

The web meeting stage decides three things from the same facts: where each tile goes, whether a pinned camera stays reachable, and which cameras the client downloads. The download policy (`useAdaptiveConsumerPreferences`) reads the visible, primary and focus ids that a layout publishes on `window.__conclaveGetMeetRoomTilingDebug`.

PR #326 moved tile placement and the hints of `GridLayout` into one result, `resolveMeetingStageLayout`. Its final review found two things on screen that the result did not cover:

- The floating self-view was positioned by CSS in a corner of the stage, outside the placement. With a 188 px rail it covered a pinned camera's Unpin control and the whole live share, and at 1024 x 245 it covered the Auto companion camera while that camera was still reported visible and primary.
- `MeetingAppLayout`, which hosts the shared browser and in-call apps, published nothing. With its rail hidden, the policy fell back to treating the first cameras as visible, so Data Saver kept downloading cameras nobody could see.

Both are the same gap: something decided what is on screen without telling the placement.

## Decision

A stage placement is the only source of what is on screen. Every layout that places tiles builds one, and publishing it is the only way to get the stage scaffolding.

1. **The placement measures the stage.** `resolveMeetingStageLayout` returns a rect for the main tile, every rail tile, the overflow tile and the compact pin. The sizes that CSS used to pick alone (the rail tiles, the compact pin) now come from these rects.
2. **The self-view is placed, not floated.** `placeStageOverlay` tries the requested corner, then the corner beside it, then the corner below or above it, then the opposite corner. A corner is clear when the self-view covers no part of a live share or compact pin, no tile's controls (the 140 x 48 px box at a tile's top right), and at most half of any other tile. The first clear corner wins.
3. **No clear corner means a smaller self-view.** A floating self-view first tries a free rail slot without replacing a camera or the overflow tile. Otherwise, the placement returns a compact pill. A minimized badge that cannot fit also becomes a pill. The pill fits beside a compact pin, prefers to clear controls, then covers as little video as possible. It can use the letterbox around a share once the video aspect is known. The requested mode is kept and returns when there is room.
4. **Hints come from the placement.** `visibleRemoteIds`, `primaryIds`, `hiddenIds` and the presentation flags are fields of the placement (`StageHints`). The tiled grid and the app stage have their own resolvers, `resolveTiledGridPlacement` and `resolveContentStagePlacement`, that return the same shape.
5. **Publishing is part of rendering a stage.** `usePublishStagePlacement` publishes a placement and returns it as a `PublishedStagePlacement`. The rail and split helpers in `stage-layout.ts` accept only that type, so a layout cannot render a stage rail from a placement it did not publish.
6. **Focus follows the published layout.** The publisher drops any focus id that is not placed, and the policy takes focus from the layout whenever a layout has published. A speaker whose camera is off the stage is parked in Data Saver like any other hidden camera.
7. **The app stage decides its rail in the placement.** The two viewport rules that used to hide its rail with CSS (apps below 64 rem, and short landscape phones) are inputs to `resolveContentStagePlacement`. Its audio no longer lives in the rail tiles, so a stage without a rail still plays everyone.
8. **A scrolling rail reports its window.** The app stage rail holds every participant and scrolls. Scroll position is state that a placement cannot derive, so the rail reports which of its tiles are inside its viewport (`useScrollWindow`) and the placement counts only those tiles as visible.
9. **People stay beside a shared screen.** Auto uses the sidebar arrangement for every share, whatever the number of people and whoever talks. The side rail takes the letterbox the share would leave, between 160 and 240 px, so the picture stays close to the size it has alone. The line that says who is presenting, with the share's buttons, sits above the picture in `SHARE_HEADER_HEIGHT`, which the placement counts, so nothing covers the shared document. Side tiles are all 16:9 and stacked tiles all share one size. The self-view gets a rail tile only when two other people, or everyone when there are fewer, keep a place next to it, and it is never the main tile unless it is pinned. Anyone who does not fit is counted in the overflow tile. `countStageCameras` tells the speaker order how many cameras the placement really shows, so a hidden person who talks moves into the last place.
10. **A pin is part of the view settings.** Pinning a person shows the sidebar arrangement with that person as the main tile, so the others stay in view. Pinning a share shows it alone, which is the way to see it larger. Choosing a layout by hand always wins over a pin it contradicts: Auto and Tiled end every pin and Sidebar ends a pinned share (`chooseMeetViewMode`). The pin is never stored, because tile ids belong to one call.
11. **Full screen is a placement too.** A viewer's full screen places the share alone with no self-view, so the cameras behind it are hidden and not downloaded. The whole document goes full screen, not the picture, because menus and dialogs are drawn in `document.body`. The control bar lies over the bottom and fades with the share's header after 3.5 s without input. Where the browser refuses full screen, as on iPhone, the share fills the page instead (`useShareFullscreen`).

## Consequences

- The floating self-view can sit in a different corner from the one the user chose. A share that fills the stage can leave room for only the compact pill. If no letterbox fits the pill, it can cover part of the picture.
- In the tiled grid a top corner is usually blocked by a tile's controls, so the self-view moves to the other top corner or to the bottom.
- The published metadata gains `stage.rects`, `selfView.rect` and `selfView.placedCorner`, which the Chrome matrix compares with the DOM.
- The webinar attendee stage does not publish. The SFU sends an attendee only the feed it shows, so it has no hidden camera to park.
- The phone portrait grid passes its scroll offset to the overlay placement. The overflow gallery and phone portrait grid still report every tile they render as visible for download hints.
- The 2026-11 arrangement with one large companion camera beside a share is gone. It cut heads, hid people without counting them and could make your own picture the largest one.
- Revisit if the tile controls move or grow: `tileControlsRect` must cover them.

## Alternatives considered

- **Guard each overlap in CSS:** rejected. It fixes the reported corners and keeps two owners of what is on screen.
- **Measure overlaps in the DOM at run time:** rejected. The download hints would depend on a measurement that lags the layout, and the rule could not be tested as a function.
- **Report a covered camera as hidden and leave the overlay where it is:** rejected. A camera that is half visible would be paused in Data Saver.
- **Give the app stage rail a capacity and an overflow tile like the meeting rail:** rejected. It changes how the app stage looks. Reporting the scroll window keeps the rail as it is.

## Code

- `apps/web/src/app/lib/stage-overlay.ts`: `placeStageOverlay`, `placeCompactStageOverlay`, `tileControlsRect`
- `apps/web/src/app/lib/meeting-stage-layout.ts`: `resolveMeetingStageLayout`, `countStageCameras`, `resolveTiledGridPlacement`, `resolveContentStagePlacement`, `StageHints`
- `apps/web/src/app/lib/meet-view.ts`: `resolveMeetViewMode`, `chooseMeetViewMode`, `toggleMeetViewPin`
- `apps/web/src/app/lib/stage-split.ts`: `chooseStageSplit`, which gives the side rail the letterbox
- `apps/web/src/app/hooks/usePublishStagePlacement.ts`: `usePublishStagePlacement`, `PublishedStagePlacement`
- `apps/web/src/app/hooks/useShareFullscreen.ts`: `useShareFullscreen`
- `apps/web/src/app/hooks/useScrollWindow.ts`: `useScrollWindow`, `readScrollWindow`
- `apps/web/src/app/components/stage-layout.ts`: the scaffolding that takes a `PublishedStage`
- `apps/web/test/stage-placement.test.ts`: the placement rules across stage sizes, corners and scenarios

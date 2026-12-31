# 0079. The shared browser is drawn as sharp as the screen

- Status: Proposed
- Date: 2026-12-30

## Context

Kitesurf sends a page as drawing commands ([0073](0073-the-shared-browser-is-drawn-by-conclave.md)). Its renderer draws them at one pixel for each point of the page, and it has no input for another size. It also ignores `deviceScaleFactor`. A laptop has two pixels for each point and a phone three, so the picture was stretched and text looked soft. On a phone it got worse with every zoom.

To hide this, the page was laid out up to 1.5 times as wide as the stage. That made the text sharper and smaller.

## Decision

The commands are shapes and glyphs, so they can be drawn at any size. Before each drawing, `cutScene` copies the commands and changes two things: the position and size of every command, and the size of the picture. A picture can then be any part of the page at any scale.

The sizes of blurs and shadows stay as they came, because the renderer scales them with the position of the command. Checked on 2026-12-30 with the real renderer, on a page with a blur, two kinds of shadow and gradients: drawn at twice the size and scaled back, it differs from the original by 0.1% on average, and a part of it at three times by 0.3%, at the edges of letters and shapes. The renderer is not in this repository, so the tests cannot repeat this.

`cutScene` has to know the length of every command to find the next one. It accepts the two wire versions it knows, 18 and 19. For any other version, or a command it does not know, the page is drawn as before, at one pixel per point.

The page is drawn with as many pixels as the screen has for it. A phone that is zoomed in gets a second picture of only the visible part, laid over the first. The first stays underneath, so moving the page never shows a gap. The second is asked for again once the page has rested for 120 ms.

A page that is slow to draw is drawn with three quarters or half of the detail while it changes, so that a frame takes about 50 ms. It is drawn fully 200 ms after the last change. If the renderer fails, the commands are drawn exactly as they came from then on, at one pixel per point and with no close-up. A failed renderer has lost the page's images, and a page at rest sends no new frame, so the viewer then watches again and gets the whole page.

Photos arrive in the size of the original file, with the size they are shown at. The renderer shrinks them to that size. We double the size in that note while the photos of a page fit in 24 MB, which is half of what the renderer keeps.

The page is now as wide as the stage, from 1280 to 1920 points.

## Consequences

- Text is as sharp as in a browser on the same screen, and no longer smaller.
- Measured in Node on an M-series laptop, a page of 1000 × 1400 points at twice the scale takes 10 ms to draw instead of 5, and a heavy one 97 ms instead of 27. Copying the commands takes under 1 ms.
- The renderer needs about 110 MB for that page instead of 40 MB. A picture is never larger than 8 million pixels.
- Nothing changes on the wire or on the SFU.
- When Kitesurf changes its wire version, the page gets soft again until `cutScene` knows the new one. It does not break.

## Alternatives considered

- **A larger viewport with the page zoomed by CSS:** needs no knowledge of the commands, but the page would see the wrong width and choose the wrong layout, and everyone would get the density of one person's screen.
- **Our own build of the renderer:** a scale would be a small change in its source, but we would have to build and release it each time the engine changes.
- **The whole page at the zoomed scale:** one picture instead of two, but at 2.5 times on a phone it would be over 100 million pixels.

## Code

- `apps/web/src/app/lib/shared-browser/scene-area.ts`: `cutScene`; `apps/web/src/app/lib/shared-browser/scene-painter.ts`: `ScenePainter`; `apps/web/src/app/lib/shared-browser/scene-images.ts`: `askForSharperImages`
- `apps/web/src/app/lib/shared-browser/page-picture.ts`: `showPagePicture`; `apps/web/src/native-pages/shared-browser/page.ts`; `packages/meeting-core/src/shared-browser.ts`: `pageSizeForStage`
- `apps/web/test/shared-browser-scene-area.test.ts`; `apps/web/test/shared-browser-painter.test.ts`

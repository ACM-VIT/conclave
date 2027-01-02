# 0085. A background that is gone becomes blur

- Status: Accepted
- Date: 2026-12-30

## Context

We replaced every background picture of the website with 27 new ones. The browser remembers a person's background, so many people come back with one that no longer exists. Until now an unknown background became none, which shows the room somebody chose to hide.

## Decision

An unknown remembered background becomes strong blur. So does an uploaded picture that the browser no longer has. A picture that only fails to load stays chosen ([ADR 0106](0106-a-background-never-gives-way-to-the-bare-camera.md)). The old names are not mapped to new pictures.

`BACKGROUND_SCENES` is the one list of pictures. The type, the file paths, the panel and the browser checks come from it. A test compares the list with the files, so a picture without an entry or an entry without a picture fails.

The quality tests keep three of the old pictures in `scripts/quality/fixtures`. Their measured numbers belong to those exact pictures.

## Consequences

- Somebody whose old background is gone is blurred until they choose again.
- A new picture needs one line in the list and two files.

## Alternatives considered

- **Keep the old pictures for people who use them:** two sets to ship, and the owner wants the old ones gone.
- **Map each old picture to a new one:** a different place behind you without having chosen it.

## Code

- `apps/web/src/app/lib/background-scenes.ts`: `BACKGROUND_SCENES`
- `apps/web/src/app/lib/video-effects.ts`: `normalizeVideoEffectsState`, `withCustomBackgroundPicture`
- `apps/web/test/video-effects.test.ts`

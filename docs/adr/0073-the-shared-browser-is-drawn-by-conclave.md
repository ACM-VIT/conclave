# 0073. The shared browser is drawn by Conclave

- Status: Proposed
- Date: 2026-12-30

## Context

A Kitesurf session was shown by putting Cloudflare's Live View page in an iframe. That page is the DevTools screencast panel. It brings its own toolbar, which our label covered. It asks for JPEG frames at the size of whoever opened it, and in Kitesurf that request also resizes the page itself, so each viewer changed the page for the others. The picture was soft, because Kitesurf ignores the device scale factor. Everyone held the same link, and the link gives full control. A new address opened a new tab, which lost the history and reloaded the iframe for everyone.

Kitesurf can also stream the page as drawing commands (`Kitesurf.startSceneStream`) and hands out the matching renderer over the same connection, as WebAssembly without imports. Measured on 2026-12-30 against Cloudflare's public playground, one Wikipedia article at 1600x900:

| | JPEG frames | Drawing commands |
| --- | --- | --- |
| First picture | 3.2 s | 0.9 s |
| Frames while scrolling | 7 a second | 18 a second |
| One frame | 236 KB | 55 to 73 KB, 35 KB gzipped |
| Next frame as a change from the last | not possible | 390 bytes for most |
| Draw time | n/a | 3.4 ms median |

A key press showed up after about 65 ms.

## Decision

The SFU holds the only connection to a Kitesurf session. It starts one scene stream per session, keeps the latest scene and the resources of the current document, and sends them to the people in the meeting over their existing socket. Browsers draw them on a canvas in a worker with the renderer the engine supplied. The engine's link is never sent to anyone.

On the SFU, a worker thread owns that connection, compares and compresses the scenes, and paces them. The main loop, which also carries the calls, only passes finished messages to sockets and checks who may do what.

A viewer gets a full scene first and then changes. Each viewer acknowledges what it drew and has at most two messages under way. One that falls behind skips to the newest scene and never holds up the others. One that could not draw a message is sent everything again.

Input goes to the SFU, which decides who may use the page. Everyone in the meeting can by default, as before, and a host can keep it to the person who shared. Observers and webinar attendees only watch.

The page has one size for everyone. It follows the stage of the person who shared, and other stages fit it inside theirs. Addresses open in the same tab, so back and forward work. A link that asks for a new tab opens in the same view.

People see each other's cursors on the page, with the name shown elsewhere in the call. There is no cursor message from a client. The SFU reads the position, the press and the fact of typing from the input it already receives, so whoever may use the page has a cursor and nobody else can have one. Clients add one input, `leave`, for a pointer that goes off the page.

Viewers get two events. `browser:cursorOwners` lists whose cursors there are, by the seat ID the room already shares. `browser:cursors` lists every cursor visible now, as short tuples in page coordinates. Each list replaces the one before, so a skipped one does no harm and a missing cursor is gone. The name and the text typed are never sent.

The page has one mouse. It stays with one person until their cursor goes away, so that menus do not flicker between two people who move at once. Pressing, scrolling or typing takes it over at once, and a button the other person held is released first.

A cursor goes away after 4 seconds without movement, and at once when its owner leaves the page or the call, loses access or drops off.

## Consequences

- The renderer and its wire version belong to the engine, so they are fetched from the session by hash and never vendored.
- Built-in fonts come from Cloudflare without CORS headers, so the SFU serves them, and only the names a page asked for. A page with Chinese, Japanese or Korean text costs one 6 MB font, cached afterwards.
- Resources of the current document are kept up to 24 MB, so that people can join late. Past that the oldest are dropped, and the stream starts again once someone misses one of them. The wait between two starts grows from 30 seconds to 8 minutes, because a page that never fits would otherwise reload for everyone all the time.
- The address everyone sees comes from the browser's own history, never from a script in the page, because a page can change what its scripts answer. The page only gives its title. Address, title and copied text have a fixed largest length.
- A key someone still holds when they leave or lose access is released by the SFU, as their mouse button is.
- Kitesurf gives a key press to the page and deletes one character, but it never moves the text cursor and has no word or line keys. `pageCaret.ts` runs in every shared page and does that part, unless the page handled the key or the cursor already moved. For a word delete it selects the word before the page sees the key, and puts the old selection back only if the page refused the key and changed neither the text nor that selection.
- Up, Down, Home, End and deleting to the edge of a line follow the rows a person sees in a text area. Kitesurf does not say where its text wraps: it has no `caretPositionFromPoint`, and the rects of a `Range` are those of the whole box. It does lay out elements, so `pageCaret.ts` lays out a hidden copy of the paragraph, reads where a few marked characters landed, and narrows down from there. Each layout costs far more than a mark in it, so a key takes few layouts: one or two for Home and End, three to five for Up and Down. Rows are found with about 25 marks a round. The place in a row is found by marking every character of it, up to 200, because in a row that mixes Hebrew and English a few marks can point at the wrong run. On the live engine that is 15 to 70 ms for Home and End and mostly 35 to 170 ms for Up and Down on ordinary text, and up to about a second on 50 KB without a line break. If the copy cannot be measured, only line breaks count.
- Left and Right follow the letters as drawn, so they go the right way in Hebrew and Arabic and in rows that mix them with English. Kitesurf's `Selection.modify` cannot do this: its `left` and `right` only follow the paragraph's direction. `bidi.ts` gives the letter order by the implicit rules of Unicode UAX #9. It leaves out bracket pairs and embedded direction marks, so next to those one press can be a letter off. Two cursor positions that are drawn in one spot count as one press. With Shift the selection grows along the text and not along the picture, as in Chrome. In rich text the line is read across its styled parts (`richLine.ts`) and laid out the same way, and at the end of a line `Selection.modify` takes the next step. Text that runs the way of its field needs no layout. Where the direction changes a key takes up to about 85 ms on ordinary text and 450 ms in a paragraph of 11,000 letters.
- The copy is in a closed shadow root, so the page's styles do not reach it, and it is gone before any other script runs. A page that watches its whole document still sees elements come and go on `<html>`, because Kitesurf lays out nothing that is outside the document. Ligatures are off in the copy, since a letter inside one has no place of its own.
- End on a wrapped row stops before the space it wraps at. The place after it is also the start of the next row, and a text area cannot say which of the two is meant.
- Cutting text deletes it only if the page still has the copied text selected, since anyone may have clicked elsewhere in the meantime. Other input waits for that check. If 256 inputs are waiting, the cut is given up and they all go through, so a key or button is never left pressed.
- Scrolling costs each viewer about 225 KB a second. With many viewers the frames come further apart, so all sessions on one SFU together stay under 1,500 messages a second.
- Cursors are sent at most 20 times a second, and all sessions on one SFU together stay under about 1,000 cursor messages a second. That is the full rate for 50 viewers and 5 a second for 200, where the movement is still smooth but later. A viewer whose socket is still writing is skipped and gets the newest list when it is free.
- Measured on 2026-12-30 with 10 people moving and 200 watching on a busy laptop, cursors raise the main loop from 2.0% to 4.8% of a core and cost each viewer 0.9 KB a second. Without that limit it was 9.4%. Input alone, sent 60 times a second before this change, took it from 1.3% to 4.1%, so clients now send plain pointing 20 times a second.
- Browsers move a cursor with a CSS transition from one update to the next. That puts it about a tenth of a second behind the hand. With reduced motion it jumps.
- A cursor has the colour of its owner's avatar on the same screen. Two people can share one, as their avatars do, so the name is always shown.
- The Chromium backend has no cursors.
- Only the WebSocket address that opens and connects in one step (`/devtools/browser?browser=kitesurf`) gives a Kitesurf browser. `POST /devtools/browser` ignores that option and gives Chromium, which has no `Kitesurf.*` commands. So a browser lives as long as its connection: after a lost connection the SFU opens a new one at the last address, and what was typed or signed in is gone.
- Cloudflare refuses `keep_alive` for Kitesurf. The SFU keeps the connection busy and ends the session itself after half an hour without use.
- `Kitesurf.*` commands are not part of the documented Browser Run API, though Cloudflare's own command line client uses them through it by default. If they go away, the shared browser needs the Chromium backend.
- Kitesurf still has no sound, video, WebGL, touch or input method composition. A double click does not select a word, and the pointer does not change over links.
- Webinar attendees now see the shared browser, which they did not before. It takes the place of the speaker on their stage.
- The Chromium backend keeps noVNC. It is the only provider of the standalone browser service now.

## Alternatives considered

- **Keep Live View and move our label:** the size fight, the soft picture and the shared control link stay.
- **Relay JPEG frames:** simple to draw anywhere, but about 1.7 MB a second for each viewer while scrolling.
- **Encode the page as video on the SFU:** smooth, but costs CPU for every session on the machine that carries the calls, and blurs text.
- **Let each viewer connect to Cloudflare with a signed read-only link:** a session has one stream at a time, so viewers would take it from each other.
- **Let clients send their cursor as a message of its own:** the same positions would travel twice, and the SFU would have to check the two against each other.
- **Let every move reach the page:** the last person to move wins, and with two people moving the hover jumps between them many times a second.
- **Draw the cursors into the page's canvas:** every move would cost a frame in the worker, and a slow page would hold the cursors up.
- **Work out the rows of a text area from text widths on a canvas:** nothing is added to the page, but the rules for where text may wrap would have to be written again, and Chinese, hyphens and long words would differ from the picture.
- **Do the work on the SFU's main loop:** simpler, but reading, comparing and compressing every scene would compete with the signalling of every call on that SFU.

## Code

- `packages/shared-browser/src/kitesurf/kitesurfSession.ts`: `KitesurfSession`; `packages/shared-browser/src/kitesurf/kitesurfPage.ts`: `KitesurfPage`; `packages/shared-browser/src/caret.ts`: `moveCaret`; `packages/shared-browser/src/bidi.ts`: `levelsOf`; `packages/shared-browser/src/kitesurf/sceneEnvelope.ts`
- `packages/sfu/server/sharedBrowser/engineHost.ts`: `EngineHost`; `packages/sfu/server/sharedBrowser/engineWorker.ts`; `packages/sfu/server/sharedBrowser/sceneRelay.ts`: `SceneRelay`
- `packages/sfu/server/sharedBrowser/kitesurfBrowsers.ts`: `KitesurfBrowsers`; `packages/sfu/server/sharedBrowser/browserAssets.ts`: `BrowserAssets`; `packages/sfu/server/socket/handlers/kitesurfBrowserHandlers.ts`
- `packages/sfu/server/sharedBrowser/pageCursors.ts`: `PageCursors`; `packages/sfu/server/sharedBrowser/pageMouse.ts`: `PageMouse`; `apps/web/src/app/lib/shared-browser/cursor-layer.ts`: `CursorLayer`; `apps/web/src/app/components/SharedBrowserCursors.tsx`
- `packages/meeting-core/src/shared-browser.ts`: `mayUseSharedBrowser`, `pageSizeForStage`, `SharedBrowserCursor`, `SharedBrowserCursorOwner`; `packages/meeting-core/src/shared-browser-frame.ts`: `packSharedBrowserFrame`, `mixScenes`
- `apps/web/src/app/lib/shared-browser/scene-painter.ts`: `ScenePainter`; `apps/web/src/app/lib/shared-browser/page-input.ts`: `attachPageInput`; `apps/web/src/app/components/SharedBrowserStage.tsx`
- `packages/sfu/test/shared-browser-relay.test.ts`; `packages/sfu/test/kitesurf-browser.test.ts`; `packages/shared-browser/test/kitesurf-session.test.ts`; `apps/web/test/shared-browser-stage.test.tsx`; `apps/web/test/shared-browser-painter.test.ts`; `packages/sfu/test/shared-browser-cursors.test.ts`; `apps/web/test/shared-browser-cursors.test.tsx`

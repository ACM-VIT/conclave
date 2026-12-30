# 0076. The phones draw the shared browser with the web's own page

- Status: Proposed
- Date: 2026-12-30

## Context

The SFU no longer sends a link to a Kitesurf page ([0073](0073-the-shared-browser-is-drawn-by-conclave.md)). It sends drawing commands over the call's socket, and the renderer for them is a WebAssembly file the engine supplies. The apps showed the link in a web view, so they had nothing left to show.

The renderer needs a WebAssembly runtime and a 2D canvas. Both phones have one of each: the system web view. A second painter in Swift and a third in Kotlin would each have to follow a wire format that belongs to the engine.

A web view brings its own problems. It is one more process that could load any address. Messages to it go through the main thread, as text, so a 250 KB frame would be copied to base64 and back on the thread that also draws the call.

## Decision

Both apps bundle one page, `native-shared-browser.html`, built from `apps/web/src/native-pages/shared-browser` by `pnpm generate:native-shared-browser`. It reuses the website's codec, painter, input line and geometry, and adds touch. `pnpm check` fails when the bundled copy is not what the source builds.

The apps do not read frames. A frame goes from the socket into a small queue, and the page asks for the next one with a request that waits: `conclave-browser://page/frames/next` on iPhone, a request to `appassets.androidplatform.net` that the app answers itself on Android. The bytes are never turned into text and never wait on the main thread. The number of the frame is in front of the body and not in a header, because Android fixes the headers before the frame is there. The page says when a frame is drawn, and only then does the app acknowledge it.

The page can reach its own origin and nothing else. The app answers four paths there: the page, the next frame, `/browser/renderer/<hash>.wasm` and `/browser/fonts/<name>`. It fetches the last two from the SFU without cookies or redirects. Every other request is refused, and so is every navigation.

The bar, the menu, the keyboard and every state around the picture are native. A hidden field holds the keyboard. What changed in it becomes text and key presses, so autocorrect, dictation and swipe typing work without the page taking part. Arrow keys of a hardware keyboard do what they do in that system's own text fields: Shift selects, Option on iPhone and Ctrl on Android go by word, and Command on iPhone and Alt on Android go to the edge of the line. The page turns that into the keys the website sends. The web view never takes the focus on Android. A touch on the page would otherwise move the keyboard from that field to the web view, and what is typed would be lost.

One finger scrolls the shared page once the picture itself has no further to go. A tap that is not for the page, because it misses the picture or the person can only watch, shows or hides the call controls like a tap on a video. Two fingers zoom, which moves only this person's picture. A double tap zooms to a readable size and back. Opening the keyboard zooms to the place last tapped, and closing it undoes that.

A mouse or trackpad presses, drags and lets go on the page at once, through the `MouseInput` the website uses. For someone who can only watch it moves the picture, like a finger.

Other people's cursors are drawn in the page, by the layer the website uses. The app adds only what the page cannot know: the name and the avatar colour the call already shows for each person. Your own cursor is left out. A list of positions goes from the socket to the page as it arrived, so a move causes no work in SwiftUI or Compose. A name keeps its size while the picture is zoomed. When its cursor is outside the visible part, the name waits at the nearest edge. A finger never sends `leave`, because lifting it does not mean the person has left the page. A mouse or trackpad does.

Cut is offered only while the keyboard is open, since a page without a text field has nothing to delete. The app copies first and asks the page to delete that same text only when the copy has arrived.

The app stops watching five seconds after the page leaves the screen, a panel covers all of it or the app goes to the background. The website waits fifteen. A phone pays for the traffic and the battery, and starting again takes one full frame.

## Consequences

- A change to the web's codec, painter or input rules reaches the phones by generating the page again. The check names the command.
- The page adds about 470 KB to each app.
- Zooming in enlarges the picture for a moment. Once it rests, the visible part is drawn again as sharp as the screen ([0079](0079-the-shared-browser-is-drawn-as-sharp-as-the-screen.md)).
- A single tap reaches the page 250 ms late, because it could be the first half of a double tap.
- When a phone shares, the page takes the shape of the phone's stage. People on laptops then see a tall page with space on both sides.
- On Android the page needs `WEB_MESSAGE_LISTENER`. An older system web view shows the failed state.
- Moving cursors cost about 4% of one core in the app and 4% in the web view on an iPhone simulator, and about 20% and 8% on an Android emulator. A second person adds almost nothing.
- Webinar attendees see the page on phones as well. The older Chromium browser is still hidden from them, since its link gives control.
- The Chromium browser keeps the web view and the video layer it had.

## Alternatives considered

- **Load the page from the website:** always current, but the app would then show whatever that address returns, and a phone could run a page from another release than its own contract.
- **Hand frames over with `evaluateJavaScript` or a message port:** simpler, but it copies every frame as text through the main thread.
- **A native painter on each platform:** no web view, but the renderer is WebAssembly from the engine and would need a runtime and a canvas in each app.
- **Let the web view open its own socket:** the server would see a second connection for one person, and its access would have to be handed to a page.

## Code

- `apps/web/src/native-pages/shared-browser/page.ts`; `apps/web/src/native-pages/shared-browser/touch-input.ts`: `attachTouchInput`; `apps/web/src/native-pages/shared-browser/page-view.ts`: `PageView`; `apps/web/src/app/lib/shared-browser/cursor-layer.ts`: `CursorLayer`; `apps/web/src/app/lib/shared-browser/mouse-input.ts`: `MouseInput`; `apps/web/scripts/build-native-shared-browser.mjs`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Activities/BrowserPagePresenter.swift`: `BrowserPagePresenter`; `apps/conclave-skip/Sources/Conclave/Features/Meeting/Activities/BrowserPageBridge.swift`: `BrowserFrameQueue`, `BrowserPageAddress`, `BrowserTyping`, `BrowserPointer`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Activities/BrowserPageHost+iOS.swift`: `BrowserPageAssets`; `apps/conclave-skip/Sources/Conclave/Skip/ui/browser/BrowserPageHost.kt`: `BrowserPageAssets`
- `apps/web/test/native-shared-browser-page.test.ts`; `apps/conclave-skip/Tests/ConclaveTests/SharedBrowserPageTests.swift`; `apps/conclave-skip/Tests/ConclaveTests/Skip/SharedBrowserPageBridgeTests.kt`

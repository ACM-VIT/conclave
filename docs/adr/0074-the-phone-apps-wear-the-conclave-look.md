# 0074. The phone apps wear the Conclave look

- Status: Accepted
- Date: 2026-12-30

## Context

Outside a call the iPhone app looked like a system settings page and the Android app like a Material sample. Nothing on home, the lobby or the waiting screen said Conclave: no logo, the title in the system font, buttons in glass or in a pale tint. The owner approved one look for both apps in light and dark: the c0nclav3 wordmark, a warm page with white cards, wide heavy headings, one solid coral button and one outlined button.

Three things about the platforms get in the way of doing that in the obvious manner:

- Calls stay dark, whatever the phone or the app is set to. On the iPhone the same colour object draws a light screen, a dark screen outside a call and a call, and dark outside a call is now a different palette than a call.
- The app has its own light and dark setting. Android picks a `drawable-night` file by the phone's setting, not by the app's.
- iOS scales text in the system font to an expanded width. Android has no such font.

## Decision

**Colours.** `nativeApp` in `packages/ui-tokens/src/tokens.ts` holds the look once, light and dark, and the generator writes it for both platforms. Screens read it through the existing theme, so Settings and Account get the colours without a change. The in-call palette is a list of its own. It shares the coral and the white on it, so a coral button looks the same before and during a call.

On the iPhone a colour learns that it is in a call from a trait, `ConclaveInCallTrait`, which the call root sets. Checking for dark is not enough any more.

White on the coral button is 3.1 to 1. That passes for large bold text only, so the label is bold, 17 points at the default text size. With Increase Contrast on, the button uses a deeper coral.

Your own chat messages are the exception: 16 points on Android and 17 on the iPhone, white on coral, in medium weight. Black passed the contrast rule, but the owner asked for the look of the website, where they are white too. The small labels on coral in a call, the count badge and Rejoin, are white and bold for the same reason. In a call the iPhone still writes all of these in black when Increase Contrast is on.

**Private messages.** A private message has the same bubble as any other. The line above it, with a lock and the name, says who can read it. It used to have an outline, which turned a short word into an empty looking circle.

**Logo.** `gen-native-icons.py` owns the wordmark and the camera, like every other brand asset (ADR 0007). On Android `conclaveArt` loads the drawing with the app's own light or dark setting. The wordmark is an image with the name "Conclave", and it is the heading of home.

**Headings.** The iPhone uses the system font at expanded width. Android bundles one file, `archivo_expanded_heavy.ttf`, cut from the variable font Archivo at weight 800 and width 125. We compared it with Mona Sans and Hubot Sans; the widths, the height of the small letters and the stems of Archivo are the closest to the iPhone. Its licence, SIL OFL 1.1, ships in the app as `assets/Archivo-LICENSE.txt`. It reserves no font name. The file is named "Archivo Expanded ExtraBold" inside.

The file holds Latin letters, digits and punctuation, 50 KB. For any other letter Android takes its system font by itself, in the same heavy weight. PolySans, the typeface of the website, is not in the apps, because our licence for it does not cover that.

The file comes from `ofl/archivo/Archivo[wdth,wght].ttf` in google/fonts, SHA-256 `0e094a7d3c7c4c25cf1310c4b30014f1dae9332220b1c2c88f4fa996f0b05053`, and two fontTools commands:

```
fonttools varLib.instancer 'Archivo[wdth,wght].ttf' wght=800 wdth=125 -o heavy.ttf
pyftsubset heavy.ttf --unicodes='U+0020-007E,U+00A0-017F,U+0218-021B,U+1E9E,U+2010-2015,U+2018-201E,U+2020-2022,U+2026,U+2032-2033,U+2039-203A,U+20AC,U+2122' --layout-features='kern,liga,mark,mkmk,ccmp,locl,tnum' --no-hinting
```

**One full screen for every wait and every end.** Asking to join, waiting for a webinar, a denied request, a lost connection and a removal share one page: the logo, a heading, one line and the buttons at the bottom. `LobbyStatusPolicy.showsWaitingScreen` decides when it covers the lobby. Joining without a wait never shows it. Once it is up it stays until the call opens or the join fails, so the camera preview does not flash back for a moment when the host says yes.

**Nothing moves on home.** "New meeting" and "Join with a code" are pinned at the bottom, and only the list above them scrolls. Meetings that load later fill that space.

Home on the iPhone centres its column with layout alone. It keeps no measured size in state: on iOS 27 a list whose row margins came from a stored width never finished laying out when the phone turned, and the app froze.

**First frame.** The iPhone needs a storyboard for the launch screen, because the shorter `UILaunchScreen` entry can only centre an image, and the wordmark of home is at the top left. The storyboard puts it in the same place. Android draws its own splash with one icon in the middle; from Android 12 on it is the camera, at the largest size the system allows, so home shows it a little larger and higher. Older versions show the page colour.

## Consequences

- A new screen outside a call gets the look by using `ConclaveButton`, `ConclaveCard`, `ConclaveTopBar` and `ConclaveFullScreenStatus`.
- The launch screen follows the phone's light or dark setting. The system draws it before the app runs, so a person who picked the other setting in the app sees one frame of the wrong colour, as before.
- A heading in a language that Archivo lacks is heavy but not wide on Android.
- The outlined shapes of the wordmark come from the website's logo. They are drawings, not a font file.

## Alternatives considered

- **Bundle the whole variable Archivo:** 660 KB for one weight.
- **A wide font on the iPhone too:** the system font already has the width, scales with the reader's text size and covers every language.
- **Colour the dark app like a call:** the approved dark page is almost black with darker cards, and a call needs its own steps for tiles, bars and panels above video.

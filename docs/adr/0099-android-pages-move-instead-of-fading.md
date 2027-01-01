# 0099. Android pages move instead of fading

- Status: Accepted
- Date: 2027-01-01

## Context

Navigation 3 cross-fades between pages for 700 ms unless told otherwise, and the Android app told it nothing. Two pages of text and controls lay over each other for most of that time. Joining and leaving a call used a shorter cross-fade with the same look.

## Decision

**A page's direction says where it belongs.** Account, settings and legal pages sit beside the page that opened them, so they slide in from the side while the page below follows at a quarter of the distance. The join card, the webinar page and the call are a step towards a meeting, so they rise from the bottom while the page below steps back a little. Going back plays the same motion the other way.

**The call always rises, with the camera on or off.** Starting with the camera on used to grow the preview into the call while the two pages faded over each other. That second way in is gone on Android.

**A call leaves as a plain page.** Its controls are emptied as soon as the call ends, so the page that slides down shows only the call's background.

**One file owns it.** `PageMotion` holds the directions, the 340 ms duration and the curve. `MovingPage` rounds and outlines a page only while it moves.

**Reduced motion gets a short cross-fade** and nothing slides.

## Consequences

- The iPhone app keeps the system's own navigation, which already moves this way.
- A new page has to choose a direction, because `PageMotion.travel` covers every key.

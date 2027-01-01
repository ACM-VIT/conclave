# 0107. A booking address follows its title until published

- Status: Accepted
- Date: 2027-01-02

## Context

"New event type" saves a draft at once, so every link started as `/new-event-type` and kept that address after it got a name. The address should follow the title, but never once the link was published or someone typed an address, because people may already have it.

The saved event type does not say either of those things. It holds only `isActive`, which is false again after a link is taken down, and the slug, which looks the same typed or derived.

## Decision

The address follows the title only when the page can prove it still may. A draft nobody has saved since it was created proves it by itself: `updatedAt` equals `createdAt`. After a later draft save, this browser remembers the event's `updatedAt` in `localStorage`. Every change to an event type moves `updatedAt`, so a publish from the list, another tab or another device makes the remembered value stop matching, and the address stays.

The server still settles clashes by adding a number.

## Consequences

- When in doubt the address stays. A draft that was named in one browser keeps its address when it is renamed in another.
- Any new write that moves `updatedAt` also ends the following, which is the safe side.
- A field on the saved event type would replace this if the follow has to work across browsers.

## Alternatives considered

- **Compare the slug with the title:** a link that was published and taken down again still matches, so renaming it would break links people hold.
- **Follow only until the first save:** a draft saved as "Chat" and renamed before publishing would keep `/chat`.

## Code

- `apps/web/src/app/lib/booking-address.ts`: `addressFollowsTitle`, `recordAddressFollowsTitle`, `addressForTitle`
- `apps/web/src/app/schedule/schedule-client.tsx`: `patchEventType`, `EventEditor`
- `apps/web/test/booking-links-editor.test.tsx`

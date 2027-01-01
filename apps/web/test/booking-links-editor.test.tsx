// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SchedulingEventType } from "@conclave/meeting-core/scheduling";
import ScheduleClient from "../src/app/schedule/schedule-client";


type Update = Partial<SchedulingEventType>;

let container: HTMLDivElement;
let root: Root;
let eventTypes: SchedulingEventType[];
let bookings: Array<ReturnType<typeof booking>>;
let failure: string | null;
let held: Promise<void> | null;
let clock: number;

const draft = (id: string, title: string, slug: string): SchedulingEventType => ({
  id,
  clientId: "conclave",
  profileId: "amara",
  userId: "amara",
  slug,
  title,
  description: "",
  durationMinutes: 30,
  minimumNoticeMinutes: 60,
  bookingWindowDays: 30,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  isActive: false,
  requiresCalendar: false,
  createdAt: clock,
  updatedAt: clock,
});

const booking = (attendeeName: string, status: string, scheduledStartAt: number) => ({
  id: attendeeName,
  clientId: "conclave",
  roomCode: "abc-mnop-xyz",
  title: "Product Review",
  status,
  attendeeName,
  attendeeEmail: `${attendeeName.toLowerCase()}@example.test` as string | null,
  hostEmail: "amara@example.test",
  scheduledStartAt,
  scheduledEndAt: scheduledStartAt + 1_800_000,
  emailNotificationStatus: "sent",
});

const answer = (path: string, init?: RequestInit): [number, unknown] => {
  clock += 1;
  if (path === "/api/scheduling/bookings") return [200, { bookings }];
  if (path === "/api/scheduling/profile") {
    return [
      200,
      {
        profile: { name: "Amara", username: "amara", timeZone: "UTC" },
        availability: { timeZone: "UTC", windows: [], overrides: [] },
        calendar: { provider: "google", status: "not_connected", email: null },
        eventTypes,
      },
    ];
  }
  if (failure) return [500, { error: failure }];
  if (path.endsWith("/cancel?clientId=conclave")) {
    bookings = bookings.map((entry) =>
      path.includes(`/${entry.id}/`) ? { ...entry, status: "cancelled" } : entry,
    );
    return [200, {}];
  }
  if (init?.method === "DELETE") {
    eventTypes = eventTypes.filter((eventType) => !path.endsWith(`/${eventType.id}`));
    return [200, { success: true }];
  }
  const input = JSON.parse(String(init?.body)) as Update;
  if (init?.method === "POST") {
    const created = draft(`event-${clock}`, "New event type", "new-event-type");
    eventTypes = [...eventTypes, created];
    return [201, { eventType: created }];
  }
  const id = path.split("/").at(-1);
  const saved = eventTypes.find((eventType) => eventType.id === id);
  if (!saved) return [404, { error: "Event type not found." }];
  const taken = eventTypes.some((other) => other.id !== id && other.slug === input.slug);
  const next = {
    ...saved,
    ...input,
    slug: taken ? `${input.slug}-2` : (input.slug ?? saved.slug),
    updatedAt: clock,
  };
  eventTypes = eventTypes.map((eventType) => (eventType.id === id ? next : eventType));
  return [200, { eventType: next }];
};

const button = (name: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll("button")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === name,
  );
  if (!found) throw new Error(`No ${name} button`);
  return found;
};
const press = (name: string) => act(async () => button(name).click());
const escape = () =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  });
const hold = () => {
  let release = () => {};
  held = new Promise((resolve) => {
    release = resolve;
  });
  return () =>
    act(async () => {
      held = null;
      release();
    });
};
const field = (label: string): HTMLInputElement => {
  const input = [...container.querySelectorAll("label")]
    .find((el) => el.querySelector("span")?.textContent === label)
    ?.querySelector("input");
  if (!input) throw new Error(`No ${label} field`);
  return input;
};
const type = (label: string, value: string) =>
  act(async () => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const saveAndClose = async () => {
  await press("Save changes");
  await press("Close");
};
const listedLinks = () =>
  [...container.querySelectorAll('a[title="Open booking page"]')].map((el) =>
    el.getAttribute("href"),
  );
const open = async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<ScheduleClient user={{ name: "Amara", email: "" }} />));
};
const close = async () => {
  await act(async () => root.unmount());
  container.remove();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  clock = 1_000;
  failure = null;
  held = null;
  eventTypes = [];
  bookings = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    await held;
    const [status, body] = answer(path, init);
    return new Response(JSON.stringify(body), { status });
  });
  await open();
});

afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});

describe("the address of a booking link", () => {
  it("follows the title until the link is published, then stays", async () => {
    await press("New event type");
    await type("Title", "Réunion d'équipe");
    await saveAndClose();
    expect(listedLinks()).toEqual(["/book/amara/reunion-d-equipe"]);

    await close();
    await open();
    await press("Edit");
    await type("Title", "Product Review");
    await saveAndClose();
    expect(listedLinks()).toEqual(["/book/amara/product-review"]);

    await press("Publish Product Review");
    await press("Publish Product Review");
    await press("Edit");
    await type("Title", "Design Review");
    await saveAndClose();
    expect(container.textContent).toContain("Design Review");
    expect(listedLinks()).toEqual(["/book/amara/product-review"]);
  });

  it("stays as typed once someone has typed it", async () => {
    await press("New event type");
    await press("Advanced");
    await type("Link slug", "chat-");
    await type("Link slug", `${field("Link slug").value}with amara`);
    await type("Title", "Product Review");
    await saveAndClose();
    await press("Edit");
    await type("Title", "Design Review");
    await saveAndClose();
    expect(listedLinks()).toEqual(["/book/amara/chat-with-amara"]);
  });

  it("keeps the address it was given when another event has the same title", async () => {
    eventTypes = [draft("first", "Product Review", "product-review")];
    await close();
    await open();
    await press("New event type");
    await type("Title", "Product Review");
    await press("Save changes");
    await type("Title", "Product Reviews");
    await type("Title", "Product Review");
    expect(container.querySelector("h2 + p")?.textContent).toBe("/book/amara/product-review-2");
  });
});

describe("saving a booking link", () => {
  const save = () => button("Delete event type").previousElementSibling;

  it("says when it saved and when it did not", async () => {
    await press("New event type");
    await type("Title", "Product Review");
    expect(save()?.textContent).toBe("Save changes");

    failure = "Could not save.";
    await press("Save changes");
    expect(save()?.textContent).toBe("Save changes");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not save.");
    expect(field("Title").value).toBe("Product Review");

    await type("Title", "New event type");
    expect(save()?.textContent).toBe("Saved");
    expect(container.querySelector('[role="alert"]')).toBeNull();

    failure = null;
    await type("Title", "Product Review");
    await press("Save changes");
    expect(save()?.textContent).toBe("Saved");
    expect(container.querySelector('[role="alert"]')).toBeNull();

    await type("Title", "Design Review");
    expect(save()?.textContent).toBe("Save changes");
  });
});

describe("deleting a booking link", () => {
  it("asks first once people may have the link", async () => {
    eventTypes = [{ ...draft("live", "Product Review", "product-review"), isActive: true }];
    await close();
    await open();
    await press("Edit");
    await press("Delete event type");
    expect(listedLinks()).toEqual(["/book/amara/product-review"]);
    await press("Keep");
    expect(field("Title").value).toBe("Product Review");

    await press("Delete event type");
    await press("Delete");
    expect(listedLinks()).toEqual([]);
  });

  it("does not ask about a draft nobody ever published", async () => {
    await press("New event type");
    await press("Delete event type");
    expect(listedLinks()).toEqual([]);
  });
});

describe("cancelling a booking", () => {
  const upcoming = () =>
    [...container.querySelectorAll("article")].map((row) => row.querySelector("p")?.textContent);

  it("takes the booking off the list once the host confirms", async () => {
    bookings = [
      booking("Omar", "scheduled", 9_000),
      booking("Mateo", "scheduled", 5_000),
      booking("Ingrid", "ended", 1_000),
      booking("Yuki", "cancelled", 7_000),
    ];
    await close();
    await open();
    expect(upcoming()).toEqual(["Mateo", "Omar"]);

    failure = "Could not reach the server.";
    await press("Cancel");
    await press("Cancel booking");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(failure);
    expect(upcoming()).toEqual(["Mateo", "Omar"]);

    failure = null;
    await press("Cancel booking");
    expect(upcoming()).toEqual(["Omar"]);
    await close();
    await open();
    expect(upcoming()).toEqual(["Omar"]);
  });

  it("promises an email only when the guest gets one", async () => {
    const base = booking("Mateo", "scheduled", 5_000);
    const notices: Array<[Partial<typeof base>, string]> = [
      [{}, "They get an email."],
      [{ emailNotificationStatus: "not_configured" }, "so tell them: mateo@example.test."],
      [{ attendeeEmail: null }, "We have no email address for them, so tell them yourself."],
    ];
    for (const [change, notice] of notices) {
      bookings = [{ ...base, ...change }];
      await close();
      await open();
      await press("Cancel");
      const text = container.querySelector('[role="dialog"]')?.textContent;
      expect(text).toContain(notice);
      expect(text).not.toContain("null");
    }
  });

  it("keeps the question open until the answer is in", async () => {
    bookings = [booking("Mateo", "scheduled", 5_000)];
    await close();
    await open();
    await press("Cancel");
    failure = "Could not reach the server.";
    const release = hold();
    await press("Cancel booking");
    await escape();
    await press("Keep");
    await press("Close");
    await release();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(failure);

    await escape();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(upcoming()).toEqual(["Mateo"]);
  });
});

describe("closing the editor", () => {
  it("asks before it drops changes that are not saved", async () => {
    eventTypes = [draft("first", "Product Review", "product-review")];
    await close();
    await open();
    await press("Edit");
    await type("Title", "Design Review");
    await press("Close");
    await press("Keep editing");
    expect(field("Title").value).toBe("Design Review");

    await press("Close");
    await press("Discard");
    expect(container.querySelector("h2")).toBeNull();
    expect(container.querySelector("h3")?.textContent).toBe("Product Review");
  });

  it("stays open while a save runs, with what was typed meanwhile", async () => {
    eventTypes = [draft("first", "Product Review", "product-review")];
    await close();
    await open();
    await press("Edit");
    await type("Title", "Design Review");
    let release = hold();
    await press("Save changes");
    await escape();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await type("Title", "Design Review (weekly)");
    await release();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(field("Title").value).toBe("Design Review (weekly)");
    expect(container.querySelector("h3")?.textContent).toBe("Design Review");

    failure = "Could not save.";
    release = hold();
    await press("Save changes");
    await escape();
    await release();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not save.");
  });

  it("keeps the address that was just published when the title was typed on meanwhile", async () => {
    await press("New event type");
    await type("Title", "Product Review");
    await press("Accept bookings");
    const release = hold();
    await press("Save changes");
    await type("Title", "Product Review (weekly)");
    await release();
    expect(field("Title").value).toBe("Product Review (weekly)");
    expect(container.querySelector("h2 + p")?.textContent).toBe("/book/amara/product-review");
  });
});

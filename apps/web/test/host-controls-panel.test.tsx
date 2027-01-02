// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetSettingsPanel from "../src/app/components/MeetSettingsPanel";
import type { WebinarConfigSnapshot } from "../src/app/lib/types";

type PanelProps = React.ComponentProps<typeof MeetSettingsPanel>;

const WEBINAR: WebinarConfigSnapshot = {
  enabled: true,
  publicAccess: false,
  locked: false,
  maxAttendees: 500,
  attendeeCount: 3,
  requiresInviteCode: false,
  linkSlug: null,
  feedMode: "active-speaker",
  qaEnabled: true,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const show = (props: Partial<PanelProps> = {}) =>
  act(async () =>
    root.render(
      <MeetSettingsPanel
        isRoomLocked={false}
        isNoGuests={false}
        isChatLocked={false}
        isTtsDisabled={false}
        isDmEnabled
        areImageAttachmentsEnabled
        isReactionsDisabled={false}
        isParticipantUnmuteAllowed
        isParticipantVideoAllowed
        isParticipantScreenShareAllowed
        meetingConfig={{ requiresInviteCode: false }}
        webinarConfig={WEBINAR}
        onClose={() => {}}
        {...props}
      />,
    ),
  );

const nameOf = (button: Element) => button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "";
const button = (name: string | RegExp) =>
  [...container.querySelectorAll("button")].find((candidate) =>
    typeof name === "string" ? nameOf(candidate) === name : name.test(nameOf(candidate)),
  );
const press = (name: string | RegExp) =>
  act(async () => {
    const target = button(name);
    if (!target) throw new Error(`No button named ${name}`);
    target.click();
  });
const field = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const type = (label: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(label), value);
    field(label).dispatchEvent(new Event("input", { bubbles: true }));
  });
const heading = () => container.querySelector("h2")?.textContent;
const alertText = () => container.querySelector('[role="alert"]')?.textContent;
const pressEnterIn = (label: string) =>
  act(async () => {
    field(label).closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const isBlocked = (name: string) => {
  const target = button(name)!;
  return target.disabled || target.getAttribute("aria-disabled") === "true";
};
const held = () => {
  const answers: ((answer: unknown) => void)[] = [];
  const request = vi.fn(() => new Promise<never>((resolve) => answers.push(resolve as (answer: unknown) => void)));
  return { request, answer: (answer: unknown) => act(async () => answers.shift()!(answer)) };
};

describe("the list", () => {
  it("shows what people can do, also where the room keeps the opposite", async () => {
    const onToggleChatLock = vi.fn();
    await show({ isChatLocked: true, onToggleChatLock, onToggleReactionsDisabled: vi.fn() });
    expect(button("Chat")!.getAttribute("aria-checked")).toBe("false");
    expect(button("React")!.getAttribute("aria-checked")).toBe("true");
    await press("Chat");
    expect(onToggleChatLock).toHaveBeenCalledOnce();
  });

  it("opens a page and comes back to the row it was opened from", async () => {
    await show({ meetingConfig: { requiresInviteCode: true } });
    expect(button(/^Back/)).toBeUndefined();
    for (const row of [/^Invite code/, /^Webinar/]) {
      await press(row);
      expect(document.activeElement).toBe(button("Back to host controls"));
      await press("Back to host controls");
      expect(heading()).toBe("Host controls");
      expect(document.activeElement).toBe(button(row));
    }
    expect(button(/^Invite code/)!.textContent).toBe("Invite codeOn");
  });

  it("leaves the webinar page when the room has no webinar settings any more", async () => {
    await show();
    await press(/^Webinar/);
    await show({ webinarConfig: null });
    expect(heading()).toBe("Host controls");
    expect(button(/^Webinar/)).toBeUndefined();
    await show();
    expect(heading()).toBe("Host controls");
  });
});

describe("the invite code", () => {
  it("keeps the typed code when it was not saved", async () => {
    const onUpdateMeetingConfig = vi.fn().mockResolvedValue(null);
    await show({ onUpdateMeetingConfig });
    await press(/^Invite code/);
    await type("Invite code", " tea-time ");
    await press("Turn on");
    expect(onUpdateMeetingConfig).toHaveBeenCalledExactlyOnceWith({ inviteCode: "tea-time" });
    expect(field("Invite code").value).toBe(" tea-time ");
    expect(alertText()).toBe("That didn't save. Try again.");
  });

  it("is turned off only after a second press", async () => {
    const onUpdateMeetingConfig = vi.fn().mockResolvedValue({ requiresInviteCode: false });
    await show({ meetingConfig: { requiresInviteCode: true }, onUpdateMeetingConfig });
    await press(/^Invite code/);
    await press("Turn off");
    expect(onUpdateMeetingConfig).not.toHaveBeenCalled();
    await press("Yes, turn off");
    expect(onUpdateMeetingConfig).toHaveBeenCalledExactlyOnceWith({ inviteCode: null });
  });
});

describe("the webinar page", () => {
  const LINK = "https://conclave.test/w/tea-talk";

  it("sends the opposite of what each switch shows", async () => {
    const onUpdateWebinarConfig = vi.fn().mockResolvedValue(WEBINAR);
    await show({ onUpdateWebinarConfig });
    await press(/^Webinar/);
    for (const name of ["Webinar mode", "Public access", "Stop new attendees", "Attendee Q&A"]) await press(name);
    expect(onUpdateWebinarConfig.mock.calls).toEqual([
      [{ enabled: false }],
      [{ publicAccess: true }],
      [{ locked: true }],
      [{ qaEnabled: false }],
    ]);
  });

  it("saves the attendee cap within the allowed range", async () => {
    const onUpdateWebinarConfig = vi.fn().mockResolvedValue(WEBINAR);
    await show({ onUpdateWebinarConfig });
    await press(/^Webinar/);
    expect(button("Save")).toBeUndefined();
    await type("Max attendees", "9000");
    await press("Save");
    expect(onUpdateWebinarConfig).toHaveBeenCalledExactlyOnceWith({ maxAttendees: 5000 });
  });

  it("warns that the current link stops working before it changes the ending", async () => {
    const onUpdateWebinarConfig = vi.fn().mockResolvedValue(null);
    await show({ webinarConfig: { ...WEBINAR, linkSlug: "tea-talk" }, webinarLink: LINK, onUpdateWebinarConfig });
    await press(/^Webinar/);
    expect(container.textContent).toContain(LINK);
    await type("Link ending", "Tea Party");
    expect(field("Link ending").value).toBe("teaparty");
    expect(container.querySelector('[role="status"]')?.textContent).toBe("The current link will stop working.");
    await press("Save");
    expect(onUpdateWebinarConfig).toHaveBeenCalledExactlyOnceWith({ linkSlug: "teaparty" });
    expect(alertText()).toBe("That didn't save. Try another ending.");
  });

  it("says what a link ending needs when it is too short to save", async () => {
    const help = () => document.getElementById(field("Link ending").getAttribute("aria-describedby") ?? "")?.textContent;
    await show({ webinarConfig: { ...WEBINAR, linkSlug: "tea-talk" }, webinarLink: LINK });
    await press(/^Webinar/);
    await type("Link ending", "te");
    expect(button("Save")!.disabled).toBe(true);
    expect(field("Link ending").getAttribute("aria-invalid")).toBe("true");
    expect(help()).toBe("Use 3 or more letters, numbers or hyphens.");
    await type("Link ending", "tea");
    expect(button("Save")!.disabled).toBe(false);
    expect(help()).toBe("The current link will stop working.");
  });

  it("offers only a link that still opens this webinar", async () => {
    await show({ webinarConfig: { ...WEBINAR, linkSlug: "set-by-another-host" }, webinarLink: LINK });
    await press(/^Webinar/);
    expect(container.textContent).toContain("https://conclave.test/w/set-by-another-host");
    await show({ webinarConfig: { ...WEBINAR, linkSlug: null }, webinarLink: LINK });
    expect(container.textContent).not.toContain("https://conclave.test/w/");
    expect(button("Copy link")).toBeUndefined();
    expect(button("Get link")).toBeDefined();
  });

  it("reads the new link ending after it gets a link", async () => {
    const onGetWebinarConfig = vi.fn().mockResolvedValue({ ...WEBINAR, linkSlug: "tea-talk" });
    const onSetWebinarLink = vi.fn();
    const onGenerateWebinarLink = vi.fn().mockResolvedValue({ slug: "tea-talk", link: LINK, publicAccess: false, linkVersion: 1 });
    await show({ onGetWebinarConfig, onSetWebinarLink, onGenerateWebinarLink });
    await press(/^Webinar/);
    onGetWebinarConfig.mockClear();
    await press("Get link");
    expect(onSetWebinarLink).toHaveBeenCalledExactlyOnceWith(LINK);
    expect(onGetWebinarConfig).toHaveBeenCalledOnce();
  });

  it("replaces the link only after a second press", async () => {
    const onRotateWebinarLink = vi.fn().mockResolvedValue({ slug: "new", link: "https://conclave.test/w/new", publicAccess: false, linkVersion: 2 });
    const onSetWebinarLink = vi.fn();
    await show({ webinarConfig: { ...WEBINAR, linkSlug: "tea-talk" }, webinarLink: LINK, onRotateWebinarLink, onSetWebinarLink });
    await press(/^Webinar/);
    await press("Replace link");
    expect(onRotateWebinarLink).not.toHaveBeenCalled();
    await press("Yes, replace");
    expect(onSetWebinarLink).toHaveBeenCalledExactlyOnceWith("https://conclave.test/w/new");
  });

  it.each([
    { change: "a new ending", start: async () => { await type("Link ending", "tea-party"); await press("Save"); } },
    { change: "a replacement", start: async () => { await press("Replace link"); await press("Yes, replace"); } },
  ])("does not copy or replace the old link while it saves $change", async ({ start }) => {
    const finish: (() => void)[] = [];
    const save = () => new Promise<null>((resolve) => finish.push(() => resolve(null)));
    await show({
      webinarConfig: { ...WEBINAR, linkSlug: "tea-talk" },
      webinarLink: LINK,
      onUpdateWebinarConfig: save,
      onRotateWebinarLink: save,
    });
    await press(/^Webinar/);
    await start();
    expect(button("Copy link")!.disabled).toBe(true);
    await press("Replace link");
    expect(button("Yes, replace")).toBeUndefined();
    expect(container.textContent).not.toContain(LINK);
    await act(async () => finish.forEach((done) => done()));
    expect(button("Copy link")!.disabled).toBe(false);
    await press("Replace link");
    expect(button("Yes, replace")).toBeDefined();
  });
});

describe("an armed second press", () => {
  const LINK = "https://conclave.test/w/tea-talk";
  const LINKED = { ...WEBINAR, linkSlug: "tea-talk" };

  it("is dropped when another host turns the invite code off and on again", async () => {
    await show({ meetingConfig: { requiresInviteCode: true } });
    await press(/^Invite code/);
    await press("Turn off");
    await show({ meetingConfig: { requiresInviteCode: false } });
    await show({ meetingConfig: { requiresInviteCode: true } });
    expect(button("Yes, turn off")).toBeUndefined();
    expect(button("Turn off")).toBeDefined();
  });

  it("is dropped when the host changes the code instead", async () => {
    await show({ meetingConfig: { requiresInviteCode: true }, onUpdateMeetingConfig: vi.fn().mockResolvedValue({ requiresInviteCode: true }) });
    await press(/^Invite code/);
    await press("Turn off");
    await type("Invite code", "tea-time");
    await press("Change code");
    expect(button("Yes, turn off")).toBeUndefined();
  });

  it("is dropped when another host changes the invite code", async () => {
    await show({ meetingConfig: { requiresInviteCode: true, inviteCodeVersion: "first" } });
    await press(/^Invite code/);
    await press("Turn off");
    expect(button("Yes, turn off")).toBeDefined();
    await show({ meetingConfig: { requiresInviteCode: true, inviteCodeVersion: "second" } });
    expect(button("Yes, turn off")).toBeUndefined();
    expect(button("Turn off")).toBeDefined();
  });

  it("is dropped when another host changes the attendee code", async () => {
    const coded = { ...WEBINAR, requiresInviteCode: true, inviteCodeVersion: "first" };
    await show({ webinarConfig: coded });
    await press(/^Webinar/);
    await press("Turn off");
    await show({ webinarConfig: { ...coded, attendeeCount: 4 } });
    expect(button("Yes, turn off")).toBeDefined();
    await show({ webinarConfig: { ...coded, inviteCodeVersion: "second" } });
    expect(button("Yes, turn off")).toBeUndefined();
  });

  it("is dropped when another host replaces the link first", async () => {
    await show({ webinarConfig: LINKED, webinarLink: LINK });
    await press(/^Webinar/);
    await press("Replace link");
    await show({ webinarConfig: { ...LINKED, linkSlug: "set-by-another-host" }, webinarLink: LINK });
    expect(button("Yes, replace")).toBeUndefined();
    expect(container.textContent).toContain("https://conclave.test/w/set-by-another-host");
  });
});

describe("a form with nothing to save", () => {
  it.each([
    { label: "Invite code", page: /^Invite code/, text: "  " },
    { label: "Attendee code", page: /^Webinar/, text: "" },
    { label: "Max attendees", page: /^Webinar/, text: "0500" },
    { label: "Link ending", page: /^Webinar/, text: "tea-talk" },
  ])("sends nothing for $label", async ({ label, page, text }) => {
    const send = vi.fn().mockResolvedValue(WEBINAR);
    await show({
      meetingConfig: { requiresInviteCode: true },
      webinarConfig: { ...WEBINAR, requiresInviteCode: true, linkSlug: "tea-talk" },
      webinarLink: "https://conclave.test/w/tea-talk",
      onUpdateMeetingConfig: send,
      onUpdateWebinarConfig: send,
    });
    await press(page);
    await type(label, text);
    await pressEnterIn(label);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows the attendee cap again when the same number was typed another way", async () => {
    await show();
    await press(/^Webinar/);
    await type("Max attendees", "0500");
    await press("Save");
    expect(field("Max attendees").value).toBe("500");
    expect(button("Save")).toBeUndefined();
  });
});

it("reaches Save with Tab after Max attendees", async () => {
  await show();
  await press(/^Webinar/);
  await type("Max attendees", "50");
  const stops = [...container.querySelectorAll("button, input")];
  expect(stops.indexOf(button("Save")!)).toBe(stops.indexOf(field("Max attendees")) + 1);
});

describe("a slow save", () => {
  const LINK = "https://conclave.test/w/tea-talk";
  const LINKED = { ...WEBINAR, linkSlug: "tea-talk" };
  const NEW_LINK = { slug: "new", link: "https://conclave.test/w/new", publicAccess: false, linkVersion: 2 };

  it.each(["Webinar mode", "Public access", "Stop new attendees", "Attendee Q&A"])(
    "blocks %s and nothing else until it has an answer",
    async (name) => {
      const { request, answer } = held();
      await show({ onUpdateWebinarConfig: request });
      await press(/^Webinar/);
      await press(name);
      await press(name);
      expect(request).toHaveBeenCalledOnce();
      expect(["Webinar mode", "Public access", "Stop new attendees", "Attendee Q&A"].filter(isBlocked)).toEqual([name]);
      await press("Back to host controls");
      await press(/^Webinar/);
      await press(name);
      expect(request).toHaveBeenCalledOnce();
      await answer(WEBINAR);
      expect(isBlocked(name)).toBe(false);
    },
  );

  it("blocks Save for the attendee cap until it has an answer", async () => {
    const { request, answer } = held();
    await show({ onUpdateWebinarConfig: request });
    await press(/^Webinar/);
    await type("Max attendees", "50");
    await press("Save");
    await press("Save");
    expect(request).toHaveBeenCalledExactlyOnceWith({ maxAttendees: 50 });
    expect(isBlocked("Save")).toBe(true);
    await answer({ ...WEBINAR, maxAttendees: 50 });
    expect(button("Save")).toBeUndefined();
  });

  it("keeps the error of one setting when another one is saved", async () => {
    const onUpdateWebinarConfig = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(WEBINAR);
    await show({ onUpdateWebinarConfig });
    await press(/^Webinar/);
    await press("Public access");
    await press("Attendee Q&A");
    expect(alertText()).toBe("That didn't save. Try again.");
    await press("Public access");
    expect(alertText()).toBeUndefined();
  });

  it("shows no error for a setting that is not on the page any more", async () => {
    const onUpdateWebinarConfig = vi.fn().mockResolvedValue(null);
    await show({ onUpdateWebinarConfig });
    await press(/^Webinar/);
    await press("Public access");
    expect(alertText()).toBe("That didn't save. Try again.");
    await show({ webinarConfig: { ...WEBINAR, enabled: false }, onUpdateWebinarConfig });
    expect(alertText()).toBeUndefined();
    await press("Webinar mode");
    expect(alertText()).toBe("That didn't save. Try again.");
  });

  it("drops the attendee cap's error once another number is typed", async () => {
    await show({ onUpdateWebinarConfig: vi.fn().mockResolvedValue(null) });
    await press(/^Webinar/);
    await type("Max attendees", "50");
    await press("Save");
    expect(alertText()).toBe("That didn't save. Try again.");
    await type("Max attendees", "60");
    expect(alertText()).toBeUndefined();
  });

  it.each([
    { label: "Invite code", page: /^Invite code/, submit: "Turn on", sent: "tea-time", next: "coffee-time", empty: "" },
    { label: "Attendee code", page: /^Webinar/, submit: "Turn on", sent: "tea-time", next: "coffee-time", empty: "" },
    { label: "Max attendees", page: /^Webinar/, submit: "Save", sent: "50", next: "70", empty: "500" },
    { label: "Link ending", page: /^Webinar/, submit: "Save", sent: "tea-party", next: "coffee-party", empty: "tea-talk" },
  ])("keeps what is typed into $label after it was sent", async ({ label, page, submit, sent, next, empty }) => {
    const { request, answer } = held();
    const send = async () => {
      await type(label, sent);
      const form = field(label).closest("form")!;
      await act(async () => [...form.querySelectorAll("button")].find((each) => nameOf(each) === submit)!.click());
    };
    await show({ webinarConfig: LINKED, webinarLink: LINK, onUpdateMeetingConfig: request, onUpdateWebinarConfig: request });
    await press(page);
    await send();
    await type(label, next);
    await answer(LINKED);
    expect(field(label).value).toBe(next);
    await send();
    await answer(LINKED);
    expect(field(label).value).toBe(empty);
  });

  it.each([
    { change: "a first link", config: WEBINAR, start: () => press("Get link") },
    { change: "a replacement", config: LINKED, start: async () => { await press("Replace link"); await press("Yes, replace"); } },
  ])("does nothing with $change that arrives after the panel is gone", async ({ config, start }) => {
    const { request, answer } = held();
    const onSetWebinarLink = vi.fn();
    const onGetWebinarConfig = vi.fn().mockResolvedValue(LINKED);
    await show({ webinarConfig: config, webinarLink: LINK, onGenerateWebinarLink: request, onRotateWebinarLink: request, onSetWebinarLink, onGetWebinarConfig });
    await press(/^Webinar/);
    await start();
    onGetWebinarConfig.mockClear();
    await act(async () => root.render(null));
    await answer(NEW_LINK);
    expect(onSetWebinarLink).not.toHaveBeenCalled();
    expect(onGetWebinarConfig).not.toHaveBeenCalled();
  });

  it("has replaced the link once the server says so", async () => {
    const onSetWebinarLink = vi.fn();
    const onGetWebinarConfig = vi.fn().mockResolvedValue(null);
    await show({ webinarConfig: LINKED, webinarLink: LINK, onRotateWebinarLink: vi.fn().mockResolvedValue(NEW_LINK), onSetWebinarLink, onGetWebinarConfig });
    await press(/^Webinar/);
    onGetWebinarConfig.mockClear();
    await press("Replace link");
    await press("Yes, replace");
    expect(onSetWebinarLink).toHaveBeenCalledExactlyOnceWith(NEW_LINK.link);
    expect(onGetWebinarConfig).not.toHaveBeenCalled();
    expect(alertText()).toBeUndefined();
  });

  it("asks for another ending only when the ending was refused", async () => {
    const refused = vi.fn().mockResolvedValue(null);
    await show({ webinarConfig: LINKED, webinarLink: LINK, onRotateWebinarLink: refused, onUpdateWebinarConfig: refused });
    await press(/^Webinar/);
    await type("Link ending", "tea-party");
    await press("Replace link");
    await press("Yes, replace");
    expect(alertText()).toBe("That didn't save. Try again.");
    await press("Save");
    expect(alertText()).toBe("That didn't save. Try another ending.");
  });
});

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
        meetingRequiresInviteCode={false}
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
    await show({ meetingRequiresInviteCode: true });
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
    await show({ meetingRequiresInviteCode: true, onUpdateMeetingConfig });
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

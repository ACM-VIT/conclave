// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ReportAck, ReportRequest } from "@conclave/meeting-core/report";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import PersonSafetyProvider, { usePersonSafety } from "../src/app/components/PersonSafety";
import { useHiddenSenders } from "../src/app/hooks/useHiddenSenders";
import type { ReportSubject } from "../src/app/lib/report";

const sam = { userId: "guest-sam#tab-1", name: "Sam" };

let root: Root;
let host: HTMLDivElement;
let safety: ReturnType<typeof usePersonSafety>;
let hiddenFrom: (userId: string) => boolean;
const submit = vi.fn<(request: ReportRequest) => Promise<ReportAck>>();

function Peek() {
  safety = usePersonSafety();
  return null;
}
function Harness({ roomId }: { roomId: string }) {
  const senders = useHiddenSenders(roomId);
  hiddenFrom = senders.isSenderHidden;
  return (
    <PersonSafetyProvider senders={senders} submitReport={submit}>
      <Peek />
    </PersonSafetyProvider>
  );
}

const dialog = () => host.querySelector<HTMLElement>("[role=dialog]");
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
const click = (element: HTMLElement | undefined | null) =>
  act(async () => {
    element?.click();
  });
const open = (subject: ReportSubject) => act(async () => safety?.report(subject));
const choose = (reason: string) =>
  click(host.querySelector<HTMLInputElement>(`input[value=${reason}]`));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  submit.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Harness roomId="room-1" />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the report dialog", () => {
  it("names a person by seat and says who is told", async () => {
    submit.mockResolvedValue({ ok: true });
    await open(sam);
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Report Sam");
    expect(dialog()?.textContent).toContain(
      "We send this to the Conclave team with the meeting code and both people's names and account details. Sam is not told.",
    );
    expect(dialog()?.textContent).not.toContain("The message is included.");
    expect(button("Send Report")?.disabled).toBe(true);

    await choose("harassment");
    await click(button("Send Report"));
    expect(submit).toHaveBeenCalledWith({
      target: { kind: "participant", userId: sam.userId },
      reason: "harassment",
    });
    expect(dialog()?.textContent).toContain("Report sent.");
  });

  it("names a message by its ID and never sends its text", async () => {
    submit.mockResolvedValue({ ok: true });
    await open({ ...sam, messageId: "m-1" });
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Report message");
    expect(dialog()?.textContent).toContain("The message is included.");
    await choose("spam");
    await click(button("Send Report"));
    expect(submit).toHaveBeenCalledWith({
      target: { kind: "message", messageId: "m-1" },
      reason: "spam",
    });
  });

  it("offers the email address when the report was not sent, and lets the person try again", async () => {
    submit
      .mockResolvedValueOnce({ error: "The report was not sent" })
      .mockResolvedValueOnce({ ok: true });
    await open(sam);
    await choose("other");
    await click(button("Send Report"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toBe(
      "Couldn't send the report. Email conclave@acmvit.in instead.",
    );
    expect(dialog()?.querySelector("a")?.getAttribute("href")).toBe("mailto:conclave@acmvit.in");
    expect(dialog()?.textContent).not.toContain("Report sent.");

    await click(button("Send Report"));
    expect(dialog()?.textContent).toContain("Report sent.");
  });

  it.each([
    [0, "a minute"],
    [59_200, "a minute"],
    [61_000, "2 minutes"],
    [180_000, "3 minutes"],
  ])("says when to try again when the server had too many reports (%i ms)", async (retryAfterMs, wait) => {
    submit
      .mockResolvedValueOnce({ error: "Too many reports", retryAfterMs })
      .mockResolvedValueOnce({ ok: true });
    await open(sam);
    await choose("other");
    await click(button("Send Report"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toBe(
      `Too many reports right now. Try again in ${wait}, or email conclave@acmvit.in.`,
    );
    expect(dialog()?.textContent).not.toContain("Report sent.");

    await click(button("Send Report"));
    expect(dialog()?.textContent).toContain("Report sent.");
  });

  it("offers to hide the person's messages once, and forgets the choice in another room", async () => {
    submit.mockResolvedValue({ ok: true });
    await open(sam);
    await choose("hate");
    await click(button("Send Report"));
    await click(button("Hide Messages from Sam"));
    expect(dialog()).toBeNull();
    expect(hiddenFrom(sam.userId)).toBe(true);
    expect(hiddenFrom("guest-sam#tab-after-a-reload")).toBe(true);
    expect(hiddenFrom("guest-mo#tab-1")).toBe(false);

    await open(sam);
    await choose("hate");
    await click(button("Send Report"));
    expect(button("Hide Messages from Sam")).toBeUndefined();

    await act(async () => root.render(<Harness roomId="room-2" />));
    expect(hiddenFrom(sam.userId)).toBe(false);
  });

  it("keeps the Tab key inside, whichever reason is chosen", async () => {
    await open(sam);
    const radio = (reason: string) => host.querySelector<HTMLInputElement>(`input[value=${reason}]`);
    const tabFrom = async (element: HTMLElement | null | undefined, shiftKey: boolean) => {
      element?.focus();
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true });
      await act(async () => window.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const close = host.querySelector<HTMLElement>("button[aria-label=Close]");
    expect(await tabFrom(close, true)).toBe(true);
    expect(document.activeElement).toBe(button("Cancel"));

    await choose("hate");
    expect(await tabFrom(close, true)).toBe(true);
    expect(document.activeElement).toBe(button("Send Report"));
    expect(await tabFrom(button("Send Report"), false)).toBe(true);
    expect(document.activeElement).toBe(close);
    expect(await tabFrom(radio("hate"), true)).toBe(false);
    expect(await tabFrom(radio("hate"), false)).toBe(false);
  });

  it("closes on Escape before anything behind it can react", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    await open(sam);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    window.removeEventListener("keydown", behind);
    expect(dialog()).toBeNull();
    expect(behind).not.toHaveBeenCalled();
  });

  it("leaves the keys to an AI question that opens on top, and gets them back after it", async () => {
    const answer = vi.fn();
    const show = (isAsking: boolean) =>
      act(async () =>
        root.render(
          <>
            <Harness roomId="room-1" />
            <AiConsentDialog
              request={isAsking ? { use: "assistant", companies: ["openai"] } : null}
              answer={answer}
            />
          </>,
        ),
      );
    const pressKey = (key: string) =>
      act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
      });
    const titles = () => [...host.querySelectorAll("h2")].map((title) => title.textContent);
    await show(false);
    await open(sam);
    await show(true);
    expect(titles()).toEqual(["Report Sam", "Ask Conclave AI?"]);

    button("Continue")?.focus();
    const consent = host.querySelectorAll("[role=dialog]")[1]!;
    await pressKey("Tab");
    expect(document.activeElement).toBe(consent.querySelector("button[aria-label=Close]"));
    const onward = consent.querySelectorAll("button")[1]!;
    onward.focus();
    await pressKey("Tab");
    expect(document.activeElement).toBe(onward);

    await pressKey("Escape");
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    expect(titles()).toContain("Report Sam");
    await show(false);
    await pressKey("Escape");
    expect(titles()).toEqual([]);
  });

  it("keeps the focus in an AI question while the report under it is sent, then puts it in the report", async () => {
    let sent!: (answer: ReportAck) => void;
    submit.mockReturnValue(new Promise((resolve) => void (sent = resolve)));
    const show = (isAsking: boolean) =>
      act(async () =>
        root.render(
          <>
            <Harness roomId="room-1" />
            <AiConsentDialog
              request={isAsking ? { use: "assistant", companies: ["openai"] } : null}
              answer={() => {}}
            />
          </>,
        ),
      );
    await show(false);
    await open(sam);
    await choose("hate");
    button("Send Report")?.focus();
    await click(button("Send Report"));
    await show(true);
    button("Continue")?.focus();

    await act(async () => sent({ ok: true }));
    expect(dialog()?.textContent).toContain("Report sent.");
    expect(document.activeElement).toBe(button("Continue"));

    await show(false);
    expect(document.activeElement).toBe(button("Done"));
  });

  it("puts the focus back where it was when the sheet under an AI question closes first", async () => {
    const chat = document.createElement("textarea");
    document.body.append(chat);
    chat.focus();
    const show = (isAsking: boolean) =>
      act(async () =>
        root.render(
          <>
            <Harness roomId="room-1" />
            <AiConsentDialog
              request={isAsking ? { use: "assistant", companies: ["openai"] } : null}
              answer={() => {}}
            />
          </>,
        ),
      );
    await show(false);
    await open(sam);
    button("Cancel")?.focus();
    await show(true);
    button("Continue")?.focus();
    await click(host.querySelector<HTMLElement>("button[aria-label=Close]"));
    expect(document.activeElement).toBe(button("Continue"));

    await show(false);
    expect(document.activeElement).toBe(chat);
    chat.remove();
  });
});

// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceAssistantNotice } from "../src/app/hooks/useVoiceAssistantNotice";

const FIRST = "agent-session-1a2b";
const SECOND = "agent-session-3c4d";
const seatOf = (session: string) => `guest-${session}#${session}`;
const people = (...userIds: string[]) => new Map(userIds.map((userId) => [userId, {}]));

let root: Root;
let notice!: ReturnType<typeof useVoiceAssistantNotice>;

function Call({ participants, own }: { participants: Map<string, unknown>; own: string | null }) {
  notice = useVoiceAssistantNotice(participants, own);
  return null;
}
const inCallWith = (participants: Map<string, unknown>, own: string | null = null) =>
  act(async () => root.render(<Call participants={participants} own={own} />));
const reload = async () => {
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.sessionStorage.clear();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("telling people about a voice assistant", () => {
  it("tells people once about each assistant, also when they come late or reload", async () => {
    await inCallWith(people("guest-sam#tab-1"));
    expect(notice.isShown).toBe(false);
    await inCallWith(people("guest-sam#tab-1", seatOf(FIRST)));
    expect(notice.isShown).toBe(true);

    await reload();
    await inCallWith(people("guest-sam#tab-1", seatOf(FIRST)));
    expect(notice.isShown).toBe(true);
    await act(async () => notice.accept());
    expect(notice.isShown).toBe(false);

    await reload();
    await inCallWith(people("guest-sam#tab-1", seatOf(FIRST)));
    expect(notice.isShown).toBe(false);

    await inCallWith(people("guest-sam#tab-1", seatOf(SECOND)));
    expect(notice.isShown).toBe(true);
    await inCallWith(people("guest-sam#tab-1"));
    expect(notice.isShown).toBe(false);
  });

  it("knows an assistant started from a signed-in phone", async () => {
    await inCallWith(people(`person_${"ab".repeat(16)}#${FIRST}`));
    expect(notice.isShown).toBe(true);
  });

  it("does not tell the starter about their previous assistant while that seat is still leaving", async () => {
    await inCallWith(people(seatOf(FIRST)), FIRST);
    await inCallWith(people(seatOf(FIRST), seatOf(SECOND)), SECOND);
    expect(notice.isShown).toBe(false);
    await inCallWith(people(seatOf(SECOND), seatOf("agent-session-other")), SECOND);
    expect(notice.isShown).toBe(true);
  });

  it("does not tell the person who started it, also after a reload, but tells them about another one", async () => {
    await inCallWith(people(), FIRST);
    await inCallWith(people(seatOf(FIRST)), FIRST);
    expect(notice.isShown).toBe(false);

    await reload();
    await inCallWith(people(seatOf(FIRST)));
    expect(notice.isShown).toBe(false);
    await inCallWith(people(seatOf(FIRST), seatOf(SECOND)));
    expect(notice.isShown).toBe(true);
  });
});

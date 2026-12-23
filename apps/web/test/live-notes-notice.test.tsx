// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotebookText } from "lucide-react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import InCallNoticeCard from "../src/app/components/InCallNoticeCard";
import { useLiveNotesNotice } from "../src/app/hooks/useLiveNotesNotice";
import {
  InCallNoticeLaneContext,
  type InCallNoticeLane,
} from "../src/app/lib/in-call-notice-lane";
import { liveNotesNoticeText } from "../src/app/lib/ai-consent";

let container: HTMLDivElement;
let root: Root;

const newPage = async () => {
  await act(async () => root.unmount());
  root = createRoot(container);
};
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
const press = (label: string) => act(async () => button(label)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the notice that live notes are on", () => {
  let notice!: ReturnType<typeof useLiveNotesNotice>;
  const session = (patch: Partial<TranscriptSessionState> = {}) =>
    ({
      status: "live",
      startedAt: 1_000,
      controller: { userId: "asha" },
      ...patch,
    }) as TranscriptSessionState;
  const idle = session({ status: "idle", startedAt: null, controller: null });

  function Person(props: Parameters<typeof useLiveNotesNotice>[0]) {
    notice = useLiveNotesNotice(props);
    return null;
  }
  const meet = (current: TranscriptSessionState, patch: { hasLeft?: boolean; me?: string; roomId?: string } = {}) =>
    act(async () =>
      root.render(
        <Person
          roomId={patch.roomId ?? "kite"}
          hasLeft={patch.hasLeft ?? false}
          session={current}
          currentUserId={patch.me ?? "sam"}
        />,
      ),
    );

  it("names each company that gets the speech or the text", () => {
    expect(liveNotesNoticeText(["sarvam", "openai", "anthropic"])).toBe(
      "Live notes are on. What you say is sent to Sarvam, OpenAI and Anthropic to write captions and notes.",
    );
  });

  it("shows when notes start and to a person who joins while they are on, until OK", async () => {
    await meet(idle);
    expect(notice.isShown).toBe(false);
    await meet(session());
    expect(notice.isShown).toBe(true);
    await act(async () => notice.accept());
    expect(notice.isShown).toBe(false);

    await newPage();
    await meet(session(), { me: "ravi", roomId: "other" });
    expect(notice.isShown).toBe(true);
  });

  it("does not come back in the same meeting after a pause, a restart or a reload", async () => {
    await meet(session());
    await act(async () => notice.accept());
    await meet(session({ status: "paused" }));
    await meet(session());
    expect(notice.isShown).toBe(false);
    await meet(idle);
    await meet(session({ startedAt: 2_000 }));
    expect(notice.isShown).toBe(false);

    await newPage();
    await meet(session({ startedAt: 2_000 }));
    expect(notice.isShown).toBe(false);
  });

  it("comes back in the next meeting with the same code", async () => {
    await meet(session());
    await act(async () => notice.accept());
    await meet(idle, { hasLeft: true });
    await meet(session({ startedAt: 90_000 }));
    expect(notice.isShown).toBe(true);
  });

  it("hides while the notes are stopped and shows again when nobody pressed OK", async () => {
    await meet(session());
    await meet(idle);
    expect(notice.isShown).toBe(false);
    await meet(session({ startedAt: 2_000 }));
    expect(notice.isShown).toBe(true);
  });

  it("is not for the person who started the notes, also after someone else takes over", async () => {
    await meet(session(), { me: "asha" });
    expect(notice.isShown).toBe(false);
    await meet(session({ controller: { userId: "ravi" } as TranscriptSessionState["controller"] }), { me: "asha" });
    expect(notice.isShown).toBe(false);
  });
});

describe("a notice with choices", () => {
  const choose = vi.fn();
  const card = (
    <InCallNoticeCard
      icon={NotebookText}
      title={liveNotesNoticeText(["sarvam", "anthropic"])}
      choices={[
        { label: "OK", onSelect: () => choose("OK") },
        { label: "Leave", onSelect: () => choose("Leave") },
      ]}
    />
  );
  const lane = (patch: Partial<InCallNoticeLane>): InCallNoticeLane => ({
    compact: false,
    expanded: false,
    announce: () => () => {},
    probe: null,
    probeExpanded: false,
    showInFull: vi.fn(),
    ...patch,
  });

  it("shows the whole sentence with both choices", async () => {
    await act(async () => root.render(card));
    expect(container.querySelector(".line-clamp-2, .truncate")).toBeNull();
    await press("OK");
    await press("Leave");
    expect(choose.mock.calls).toEqual([["OK"], ["Leave"]]);
  });

  it("offers the full notice where there is only room for one line", async () => {
    const small = lane({ compact: true });
    await act(async () =>
      root.render(
        <InCallNoticeLaneContext.Provider value={small}>{card}</InCallNoticeLaneContext.Provider>,
      ),
    );
    expect(button("OK")).toBeUndefined();
    await press("Show");
    expect(small.showInFull).toHaveBeenCalledTimes(1);
  });
});

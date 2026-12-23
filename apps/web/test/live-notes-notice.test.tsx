// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotebookText } from "lucide-react";
import { emptyRoomAiState, type RoomAiState } from "@conclave/ai/room";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import InCallNoticeCard from "../src/app/components/InCallNoticeCard";
import { useAiConsent } from "../src/app/hooks/useAiConsent";
import { useLiveNotesNotice } from "../src/app/hooks/useLiveNotesNotice";
import { useRoomAi, type RoomAiController } from "../src/app/hooks/useRoomAi";
import {
  InCallNoticeLaneContext,
  type InCallNoticeLane,
} from "../src/app/lib/in-call-notice-lane";
import {
  chosenNotesCompanies,
  companiesInUse,
  liveNotesNoticeText,
  saveAiConsent,
  type ConsentCompany,
} from "../src/app/lib/ai-consent";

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
  window.localStorage.clear();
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
  const NOBODY: ConsentCompany[] = [];
  const meet = (
    current: TranscriptSessionState,
    patch: {
      hasLeft?: boolean;
      me?: string;
      roomId?: string;
      companies?: ConsentCompany[] | null;
      agreed?: ConsentCompany[];
      chosen?: ConsentCompany[];
    } = {},
  ) =>
    act(async () =>
      root.render(
        <Person
          roomId={patch.roomId ?? "kite"}
          hasLeft={patch.hasLeft ?? false}
          session={current}
          currentUserId={patch.me ?? "sam"}
          companies={
            patch.companies === undefined
              ? current.status === "live" ? ["sarvam", "openai"] : NOBODY
              : patch.companies
          }
          agreedCompanies={patch.agreed ?? []}
          chosenCompanies={patch.chosen ?? []}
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
    await meet(session(), { me: "asha", agreed: ["sarvam", "openai"] });
    expect(notice.isShown).toBe(false);
    await meet(session({ controller: { userId: "ravi" } as TranscriptSessionState["controller"] }), { me: "asha" });
    expect(notice.isShown).toBe(false);
  });

  it("tells the person who started the notes about a company they did not agree to", async () => {
    const starter = { me: "asha", agreed: ["sarvam", "openai"] satisfies ConsentCompany[] };
    await meet(session(), starter);
    await meet(session(), { ...starter, companies: ["sarvam", "anthropic"] });
    expect(notice.isShown).toBe(true);
    await act(async () => notice.accept());
    expect(notice.isShown).toBe(false);
  });

  it("tells the person who started the notes about a company they agreed to only in an earlier meeting", async () => {
    saveAiConsent("liveNotes", ["sarvam", "openai", "anthropic"]);
    let consent!: ReturnType<typeof useAiConsent>;
    function Starter({ notes, companies }: { notes: TranscriptSessionState; companies: ConsentCompany[] }) {
      consent = useAiConsent(true, async () => emptyRoomAiState());
      notice = useLiveNotesNotice({
        roomId: "kite",
        hasLeft: false,
        session: notes,
        currentUserId: "asha",
        companies,
        agreedCompanies: consent.agreed.liveNotes,
        chosenCompanies: [],
      });
      return null;
    }
    await act(async () => root.render(<Starter notes={idle} companies={NOBODY} />));
    await act(async () => consent.confirmAiUse("liveNotes", () => ["sarvam", "openai"]));
    await act(async () => root.render(<Starter notes={session()} companies={["sarvam", "openai"]} />));
    expect(notice.isShown).toBe(false);
    await act(async () =>
      root.render(<Starter notes={session()} companies={["sarvam", "openai", "anthropic"]} />),
    );
    expect(notice.isShown).toBe(true);
  });

  it("still says that notes are on to a person who picked every company before they started", async () => {
    await meet(idle, { chosen: ["sarvam", "openai"] });
    await meet(session(), { chosen: ["sarvam", "openai"] });
    expect(notice.isShown).toBe(true);
  });

  it("comes back for a company that was added, and not for one that was removed", async () => {
    await meet(session());
    await act(async () => notice.accept());
    await meet(session(), { companies: ["sarvam"] });
    expect(notice.isShown).toBe(false);
    await meet(session(), { companies: ["sarvam", "openai"] });
    expect(notice.isShown).toBe(false);
    await meet(session(), { companies: ["sarvam", "anthropic"] });
    expect(notice.isShown).toBe(true);
    await act(async () => notice.accept());

    await newPage();
    await meet(session(), { companies: ["anthropic", "openai"] });
    expect(notice.isShown).toBe(false);
  });

  it("waits until the server has said which companies are in use", async () => {
    await meet(idle, { companies: null });
    expect(notice.isShown).toBe(false);
    await meet(session());
    expect(notice.isShown).toBe(true);
  });

  it("stays while the browser cannot reach the server, and names the same companies", async () => {
    await meet(session());
    await meet(idle, { companies: null });
    expect(notice.isShown).toBe(true);
    expect(notice.companies).toEqual(["sarvam", "openai"]);
    await act(async () => notice.accept());
    expect(notice.isShown).toBe(false);

    await meet(session());
    expect(notice.isShown).toBe(false);
    await newPage();
    await meet(session());
    expect(notice.isShown).toBe(false);
  });

  it("hides when the server says after a reconnect that the notes have stopped", async () => {
    await meet(session());
    await meet(idle, { companies: null });
    await meet(idle, { companies: [] });
    expect(notice.isShown).toBe(false);
    await meet(idle, { companies: null });
    expect(notice.isShown).toBe(false);
  });
});

describe("a person who changes the company in the room's AI settings", () => {
  const OPENAI = "gpt-6.1-sol";
  const ANTHROPIC = "claude-haiku-5-5";
  const notes = {
    status: "live",
    hearingModel: "saaras:v3",
    transcriptModel: "saaras:v3",
    qaModel: OPENAI,
    startedAt: 1_000,
    controller: { userId: "cleo" },
  } as TranscriptSessionState;
  const minutesBy = (model: string): RoomAiState => ({
    ...emptyRoomAiState(),
    features: { minutes: { model } },
  });

  let saveMinutes!: RoomAiController["configureFeature"];
  let roomHears!: (state: RoomAiState) => void;
  let answerSaved!: (state: RoomAiState) => void;
  let notice!: ReturnType<typeof useLiveNotesNotice>;
  const seen: string[] = [];
  const socket = {
    connected: true,
    timeout: () => socket,
    on: (event: string, listener: (state: RoomAiState) => void) => {
      if (event === "ai:changed") roomHears = listener;
    },
    off: () => {},
    emit: (event: string, ...args: unknown[]) => {
      const answer = args.at(-1) as (error: null, result: { state: RoomAiState }) => void;
      if (event === "ai:settings") answer(null, { state: minutesBy(OPENAI) });
      else answerSaved = (state) => answer(null, { state });
    },
  };

  function Host() {
    const roomAi = useRoomAi(socket as unknown as Socket, true, "ada", true, "kite");
    notice = useLiveNotesNotice({
      roomId: "kite",
      hasLeft: false,
      session: notes,
      currentUserId: "ada",
      companies: roomAi.ready ? companiesInUse(notes, roomAi.state) : null,
      agreedCompanies: [],
      chosenCompanies: chosenNotesCompanies(notes, roomAi.ownChanges),
    });
    saveMinutes = roomAi.configureFeature;
    if (notice.isShown) seen.push(liveNotesNoticeText(notice.companies));
    return null;
  }

  beforeEach(async () => {
    await act(async () => root.render(<Host />));
    expect(notice.isShown).toBe(true);
    await act(async () => notice.accept());
    seen.length = 0;
  });

  it("is not told about it, not even for a moment", async () => {
    await act(async () => {
      void saveMinutes!("minutes", { model: ANTHROPIC });
      answerSaved(minutesBy(ANTHROPIC));
    });
    await act(async () => roomHears(minutesBy(ANTHROPIC)));
    expect(notice.companies).toEqual(["sarvam", "anthropic", "openai"]);
    expect(seen).toEqual([]);
  });

  it("is told when another host does it", async () => {
    await act(async () => roomHears(minutesBy(ANTHROPIC)));
    expect(notice.isShown).toBe(true);
  });

  it("is still told about a company another host added before", async () => {
    await act(async () => roomHears(minutesBy(ANTHROPIC)));
    await act(async () => {
      void saveMinutes!("minutes", { model: "claude-sonnet-5-5" });
      answerSaved(minutesBy("claude-sonnet-5-5"));
    });
    expect(notice.isShown).toBe(true);
  });

  it("chose the next captions too", () => {
    const before = minutesBy(OPENAI);
    const captions = (model: string) => ({ features: { ...before.features, transcription: { model } } });
    expect(
      chosenNotesCompanies({ transcriptModel: "gpt-live-transcribe", qaModel: OPENAI }, [
        { before, after: { ...before, ...captions("saaras:v3") } },
      ]),
    ).toEqual(["sarvam"]);
    expect(
      chosenNotesCompanies(notes, [{ before, after: { ...before, ...captions("saaras:v3") } }]),
    ).toEqual([]);
  });
});

describe("the companies that get the speech and the text now", () => {
  const OPENAI = "gpt-live-transcribe";
  const SARVAM = "saaras:v3";
  const text = "claude-haiku-5-5";
  const inUse = (notes: Partial<TranscriptSessionState>, room?: Partial<RoomAiState>) =>
    companiesInUse(
      { status: "live", hearingModel: SARVAM, transcriptModel: SARVAM, qaModel: text, ...notes } as TranscriptSessionState,
      { ...emptyRoomAiState(), ...room },
    );

  it("are those the captions run on, not those the room picked for next time", () => {
    expect(inUse({}, { features: { transcription: { model: OPENAI } } })).toEqual(["sarvam", "anthropic"]);
  });

  it("are still those of the old captions while a takeover connects", () => {
    expect(inUse({ status: "starting", hearingModel: OPENAI })).toEqual(["openai", "anthropic"]);
  });

  it("stay the same while live captions reconnect, because the held speech goes there", () => {
    expect(inUse({ hearingModel: null })).toEqual(["sarvam", "anthropic"]);
  });

  it.each(["idle", "starting", "paused", "takeover_needed", "error"] as const)(
    "are none when nobody hears people and notes are %s",
    (status) => {
      expect(inUse({ status, hearingModel: null })).toEqual([]);
    },
  );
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

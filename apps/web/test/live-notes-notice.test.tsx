// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotebookText } from "lucide-react";
import { emptyRoomAiState, type RoomAiState } from "@conclave/ai/room";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import InCallNoticeCard from "../src/app/components/InCallNoticeCard";
import { useLiveNotesNotice } from "../src/app/hooks/useLiveNotesNotice";
import { useRoomAi, type RoomAiController } from "../src/app/hooks/useRoomAi";
import {
  InCallNoticeLaneContext,
  type InCallNoticeLane,
} from "../src/app/lib/in-call-notice-lane";
import {
  companiesInUse,
  liveNotesNoticeText,
  pickedNotesCompanies,
  selectedNotesCompanies,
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
  const noOwnChanges = () => () => {};
  const meet = (
    current: TranscriptSessionState,
    patch: {
      hasLeft?: boolean;
      roomId?: string;
      companies?: ConsentCompany[] | null;
      agreed?: ConsentCompany[];
      agreedAt?: number;
    } = {},
  ) =>
    act(async () =>
      root.render(
        <Person
          roomId={patch.roomId ?? "kite"}
          hasLeft={patch.hasLeft ?? false}
          session={current}
          companies={
            patch.companies === undefined
              ? current.status === "live" ? ["sarvam", "openai"] : NOBODY
              : patch.companies
          }
          agreedNotes={
            patch.agreed ? { notesStartedAt: patch.agreedAt ?? 1_000, companies: patch.agreed } : null
          }
          selectedCompanies={null}
          onOwnChange={noOwnChanges}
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
    await meet(session(), { roomId: "other" });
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

  describe("for a person whose yes started, resumed or took over these notes", () => {
    const agreed: ConsentCompany[] = ["sarvam", "openai"];
    const takenOver = session({ controller: { userId: "ravi" } as TranscriptSessionState["controller"] });

    it("does not show, whoever controls the notes, also after a reload", async () => {
      await meet(session({ status: "paused" }), { agreed });
      await meet(session(), { agreed });
      expect(notice.isShown).toBe(false);
      await meet(takenOver, { agreed });
      expect(notice.isShown).toBe(false);

      await newPage();
      await meet(takenOver);
      expect(notice.isShown).toBe(false);
    });

    it("goes away when the yes comes while it is open", async () => {
      await meet(session());
      expect(notice.isShown).toBe(true);
      await meet(session(), { agreed });
      expect(notice.isShown).toBe(false);
    });

    it("shows for a company that the yes did not name", async () => {
      await meet(session(), { agreed });
      await meet(session(), { agreed, companies: ["sarvam", "anthropic"] });
      expect(notice.isShown).toBe(true);
      await act(async () => notice.accept());
      expect(notice.isShown).toBe(false);
    });

    it.each([
      ["in the same page", false],
      ["after a reload", true],
    ])("shows for the next notes, which they did not start, %s", async (_when, isReloaded) => {
      await meet(session(), { agreed });
      if (isReloaded) {
        await newPage();
        await meet(session());
        expect(notice.isShown).toBe(false);
      }
      await meet(idle, isReloaded ? {} : { agreed });
      await meet(session({ startedAt: 2_000 }), isReloaded ? {} : { agreed });
      expect(notice.isShown).toBe(true);
      await act(async () => notice.accept());
      await meet(session({ startedAt: 3_000 }));
      expect(notice.isShown).toBe(false);
    });
  });

  it("shows to the person who controls the notes when no yes of theirs is known", async () => {
    await meet(session({ controller: { userId: "sam" } as TranscriptSessionState["controller"] }));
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

  function Host({ notes, agreed }: { notes: TranscriptSessionState; agreed?: ConsentCompany[] }) {
    const roomAi = useRoomAi(socket as unknown as Socket, true, "ada", true, "kite");
    notice = useLiveNotesNotice({
      roomId: "kite",
      hasLeft: false,
      session: notes,
      companies: roomAi.ready ? companiesInUse(notes, roomAi.state) : null,
      agreedNotes: agreed ? { notesStartedAt: 1_000, companies: agreed } : null,
      selectedCompanies: roomAi.ready ? selectedNotesCompanies(notes, roomAi.state) : null,
      onOwnChange: roomAi.onOwnChange,
    });
    saveMinutes = roomAi.configureFeature;
    if (notice.isShown) seen.push(liveNotesNoticeText(notice.companies));
    return null;
  }

  const during = (session: Partial<TranscriptSessionState>, agreed?: ConsentCompany[]) =>
    act(async () => root.render(<Host notes={{ ...notes, ...session }} agreed={agreed} />));
  const withoutNotes = () => during({ status: "idle", hearingModel: null, startedAt: null });
  const pickMinutes = (model: string) =>
    act(async () => {
      void saveMinutes!("minutes", { model });
      answerSaved(minutesBy(model));
    });
  const somebodyPicks = (model: string) => act(async () => roomHears(minutesBy(model)));

  beforeEach(async () => {
    await during({});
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

  it("is not told about it when a yes of theirs started the notes", async () => {
    await newPage();
    window.sessionStorage.clear();
    await during({}, ["sarvam", "openai"]);
    await pickMinutes(ANTHROPIC);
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

  describe("is told about a company that somebody else picks", () => {
    it("after they tried it themselves before the notes started", async () => {
      await newPage();
      window.sessionStorage.clear();
      await withoutNotes();
      await pickMinutes(ANTHROPIC);
      await pickMinutes(OPENAI);
      await during({});
      expect(notice.isShown).toBe(true);
      await act(async () => notice.accept());
      await somebodyPicks(ANTHROPIC);
      expect(notice.isShown).toBe(true);
    });

    it("after they tried it themselves while the notes ran", async () => {
      await pickMinutes(ANTHROPIC);
      expect(notice.isShown).toBe(false);
      await pickMinutes(OPENAI);
      await somebodyPicks(ANTHROPIC);
      expect(notice.isShown).toBe(true);
    });

    it("after somebody else took their pick back", async () => {
      await pickMinutes(ANTHROPIC);
      await somebodyPicks(OPENAI);
      expect(notice.isShown).toBe(false);
      await somebodyPicks(ANTHROPIC);
      expect(notice.isShown).toBe(true);
    });
  });

  describe("and does it while a notice about another company is open", () => {
    const openCaptions = { hearingModel: "gpt-live-transcribe", transcriptModel: "gpt-live-transcribe" };
    const sarvamCaptions = { transcription: { model: "saaras:v3" } };
    const withBoth = {
      ...emptyRoomAiState(),
      features: { ...sarvamCaptions, minutes: { model: ANTHROPIC } },
    };

    beforeEach(async () => {
      await newPage();
      window.sessionStorage.clear();
      await during(openCaptions);
      await act(async () => notice.accept());
      await somebodyPicks(ANTHROPIC);
      expect(notice.isShown).toBe(true);
      await act(async () => {
        void saveMinutes!("transcription", sarvamCaptions.transcription);
        answerSaved(withBoth);
      });
    });

    it("is not told about their own pick once the other company is gone", async () => {
      await act(async () => roomHears({ ...emptyRoomAiState(), features: sarvamCaptions }));
      await during({});
      expect(notice.companies).toEqual(["sarvam", "openai"]);
      expect(notice.isShown).toBe(false);
    });

    it("is still told about the other company while it stays in use", async () => {
      expect(notice.isShown).toBe(true);
      await during({});
      expect(notice.companies).toEqual(["sarvam", "anthropic", "openai"]);
      expect(notice.isShown).toBe(true);
    });
  });

  it("is still told that notes are on when they picked every company before they pressed OK", async () => {
    await newPage();
    window.sessionStorage.clear();
    await during({ hearingModel: "gpt-live-transcribe", transcriptModel: "gpt-live-transcribe" });
    const everythingElse = {
      ...emptyRoomAiState(),
      features: {
        transcription: { model: "saaras:v3" },
        minutes: { model: ANTHROPIC },
        questions: { model: ANTHROPIC },
      },
    };
    await act(async () => {
      void saveMinutes!("transcription", { model: "saaras:v3" });
      answerSaved(everythingElse);
    });
    await during({});
    expect(notice.companies).toEqual(["sarvam", "anthropic"]);
    expect(notice.isShown).toBe(true);
  });

  it("is told when the next notes use what they picked during the last ones", async () => {
    await pickMinutes(ANTHROPIC);
    await withoutNotes();
    await during({ startedAt: 2_000 });
    expect(notice.isShown).toBe(true);
  });

  it("is told when notes start again after a pick they made in between", async () => {
    await withoutNotes();
    await pickMinutes(ANTHROPIC);
    expect(notice.isShown).toBe(false);
    await during({ startedAt: 2_000 });
    expect(notice.isShown).toBe(true);
  });

  it("chose the next captions too", () => {
    const before = minutesBy(OPENAI);
    const captions = (model: string) => ({ features: { ...before.features, transcription: { model } } });
    const change = { before, after: { ...before, ...captions("saaras:v3") } };
    expect(
      pickedNotesCompanies({ transcriptModel: "gpt-live-transcribe", qaModel: OPENAI }, change),
    ).toEqual(["sarvam"]);
    expect(pickedNotesCompanies(notes, change)).toEqual([]);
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

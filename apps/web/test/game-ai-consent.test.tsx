// @vitest-environment happy-dom
import { GameProvider } from "@conclave/apps-sdk";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import GameAnswersConsent from "../src/app/components/games/GameAnswersConsent";
import { GamePanel } from "../src/app/components/games/GamePanel";
import { GamesPanel } from "../src/app/components/games/GamesPanel";
import { useAiConsent, type AiConsentController } from "../src/app/hooks/useAiConsent";
import { useGameAiConsent } from "../src/app/hooks/useGameAiConsent";
import { saveAiConsent } from "../src/app/lib/ai-consent";

type Listener = (payload?: unknown) => void;
type Sent = { event: string; data: Record<string, unknown> };

const LISTED_ONLY = "Only answers on the game's list count for you.";
const points = { obvious: 1, cliche: 2, solid: 3, rare: 4, longShot: 5, pearl: 6 };
const me = { score: 0, rank: 1, answer: null, roundPoints: 0, lastMiss: null, locked: false, yourTurn: false };
const longShot = (phase: string, over: object = {}) => ({
  gameId: "long-shot",
  instanceId: "game-1",
  name: "Long Shot",
  phase,
  players: [
    { id: "ana", name: "Ana" },
    { id: "ben", name: "Ben" },
  ],
  hostId: "ben",
  view: {
    mode: "classic",
    phase,
    serverNow: Date.now(),
    deadline: null,
    durationMs: 1,
    promptIndex: 0,
    totalPrompts: 3,
    category: "Food",
    prompt: "Name a berry",
    tierPoints: points,
    results: [],
    missedGems: [],
    pearl: null,
    obviousPicks: [],
    seats: [],
    chain: [],
    best: [],
    scoreboard: [],
  },
  finished: phase === "results",
  hasLeaderboard: false,
  config: {},
  pendingJoiners: [],
  canJoinLate: true,
  answersGoTo: "cloudflare",
  ...over,
});
const trivia = {
  id: "trivia",
  name: "Trivia",
  description: "Quick-fire quiz",
  minPlayers: 1,
  maxPlayers: 50,
  options: [{ id: "topic", type: "text", label: "Topic", default: "", placeholder: "Anything" }],
  hasLeaderboard: true,
};

let container: HTMLDivElement;
let root: Root;
let consent!: AiConsentController;
let sent: Sent[];
let listeners: Map<string, Set<Listener>>;
let answerStart: (data: Record<string, unknown>) => object;

const connect = () => {
  sent = [];
  listeners = new Map();
  return {
    connected: true,
    on: (event: string, listener: Listener) =>
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
    off: (event: string, listener: Listener) => listeners.get(event)?.delete(listener),
    emit: (event: string, ...args: unknown[]) => {
      const reply = args.at(-1) as Listener;
      if (event === "game:list") return reply([trivia]);
      if (event === "game:getState") return reply({ active: false, selfId: "ana" });
      const data = args[0] as Record<string, unknown>;
      sent.push({ event, data });
      reply(event === "game:start" ? answerStart(data) : { success: true });
    },
  } as unknown as Socket;
};

function Meeting({ socket, isAdmin }: { socket: Socket; isAdmin: boolean }) {
  consent = useAiConsent(true, async () => null);
  const { gameAiConsent, gameAnswers } = useGameAiConsent(consent);
  return (
    <GameProvider socket={socket} isAdmin={isAdmin} aiConsent={gameAiConsent}>
      <GameAnswersConsent {...consent} {...gameAnswers}>
        {isAdmin ? (
          <GamesPanel
            onClose={() => {}}
            awaitingTopicConsent={consent.request?.use === "gameQuestions"}
          />
        ) : <GamePanel />}
      </GameAnswersConsent>
      <AiConsentDialog {...consent} />
    </GameProvider>
  );
}

const enter = async ({ isAdmin = false } = {}) => {
  const socket = connect();
  await act(async () => root.render(<Meeting socket={socket} isAdmin={isAdmin} />));
};
const receive = (event: string, payload?: unknown) =>
  act(async () => listeners.get(event)?.forEach((listener) => listener(payload)));
const play = async (phase: string, over?: object) => {
  await receive("game:state", longShot(phase, over));
  await receive("game:view", { gameId: "long-shot", view: me });
};
const sheet = () => container.querySelector('[role="dialog"]');
const button = (label: string) =>
  [...(sheet() ?? container).querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
const press = (label: string) => act(async () => button(label)!.click());
const write = (label: string, text: string) =>
  act(async () => {
    const input = container.querySelector<HTMLInputElement>(label)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  answerStart = () => ({ success: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a host who types a topic", () => {
  const companies = ["openai", "cloudflare"];
  const startTrivia = async () => {
    answerStart = ({ agreedCompanies }) =>
      companies.every((company) => (agreedCompanies as string[]).includes(company))
        ? { success: true }
        : { success: false, code: "ai_consent_required", companies };
    await enter({ isAdmin: true });
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((row) => row.textContent?.startsWith("Trivia"))!
        .click(),
    );
    await write('input[placeholder="Anything"]', "space");
    await press("Start Trivia");
  };

  it("is asked who may write the questions, and the game then starts", async () => {
    await startTrivia();
    expect(sheet()?.textContent).toContain("Write questions with AI?");
    expect(sheet()?.textContent).toContain(
      "Your topic goes to OpenAI and Cloudflare to write the questions.",
    );
    const panel = container.querySelector('aside[aria-label="Games"]');
    expect(panel?.textContent).toContain("Start Trivia");
    expect(panel?.textContent).not.toContain("Generating questions");
    await press("Continue");
    expect(sent.map(({ data }) => data.agreedCompanies)).toEqual([[], companies]);
    expect(sent[1]!.data.options).toEqual({ topic: "space" });
    expect(sheet()).toBeNull();
  });

  it("keeps the topic and sees no error after Cancel", async () => {
    await startTrivia();
    await press("Cancel");
    expect(sent).toHaveLength(1);
    expect(container.querySelector<HTMLInputElement>('input[placeholder="Anything"]')?.value).toBe("space");
    expect(button("Start Trivia")?.disabled).toBe(false);
    expect(container.textContent).not.toMatch(/wrong|error|try again/i);
  });

  it("sees the question go away when somebody else starts a game", async () => {
    await startTrivia();
    expect(sheet()).not.toBeNull();
    await play("lobby", { answersGoTo: undefined });
    expect(sheet()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(container.textContent).not.toMatch(/wrong|error|try again/i);
  });
});

describe("a player of a game that AI judges", () => {
  const answer = async (text: string) => {
    await write('input[aria-label="Answer"]', text);
    await press("Dive");
    return sent.at(-1)!.data;
  };

  it("agrees once, before the clock runs, and the company goes along with each answer", async () => {
    await enter();
    await play("lobby");
    expect(sheet()?.textContent).toContain("Let AI check your answers?");
    expect(sheet()?.textContent).toContain(
      "Answers that are not on the game's list go to Cloudflare to be judged.",
    );
    await press("Continue");
    await play("prompt");
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: ["cloudflare"] });
    expect(container.textContent).not.toContain(LISTED_ONLY);

    await play("results");
    await play("lobby", { instanceId: "game-2" });
    expect(sheet()).toBeNull();
  });

  it("plays on without AI for this game, knows what counts, and is asked again in the next", async () => {
    await enter();
    await play("lobby");
    await press("Play Without");
    expect(container.textContent).toContain(LISTED_ONLY);
    await play("prompt");
    expect(container.textContent).toContain(LISTED_ONLY);
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: [] });
    await play("reveal");
    expect(sheet()).toBeNull();

    await play("results");
    await play("lobby", { instanceId: "game-2" });
    expect(sheet()).not.toBeNull();
    expect(container.textContent).not.toContain(LISTED_ONLY);
  });

  it("keeps Play Without for the whole game, whatever another tab says and after a reload", async () => {
    await enter();
    await play("lobby");
    await press("Play Without");
    saveAiConsent("gameAnswers", ["cloudflare"]);
    await play("prompt");
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: [] });

    await act(async () => root.unmount());
    root = createRoot(container);
    await enter();
    await play("prompt");
    expect(container.textContent).toContain(LISTED_ONLY);
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: [] });

    await play("lobby", { instanceId: "game-2" });
    expect(sheet()).toBeNull();
    await play("prompt", { instanceId: "game-2" });
    expect(container.textContent).not.toContain(LISTED_ONLY);
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: ["cloudflare"] });
  });

  it("keeps Play Without in one game after the same answer in another", async () => {
    await enter();
    await play("lobby");
    await press("Play Without");
    await play("lobby", { instanceId: "game-2" });
    await press("Play Without");
    saveAiConsent("gameAnswers", ["cloudflare"]);

    await play("lobby");
    expect(sheet()).toBeNull();
    await play("prompt");
    expect(container.textContent).toContain(LISTED_ONLY);
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: [] });
  });

  it.each(["ready", "prompt", "fuse"])(
    "has no question on the screen in %s, not even an open one, and is asked at the next break",
    async (phase) => {
      await enter();
      await play(phase);
      expect(sheet()).toBeNull();
      await play("reveal");
      expect(sheet()).not.toBeNull();
      await play(phase);
      expect(sheet()).toBeNull();
      expect(container.textContent).not.toContain(LISTED_ONLY);
      await play("popped");
      expect(sheet()).not.toBeNull();
    },
  );

  it("is asked again when another company takes over", async () => {
    await enter();
    await play("lobby");
    await press("Continue");
    await play("prompt", { answersGoTo: "openai" });
    expect(await answer("cloudberry")).toMatchObject({ agreedCompanies: ["cloudflare"] });
    await play("reveal", { answersGoTo: "openai" });
    expect(sheet()?.textContent).toContain("OpenAI");
  });

  it("is asked while waiting for a seat, and never as a spectator", async () => {
    await enter();
    const others = { players: [{ id: "ben", name: "Ben" }] };
    await play("reveal", others);
    expect(sheet()).toBeNull();
    await play("prompt", { ...others, pendingJoiners: [{ id: "ana", name: "Ana" }] });
    expect(sheet()).not.toBeNull();
  });

  it("answers an open question first", async () => {
    await enter();
    await act(async () => void consent.askAiUse("liveNotes", ["sarvam"]));
    await play("lobby");
    expect(sheet()?.textContent).toContain("Start live notes?");
    await press("Start Live Notes");
    expect(sheet()?.textContent).toContain("Let AI check your answers?");
  });

  it("sees the question go away with the game", async () => {
    await enter();
    await play("lobby");
    await receive("game:ended");
    expect(sheet()).toBeNull();
  });
});

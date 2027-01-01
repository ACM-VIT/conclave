// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PollItem } from "@conclave/apps-sdk/polls/web";
import { PollsPanel, type PollsPanelProps } from "../src/app/components/polls/PollsPanel";
import { useMeetingDrafts } from "../src/app/hooks/useMeetingDrafts";

let root: Root;
let container: HTMLDivElement;
const ok = async () => ({ ok: true as const });

const poll = (overrides: Partial<PollItem> = {}): PollItem => ({
  id: "p1",
  question: "Ship on Friday?",
  choiceMode: "single",
  status: "open",
  resultsShared: false,
  options: [
    { id: "o1", text: "Yes" },
    { id: "o2", text: "No" },
  ],
  createdAt: 1,
  endedAt: null,
  createdByName: "Hana",
  myVote: [],
  results: null,
  voterCount: null,
  ...overrides,
});

/** Totals as the server sends them once this viewer may see results. */
const tallied = (yes: number, no: number): Pick<PollItem, "results" | "voterCount"> => {
  const voters = yes + no;
  const percent = (votes: number) => (voters > 0 ? Math.round((votes / voters) * 100) : 0);
  return {
    voterCount: voters,
    results: [
      { id: "o1", text: "Yes", votes: yes, percent: percent(yes) },
      { id: "o2", text: "No", votes: no, percent: percent(no) },
    ],
  };
};

type CallProps = Partial<PollsPanelProps> & { isJoined?: boolean; isPanelOpen?: boolean };

function Call({ isJoined = true, isPanelOpen = true, ...props }: CallProps) {
  const { pollDraft, setPollDraft, launchingPoll } = useMeetingDrafts({ isJoined, pollsConnection: props.connection });
  const full: PollsPanelProps = {
    draft: pollDraft,
    onDraftChange: setPollDraft,
    launching: launchingPoll,
    polls: [],
    isHost: false,
    canVote: true,
    voteNeedsIdentity: false,
    onClose: () => {},
    onCreate: ok,
    onVote: ok,
    onEnd: ok,
    onShare: ok,
    onExport: ok,
    ...props,
  };
  return isPanelOpen ? <PollsPanel {...full} /> : null;
}

const render = (props: CallProps) => act(async () => root.render(<Call {...props} />));

const byTestId = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const button = (label: string) =>
  Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  );
const optionInput = (text: string) =>
  Array.from(container.querySelectorAll("label"))
    .find((label) => label.textContent?.includes(text))
    ?.querySelector("input");
const type = async (input: HTMLInputElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const click = async (element: HTMLElement | null | undefined) => {
  if (!element) throw new Error("missing element");
  await act(async () => element.click());
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("lets a participant pick an option and vote", async () => {
  const onVote = vi.fn(ok);
  await render({ polls: [poll()], onVote });

  const vote = byTestId("poll-vote") as HTMLButtonElement;
  expect(vote.disabled).toBe(true);
  await click(optionInput("No"));
  expect(vote.disabled).toBe(false);
  await click(vote);

  expect(onVote).toHaveBeenCalledWith("p1", ["o2"]);
});

it("hides results from a participant until the host shares them", async () => {
  await render({ polls: [poll({ myVote: ["o1"] })] });
  expect(byTestId("poll-vote")).toBeNull();
  expect(byTestId("poll-result-bar")).toBeNull();
  expect(byTestId("poll-footnote")?.textContent).toBe(
    "Vote submitted. The host can share results.",
  );

  await render({
    polls: [
      poll({ myVote: ["o1"], resultsShared: true, ...tallied(3, 1) }),
    ],
  });
  expect(container.querySelectorAll('[data-testid="poll-result-bar"]')).toHaveLength(2);
  expect(container.textContent).toContain("3 · 75%");
  expect(byTestId("poll-footnote")?.textContent).toBe("4 votes");
});

it("tells a participant who missed an ended poll that it is over", async () => {
  await render({ polls: [poll({ status: "ended", myVote: [] })] });
  expect(byTestId("poll-vote")).toBeNull();
  expect(byTestId("poll-footnote")?.textContent).toBe("This poll has ended.");
});

it("lets a host launch a poll once it has a question and two options", async () => {
  const onCreate = vi.fn(ok);
  await render({ isHost: true, onCreate });

  await click(byTestId("poll-start"));
  const launch = byTestId("poll-launch") as HTMLButtonElement;
  expect(launch.disabled).toBe(true);

  await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
  const [first, second] = container.querySelectorAll<HTMLInputElement>(
    '[data-testid="poll-option-input"]',
  );
  await type(first, "Tacos");
  expect(launch.disabled).toBe(true);
  await type(second, "Ramen");
  await click(button("Allow multiple answers"));
  await click(launch);

  expect(onCreate).toHaveBeenCalledWith({
    question: "Lunch?",
    options: ["Tacos", "Ramen"],
    choiceMode: "multiple",
  });
  expect(byTestId("poll-composer")).toBeNull();
});

it("gives the host live tallies and the end, share and export controls", async () => {
  const onEnd = vi.fn(ok);
  const onShare = vi.fn(ok);
  const onExport = vi.fn(ok);
  await render({
    isHost: true,
    onEnd,
    onShare,
    onExport,
    polls: [
      poll(tallied(2, 0)),
    ],
  });

  expect(container.textContent).toContain("2 · 100%");
  expect(byTestId("poll-footnote")?.textContent).toBe("2 votes");
  expect(button("Show results to everyone")?.getAttribute("aria-checked")).toBe("false");

  await click(button("Show results to everyone"));
  expect(onShare).toHaveBeenCalledWith("p1", true);
  await click(byTestId("poll-end"));
  expect(onEnd).toHaveBeenCalledWith("p1");
  await click(byTestId("poll-export"));
  expect(onExport).toHaveBeenCalledWith("p1");
});

it("shows shared results to a participant who has not voted, while the poll is still open", async () => {
  await render({ polls: [poll({ resultsShared: true, ...tallied(1, 3) })] });

  expect(container.querySelectorAll('[data-testid="poll-result-bar"]')).toHaveLength(2);
  expect(container.textContent).toContain("3 · 75%");
  // They can still vote: seeing the totals does not close the poll to them.
  expect(byTestId("poll-vote")).not.toBeNull();
});

it("tells a viewer without a verified identity to sign in, and offers no vote", async () => {
  await render({ polls: [poll()], canVote: false, voteNeedsIdentity: true });

  expect(byTestId("poll-vote")).toBeNull();
  expect(byTestId("poll-footnote")?.textContent).toBe("Sign in to vote.");
  expect(optionInput("Yes") ?? null).toBeNull();
});

it("keeps a host's draft and every control in place but sends nothing while the view comes back", async () => {
  const onCreate = vi.fn(ok);
  const onEnd = vi.fn(ok);
  const onShare = vi.fn(ok);
  const onExport = vi.fn(ok);
  await render({ waiting: true, isHost: true, onCreate, onEnd, onShare, onExport, polls: [poll(tallied(2, 0))] });
  await click(byTestId("poll-start"));
  await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
  const [first, second] = container.querySelectorAll<HTMLInputElement>('[data-testid="poll-option-input"]');
  await type(first, "Tacos");
  await type(second, "Ramen");
  const controls = [
    byTestId("poll-launch"),
    button("Show results to everyone"),
    byTestId("poll-end"),
    byTestId("poll-export"),
  ] as HTMLButtonElement[];
  for (const control of controls) await click(control);
  await act(async () => {
    byTestId("poll-composer")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(onCreate).not.toHaveBeenCalled();
  expect(onShare).not.toHaveBeenCalled();
  expect(onEnd).not.toHaveBeenCalled();
  expect(onExport).not.toHaveBeenCalled();
  expect(controls.every((control) => control.disabled)).toBe(true);
  expect((byTestId("poll-question-input") as HTMLInputElement).value).toBe("Lunch?");
  expect([first.value, second.value]).toEqual(["Tacos", "Ramen"]);
  expect(first.disabled).toBe(false);
});

it("keeps a participant's choice in place but sends no vote while the view comes back", async () => {
  const onVote = vi.fn(ok);
  await render({ waiting: true, onVote, polls: [poll()] });
  await click(optionInput("Yes"));
  await click(byTestId("poll-vote"));

  expect(onVote).not.toHaveBeenCalled();
  expect((byTestId("poll-vote") as HTMLButtonElement).disabled).toBe(true);
  expect((optionInput("Yes") as HTMLInputElement).checked).toBe(true);
});

const later = <T,>() => {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
};

it("frees the vote the old connection sent once a new connection's view is in, and shows no late error", async () => {
  const oldAnswer = later<{ ok: false; error: string } | { ok: true }>();
  await render({ polls: [poll()], connection: "first", onVote: () => oldAnswer.promise });
  await click(optionInput("No"));
  await click(byTestId("poll-vote"));
  const heldWhileOut = (byTestId("poll-vote") as HTMLButtonElement).disabled;

  await render({ polls: [poll()], connection: "second", onVote: ok });
  const freeOnTheNewConnection = !(byTestId("poll-vote") as HTMLButtonElement).disabled;
  await act(async () => oldAnswer.settle({ ok: false, error: "The server did not respond. Try again." }));

  expect(heldWhileOut).toBe(true);
  expect(freeOnTheNewConnection).toBe(true);
  expect(container.textContent).not.toContain("did not respond");
});

it("keeps the host's composer open with its draft when a poll launched on the old connection lands late", async () => {
  const oldAnswer = later<{ ok: false; error: string } | { ok: true }>();
  await render({ isHost: true, connection: "first", onCreate: () => oldAnswer.promise });
  await click(byTestId("poll-start"));
  await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
  const [first, second] = container.querySelectorAll<HTMLInputElement>('[data-testid="poll-option-input"]');
  await type(first, "Tacos");
  await type(second, "Ramen");
  await click(byTestId("poll-launch"));
  const heldWhileOut = (byTestId("poll-launch") as HTMLButtonElement).disabled;

  await render({ isHost: true, connection: "second", onCreate: ok });
  const freeOnTheNewConnection = !(byTestId("poll-launch") as HTMLButtonElement).disabled;
  await act(async () => oldAnswer.settle({ ok: true }));

  expect(heldWhileOut).toBe(true);
  expect(freeOnTheNewConnection).toBe(true);
  expect(byTestId("poll-composer")).not.toBeNull();
  expect((byTestId("poll-question-input") as HTMLInputElement).value).toBe("Lunch?");
});

it("keeps a new composer and its draft when a poll launched from a cancelled one lands later", async () => {
  const oldAnswer = later<{ ok: false; error: string } | { ok: true }>();
  const onCreate = vi.fn(() => oldAnswer.promise);
  await render({ isHost: true, connection: "first", onCreate });
  await click(byTestId("poll-start"));
  await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
  const [first, second] = container.querySelectorAll<HTMLInputElement>('[data-testid="poll-option-input"]');
  await type(first, "Tacos");
  await type(second, "Ramen");
  await click(byTestId("poll-launch"));
  await click(button("Cancel"));
  await click(byTestId("poll-start"));
  await type(byTestId("poll-question-input") as HTMLInputElement, "Dinner?");
  await act(async () => oldAnswer.settle({ ok: true }));

  expect(byTestId("poll-composer")).not.toBeNull();
  expect((byTestId("poll-question-input") as HTMLInputElement).value).toBe("Dinner?");
});

it("keeps a half-written poll while the panel is closed, until it is launched or the call ends", async () => {
  const host = { isHost: true };
  const written = () =>
    ["poll-question-input", "poll-option-input"].flatMap((id) =>
      [...container.querySelectorAll<HTMLInputElement>(`[data-testid="${id}"]`)].map((input) => input.value),
    );
  const write = async () => {
    await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
    const [first, second] = container.querySelectorAll<HTMLInputElement>('[data-testid="poll-option-input"]');
    await type(first, "Tacos");
    await type(second, "Ramen");
  };
  await render(host);
  await click(byTestId("poll-start"));
  await write();
  await render({ ...host, isPanelOpen: false });
  await render(host);
  expect(written()).toEqual(["Lunch?", "Tacos", "Ramen"]);

  const answer = later<{ ok: true }>();
  await render({ ...host, onCreate: () => answer.promise });
  await click(byTestId("poll-launch"));
  await render({ ...host, isPanelOpen: false });
  await act(async () => answer.settle({ ok: true }));
  await render(host);
  expect(byTestId("poll-composer")).toBeNull();

  await click(byTestId("poll-start"));
  await write();
  await render({ isJoined: false, isPanelOpen: false });
  await render(host);
  expect(byTestId("poll-composer")).toBeNull();
});

it("launches a poll once when the host reopens the panel before the answer", async () => {
  const answer = later<{ ok: true }>();
  const onCreate = vi.fn(() => answer.promise);
  await render({ isHost: true, onCreate });
  await click(byTestId("poll-start"));
  await type(byTestId("poll-question-input") as HTMLInputElement, "Lunch?");
  const [first, second] = container.querySelectorAll<HTMLInputElement>('[data-testid="poll-option-input"]');
  await type(first, "Tacos");
  await type(second, "Ramen");
  await click(byTestId("poll-launch"));
  await render({ isHost: true, onCreate, isPanelOpen: false });
  await render({ isHost: true, onCreate });
  await click(byTestId("poll-launch"));
  expect(onCreate).toHaveBeenCalledTimes(1);

  await act(async () => answer.settle({ ok: true }));
  expect(byTestId("poll-composer")).toBeNull();
});

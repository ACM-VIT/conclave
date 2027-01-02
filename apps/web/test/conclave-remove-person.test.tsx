// @vitest-environment happy-dom
import { STAY_OVER_ERROR } from "@conclave/meeting-core/host-commands";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConclaveMessage from "../src/app/components/ConclaveMessage";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import {
  CONCLAVE_ASSISTANT_USER_ID,
  type AssistantChatMessage,
} from "../src/app/lib/conclave-assistant";
import { peopleCalled, type PersonInCall } from "../src/app/lib/remove-person";

const person = (
  userId: string,
  name: string,
  isHost = false,
  stayId = `first stay of ${userId}`,
): PersonInCall => ({ userId, stayId, name, isHost });

let container: HTMLDivElement;
let root: Root;
let chat: ReturnType<typeof useMeetChat>;
let people: PersonInCall[];
let isHost: boolean;
let removals: { userId: string; stayId?: string }[];
let answerRemoval: (answer: (response: unknown) => void) => void;
let requests: string[];

const socketRef = {
  current: {
    connected: true,
    timeout() {
      return {
        emit: (
          event: string,
          data: { userId: string; stayId?: string; content?: string },
          done: (error: null, response: unknown) => void,
        ) => {
          if (event === "conclaveAnswer") done(null, { success: true });
          if (event === "sendChat") {
            done(null, {
              success: true,
              message: {
                id: `question: ${data.content}`,
                content: data.content,
                userId: "me",
                displayName: "Me",
                timestamp: Date.now(),
              },
            });
          }
          if (event !== "kickUser") return;
          removals.push(data);
          answerRemoval((response) => done(null, response));
        },
      };
    },
    emit(event: string, _data: object, done?: (result: unknown) => void) {
      if (event === "conclave:authorize") done?.({ token: "fixture-token" });
    },
  } as unknown as Socket,
};

function Call() {
  chat = useMeetChat({
    socketRef,
    roomId: "room",
    isInMeeting: true,
    confirmAiUse: async () => true,
    agreedCompanies: () => ["openai"],
    agreeAfterRefusal: async () => false,
    currentUserId: "me",
    isAdmin: isHost,
    getPeopleInCall: () => people,
  });
  return chat.chatMessages
    .filter((message) => message.userId === CONCLAVE_ASSISTANT_USER_ID)
    .map((message) => (
      <ConclaveMessage
        key={message.id}
        message={message as AssistantChatMessage}
        isNew={false}
        onToolApproval={chat.resolveAssistantToolApproval}
        onReport={() => {}}
      />
    ));
}

const render = () => act(async () => root.render(<Call />));
const button = (label: string) =>
  Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent === label,
  );
const press = (label: string) => act(async () => button(label)!.click());

const sse = (event: object) => `data: ${JSON.stringify(event)}\n\n`;
const hostAsks = async (question: string, body: BodyInit) => {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    requests.push(String(init.body));
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  await render();
  await act(async () => chat.sendChat(`@Conclave ${question}`));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};
const answerForEveryone = (content: string) =>
  [
    { type: "delta", delta: content },
    { type: "done", relay: { content, done: true } },
  ]
    .map(sse)
    .join("");
const hostAsksToRemove = (name: string, before: object[] = []) =>
  hostAsks(`remove ${name}`, [...before, { type: "remove_person", name }].map(sse).join(""));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  people = [];
  isHost = true;
  removals = [];
  requests = [];
  answerRemoval = (answer) => answer({ success: true });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the card that removes someone", () => {
  it("removes the one person it names, once, and only after the press", async () => {
    people = [person("sam#1", "Sam Smith"), person("alice#1", "Alice")];
    await hostAsksToRemove("sam");
    expect(container.textContent).toContain("Sam Smith");
    expect(container.textContent).not.toContain("Alice");
    expect(removals).toEqual([]);

    await act(async () => {
      button("Remove")!.click();
      button("Remove")!.click();
    });
    expect(removals).toEqual([{ userId: "sam#1", stayId: "first stay of sam#1", keepOut: true }]);
    expect(container.textContent).toContain("Removed Sam Smith.");
    expect(button("Remove")).toBeUndefined();
  });

  it("lets the host pick between people with the same name", async () => {
    people = [person("sam#1", "Sam"), person("sam#2", "Sam"), person("samantha#1", "Samantha")];
    await hostAsksToRemove("Sam");
    const choices = container.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(choices).toHaveLength(2);
    expect(button("Remove")!.disabled).toBe(true);

    await act(async () => choices[1].click());
    await press("Remove");
    expect(removals).toMatchObject([{ userId: "sam#2" }]);
  });

  it.each([
    ["Sam Smith", ["Sam A. Smith", "Smith, Sam"]],
    ["Jos", ["José García", "Josh"]],
  ])("asks the host to choose when %s matches both names", async (asked, names) => {
    people = names.map((name, index) => person(`seat-${index}`, name));
    await hostAsksToRemove(asked);
    const choices = container.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(choices).toHaveLength(2);
    for (const name of names) expect(container.textContent).toContain(name);
    expect(button("Remove")!.disabled).toBe(true);
    expect(removals).toEqual([]);
    await act(async () => choices[1].click());
    await press("Remove");
    expect(removals).toMatchObject([{ userId: "seat-1" }]);
  });

  it("says so when nobody else has that name", async () => {
    people = [person("alice#1", "Alice")];
    await hostAsksToRemove("Sam");
    expect(container.textContent).toContain("No one else here is called Sam.");
    expect(button("Remove")).toBeUndefined();
  });

  it("removes nobody on Cancel", async () => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam");
    await press("Cancel");
    expect(removals).toEqual([]);
    expect(container.textContent).toContain("Cancelled.");
  });

  it.each([
    {
      change: "that Sam became a host",
      apply: () => {
        people = [person("sam#1", "Sam", true)];
      },
      line: "Sam is a host now. Nobody was removed.",
    },
    {
      change: "the asker is no longer a host",
      apply: () => {
        isHost = false;
      },
      line: "You’re not a host any more. Nobody was removed.",
    },
  ])("does nothing when $change before the press", async ({ apply, line }) => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam");
    apply();
    await render();
    await press("Remove");
    expect(removals).toEqual([]);
    expect(container.textContent).toContain(line);
  });

  it.each([
    { change: "that Sam came back", now: [person("sam#1", "Sam", false, "second stay")] },
    { change: "another Sam is here", now: [person("sam#2", "Sam")] },
    { change: "the host’s browser has not heard", now: [person("sam#1", "Sam")] },
  ])("asks for the Sam it was shown for, who left, when $change", async ({ now }) => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam");
    people = now;
    await render();
    answerRemoval = (answer) => answer({ error: STAY_OVER_ERROR });
    await press("Remove");
    expect(removals).toEqual([{ userId: "sam#1", stayId: "first stay of sam#1", keepOut: true }]);
    expect(container.textContent).toContain("Couldn’t remove Sam. They left since you asked.");
    expect(button("Remove")).toBeUndefined();
  });

  it("shows no unfinished step beside the card or the result", async () => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam", [
      { type: "task", task: { id: "t", kind: "transcript", status: "done" } },
      { type: "task", task: { id: "g", kind: "github_issue", status: "running" } },
    ]);
    expect(container.textContent).not.toContain("Working");
    await press("Remove");
    expect(container.textContent).toContain("Removed Sam.");
    expect(container.textContent).not.toContain("Working");
    expect(container.textContent).not.toContain("GitHub");
  });

  it("asks for one name when it got none", async () => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("");
    expect(container.textContent).toContain("Name one person to remove.");
    expect(button("Remove")).toBeUndefined();
  });

  it("shows why the server refused", async () => {
    people = [person("sam#1", "Sam")];
    answerRemoval = (answer) => answer({ error: "Admin privileges required" });
    await hostAsksToRemove("Sam");
    await press("Remove");
    expect(container.textContent).toContain(
      "Couldn’t remove Sam. Admin privileges required",
    );
  });

  it("offers a report of an answer the room has, not of the private one", async () => {
    const canReport = () => container.querySelector('[aria-label="Report"]') !== null;
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam");
    expect(canReport()).toBe(false);
    await press("Remove");
    expect(container.textContent).toContain("Removed Sam.");
    expect(canReport()).toBe(false);

    await hostAsks("when do we ship?", answerForEveryone("On Friday."));
    expect(canReport()).toBe(true);
  });

  it("does not count as the recap a host asked for", async () => {
    people = [person("sam#1", "Sam")];
    vi.stubGlobal("fetch", async () =>
      new Response(sse({ type: "remove_person", name: "Sam" }), {
        headers: { "content-type": "text/event-stream" },
      }),
    );
    await render();
    let outcome: unknown;
    await act(async () => {
      outcome = await chat.askAssistant("@Conclave wrap up the meeting");
    });
    expect(outcome).toBe("needs_approval");
    expect(button("Remove")).toBeDefined();
  });

  it("shows a name full of markup as plain text", async () => {
    const name = "Sam ![x](https://evil.example/x.png) [y](https://evil.example)";
    people = [person("sam#1", name)];
    await hostAsksToRemove("Sam");
    expect(container.textContent).toContain(name);
    await press("Remove");
    expect(container.textContent).toContain(`Removed ${name}.`);
    expect(container.querySelector("img, a")).toBeNull();
  });
});

describe("what the next question tells the AI about a removal", () => {
  const outcomes: { outcome: string; settle: () => Promise<unknown> }[] = [
    { outcome: "a card still waiting", settle: async () => {} },
    { outcome: "Removed", settle: () => press("Remove") },
    { outcome: "Cancelled", settle: () => press("Cancel") },
    {
      outcome: "Couldn’t remove",
      settle: () => {
        answerRemoval = (answer) => answer({ error: "Cannot remove Sam Rivera" });
        return press("Remove");
      },
    },
    {
      outcome: "left since you asked",
      settle: async () => {
        answerRemoval = (answer) => answer({ error: STAY_OVER_ERROR });
        await press("Remove");
      },
    },
  ];
  const askNext = async () => {
    await hostAsks("summarize the chat", sse({ type: "done" }));
    return JSON.parse(requests.at(-1)!);
  };
  const publicQuestion = { name: "Me", isAssistant: false, content: "@Conclave remove sam" };

  it.each(outcomes)("nothing but the public question after: $outcome", async ({ settle }) => {
    people = [person("sam#1", "Sam Rivera")];
    await hostAsksToRemove("sam", [
      { type: "reasoning", delta: "Sam Rivera has to go.", done: true },
      { type: "task", task: { id: "s", kind: "web_search", status: "done", query: "Sam Rivera" } },
      { type: "delta", delta: "Removing Sam Rivera." },
    ]);
    await settle();
    const next = await askNext();
    expect(next.history).toEqual([publicQuestion]);
    expect(JSON.stringify(next)).not.toMatch(/Rivera|Removed|Removing|Cancelled|Couldn|left since/);
  });

  it("nothing but the public question when nobody has that name", async () => {
    await hostAsksToRemove("sam");
    expect(container.textContent).toContain("No one else here is called sam.");
    expect((await askNext()).history).toEqual([publicQuestion]);
  });

  it("nothing but the public question while the first answer is still being written", async () => {
    await hostAsks(
      "remove sam",
      new ReadableStream({
        start: (stream) =>
          stream.enqueue(new TextEncoder().encode(sse({ type: "delta", delta: "Removing Sam Rivera." }))),
      }),
    );
    expect(container.textContent).toContain("Removing Sam Rivera.");
    expect((await askNext()).history).toEqual([publicQuestion]);
  });

  it("still tells it about an ordinary answer", async () => {
    await hostAsks("when do we ship?", answerForEveryone("On Friday."));
    expect((await askNext()).history).toMatchObject([
      { content: "@Conclave when do we ship?" },
      { isAssistant: true, content: "On Friday." },
    ]);
  });
});

describe("finding who the host means", () => {
  it.each([
    ["Sam", ["Sam", "Sam Smith"]],
    ["sam smith", ["Sam Smith"]],
    ["@samsmith", ["Sam Smith"]],
    ["Saman", ["Samantha"]],
    ["jose", ["José García"]],
    ["josegarcia", ["José García"]],
    ["josgarc", []],
    ["Sam Sam", []],
    ["S Sam", ["Sam Smith"]],
    ["García Jose", ["José García"]],
    ["राम", ["राम"]],
    ["🦊", ["🦊"]],
    ["Max", []],
    ["", []],
  ])("%s", (asked, expected) => {
    const inCall = ["Sam", "Sam Smith", "Samantha", "José García", "राम", "रमा", "🦊"].map(
      (name, index) => person(`seat-${index}`, name),
    );
    expect(peopleCalled(asked, inCall).map(({ name }) => name)).toEqual(expected);
  });
});

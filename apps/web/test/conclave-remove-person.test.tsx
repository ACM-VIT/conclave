// @vitest-environment happy-dom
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

const person = (userId: string, name: string, isHost = false): PersonInCall => ({
  userId,
  name,
  isHost,
});

let container: HTMLDivElement;
let root: Root;
let chat: ReturnType<typeof useMeetChat>;
let people: PersonInCall[];
let isHost: boolean;
let removals: string[];
let answerRemoval: (answer: (response: unknown) => void) => void;

const socketRef = {
  current: {
    connected: true,
    timeout() {
      return {
        emit: (
          event: string,
          data: { userId: string },
          done: (error: null, response: unknown) => void,
        ) => {
          if (event !== "kickUser") return;
          removals.push(data.userId);
          answerRemoval((response) => done(null, response));
        },
      };
    },
    emit(event: string, data: { content?: string }, done?: (result: unknown) => void) {
      if (event === "conclave:authorize") done?.({ token: "fixture-token" });
      if (event === "sendChat") {
        done?.({
          success: true,
          message: {
            id: "question",
            content: data.content,
            userId: "me",
            displayName: "Me",
            timestamp: Date.now(),
          },
        });
      }
    },
  } as unknown as Socket,
};

function Call() {
  chat = useMeetChat({
    socketRef,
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
  vi.stubGlobal(
    "fetch",
    async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
  );
  await render();
  await act(async () => chat.sendChat(`@Conclave ${question}`));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};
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
    expect(removals).toEqual(["sam#1"]);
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
    expect(removals).toEqual(["sam#2"]);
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
      change: "that Sam left and another Sam is here",
      apply: () => {
        people = [person("sam#2", "Sam")];
      },
      line: "Sam left since you asked. Nobody was removed.",
    },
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

  it("does nothing when that Sam left and came back with the same seat before the press", async () => {
    people = [person("sam#1", "Sam")];
    await hostAsksToRemove("Sam");
    people = [];
    await render();
    people = [person("sam#1", "Sam")];
    await render();
    await press("Remove");
    expect(removals).toEqual([]);
    expect(container.textContent).toContain("Sam left since you asked. Nobody was removed.");

    await hostAsksToRemove("Sam");
    await press("Remove");
    expect(removals).toEqual(["sam#1"]);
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

  it("shows why the server refused", async () => {
    people = [person("sam#1", "Sam")];
    answerRemoval = (answer) => answer({ error: "Admin privileges required" });
    await hostAsksToRemove("Sam");
    await press("Remove");
    expect(container.textContent).toContain(
      "Couldn’t remove Sam. Admin privileges required",
    );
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

describe("finding who the host means", () => {
  it.each([
    ["Sam", ["Sam", "Sam Smith"]],
    ["sam smith", ["Sam Smith"]],
    ["@samsmith", ["Sam Smith"]],
    ["Saman", ["Samantha"]],
    ["jose", ["José García"]],
    ["josgarc", ["José García"]],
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

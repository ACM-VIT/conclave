// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { HAS_TO_ASK_TO_JOIN } from "@conclave/meeting-core/host-commands";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ParticipantsPanel from "../src/app/components/ParticipantsPanel";
import type { Participant } from "../src/app/lib/types";

let root: Root;
let container: HTMLDivElement;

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

const person = (userId: string): [string, Participant] => [
  userId,
  { userId, isMuted: true, isCameraOff: true, isHandRaised: false } as Participant,
];

const openPanel = async (emit: Socket["emit"], listeners = new Map<string, () => void>()) => {
  const timed = {
    emit: (event: string, payload: object, done: (error: null, response: unknown) => void) =>
      emit(event, payload, (response: unknown) => done(null, response)),
  };
  const socket = {
    emit,
    timeout: () => timed,
    on: (event: string, listener: () => void) => listeners.set(event, listener),
    off: () => {},
  } as unknown as Socket;
  await act(async () =>
    root.render(
      <ParticipantsPanel
        participants={new Map([person("amara#1"), person("omar#1"), person("lena#1")])}
        currentUserId="priya#1"
        onClose={() => {}}
        getDisplayName={(userId) => userId.split("#")[0]}
        socket={socket}
        isAdmin
        hostUserIds={["amara#1", "omar#1", "priya#1"]}
        ownerUserIds={["amara#1"]}
      />,
    ),
  );
};

const button = (name: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (each) => each.textContent?.trim() === name,
  );
const open = async (name: string) => {
  await act(async () =>
    container.querySelector<HTMLElement>(`[aria-controls="participant-details-${name}1"]`)!.click(),
  );
};

it("offers to take host away from another host, and nothing against the owner", async () => {
  const emit = vi.fn();
  await openPanel(emit as never);

  await open("amara");
  expect([button("Take host away"), button("Make host"), button("Remove")]).toEqual([undefined, undefined, undefined]);

  await open("lena");
  expect([Boolean(button("Make host")), Boolean(button("Remove"))]).toEqual([true, true]);

  await open("omar");
  await act(async () => button("Take host away")!.click());
  expect(emit).not.toHaveBeenCalledWith("demoteHost", expect.anything(), expect.anything());
  await act(async () => button("Confirm")!.click());
  expect(emit).toHaveBeenCalledWith("demoteHost", { userId: "omar#1" }, expect.any(Function));
});

it("keeps a removed person out, and lists them for every host until one lets them back in", async () => {
  const blocked = new Map<string, string>();
  const listeners = new Map<string, () => void>();
  const sent = vi.fn();
  await openPanel(((event: string, ...args: unknown[]) => {
    const answer = args.pop() as (response: unknown) => void;
    if (event === "admin:getAccessLists") {
      answer({ access: { blockedUserKeys: [...blocked.keys()], names: Object.fromEntries(blocked) } });
      return;
    }
    sent(event, args[0]);
    if (event === "admin:allowUsers") answer({ success: false, error: "Nobody was let in.", code: HAS_TO_ASK_TO_JOIN });
    else {
      blocked.clear();
      answer({ success: true });
    }
  }) as never, listeners);
  const hostsAreTold = () => act(async () => listeners.get("pendingUsersSnapshot")!());

  await open("lena");
  await act(async () => button("Remove")!.click());
  await act(async () => button("Confirm remove")!.click());
  expect(sent).toHaveBeenLastCalledWith("kickUser", { userId: "lena#1", keepOut: true });
  expect(container.textContent).not.toContain("Removed");

  blocked.set("person_lena", "Lena");
  await hostsAreTold();
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Let Lena back in"]')!.click());
  expect(sent.mock.calls.slice(1)).toEqual([
    ["admin:allowUsers", { userKeys: ["person_lena"] }],
    ["admin:unblockUsers", { userKeys: ["person_lena"] }],
  ]);
  await hostsAreTold();
  expect(container.textContent).not.toContain("Removed");
});

it.each([
  [{ error: "Too many admin requests; please retry shortly" }, "Too many admin requests; please retry shortly"],
  [{ success: false, error: "Full.", code: "DECISION_RECORD_FULL" }, "this meeting has reached its limit of host decisions"],
])("tells the host why somebody could not be let back in, who then stays out (%o)", async (refusal, shown) => {
  const sent = vi.fn();
  await openPanel(((event: string, ...args: unknown[]) => {
    const answer = args.pop() as (response: unknown) => void;
    if (event === "admin:getAccessLists") {
      answer({ access: { blockedUserKeys: ["person_lena"], names: { person_lena: "Lena" } } });
      return;
    }
    sent(event);
    answer(refusal);
  }) as never);

  await act(async () => container.querySelector<HTMLElement>('[aria-label="Let Lena back in"]')!.click());
  expect(sent.mock.calls).toEqual([["admin:allowUsers"]]);
  expect(container.textContent).toContain(shown);
});

// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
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

const openPanel = async (emit: Socket["emit"]) => {
  await act(async () =>
    root.render(
      <ParticipantsPanel
        participants={new Map([person("amara#1"), person("omar#1"), person("lena#1")])}
        currentUserId="priya#1"
        onClose={() => {}}
        getDisplayName={(userId) => userId.split("#")[0]}
        socket={{ emit } as Socket}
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
  expect(emit).not.toHaveBeenCalled();
  await act(async () => button("Confirm")!.click());
  expect(emit).toHaveBeenCalledWith("demoteHost", { userId: "omar#1" }, expect.any(Function));
});

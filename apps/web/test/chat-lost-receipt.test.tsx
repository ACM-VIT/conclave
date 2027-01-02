// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import type { ChatMessage } from "../src/app/lib/types";

type Sent = { sendId: string; content: string };
type Receipt = (error: Error | null, answer?: { success: true; message: ChatMessage } | { error: string }) => void;

let root: Root;
let chat: ReturnType<typeof useMeetChat>;
let sent: Sent;
let receipt: Receipt;
const socketRef = {
  current: {
    timeout: () => ({
      emit: (_event: string, data: Sent, answer: Receipt) => {
        sent = data;
        receipt = answer;
      },
    }),
  } as unknown as Socket,
};

function Call({ roomId = "room" }: { roomId?: string }) {
  chat = useMeetChat({
    socketRef,
    roomId,
    isInMeeting: true,
    currentUserId: "omar",
    confirmAiUse: async () => true,
    agreedCompanies: () => [],
    agreeAfterRefusal: async () => false,
  });
  return null;
}

const serverCopy = (): ChatMessage => ({
  id: "m1",
  sendId: sent.sendId,
  userId: "omar",
  displayName: "Omar",
  content: sent.content,
  timestamp: Date.now(),
});
const shown = () => chat.chatMessages.map(({ content }) => content);
const write = (text: string) => act(async () => chat.sendChat(text));
const loseReceipt = () => act(async () => receipt(new Error("operation has timed out")));
const reconnect = () => act(async () => chat.applyChatHistory([serverCopy()]));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Call />));
  await write("I am at the station");
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("takes back the warning once the history shows the message arrived", async () => {
  await loseReceipt();
  expect(shown()).toEqual(['This message may not have been sent: "I am at the station"']);

  await reconnect();
  expect(shown()).toEqual(["I am at the station"]);
});

it("does not warn about a message the history already showed", async () => {
  await write("/clear");
  await reconnect();
  await loseReceipt();
  expect(shown()).toEqual([]);
});

it("keeps a chat cleared when a message was still on its way", async () => {
  await write("/clear");
  await act(async () => receipt(null, { success: true, message: serverCopy() }));
  expect(shown()).toEqual([]);

  await reconnect();
  expect(shown()).toEqual([]);
});

it("does not bring a cleared message back as a warning", async () => {
  await write("/clear");
  await loseReceipt();
  expect(shown()).toEqual([]);
});

it("does not bring a cleared message back as a refusal", async () => {
  await write("/clear");
  await act(async () => receipt(null, { error: "Chat is locked by the host." }));
  expect(shown()).toEqual([]);
});

it("does not warn in the next meeting about a message of the last one", async () => {
  await act(async () => root.render(<Call roomId="another-room" />));
  await loseReceipt();
  expect(shown().filter((text) => text.includes("may not have been sent"))).toEqual([]);
});

it("keeps a cleared warning away", async () => {
  await loseReceipt();
  await write("/clear");
  await reconnect();
  expect(shown()).toEqual([]);
});

it("brings a cleared chat back with a new join of the meeting", async () => {
  await write("/clear");
  await act(async () => root.render(<Call roomId="another-room" />));
  await act(async () => root.render(<Call />));
  await reconnect();
  expect(shown()).toEqual(["I am at the station"]);
});

import type { Socket } from "socket.io-client";
import { expect, it, vi } from "vitest";
import { submitReport } from "../src/app/lib/report";

type Ack = (error: Error | null, answer?: unknown) => void;

const socketAnswering = (answer: (ack: Ack) => void, connected = true) => {
  const emit = vi.fn((_event: string, _request: unknown, ack: Ack) => answer(ack));
  return { emit, socket: { connected, timeout: () => ({ emit }) } as unknown as Socket };
};

const request = {
  target: { kind: "participant", userId: "guest-sam#tab-1" },
  reason: "spam",
} as const;

it("counts a report as sent only when the SFU says so", async () => {
  const { emit, socket } = socketAnswering((ack) => ack(null, { ok: true }));
  expect(await submitReport(socket, request)).toEqual({ ok: true });
  expect(emit).toHaveBeenCalledWith("report:submit", request, expect.any(Function));
});

it.each([
  ["the SFU answers with an error", socketAnswering((ack) => ack(null, { error: "The report was not sent" })).socket],
  ["the SFU answers something else", socketAnswering((ack) => ack(null, { success: true })).socket],
  ["no answer comes", socketAnswering((ack) => ack(new Error("operation has timed out"))).socket],
  ["the call is offline", socketAnswering((ack) => ack(null, { ok: true }), false).socket],
  ["there is no call", null],
])("does not count a report as sent when %s", async (_why, socket) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await submitReport(socket, request)).toEqual({ error: expect.any(String) as string });
});

it("passes on how long the SFU says to wait", async () => {
  const refusal = { error: "Too many reports", retryAfterMs: 60_000 };
  const { socket } = socketAnswering((ack) => ack(null, refusal));
  expect(await submitReport(socket, request)).toEqual(refusal);
});

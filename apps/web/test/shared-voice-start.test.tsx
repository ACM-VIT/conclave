// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSharedVoiceStart } from "../src/app/hooks/useSharedVoiceStart";
import type { RoomAiController } from "../src/app/hooks/useRoomAi";
let root: Root;
let element: HTMLDivElement;
let flow: ReturnType<typeof useSharedVoiceStart>;
let scope = "room-1";
const confirm = vi.fn<(signal: AbortSignal) => Promise<boolean>>();
const ready = vi.fn();
const configure = vi.fn();
function Harness() {
  flow = useSharedVoiceStart(
    { configure } as unknown as RoomAiController,
    scope,
    confirm,
    ready,
  );
  return null;
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scope = "room-1";
  confirm.mockReset().mockResolvedValue(true);
  ready.mockReset();
  configure.mockReset();
  element = document.createElement("div");
  root = createRoot(element);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
it.each(["cancel", "room change", "unmount"])(
  "does not start listening after %s during a delayed key save",
  async (reason) => {
    let acknowledge!: (error: null) => void;
    configure.mockReturnValue(
      new Promise((resolve) => {
        acknowledge = resolve;
      }),
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = flow.start({ apiKey: "sk-fixture", remember: false });
    });
    await act(async () => {
      if (reason === "cancel") flow.cancel();
      if (reason === "room change") {
        scope = "room-2";
        root.render(<Harness />);
      }
      if (reason === "unmount") root.render(null);
    });
    await act(async () => {
      acknowledge(null);
      await pending;
    });
    expect(ready).not.toHaveBeenCalled();
  },
);
it("can retry after cancellation without the old save starting the agent", async () => {
  let old!: (error: null) => void;
  configure
    .mockReturnValueOnce(
      new Promise((resolve) => {
        old = resolve;
      }),
    )
    .mockResolvedValueOnce(null);
  let previous!: Promise<void>;
  await act(async () => {
    previous = flow.start({ apiKey: "sk-old", remember: false });
  });
  await act(async () => flow.cancel());
  await act(async () => flow.start({ apiKey: "sk-new", remember: true }));
  await act(async () => {
    old(null);
    await previous;
  });
  expect(ready).toHaveBeenCalledExactlyOnceWith({ apiKey: "sk-new", remember: true });
});

it.each([
  ["a personal key", { apiKey: "sk-fixture", remember: false }],
  ["the room's key", null],
])("does nothing with %s until the person agrees", async (_, key) => {
  let agree!: (accepted: boolean) => void;
  confirm.mockReturnValue(new Promise((resolve) => void (agree = resolve)));
  configure.mockResolvedValue(null);
  await act(async () => void flow.start(key));
  expect(flow.pending).toBe(false);
  await act(async () => agree(false));
  expect(configure).not.toHaveBeenCalled();
  expect(ready).not.toHaveBeenCalled();

  confirm.mockResolvedValue(true);
  await act(async () => flow.start(key));
  expect(configure).toHaveBeenCalledTimes(key ? 1 : 0);
  expect(ready).toHaveBeenCalledExactlyOnceWith(key);
});
it("takes the question back when the start is cancelled", async () => {
  let question!: AbortSignal;
  confirm.mockImplementation((signal) => {
    question = signal;
    return new Promise(() => {});
  });
  await act(async () => void flow.start(null));
  expect(question.aborted).toBe(false);
  await act(async () => flow.cancel());
  expect(question.aborted).toBe(true);
});

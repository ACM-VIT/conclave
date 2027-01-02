// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encodeEnvelope } from "../../../packages/apps-sdk/src/native-embed/protocol";

type View = { translateX: number; translateY: number; scale: number };
const drawn = vi.hoisted(() => ({ view: null as View | null }));

vi.mock("../../../packages/apps-sdk/src/apps/whiteboard/web/components/WhiteboardCanvas", () => ({
  WhiteboardCanvas: ({ viewport }: { viewport: View }) => {
    drawn.view = viewport;
    return null;
  },
}));

const SCOPE = { callSessionId: "call-4-9c2e7b1a", appSessionId: "app-6f3a1d8e", appId: "whiteboard" };

let size = { width: 402, height: 560 };
let resized: (() => void)[] = [];

const turnTo = (width: number, height: number) =>
  act(async () => {
    size = { width, height };
    for (const notify of resized) notify();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

const middle = () => {
  const view = drawn.view;
  if (!view) throw new Error("the whiteboard drew nothing");
  return {
    x: (size.width / 2 - view.translateX) / view.scale,
    y: (size.height / 2 - view.translateY) / view.scale,
  };
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        resized.push(notify);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ ...size, x: 0, y: 0, top: 0, left: 0, right: size.width, bottom: size.height }) as DOMRect,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resized = [];
});

it("keeps what was in the middle of the whiteboard in the middle when the phone turns", async () => {
  const host = window as unknown as {
    webkit?: unknown;
    conclaveNativeEmbed?: { receive: (raw: string) => void };
  };
  host.webkit = {
    messageHandlers: {
      conclaveApp: {
        postMessage: (raw: string) => {
          const message = JSON.parse(raw) as { type: string; requestId: string };
          if (message.type !== "ready") return;
          const send = (type: string, payload: Record<string, unknown>, requestId: string) =>
            host.conclaveNativeEmbed?.receive(encodeEnvelope(type as never, SCOPE, requestId, payload));
          send("status", { readOnly: false, connection: "live", userId: "me", userName: "Me" }, "n-1");
          send("snapshot", { syncMessage: "", stateVector: "" }, message.requestId);
        },
      },
    },
  };
  window.location.hash = `#v=1&callSessionId=${SCOPE.callSessionId}&appSessionId=${SCOPE.appSessionId}&appId=whiteboard`;
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => {
    await import("../../../packages/apps-sdk/src/native-embed/whiteboard/entry");
  });
  await turnTo(402, 560);
  const before = middle();

  await turnTo(710, 250);
  expect(middle()).toEqual(before);
  await turnTo(0, 0);
  await turnTo(402, 560);
  expect(middle()).toEqual(before);
});

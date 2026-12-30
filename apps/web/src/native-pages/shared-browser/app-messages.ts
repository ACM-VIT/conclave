import type {
  SharedBrowserCursor,
  SharedBrowserInput,
  SharedBrowserPageSize,
} from "@conclave/meeting-core/shared-browser";
import type { Point } from "../../app/lib/shared-browser/page-geometry";

export const PRESSABLE_KEYS = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
} as const;

export type PressableKey = keyof typeof PRESSABLE_KEYS;

export type CursorOwner = { key: number; name: string; color: string };

export type KeyOrder = { type: "key"; key: PressableKey; reach?: "word" | "line"; isExtending?: boolean };

export type AppOrder =
  | { type: "use"; canUse: boolean; isSharer: boolean }
  | { type: "stage"; width: number; height: number }
  | { type: "typing"; isTyping: boolean }
  | { type: "text"; text: string }
  | KeyOrder
  | { type: "selectAll" }
  | { type: "cut"; text: string }
  | { type: "cursorOwners"; owners: CursorOwner[] }
  | { type: "cursors"; cursors: SharedBrowserCursor[] }
  | { type: "zoom"; isIn: boolean }
  | { type: "scroll"; isDown: boolean };

export type PageNews =
  | { type: "ready" }
  | { type: "drawn"; id: number; isDrawn: boolean }
  | ({ type: "shown" } & SharedBrowserPageSize)
  | { type: "lost" }
  | { type: "failed" }
  | ({ type: "resize" } & SharedBrowserPageSize)
  | { type: "tapped" }
  | { type: "held" }
  | ({ type: "menu" } & Point);

export type AppLink = {
  tell: (news: PageNews) => void;
  send: (inputs: SharedBrowserInput[]) => void;
  listen: (onOrder: (order: AppOrder) => void) => void;
};

type Port = { postMessage: (message: string) => void; onmessage?: (event: MessageEvent<string>) => void };

declare global {
  interface Window {
    conclaveBrowserPage?: Port;
    conclaveBrowserInput?: Port;
    conclaveBrowserOrder?: (order: AppOrder) => void;
    webkit?: { messageHandlers?: Record<string, Port | undefined> };
  }
}

const portNamed = (name: "conclaveBrowserPage" | "conclaveBrowserInput"): Port => {
  const port = window[name] ?? window.webkit?.messageHandlers?.[name];
  if (!port) throw new Error("This page only works inside the Conclave app");
  return port;
};

export const connectToApp = (): AppLink => {
  const page = portNamed("conclaveBrowserPage");
  const input = portNamed("conclaveBrowserInput");
  return {
    tell: (news) => page.postMessage(JSON.stringify(news)),
    send: (inputs) => input.postMessage(JSON.stringify(inputs)),
    listen: (onOrder) => {
      window.conclaveBrowserOrder = onOrder;
      page.onmessage = ({ data }) => onOrder(JSON.parse(data) as AppOrder);
    },
  };
};

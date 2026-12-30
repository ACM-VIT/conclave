import type {
  BrowserAgentAction,
  BrowserAgentObservation,
  KitesurfStatus,
  PageFacts,
  PageInput,
  PageSize,
} from "@conclave/shared-browser/kitesurf";

export const MAX_RENDERERS = 8;

export type EngineSettings = {
  accountId: string;
  apiToken: string;
  baseUrl?: string;
  timeoutMs: number;
  idleTimeoutMs: number;
};

export type EngineAnswers = {
  launch: void;
  close: void;
  selection: string;
  observe: BrowserAgentObservation;
  perform: void;
};

export type EngineQuestion =
  | { type: "launch"; room: string; launch: number; address: string; size: PageSize }
  | { type: "close"; room: string }
  | { type: "selection"; room: string }
  | { type: "observe"; room: string }
  | { type: "perform"; room: string; action: BrowserAgentAction };

export type EngineOrder =
  | { type: "navigate"; room: string; address: string }
  | { type: "control"; room: string; action: "back" | "forward" | "reload" }
  | { type: "resize"; room: string; size: PageSize }
  | { type: "inputs"; room: string; inputs: PageInput[] }
  | { type: "touch"; room: string }
  | { type: "join"; room: string; viewer: string }
  | { type: "leave"; room: string; viewer: string }
  | { type: "drawn"; room: string; viewer: string; isDrawn: boolean };

export type ToEngine = EngineOrder | (EngineQuestion & { call: number });

export type RoomNews =
  | { type: "status"; status: KitesurfStatus }
  | { type: "facts"; facts: PageFacts }
  | { type: "renderer"; sha256: string }
  | { type: "frame"; viewers: string[]; message: Uint8Array<ArrayBuffer> }
  | { type: "idle" }
  | { type: "problem"; message: string };

export type EngineNews =
  | (RoomNews & { room: string; launch: number })
  | { type: "rendererFile"; sha256: string; compressed: Uint8Array }
  | { type: "font"; name: string };

export type FromEngine =
  | EngineNews
  | { type: "answer"; call: number; value: unknown }
  | { type: "failure"; call: number; message: string };

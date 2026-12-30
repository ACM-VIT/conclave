import type {
  SharedBrowserAccess,
  SharedBrowserAction,
  SharedBrowserCursor,
  SharedBrowserCursorOwner,
  SharedBrowserInput,
  SharedBrowserPageSize,
  SharedBrowserReply,
  SharedBrowserSelection,
} from "@conclave/meeting-core/shared-browser";
import type { Socket } from "socket.io-client";

export type FrameListener = (message: ArrayBuffer, onDrawn: (isDrawn: boolean) => void) => void;

export type CursorListener = {
  onOwners: (owners: SharedBrowserCursorOwner[]) => void;
  onCursors: (cursors: SharedBrowserCursor[]) => void;
};

export type SharedBrowserLink = {
  assetsUrl: () => string | null;
  watch: (onFrame: FrameListener) => () => void;
  watchCursors: (listener: CursorListener) => () => void;
  send: (inputs: SharedBrowserInput[]) => void;
  resize: (size: SharedBrowserPageSize) => void;
  copy: () => Promise<string>;
  navigate: (url: string) => Promise<SharedBrowserReply>;
  control: (action: SharedBrowserAction) => Promise<SharedBrowserReply>;
  setAccess: (access: SharedBrowserAccess) => Promise<SharedBrowserReply>;
};

const ANSWER_TIMEOUT_MS = 10_000;
const WATCH_AGAIN_AFTER_MS = 2_000;
const NO_ANSWER = { error: "The meeting server did not answer. Try again." };

export const createSharedBrowserLink = (
  socket: () => Socket | null,
  assetsUrl: () => string | null,
): SharedBrowserLink => {
  const ask = async <Reply = SharedBrowserReply>(
    event: string,
    ...payload: unknown[]
  ): Promise<Reply | { error: string }> => {
    const line = socket();
    if (!line?.connected) return NO_ANSWER;
    try {
      return (await line.timeout(ANSWER_TIMEOUT_MS).emitWithAck(event, ...payload)) as Reply;
    } catch {
      return NO_ANSWER;
    }
  };

  const tell = (event: string, payload: unknown) => {
    const line = socket();
    if (line?.connected) line.emit(event, payload);
  };

  return {
    assetsUrl,
    watch: (onFrame) => {
      const line = socket();
      if (!line) return () => undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let isWatching = true;
      const start = async () => {
        const answer = await ask("browser:watch");
        if (isWatching && "error" in answer) timer = setTimeout(() => void start(), WATCH_AGAIN_AFTER_MS);
      };
      line.on("browser:frame", onFrame);
      void start();
      return () => {
        isWatching = false;
        clearTimeout(timer);
        line.off("browser:frame", onFrame);
        line.emit("browser:unwatch");
      };
    },
    watchCursors: ({ onOwners, onCursors }) => {
      const line = socket();
      line?.on("browser:cursorOwners", onOwners);
      line?.on("browser:cursors", onCursors);
      return () => {
        line?.off("browser:cursorOwners", onOwners);
        line?.off("browser:cursors", onCursors);
      };
    },
    send: (inputs) => tell("browser:input", inputs),
    resize: (size) => tell("browser:resize", size),
    copy: async () => {
      const answer = await ask<SharedBrowserSelection>("browser:copy");
      if ("error" in answer || !answer.text) throw new Error("Nothing is selected on the page");
      return answer.text;
    },
    navigate: (url) => ask("browser:navigate", { url }),
    control: (action) => ask("browser:control", { action }),
    setAccess: (access) => ask("browser:setAccess", { access }),
  };
};

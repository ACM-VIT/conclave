import { z } from "zod";

export const SHARED_BROWSER_MAX_ADDRESS_LENGTH = 2048;
export const SHARED_BROWSER_MAX_TEXT_LENGTH = 20_000;
export const SHARED_BROWSER_MAX_INPUTS = 64;

const MAX_SELECTION_LENGTH = 100_000;
const ENGINE_MAX_WIDTH = 2560;
const ENGINE_MAX_HEIGHT = 1440;
const PAGE_MIN_WIDTH = 1280;
const PAGE_MAX_WIDTH = 1920;
const PAGE_MIN_HEIGHT = 360;
const PAGE_MAX_PIXEL_RATIO = 1.5;

export const sharedBrowserAddress = z.object({
  url: z.string().trim().min(1).max(SHARED_BROWSER_MAX_ADDRESS_LENGTH),
});

export const sharedBrowserPageSize = z.object({
  width: z.number().int().min(320).max(ENGINE_MAX_WIDTH),
  height: z.number().int().min(PAGE_MIN_HEIGHT).max(ENGINE_MAX_HEIGHT),
});

export const sharedBrowserControl = z.object({
  action: z.enum(["back", "forward", "reload"]),
});

export const sharedBrowserAccessChange = z.object({
  access: z.enum(["everyone", "sharer"]),
});

const point = {
  x: z.number().min(0).max(ENGINE_MAX_WIDTH),
  y: z.number().min(0).max(ENGINE_MAX_HEIGHT),
};
const buttons = z.number().int().min(0).max(31);
const modifiers = z.number().int().min(0).max(15);
const wheelDelta = z.number().min(-10_000).max(10_000);
const press = {
  ...point,
  button: z.enum(["left", "middle", "right"]),
  buttons,
  clickCount: z.number().int().min(1).max(3),
  modifiers,
};

export const sharedBrowserInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("move"), ...point, buttons, modifiers }),
  z.object({ type: z.literal("down"), ...press }),
  z.object({ type: z.literal("up"), ...press }),
  z.object({
    type: z.literal("wheel"),
    ...point,
    deltaX: wheelDelta,
    deltaY: wheelDelta,
    modifiers,
  }),
  z.object({
    type: z.literal("key"),
    action: z.enum(["down", "up"]),
    key: z.string().max(32),
    code: z.string().max(32),
    keyCode: z.number().int().min(0).max(255),
    text: z.string().max(8),
    modifiers,
  }),
  z.object({
    type: z.literal("text"),
    text: z.string().min(1).max(SHARED_BROWSER_MAX_TEXT_LENGTH),
  }),
  z.object({ type: z.literal("selectAll") }),
  z.object({ type: z.literal("cut"), text: z.string().min(1).max(MAX_SELECTION_LENGTH) }),
  z.object({ type: z.literal("leave") }),
]);

export const sharedBrowserInputs = z
  .array(sharedBrowserInput)
  .min(1)
  .max(SHARED_BROWSER_MAX_INPUTS);

export type SharedBrowserInput = z.infer<typeof sharedBrowserInput>;
export type SharedBrowserPageSize = z.infer<typeof sharedBrowserPageSize>;
export type SharedBrowserAction = z.infer<typeof sharedBrowserControl>["action"];
export type SharedBrowserAccess = z.infer<typeof sharedBrowserAccessChange>["access"];
export type SharedBrowserProvider = "chromium" | "kitesurf";
export type SharedBrowserStatus = "starting" | "live" | "reconnecting" | "failed";

export type SharedBrowserPage = {
  status: SharedBrowserStatus;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  access: SharedBrowserAccess;
  renderer: string | null;
};

export type SharedBrowserState = {
  active: boolean;
  url?: string;
  noVncUrl?: string;
  controllerUserId?: string;
  provider?: SharedBrowserProvider;
  page?: SharedBrowserPage;
  roomId?: string;
};

export type SharedBrowserCursorOwner = { key: number; userId: string; color: string };

export type SharedBrowserCursor = [
  ownerKey: number,
  x: number,
  y: number,
  presses: number,
  isTyping: 0 | 1,
];

export type SharedBrowserReply = { success: true } | { error: string };

export type SharedBrowserSelection = { text: string } | { error: string };

export const mayUseSharedBrowser = (
  browser: { access: SharedBrowserAccess; controllerUserId?: string },
  person: { userId: string; isObserver: boolean },
): boolean =>
  !person.isObserver &&
  (browser.access === "everyone" || browser.controllerUserId === person.userId);

const clamp = (value: number, min: number, max: number): number =>
  Math.round(Math.min(Math.max(value, min), max));

export const pageSizeForStage = (
  stage: { width: number; height: number },
  pixelRatio: number,
): SharedBrowserPageSize => {
  const width = clamp(
    stage.width * Math.min(pixelRatio, PAGE_MAX_PIXEL_RATIO),
    PAGE_MIN_WIDTH,
    PAGE_MAX_WIDTH,
  );
  return {
    width,
    height: clamp((width * stage.height) / stage.width, PAGE_MIN_HEIGHT, ENGINE_MAX_HEIGHT),
  };
};

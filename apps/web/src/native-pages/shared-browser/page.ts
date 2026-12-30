import {
  pageSizeForStage,
  SHARED_BROWSER_MAX_TEXT_LENGTH,
  type SharedBrowserPageSize,
} from "@conclave/meeting-core/shared-browser";
import { CursorLayer } from "../../app/lib/shared-browser/cursor-layer";
import { InputLine } from "../../app/lib/shared-browser/input-line";
import { planKey, releaseOf } from "../../app/lib/shared-browser/page-keys";
import type { PainterNews, PainterOrder } from "../../app/lib/shared-browser/painter-messages";
import type { SceneArea } from "../../app/lib/shared-browser/scene-area";
import { connectToApp, PRESSABLE_KEYS, type AppOrder, type KeyOrder } from "./app-messages";
import { nameCursors } from "./cursor-names";
import { readFrames } from "./frames";
import { PageView } from "./page-view";
import { attachTouchInput } from "./touch-input";
import { TypingZoom } from "./typing-zoom";

declare const PAINTER_SOURCE: string;

const TELL_SIZE_AFTER_MS = 250;
const ZOOM_STEP = 1.5;
const SCROLL_STEP = 0.8;
const LOOK_AFTER_MS = 120;
const CLOSE_UP_FROM = 1.05;

const app = connectToApp();
const stage = document.createElement("div");
const paper = document.createElement("div");
const canvas = document.createElement("canvas");
const closeUp = document.createElement("canvas");
const pointers = document.createElement("div");
stage.className = "stage";
paper.className = "paper";
closeUp.hidden = true;
pointers.className = "cursors";
pointers.setAttribute("aria-hidden", "true");
paper.append(canvas, closeUp);
stage.append(paper, pointers);
document.body.append(stage);

const closeUpContext = closeUp.getContext("bitmaprenderer", { alpha: false });
const view = new PageView();
const typing = new TypingZoom(view);
const line = new InputLine(app.send);
const cursors = new CursorLayer(pointers, () =>
  view.isReady ? { page: { ...view.shown, left: 0, top: 0 }, visible: view.visible } : null,
);

let canUse = false;
let isSharer = false;
let isTyping = false;
let fullStage: { width: number; height: number } | null = null;
let toldSize = "";
let sizeTimer: ReturnType<typeof setTimeout> | undefined;
let lookTimer: ReturnType<typeof setTimeout> | undefined;

const showView = (isGlide: boolean) => {
  if (!view.isReady) return;
  const { left, top, scale } = view.shown;
  paper.classList.toggle("gliding", isGlide);
  pointers.classList.toggle("gliding", isGlide);
  paper.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${scale})`;
  pointers.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  cursors.place();
  clearTimeout(lookTimer);
  lookTimer = setTimeout(look, LOOK_AFTER_MS);
};

const closeUpOf = (scale: number): SceneArea => {
  const { left, top, width, height } = view.visible;
  const { scale: shownScale } = view.shown;
  return {
    left: left / shownScale,
    top: top / shownScale,
    width: Math.floor((width * scale) / shownScale) / scale,
    height: Math.floor((height * scale) / shownScale) / scale,
    scale,
  };
};

const look = () => {
  const { clientWidth } = stage;
  if (clientWidth === 0) return;
  const pixelRatio = window.devicePixelRatio;
  const { width, scale } = view.shown;
  const room = { width: clientWidth * pixelRatio, height: Number.POSITIVE_INFINITY };
  const isCloser = view.isReady && width > clientWidth * CLOSE_UP_FROM;
  order({ type: "look", room, closeUp: isCloser ? closeUpOf(scale * pixelRatio) : null }, []);
};

const showCloseUp = ({ closeUp: news }: Extract<PainterNews, { type: "closeUp" }>) => {
  closeUp.hidden = news === null;
  if (!news) return;
  const { area, picture } = news;
  closeUp.width = picture.width;
  closeUp.height = picture.height;
  Object.assign(closeUp.style, {
    left: `${area.left}px`,
    top: `${area.top}px`,
    width: `${area.width}px`,
    height: `${area.height}px`,
  });
  closeUpContext?.transferFromImageBitmap(picture);
};

const tellSize = () => {
  if (!isSharer || !fullStage) return;
  const size = pageSizeForStage(fullStage);
  const told = `${size.width}x${size.height}`;
  if (told === toldSize) return;
  toldSize = told;
  app.tell({ type: "resize", ...size });
};

const tellSizeSoon = () => {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(tellSize, toldSize ? TELL_SIZE_AFTER_MS : 0);
};

const touch = attachTouchInput({
  stage,
  view,
  line,
  canUse: () => canUse,
  onMoved: showView,
  onTapped: (point) => {
    typing.aim(point);
    showView(true);
  },
  onTappedPast: () => app.tell({ type: "tapped" }),
  onHeld: () => app.tell({ type: "held" }),
  onMenu: ({ x, y }) => app.tell({ type: "menu", x, y }),
});

const showPage = (size: SharedBrowserPageSize) => {
  const known = view.pageSize;
  view.setPage(size);
  canvas.style.width = `${size.width}px`;
  canvas.style.height = `${size.height}px`;
  showView(false);
  if (known?.width !== size.width || known.height !== size.height) app.tell({ type: "shown", ...size });
};

const type = (text: string) => {
  if (!canUse) return;
  for (let start = 0; start < text.length; start += SHARED_BROWSER_MAX_TEXT_LENGTH) {
    line.push({ type: "text", text: text.slice(start, start + SHARED_BROWSER_MAX_TEXT_LENGTH) });
  }
};

const pressKey = ({ key, reach, isExtending = false }: KeyOrder) => {
  if (!canUse) return;
  const [altKey, metaKey] = [reach === "word", reach === "line"];
  const press = { key, code: key, keyCode: PRESSABLE_KEYS[key], altKey, metaKey, ctrlKey: false, shiftKey: isExtending };
  const plan = planKey({ ...press, isAltGraph: false }, true);
  if (plan.type === "press") line.push(plan.input, releaseOf(plan.input));
};

const follow = (order: AppOrder) => {
  switch (order.type) {
    case "use":
      if (canUse && !order.canUse) touch.release();
      canUse = order.canUse;
      if (isSharer !== order.isSharer) toldSize = "";
      isSharer = order.isSharer;
      tellSizeSoon();
      return;
    case "stage":
      fullStage = { width: order.width, height: order.height };
      tellSizeSoon();
      return;
    case "typing":
      isTyping = order.isTyping;
      if (isTyping) typing.start();
      else typing.end();
      showView(true);
      return;
    case "zoom":
      touch.zoomBy(order.isIn ? ZOOM_STEP : 1 / ZOOM_STEP);
      return;
    case "scroll":
      touch.scrollBy({ x: 0, y: stage.clientHeight * (order.isDown ? -SCROLL_STEP : SCROLL_STEP) });
      return;
    case "text":
      type(order.text);
      return;
    case "key":
      pressKey(order);
      return;
    case "selectAll":
      if (canUse) line.push({ type: "selectAll" });
      return;
    case "cut":
      if (canUse) line.push({ type: "cut", text: order.text });
      return;
    case "cursorOwners":
      nameCursors(pointers, order.owners);
      cursors.place();
      return;
    case "cursors":
      pointers.classList.remove("gliding");
      cursors.show(order.cursors);
  }
};

new ResizeObserver(() => {
  view.setStage({ width: stage.clientWidth, height: stage.clientHeight });
  if (isTyping) typing.follow();
  showView(false);
}).observe(stage);

const painter = new Worker(URL.createObjectURL(new Blob([PAINTER_SOURCE], { type: "text/javascript" })));
const order = (message: PainterOrder, transfer: Transferable[]) => painter.postMessage(message, transfer);

painter.onerror = () => app.tell({ type: "failed" });
painter.onmessage = ({ data: news }: MessageEvent<PainterNews>) => {
  switch (news.type) {
    case "drawn":
      app.tell(news);
      return;
    case "size":
      showPage({ width: news.width, height: news.height });
      return;
    case "closeUp":
      showCloseUp(news);
      return;
    case "lost":
    case "failed":
      app.tell(news);
  }
};

const surface = canvas.transferControlToOffscreen();
order(
  {
    type: "start",
    canvas: surface,
    assetsUrl: location.href,
    rendererSha256: new URLSearchParams(location.search).get("renderer") ?? "",
  },
  [surface],
);
look();
void readFrames(({ id, message }) => order({ type: "frame", id, message }, [message]));

app.listen(follow);
app.tell({ type: "ready" });

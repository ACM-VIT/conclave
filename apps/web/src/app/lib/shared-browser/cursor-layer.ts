import type { SharedBrowserCursor } from "@conclave/meeting-core/shared-browser";
import type { Box, Point } from "./page-geometry";

const TAG_LEFT = 12;
const TAG_BELOW = 17;
const TAG_GAP = 3;
const SHORTEST_PACE_MS = 50;
const LONGEST_PACE_MS = 250;
const REST_MS = 500;
const GLIDE = 1.5;

export type CursorView = { page: Box & { scale: number }; visible: Box };

const clamp = (value: number, min: number, max: number) => Math.max(Math.min(value, max), min);

const overlaps = (left: Box, right: Box) =>
  left.left < right.left + right.width &&
  right.left < left.left + left.width &&
  left.top < right.top + right.height &&
  right.top < left.top + left.height;

export const placeTag = (
  tip: Point,
  tag: { width: number; height: number },
  visible: Box,
  placed: readonly Box[],
): Box => {
  const left = clamp(tip.x + TAG_LEFT, visible.left, visible.left + visible.width - tag.width);
  const from = clamp(tip.y, visible.top, visible.top + visible.height);
  const step = tag.height + TAG_GAP;
  const steps = [...Array(placed.length + 1).keys()];
  const tops = [
    ...steps.map((count) => from + TAG_BELOW + count * step),
    ...steps.map((count) => from - (count + 1) * step),
  ];
  const spots = tops.map((top) => ({ left, top, ...tag }));
  const isFree = (spot: Box) =>
    spot.top >= visible.top &&
    spot.top + spot.height <= visible.top + visible.height &&
    !placed.some((other) => overlaps(spot, other));
  return spots.find(isFree) ?? spots[0];
};

const translate = (x: number, y: number) => `translate(${Math.round(x)}px, ${Math.round(y)}px)`;

const showPress = (element: HTMLElement) =>
  element.firstElementChild?.animate([{ transform: "scale(0.7)" }, { transform: "scale(1)" }], {
    duration: 220,
    easing: "ease-out",
  });

export class CursorLayer {
  private cursors = new Map<number, SharedBrowserCursor>();
  private heardAt = Number.NEGATIVE_INFINITY;
  private pace = SHORTEST_PACE_MS;

  constructor(
    private readonly layer: HTMLElement,
    private readonly view: () => CursorView | null,
  ) {}

  show(cursors: readonly SharedBrowserCursor[]): void {
    const now = performance.now();
    const gap = now - this.heardAt;
    this.heardAt = now;
    if (gap < REST_MS) this.pace += (clamp(gap, SHORTEST_PACE_MS, LONGEST_PACE_MS) - this.pace) / 4;
    this.cursors = new Map(cursors.map((cursor) => [cursor[0], cursor]));
    this.place(this.pace * GLIDE);
  }

  place(glideMs = 0): void {
    const view = this.view();
    if (!view) return;
    const { page, visible } = view;
    const elements = [...this.layer.children] as HTMLElement[];
    const drawn = elements.flatMap((element) => {
      const cursor = this.cursors.get(Number(element.dataset.cursor));
      element.toggleAttribute("data-typing", cursor?.[4] === 1);
      if (cursor) return [{ element, cursor }];
      element.removeAttribute("data-shown");
      delete element.dataset.presses;
      return [];
    });
    const measured = drawn.map(({ element, cursor }) => {
      const tag = element.lastElementChild as HTMLElement;
      return { element, cursor, tag, tagSize: { width: tag.offsetWidth, height: tag.offsetHeight } };
    });
    const placed: Box[] = [];
    for (const { element, cursor, tag, tagSize } of measured) {
      const [, x, y, presses] = cursor;
      const tip = { x: page.left + x * page.scale, y: page.top + y * page.scale };
      const spot = placeTag(tip, tagSize, visible, placed);
      placed.push(spot);
      const isMoving = element.hasAttribute("data-shown");
      element.style.setProperty("--glide", `${isMoving ? Math.round(glideMs) : 0}ms`);
      element.style.transform = translate(tip.x, tip.y);
      tag.style.transform = translate(spot.left - tip.x, spot.top - tip.y);
      element.setAttribute("data-shown", "");
      if (presses > Number(element.dataset.presses ?? 0)) showPress(element);
      element.dataset.presses = String(presses);
    }
  }
}

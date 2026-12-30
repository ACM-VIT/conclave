import type { SharedBrowserCursor, SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import { fitPage, type Box, type Point } from "./page-geometry";

const TAG_LEFT = 12;
const TAG_BELOW = 17;
const TAG_GAP = 3;
const SHORTEST_PACE_MS = 50;
const LONGEST_PACE_MS = 250;
const REST_MS = 500;
const GLIDE = 1.5;

const clamp = (value: number, min: number, max: number) => Math.max(Math.min(value, max), min);

const overlaps = (left: Box, right: Box) =>
  left.left < right.left + right.width &&
  right.left < left.left + left.width &&
  left.top < right.top + right.height &&
  right.top < left.top + left.height;

export const placeTag = (
  tip: Point,
  tag: { width: number; height: number },
  page: Box,
  placed: readonly Box[],
): Box => {
  const left = clamp(tip.x + TAG_LEFT, page.left, page.left + page.width - tag.width);
  const step = tag.height + TAG_GAP;
  const steps = [...Array(placed.length + 1).keys()];
  const tops = [
    ...steps.map((count) => tip.y + TAG_BELOW + count * step),
    ...steps.map((count) => tip.y - (count + 1) * step),
  ];
  const spots = tops.map((top) => ({ left, top, ...tag }));
  const isFree = (spot: Box) =>
    spot.top >= page.top &&
    spot.top + spot.height <= page.top + page.height &&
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
    private readonly pageSize: () => SharedBrowserPageSize | null,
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
    const size = this.pageSize();
    if (!size) return;
    const elements = [...this.layer.children] as HTMLElement[];
    const drawn = elements.flatMap((element) => {
      const cursor = this.cursors.get(Number(element.dataset.cursor));
      element.toggleAttribute("data-typing", cursor?.[4] === 1);
      if (cursor) return [{ element, cursor }];
      element.removeAttribute("data-shown");
      delete element.dataset.presses;
      return [];
    });
    const { clientWidth: width, clientHeight: height } = this.layer;
    const page = fitPage({ left: 0, top: 0, width, height }, size);
    const measured = drawn.map(({ element, cursor }) => {
      const tag = element.lastElementChild as HTMLElement;
      return { element, cursor, tag, tagSize: { width: tag.offsetWidth, height: tag.offsetHeight } };
    });
    const placed: Box[] = [];
    for (const { element, cursor, tag, tagSize } of measured) {
      const [, x, y, presses] = cursor;
      const tip = { x: page.left + x * page.scale, y: page.top + y * page.scale };
      const spot = placeTag(tip, tagSize, page, placed);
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

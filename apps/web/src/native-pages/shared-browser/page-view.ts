import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import { pagePoint, type Box, type Point } from "../../app/lib/shared-browser/page-geometry";

const READING_SCALE = 0.8;
const MAX_READING_SCALE = 1.2;
const MAX_SCALE = 2.5;
const SNAP_TO_FIT = 0.03;
const REVEAL_MARGIN = 24;

type Size = { width: number; height: number };
type Placement = { scale: number; left: number; top: number; isFitted: boolean };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const place = (offset: number, length: number, room: number) =>
  length <= room ? (room - length) / 2 : clamp(offset, room - length, 0);

export class PageView {
  private page: SharedBrowserPageSize | null = null;
  private stage: Size = { width: 0, height: 0 };
  private placement: Placement = { scale: 1, left: 0, top: 0, isFitted: true };

  get pageSize(): SharedBrowserPageSize | null {
    return this.page;
  }

  get isReady(): boolean {
    return this.page !== null && this.stage.width > 0 && this.stage.height > 0;
  }

  get isFitted(): boolean {
    return this.placement.isFitted;
  }

  get shown(): Box & { scale: number } {
    const { scale, left, top } = this.placement;
    return {
      left,
      top,
      scale,
      width: (this.page?.width ?? 0) * scale,
      height: (this.page?.height ?? 0) * scale,
    };
  }

  get visible(): Box {
    const { left, top, width, height } = this.shown;
    const from = { left: Math.max(-left, 0), top: Math.max(-top, 0) };
    return {
      ...from,
      width: Math.min(width, this.stage.width - left) - from.left,
      height: Math.min(height, this.stage.height - top) - from.top,
    };
  }

  get readingScale(): number {
    return clamp(this.fitScale * 2, READING_SCALE, MAX_READING_SCALE);
  }

  setPage(page: SharedBrowserPageSize): void {
    this.change(() => {
      this.page = page;
    });
  }

  setStage(stage: Size): void {
    this.change(() => {
      this.stage = stage;
    });
  }

  fit(): void {
    this.placement = { scale: this.fitScale, left: 0, top: 0, isFitted: true };
    this.settle();
  }

  pointAt(place: Point): Point | null {
    return this.page && pagePoint(place, this.shown, this.page);
  }

  pan(delta: Point): Point {
    const { left, top } = this.placement;
    this.placement.left += delta.x;
    this.placement.top += delta.y;
    this.settle();
    return {
      x: delta.x - (this.placement.left - left),
      y: delta.y - (this.placement.top - top),
    };
  }

  zoom(scale: number, held: Point, target: Point = held): void {
    if (!this.isReady) return;
    const next = clamp(scale, this.minScale, Math.max(MAX_SCALE, this.fitScale));
    const isFitted = Math.abs(next / this.fitScale - 1) < SNAP_TO_FIT;
    const ratio = (isFitted ? this.fitScale : next) / this.placement.scale;
    this.placement = {
      scale: this.placement.scale * ratio,
      left: target.x - (held.x - this.placement.left) * ratio,
      top: target.y - (held.y - this.placement.top) * ratio,
      isFitted,
    };
    this.settle();
  }

  reveal(point: Point): void {
    const { scale, left, top } = this.placement;
    const inside = (offset: number, at: number, room: number) =>
      clamp(offset + at * scale, REVEAL_MARGIN, Math.max(REVEAL_MARGIN, room - REVEAL_MARGIN)) - at * scale;
    this.placement.left = inside(left, point.x, this.stage.width);
    this.placement.top = inside(top, point.y, this.stage.height);
    this.settle();
  }

  get centre(): Point {
    return { x: this.stage.width / 2, y: this.stage.height / 2 };
  }

  private get fitScale(): number {
    return this.page ? this.stage.width / this.page.width : 1;
  }

  private get minScale(): number {
    return this.page ? Math.min(this.fitScale, this.stage.height / this.page.height) : 1;
  }

  private change(apply: () => void): void {
    const wasReady = this.isReady;
    const middle = this.centre;
    const { scale, left, top, isFitted } = this.placement;
    apply();
    if (!this.isReady) return;
    if (!wasReady || isFitted) {
      this.placement.scale = this.fitScale;
      this.placement.isFitted = true;
      this.settle();
      return;
    }
    const centre = this.centre;
    this.placement.left = left + centre.x - middle.x;
    this.placement.top = top + centre.y - middle.y;
    this.placement.scale = clamp(scale, this.minScale, Math.max(MAX_SCALE, this.fitScale));
    this.settle();
  }

  private settle(): void {
    const { width, height, left, top } = this.shown;
    this.placement.left = place(left, width, this.stage.width);
    this.placement.top = place(top, height, this.stage.height);
  }
}

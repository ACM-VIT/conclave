import type { Point } from "../../app/lib/shared-browser/page-geometry";
import type { PageView } from "./page-view";

export class TypingZoom {
  private target: Point | null = null;
  private zoomedTo: number | null = null;

  constructor(private readonly view: PageView) {}

  aim(point: Point): void {
    this.target = point;
    if (this.zoomedTo !== null) this.follow();
  }

  start(): void {
    const { view, target } = this;
    if (!target || !view.isFitted || view.shown.scale >= view.readingScale) return;
    const { left, top, scale } = view.shown;
    const place = { x: left + target.x * scale, y: top + target.y * scale };
    view.zoom(view.readingScale, place, view.centre);
    this.zoomedTo = view.shown.scale;
  }

  follow(): void {
    if (this.target) this.view.reveal(this.target);
  }

  end(): void {
    if (this.zoomedTo === this.view.shown.scale) this.view.fit();
    this.zoomedTo = null;
  }
}

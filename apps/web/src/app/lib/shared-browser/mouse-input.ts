import type { SharedBrowserInput } from "@conclave/meeting-core/shared-browser";
import type { InputLine } from "./input-line";
import type { Point } from "./page-geometry";
import { ALT, CONTROL, SHIFT } from "./page-keys";

type Button = Extract<SharedBrowserInput, { type: "down" }>["button"];
type Press = { button: Button; client: Point; at: number; clickCount: number };

export type MouseSpot = { point: Point; isInside: boolean };

const BUTTONS: readonly Button[] = ["left", "middle", "right"];
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_DISTANCE = 4;

const isNear = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y) <= MULTI_CLICK_DISTANCE;

export class MouseInput {
  private held: Press | null = null;
  private lastPress: Press | null = null;
  private lastPoint: Point = { x: 0, y: 0 };
  private isPointing = false;

  constructor(
    private readonly line: InputLine,
    private readonly locate: (event: MouseEvent) => MouseSpot | null,
    private readonly holdsControl: (event: MouseEvent) => boolean,
  ) {}

  get isHeld(): boolean {
    return this.held !== null;
  }

  modifiersOf(event: MouseEvent): number {
    return (event.altKey ? ALT : 0) | (this.holdsControl(event) ? CONTROL : 0) | (event.shiftKey ? SHIFT : 0);
  }

  press(event: MouseEvent): boolean {
    const button = BUTTONS[event.button];
    const spot = this.locate(event);
    if (!button || !spot?.isInside) return false;
    this.isPointing = true;
    if (this.held) return true;
    const press = { button, client: { x: event.clientX, y: event.clientY }, at: event.timeStamp };
    this.held = { ...press, clickCount: this.clickCountOf(press) };
    this.lastPress = this.held;
    this.lastPoint = spot.point;
    this.line.push({
      type: "down",
      ...spot.point,
      button,
      buttons: event.buttons,
      clickCount: this.held.clickCount,
      modifiers: this.modifiersOf(event),
    });
    return true;
  }

  move(event: MouseEvent): void {
    const spot = this.locate(event);
    if (!spot) return;
    if (!spot.isInside && !this.held) {
      this.leave();
      return;
    }
    this.isPointing = true;
    this.lastPoint = spot.point;
    this.line.push({ type: "move", ...spot.point, buttons: event.buttons, modifiers: this.modifiersOf(event) });
  }

  lift(event: MouseEvent): void {
    if (event.buttons === 0) this.release(this.modifiersOf(event));
  }

  release(modifiers = 0): void {
    if (!this.held) return;
    const { button, clickCount } = this.held;
    this.held = null;
    this.line.push({ type: "up", ...this.lastPoint, button, buttons: 0, clickCount, modifiers });
  }

  leave(): void {
    if (this.held || !this.isPointing) return;
    this.isPointing = false;
    this.line.push({ type: "leave" });
  }

  close(): void {
    this.release();
    this.leave();
  }

  private clickCountOf({ button, client, at }: Omit<Press, "clickCount">): number {
    const last = this.lastPress;
    const isRepeat = last?.button === button && at - last.at <= MULTI_CLICK_MS && isNear(last.client, client);
    return isRepeat ? (last.clickCount % 3) + 1 : 1;
  }
}

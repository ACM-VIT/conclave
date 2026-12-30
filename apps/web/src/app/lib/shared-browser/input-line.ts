import type { SharedBrowserInput } from "@conclave/meeting-core/shared-browser";

const FLUSH_MS = 16;
const MAX_WHEEL = 10_000;

const withinLimit = (delta: number) => Math.min(Math.max(delta, -MAX_WHEEL), MAX_WHEEL);

const limitWheel = (input: SharedBrowserInput): SharedBrowserInput =>
  input.type === "wheel"
    ? { ...input, deltaX: withinLimit(input.deltaX), deltaY: withinLimit(input.deltaY) }
    : input;

const join = (
  last: SharedBrowserInput | undefined,
  next: SharedBrowserInput,
): SharedBrowserInput | null => {
  if (last?.type === "move" && next.type === "move") return next;
  if (last?.type === "wheel" && next.type === "wheel" && last.modifiers === next.modifiers) {
    return {
      ...next,
      deltaX: last.deltaX + next.deltaX,
      deltaY: last.deltaY + next.deltaY,
    };
  }
  return null;
};

export class InputLine {
  private waiting: SharedBrowserInput[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly send: (inputs: SharedBrowserInput[]) => void) {}

  push(...inputs: SharedBrowserInput[]): void {
    for (const input of inputs) {
      const joined = join(this.waiting.at(-1), input);
      if (joined) this.waiting[this.waiting.length - 1] = limitWheel(joined);
      else this.waiting.push(limitWheel(input));
    }
    if (inputs.some(({ type }) => type !== "move" && type !== "wheel")) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  close(): void {
    this.flush();
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const inputs = this.waiting;
    this.waiting = [];
    if (inputs.length > 0) this.send(inputs);
  }
}

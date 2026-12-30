import type { SharedBrowserInput } from "@conclave/meeting-core/shared-browser";

export type PageInput = Exclude<SharedBrowserInput, { type: "leave" }>;
type Press = Extract<PageInput, { type: "down" }>;

const takesTheMouse = (input: PageInput): boolean =>
  input.type === "key" ? input.action === "down" : input.type !== "move" && input.type !== "up";

export class PageMouse {
  private holder: string | null = null;
  private press: Press | null = null;

  isPressedBy(personId: string): boolean {
    return this.holder === personId && this.press !== null;
  }

  take(personId: string, inputs: readonly SharedBrowserInput[]): PageInput[] {
    const forPage: PageInput[] = [];
    for (const input of inputs) {
      if (input.type === "leave") {
        forPage.push(...this.release(personId));
        continue;
      }
      if (takesTheMouse(input) && this.holder !== personId) {
        if (this.holder !== null) forPage.push(...this.release(this.holder));
        this.holder = personId;
      }
      if (input.type === "move") {
        this.holder ??= personId;
        if (this.holder !== personId) continue;
        if (this.press) this.press = { ...this.press, x: input.x, y: input.y };
      }
      if (input.type === "up") {
        if (!this.isPressedBy(personId)) continue;
        this.press = null;
      }
      if (input.type === "down") this.press = input;
      forPage.push(input);
    }
    return forPage;
  }

  release(personId: string): PageInput[] {
    if (this.holder !== personId) return [];
    const { press } = this;
    this.holder = null;
    this.press = null;
    return press ? [{ ...press, type: "up", buttons: 0 }] : [];
  }
}

import type { SharedBrowserInput } from "@conclave/meeting-core/shared-browser";

type Key = Extract<SharedBrowserInput, { type: "key" }>;

const MAX_HELD_KEYS = 16;

export class PageKeys {
  private readonly held = new Map<string, Map<string, Key>>();

  follow(personId: string, inputs: readonly SharedBrowserInput[]): void {
    for (const input of inputs) {
      if (input.type !== "key") continue;
      const keys = this.held.get(personId) ?? new Map<string, Key>();
      const name = input.code || input.key;
      if (input.action === "up") keys.delete(name);
      else if (keys.has(name) || keys.size < MAX_HELD_KEYS) keys.set(name, input);
      if (keys.size > 0) this.held.set(personId, keys);
      else this.held.delete(personId);
    }
  }

  release(personId: string): Key[] {
    const keys = [...(this.held.get(personId)?.values() ?? [])];
    this.held.delete(personId);
    return keys.map((key) => ({ ...key, action: "up", text: "", modifiers: 0 }));
  }
}

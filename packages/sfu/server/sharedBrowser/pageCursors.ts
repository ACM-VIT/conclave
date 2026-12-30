import { getColorForUser } from "@conclave/apps-sdk/whiteboard/colors";
import type {
  SharedBrowserCursor,
  SharedBrowserCursorOwner,
  SharedBrowserInput,
} from "@conclave/meeting-core/shared-browser";

const SEND_EVERY_MS = 50;
const SHOWN_FOR_MS = 4_000;
const TYPING_FOR_MS = 1_500;
const COLOR_COUNT = 8;

type Spot = { x: number; y: number };
type Cursor = Spot & { presses: number; isTyping: boolean };

type Pointing = {
  owner: SharedBrowserCursorOwner;
  mayUse: () => boolean;
  cursor: Cursor | null;
  pressedAt: Spot | null;
  quiet?: NodeJS.Timeout;
  typing?: NodeJS.Timeout;
};

export type PagePerson = { id: string; userId: string; mayUse: () => boolean };

export type CursorViewer = { id: string; isReady: () => boolean };

export type TellViewers = {
  (viewerIds: string[], event: "browser:cursorOwners", owners: SharedBrowserCursorOwner[]): void;
  (viewerIds: string[], event: "browser:cursors", cursors: SharedBrowserCursor[]): void;
};

export type PageCursorsOptions = {
  viewers: () => CursorViewer[];
  tell: TellViewers;
  gapMs: () => number;
  isPressing: (personId: string) => boolean;
  onQuiet: (personId: string) => void;
};

const isTyping = (input: SharedBrowserInput): boolean =>
  input.type === "text" ||
  input.type === "cut" ||
  (input.type === "key" &&
    input.action === "down" &&
    (input.text !== "" || input.key === "Backspace" || input.key === "Delete"));

const freeColorFor = (userId: string, taken: ReadonlySet<string>): string => {
  const own = getColorForUser(userId);
  const others = Array.from({ length: COLOR_COUNT }, (_, turn) => getColorForUser(`${userId}${turn}`));
  return [own, ...others].find((color) => !taken.has(color)) ?? own;
};

export class PageCursors {
  private readonly people = new Map<string, Pointing>();
  private behind = new Set<string>();
  private lastKey = 0;
  private sentAt = Number.NEGATIVE_INFINITY;
  private timer?: NodeJS.Timeout;
  private haveMoved = false;
  private haveOwnersChanged = false;

  constructor(private readonly options: PageCursorsOptions) {}

  follow(person: PagePerson, inputs: readonly SharedBrowserInput[]): void {
    for (const input of inputs) {
      if (input.type === "leave") {
        this.quieten(person.id);
        continue;
      }
      const pointing = this.people.get(person.id) ?? this.meet(person);
      this.stayAwake(person.id, pointing);
      if ("x" in input) this.point(pointing, input);
      else if (isTyping(input)) this.type(pointing);
    }
  }

  welcome(viewerId: string): void {
    this.options.tell([viewerId], "browser:cursorOwners", this.owners());
    this.behind.add(viewerId);
    this.schedule();
  }

  review(): void {
    for (const [id, { mayUse }] of this.people) if (!mayUse()) this.remove(id);
  }

  remove(personId: string): void {
    if (!this.people.has(personId)) return;
    this.quieten(personId);
    this.people.delete(personId);
    this.haveOwnersChanged = true;
    this.schedule();
  }

  close(): void {
    clearTimeout(this.timer);
    for (const { quiet, typing } of this.people.values()) {
      clearTimeout(quiet);
      clearTimeout(typing);
    }
    this.people.clear();
  }

  private meet({ id, userId, mayUse }: PagePerson): Pointing {
    const taken = new Set(this.owners().map(({ color }) => color));
    const owner = { key: (this.lastKey += 1), userId, color: freeColorFor(userId, taken) };
    const pointing: Pointing = { owner, mayUse, cursor: null, pressedAt: null };
    this.people.set(id, pointing);
    this.haveOwnersChanged = true;
    return pointing;
  }

  private stayAwake(personId: string, pointing: Pointing): void {
    clearTimeout(pointing.quiet);
    pointing.quiet = setTimeout(() => {
      if (this.options.isPressing(personId)) this.stayAwake(personId, pointing);
      else this.quieten(personId);
    }, SHOWN_FOR_MS);
  }

  private point(pointing: Pointing, input: Extract<SharedBrowserInput, Spot>): void {
    const spot = { x: Math.round(input.x), y: Math.round(input.y) };
    const isPress = input.type === "down";
    if (isPress) pointing.pressedAt = spot;
    const { presses, isTyping } = pointing.cursor ?? { presses: 0, isTyping: false };
    pointing.cursor = { ...spot, presses: isPress ? presses + 1 : presses, isTyping };
    this.move();
  }

  private type(pointing: Pointing): void {
    const spot = pointing.cursor ?? pointing.pressedAt;
    if (!spot) return;
    clearTimeout(pointing.typing);
    pointing.typing = setTimeout(() => {
      if (!pointing.cursor) return;
      pointing.cursor = { ...pointing.cursor, isTyping: false };
      this.move();
    }, TYPING_FOR_MS);
    if (pointing.cursor?.isTyping) return;
    pointing.cursor = { presses: 0, ...spot, isTyping: true };
    this.move();
  }

  private quieten(personId: string): void {
    const pointing = this.people.get(personId);
    if (!pointing) return;
    clearTimeout(pointing.quiet);
    clearTimeout(pointing.typing);
    this.options.onQuiet(personId);
    if (!pointing.cursor) return;
    pointing.cursor = null;
    this.move();
  }

  private move(): void {
    this.haveMoved = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) return;
    const gapMs = Math.max(SEND_EVERY_MS, this.options.gapMs());
    this.timer = setTimeout(() => this.send(), Math.max(0, this.sentAt + gapMs - performance.now()));
  }

  private send(): void {
    this.timer = undefined;
    this.sentAt = performance.now();
    const viewers = this.options.viewers();
    const due = this.haveMoved ? viewers : viewers.filter(({ id }) => this.behind.has(id));
    const ready: string[] = [];
    this.behind = new Set();
    for (const { id, isReady } of due) {
      if (isReady()) ready.push(id);
      else this.behind.add(id);
    }
    if (this.haveOwnersChanged && viewers.length > 0) {
      this.options.tell(viewers.map(({ id }) => id), "browser:cursorOwners", this.owners());
    }
    if (ready.length > 0) this.options.tell(ready, "browser:cursors", this.cursors());
    this.haveMoved = false;
    this.haveOwnersChanged = false;
    if (this.behind.size > 0) this.schedule();
  }

  private owners(): SharedBrowserCursorOwner[] {
    return [...this.people.values()].map(({ owner }) => owner);
  }

  private cursors(): SharedBrowserCursor[] {
    return [...this.people.values()].flatMap(({ owner, cursor }): SharedBrowserCursor[] =>
      cursor ? [[owner.key, cursor.x, cursor.y, cursor.presses, cursor.isTyping ? 1 : 0]] : [],
    );
  }
}

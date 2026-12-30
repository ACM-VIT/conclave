import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { mixScenes, packSharedBrowserFrame } from "@conclave/meeting-core/shared-browser-frame";
import { readResourceBatch, writeResourceBatch } from "./resourceBatch.js";

const compress = promisify(gzip);

const MAX_IN_FLIGHT = 2;
const MAX_RESOURCE_BYTES = 24 * 1024 * 1024;
const RESOURCE_BYTES_PER_MESSAGE = 256 * 1024;
const KEPT_SCENES = 8;
const KEPT_MESSAGES = 16;
const FIRST_RESTART_GAP_MS = 30_000;
const LONGEST_RESTART_GAP_MS = 8 * 60_000;
const RETRY_AFTER_FAILED_DRAW_MS = 1_000;

type Scene = { id: number; width: number; height: number; bytes: Buffer };

type Viewer = {
  id: string;
  document: number;
  nextResource: number;
  sceneId: number;
  inFlight: number;
  notBefore: number;
  isEncoding: boolean;
  isMissingResources: boolean;
  timer?: NodeJS.Timeout;
};

type Step = {
  isReset: boolean;
  from: number;
  to: number;
  scene: Scene | null;
  base: Scene | null;
};

export type SceneRelayOptions = {
  send: (viewerIds: string[], message: Uint8Array<ArrayBuffer>) => void;
  restartStream: () => void;
  onFont: (name: string) => void;
  gapMs?: () => number;
};

export class SceneRelay {
  private readonly viewers = new Map<string, Viewer>();
  private readonly scenes = new Map<number, Scene>();
  private readonly messages = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  private readonly outbox = new Map<Uint8Array<ArrayBuffer>, string[]>();
  private resources: Buffer[] = [];
  private firstResource = 0;
  private resourceBytes = 0;
  private latest: Scene | null = null;
  private document = 0;
  private lastSceneId = 0;
  private nextRestartAt = Number.NEGATIVE_INFINITY;
  private restartGapMs = FIRST_RESTART_GAP_MS;
  private restartTimer?: NodeJS.Timeout;

  constructor(private readonly options: SceneRelayOptions) {}

  get viewerCount(): number {
    return this.viewers.size;
  }

  reset(): void {
    this.document += 1;
    this.resources = [];
    this.firstResource = 0;
    this.resourceBytes = 0;
    this.latest = null;
    this.scenes.clear();
    this.messages.clear();
    for (const viewer of this.viewers.values()) viewer.isMissingResources = false;
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
  }

  addResources(batch: Buffer): void {
    for (const { bytes, fontName } of readResourceBatch(batch)) {
      if (fontName) this.options.onFont(fontName);
      if (bytes.length > MAX_RESOURCE_BYTES) continue;
      this.resources.push(Buffer.from(bytes));
      this.resourceBytes += bytes.length;
    }
    let dropped = 0;
    while (this.resourceBytes > MAX_RESOURCE_BYTES) {
      this.resourceBytes -= this.resources[dropped].length;
      dropped += 1;
    }
    if (dropped === 0) return;
    this.resources.splice(0, dropped);
    this.firstResource += dropped;
  }

  addScene({ width, height, bytes }: Omit<Scene, "id">): void {
    const scene = { id: (this.lastSceneId += 1), width, height, bytes };
    this.latest = scene;
    this.scenes.set(scene.id, scene);
    for (const id of this.scenes.keys()) {
      if (this.scenes.size <= KEPT_SCENES) break;
      this.scenes.delete(id);
    }
    this.pumpAll();
  }

  join(id: string): void {
    this.leave(id);
    const viewer: Viewer = {
      id,
      document: -1,
      nextResource: 0,
      sceneId: 0,
      inFlight: 0,
      notBefore: 0,
      isEncoding: false,
      isMissingResources: false,
    };
    this.viewers.set(id, viewer);
    this.pump(viewer);
  }

  leave(id: string): void {
    clearTimeout(this.viewers.get(id)?.timer);
    this.viewers.delete(id);
  }

  acknowledge(id: string, isDrawn: boolean): void {
    const viewer = this.viewers.get(id);
    if (!viewer || viewer.inFlight === 0) return;
    viewer.inFlight -= 1;
    if (!isDrawn) {
      viewer.document = -1;
      viewer.notBefore = Date.now() + RETRY_AFTER_FAILED_DRAW_MS;
    }
    this.pump(viewer);
  }

  close(): void {
    for (const id of [...this.viewers.keys()]) this.leave(id);
    this.reset();
  }

  private restart(): void {
    if (this.restartTimer) return;
    const now = Date.now();
    if (now < this.nextRestartAt) {
      this.restartTimer = setTimeout(() => {
        this.restartTimer = undefined;
        if ([...this.viewers.values()].some(({ isMissingResources }) => isMissingResources)) this.restart();
      }, this.nextRestartAt - now);
      return;
    }
    if (now - this.nextRestartAt > LONGEST_RESTART_GAP_MS) this.restartGapMs = FIRST_RESTART_GAP_MS;
    this.nextRestartAt = now + this.restartGapMs;
    this.restartGapMs = Math.min(this.restartGapMs * 2, LONGEST_RESTART_GAP_MS);
    this.options.restartStream();
  }

  private pumpAll(): void {
    for (const viewer of this.viewers.values()) this.pump(viewer);
  }

  private pump(viewer: Viewer): void {
    if (viewer.isEncoding || viewer.inFlight >= MAX_IN_FLIGHT) return;
    const step = this.nextStep(viewer);
    if (!step) return;
    const waitMs = viewer.notBefore - Date.now();
    if (waitMs > 0) {
      viewer.timer ??= setTimeout(() => {
        viewer.timer = undefined;
        this.pump(viewer);
      }, waitMs);
      return;
    }
    const expected = step.isReset ? 0 : viewer.nextResource;
    viewer.isMissingResources = step.from > expected || (!step.isReset && viewer.isMissingResources);
    if (viewer.isMissingResources) this.restart();
    void this.advance(viewer, step);
  }

  private nextStep(viewer: Viewer): Step | null {
    const isReset = viewer.document !== this.document;
    const from = isReset ? this.firstResource : Math.max(viewer.nextResource, this.firstResource);
    const end = this.firstResource + this.resources.length;
    let to = from;
    let size = 0;
    while (to < end) {
      size += this.resources[to - this.firstResource].length;
      if (to > from && size > RESOURCE_BYTES_PER_MESSAGE) break;
      to += 1;
    }
    const isNew = isReset || viewer.sceneId !== this.latest?.id;
    const scene = to === end && isNew ? this.latest : null;
    if (to === from && !scene) return null;
    const last = isReset ? undefined : this.scenes.get(viewer.sceneId);
    const base = scene && last && last.bytes.length === scene.bytes.length ? last : null;
    return { isReset, from, to, scene, base };
  }

  private async advance(viewer: Viewer, step: Step): Promise<void> {
    const document = this.document;
    viewer.isEncoding = true;
    let message: Uint8Array<ArrayBuffer> | null = null;
    try {
      message = await this.messageFor(step);
    } finally {
      viewer.isEncoding = false;
    }
    if (this.viewers.get(viewer.id) !== viewer) return;
    if (this.document === document && (step.isReset || viewer.document === document)) {
      viewer.document = document;
      viewer.nextResource = step.to;
      viewer.sceneId = step.scene?.id ?? (step.isReset ? 0 : viewer.sceneId);
      viewer.inFlight += 1;
      viewer.notBefore = Date.now() + (this.options.gapMs?.() ?? 0);
      this.post(viewer.id, message);
    }
    this.pump(viewer);
  }

  private messageFor(step: Step): Promise<Uint8Array<ArrayBuffer>> {
    const key = [step.isReset, step.from, step.to, step.scene?.id, step.base?.id].join();
    const known = this.messages.get(key);
    if (known) return known;
    const message = this.encode(step);
    this.messages.set(key, message);
    for (const old of this.messages.keys()) {
      if (this.messages.size <= KEPT_MESSAGES) break;
      this.messages.delete(old);
    }
    return message;
  }

  private async encode({ isReset, from, to, scene, base }: Step): Promise<Uint8Array<ArrayBuffer>> {
    const resources =
      to > from
        ? writeResourceBatch(this.resources.slice(from - this.firstResource, to - this.firstResource))
        : Buffer.alloc(0);
    const picture = scene ? (base ? mixScenes(base.bytes, scene.bytes) : scene.bytes) : Buffer.alloc(0);
    return packSharedBrowserFrame(
      {
        isReset,
        isChange: base !== null,
        width: scene?.width ?? 0,
        height: scene?.height ?? 0,
        sceneId: scene?.id ?? 0,
        baseSceneId: base?.id ?? 0,
        resourcesLength: resources.length,
        sceneLength: picture.length,
      },
      await compress(Buffer.concat([resources, picture])),
    );
  }

  private post(viewerId: string, message: Uint8Array<ArrayBuffer>): void {
    const waiting = this.outbox.get(message);
    if (waiting) {
      waiting.push(viewerId);
      return;
    }
    if (this.outbox.size === 0) {
      setImmediate(() => {
        const posts = [...this.outbox];
        this.outbox.clear();
        for (const [bytes, viewerIds] of posts) this.options.send(viewerIds, bytes);
      });
    }
    this.outbox.set(message, [viewerId]);
  }
}

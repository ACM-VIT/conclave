import { gunzipSync } from "node:zlib";
import {
  mixScenes,
  readSharedBrowserFrame,
  splitSharedBrowserBody,
  type SharedBrowserFrameHeader,
} from "@conclave/meeting-core/shared-browser-frame";
import { readResourceBatch } from "../../server/sharedBrowser/resourceBatch.js";

export const resourceEntry = (kind: number, payload: Buffer): Buffer => {
  const head = Buffer.alloc(13);
  head[0] = kind;
  head.writeUInt32LE(payload.length, 9);
  return Buffer.concat([head, payload]);
};

export const resourceBatch = (...entries: Buffer[]): Buffer => {
  const count = Buffer.alloc(4);
  count.writeUInt32LE(entries.length);
  return Buffer.concat([count, ...entries]);
};

export const image = (name: string): Buffer => resourceEntry(2, Buffer.from(name));

export const namedFont = (path: string): Buffer =>
  resourceEntry(3, Buffer.concat([Buffer.from([1, 0, 0, 0, 0]), Buffer.from(path)]));

export class BrowserViewer {
  readonly headers: SharedBrowserFrameHeader[] = [];
  readonly sizes: number[] = [];
  resources: string[] = [];
  scene: Uint8Array = new Uint8Array();
  private sceneId = 0;

  receive(message: Uint8Array): boolean {
    const frame = readSharedBrowserFrame(message)!;
    const { header } = frame;
    this.headers.push(header);
    this.sizes.push(message.length);
    const body = splitSharedBrowserBody(header, gunzipSync(frame.compressedBody))!;
    if (header.isReset) this.resources = [];
    this.resources.push(
      ...readResourceBatch(Buffer.from(body.resources)).map(({ bytes }) => bytes.subarray(13).toString()),
    );
    if (body.scene.length === 0) return true;
    if (header.isChange && header.baseSceneId !== this.sceneId) return false;
    this.scene = header.isChange ? mixScenes(this.scene, body.scene) : Uint8Array.from(body.scene);
    this.sceneId = header.sceneId;
    return true;
  }

  get picture(): string {
    return Buffer.from(this.scene).toString();
  }
}

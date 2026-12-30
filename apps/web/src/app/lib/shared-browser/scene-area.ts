import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import type { Box } from "./page-geometry";

export type SceneArea = Box & { scale: number };

type Affine = [number, number, number, number, number, number];

const WIRE_VERSIONS = [18, 19];
const HEAD_BYTES = 40;
const AT_VERSION = 4;
const AT_WIDTH = 8;
const AT_HEIGHT = 12;
const AT_RESOURCES = 28;
const AT_DRAWN_HEIGHT = 36;
const FULL_PLACE_BYTES = 25;
const PARTS_PER_POINT = 8;

const OP = {
  pushLayer: 0x01,
  pushClip: 0x02,
  popLayer: 0x03,
  fill: 0x04,
  stroke: 0x05,
  glyphs: 0x06,
  boxShadow: 0x07,
  text: 0x08,
  part: 0x09,
  glyphText: 0x0a,
  pushMask: 0x0b,
  aliased: 0x0c,
  rectClip: 0x0d,
  layerFilter: 0x0e,
  backdropFilter: 0x0f,
  compactGlyphs: 0x10,
  meta: 0x11,
} as const;

const PLACE = { identity: 0, asBefore: 1, full: 2, movedByParts: 3, moved: 4 } as const;
const PAINT = { solid: 0, gradient: 1, image: 2, pattern: 3, asBefore: 4 } as const;
const PATH = { parts: 0, floats: 1, rectOfParts: 2, rectOfFloats: 3 } as const;
const PATH_POINTS = [2, 2, 4, 6, 0];
const PATH_END = 0xff;
const RADIAL_GRADIENT = 1;
const FILTER_BYTES = [5, 80, 29];

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const sceneSize = (scene: Uint8Array): SharedBrowserPageSize => {
  const view = viewOf(scene);
  return { width: view.getUint32(AT_WIDTH, true), height: view.getUint32(AT_HEIGHT, true) };
};

class SceneCutter {
  private readonly source: DataView;
  private cut: Uint8Array<ArrayBuffer>;
  private at = HEAD_BYTES;
  private copiedTo = 0;
  private length = 0;
  private end: number;

  constructor(
    private readonly scene: Uint8Array,
    private readonly area: SceneArea,
  ) {
    this.source = viewOf(scene);
    this.cut = new Uint8Array(scene.length * 2);
    this.end = scene.length;
  }

  run(): Uint8Array<ArrayBuffer> {
    const resourcesAt = this.source.getUint32(AT_RESOURCES, true);
    if (resourcesAt) {
      if (resourcesAt < HEAD_BYTES || resourcesAt > this.scene.length) throw new RangeError("The images start outside the scene");
      this.end = resourcesAt;
    }
    while (this.at < this.end) this.command(this.byte());
    this.copy();
    const newResourcesAt = this.length;
    this.at = this.scene.length;
    this.copy();
    const head = viewOf(this.cut);
    const pixels = (points: number) => Math.max(1, Math.round(points * this.area.scale));
    const height = pixels(this.area.height);
    head.setUint32(AT_WIDTH, pixels(this.area.width), true);
    head.setUint32(AT_HEIGHT, height, true);
    if (resourcesAt) head.setUint32(AT_RESOURCES, newResourcesAt, true);
    if (head.getUint32(AT_DRAWN_HEIGHT, true)) head.setUint32(AT_DRAWN_HEIGHT, height, true);
    return this.cut.subarray(0, this.length);
  }

  private command(op: number): void {
    switch (op) {
      case OP.popLayer:
      case OP.aliased:
      case OP.rectClip:
        return;
      case OP.meta:
        this.skip(4);
        return;
      case OP.pushLayer:
        this.skip(6);
        this.place();
        this.path();
        return;
      case OP.pushClip:
        this.place();
        this.path();
        return;
      case OP.pushMask:
        this.skip(1);
        this.place();
        this.path();
        return;
      case OP.fill:
        this.skip(1);
        this.paintedPath();
        return;
      case OP.stroke:
        this.skip(14);
        this.skip(this.byte() * 4);
        this.paintedPath();
        return;
      case OP.glyphs:
        this.textStyle();
        this.skip(this.integer() * 12);
        return;
      case OP.compactGlyphs:
        this.textStyle();
        this.skip(4);
        this.skip(this.integer() * 6);
        return;
      case OP.text:
        this.textStyle();
        this.skip(4);
        this.skip(this.short());
        this.skip(this.short() * 3 + 1);
        return;
      case OP.boxShadow:
        this.place();
        this.skip(69);
        return;
      case OP.part:
        if (this.byte()) this.skip(9);
        return;
      case OP.glyphText:
        this.skip(this.integer());
        this.skip(this.integer() * 8);
        return;
      case OP.layerFilter:
      case OP.backdropFilter:
        for (let left = this.byte(); left > 0; left -= 1) this.skip(this.known(FILTER_BYTES[this.byte()]));
        return;
      default:
        this.known(undefined);
    }
  }

  private textStyle(): void {
    this.skip(8);
    this.skip(this.short() * 2);
    this.place();
    this.paint();
  }

  private paintedPath(): void {
    this.place();
    if (this.byte()) this.skip(24);
    this.paint();
    this.path();
  }

  private paint(): void {
    switch (this.byte()) {
      case PAINT.solid:
        this.skip(4);
        return;
      case PAINT.gradient: {
        const kind = this.byte();
        this.skip(4 + (kind === RADIAL_GRADIENT ? 24 : 16));
        this.skip(this.short() * 21);
        return;
      }
      case PAINT.image:
        this.skip(8);
        return;
      case PAINT.pattern:
        this.skip(16);
        this.skip(this.integer());
        return;
      case PAINT.asBefore:
        return;
      default:
        this.known(undefined);
    }
  }

  private path(): void {
    const kind = this.byte();
    if (kind === PATH.rectOfParts || kind === PATH.rectOfFloats) {
      this.skip(kind === PATH.rectOfParts ? 8 : 16);
      return;
    }
    if (kind !== PATH.parts && kind !== PATH.floats) this.known(undefined);
    const bytesPerNumber = kind === PATH.parts ? 2 : 4;
    for (let step = this.byte(); step !== PATH_END; step = this.byte()) {
      this.skip(this.known(PATH_POINTS[step]) * bytesPerNumber);
    }
  }

  private place(): void {
    this.copy();
    const kind = this.byte();
    if (kind === PLACE.asBefore) return;
    const [a, b, c, d, x, y] = this.readPlace(kind);
    this.copiedTo = this.at;
    const { left, top, scale } = this.area;
    this.makeRoom(FULL_PLACE_BYTES);
    const out = viewOf(this.cut);
    out.setUint8(this.length, PLACE.full);
    [a, b, c, d, x - left, y - top].forEach((value, index) =>
      out.setFloat32(this.length + 1 + index * 4, value * scale, true),
    );
    this.length += FULL_PLACE_BYTES;
  }

  private readPlace(kind: number): Affine {
    switch (kind) {
      case PLACE.identity:
        return [1, 0, 0, 1, 0, 0];
      case PLACE.full:
        return [this.float(), this.float(), this.float(), this.float(), this.float(), this.float()];
      case PLACE.movedByParts:
        return [1, 0, 0, 1, this.signedShort() / PARTS_PER_POINT, this.signedShort() / PARTS_PER_POINT];
      case PLACE.moved:
        return [1, 0, 0, 1, this.float(), this.float()];
      default:
        return this.known<Affine>(undefined);
    }
  }

  private copy(): void {
    this.makeRoom(this.at - this.copiedTo);
    this.cut.set(this.scene.subarray(this.copiedTo, this.at), this.length);
    this.length += this.at - this.copiedTo;
    this.copiedTo = this.at;
  }

  private makeRoom(bytes: number): void {
    if (this.length + bytes <= this.cut.length) return;
    const roomier = new Uint8Array(Math.max(this.cut.length * 2, this.length + bytes));
    roomier.set(this.cut.subarray(0, this.length));
    this.cut = roomier;
  }

  private known<Value>(value: Value | undefined): Value {
    if (value === undefined) throw new RangeError(`Unknown drawing command before byte ${this.at}`);
    return value;
  }

  private skip(bytes: number): void {
    this.at += bytes;
    if (this.at > this.end) throw new RangeError("The drawing commands end too early");
  }

  private byte(): number {
    this.skip(1);
    return this.source.getUint8(this.at - 1);
  }

  private short(): number {
    this.skip(2);
    return this.source.getUint16(this.at - 2, true);
  }

  private signedShort(): number {
    this.skip(2);
    return this.source.getInt16(this.at - 2, true);
  }

  private integer(): number {
    this.skip(4);
    return this.source.getUint32(this.at - 4, true);
  }

  private float(): number {
    this.skip(4);
    return this.source.getFloat32(this.at - 4, true);
  }
}

export const cutScene = (scene: Uint8Array, area: SceneArea): Uint8Array<ArrayBuffer> | null => {
  if (scene.length < HEAD_BYTES || !WIRE_VERSIONS.includes(viewOf(scene).getUint32(AT_VERSION, true))) return null;
  try {
    return new SceneCutter(scene, area).run();
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
};

import { askForSharperImages } from "./scene-images";

const OP_PUT_RESOURCES = 1;
const OP_PENDING_FONTS = 5;
const OP_PUT_FONT = 6;
const OP_PENDING_IMAGES = 8;
const OP_ABANDON_IMAGE = 9;
const OP_DRAW = 14;

const PICTURE_HEAD_BYTES = 8;
const SHARP_IMAGE_BYTES = 24 * 1024 * 1024;
const NOTHING = new Uint8Array();

type RendererExports = {
  memory: WebAssembly.Memory;
  ks_alloc: (length: number) => number;
  ks_free: (pointer: number, length: number) => void;
  ks_call: (op: number, pointer: number, length: number) => bigint;
};

export type Picture = { width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class SceneRenderer {
  private readonly engine: RendererExports;
  private sharpImageRoom = SHARP_IMAGE_BYTES;

  constructor(module: WebAssembly.Module) {
    this.engine = new WebAssembly.Instance(module).exports as RendererExports;
  }

  addResources(batch: Uint8Array): void {
    this.sharpImageRoom -= askForSharperImages(batch, this.sharpImageRoom);
    this.call(OP_PUT_RESOURCES, batch);
    for (const image of this.askList<string>(OP_PENDING_IMAGES)) {
      this.call(OP_ABANDON_IMAGE, encoder.encode(image));
    }
  }

  missingFonts(): string[] {
    return [...new Set(this.askList<{ path: string }>(OP_PENDING_FONTS).map(({ path }) => path))];
  }

  addFont(path: string, font: Uint8Array): void {
    const name = encoder.encode(path);
    const request = new Uint8Array(4 + name.length + font.length);
    new DataView(request.buffer).setUint32(0, name.length, true);
    request.set(name, 4);
    request.set(font, 4 + name.length);
    this.call(OP_PUT_FONT, request);
  }

  draw(scene: Uint8Array, show: (picture: Picture) => void): boolean {
    return this.call(OP_DRAW, scene, (answer) => {
      const head = new DataView(answer.buffer, answer.byteOffset, PICTURE_HEAD_BYTES);
      const width = head.getUint32(0, true);
      const height = head.getUint32(4, true);
      show({
        width,
        height,
        pixels: new Uint8ClampedArray(
          answer.buffer,
          answer.byteOffset + PICTURE_HEAD_BYTES,
          width * height * 4,
        ),
      });
    });
  }

  private askList<Item>(op: number): Item[] {
    let items: Item[] = [];
    this.call(op, NOTHING, (answer) => {
      items = JSON.parse(decoder.decode(answer)) as Item[];
    });
    return items;
  }

  private call(
    op: number,
    request: Uint8Array,
    read?: (answer: Uint8Array<ArrayBuffer>) => void,
  ): boolean {
    const { memory, ks_alloc, ks_free, ks_call } = this.engine;
    const pointer = request.length > 0 ? ks_alloc(request.length) : 0;
    new Uint8Array(memory.buffer).set(request, pointer);
    const answer = BigInt.asUintN(64, ks_call(op, pointer, request.length));
    if (request.length > 0) ks_free(pointer, request.length);
    const answerLength = Number(answer >> BigInt(32));
    const answerPointer = Number(BigInt.asUintN(32, answer));
    if (answerLength === 0) return false;
    read?.(new Uint8Array(memory.buffer, answerPointer, answerLength));
    ks_free(answerPointer, answerLength);
    return true;
  }
}

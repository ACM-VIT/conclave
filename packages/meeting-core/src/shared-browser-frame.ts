const VERSION = 1;
const HEADER_BYTES = 22;
const FLAG_RESET = 1;
const FLAG_CHANGE = 2;

export type SharedBrowserFrameHeader = {
  isReset: boolean;
  isChange: boolean;
  width: number;
  height: number;
  sceneId: number;
  baseSceneId: number;
  resourcesLength: number;
  sceneLength: number;
};

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const packSharedBrowserFrame = (
  header: SharedBrowserFrameHeader,
  compressedBody: Uint8Array,
): Uint8Array<ArrayBuffer> => {
  const message = new Uint8Array(HEADER_BYTES + compressedBody.length);
  const view = viewOf(message);
  view.setUint8(0, VERSION);
  view.setUint8(1, (header.isReset ? FLAG_RESET : 0) | (header.isChange ? FLAG_CHANGE : 0));
  view.setUint16(2, header.width, true);
  view.setUint16(4, header.height, true);
  view.setUint32(6, header.sceneId, true);
  view.setUint32(10, header.baseSceneId, true);
  view.setUint32(14, header.resourcesLength, true);
  view.setUint32(18, header.sceneLength, true);
  message.set(compressedBody, HEADER_BYTES);
  return message;
};

export const readSharedBrowserFrame = (
  message: Uint8Array,
): { header: SharedBrowserFrameHeader; compressedBody: Uint8Array } | null => {
  if (message.length < HEADER_BYTES || message[0] !== VERSION) return null;
  const view = viewOf(message);
  const flags = view.getUint8(1);
  return {
    header: {
      isReset: (flags & FLAG_RESET) !== 0,
      isChange: (flags & FLAG_CHANGE) !== 0,
      width: view.getUint16(2, true),
      height: view.getUint16(4, true),
      sceneId: view.getUint32(6, true),
      baseSceneId: view.getUint32(10, true),
      resourcesLength: view.getUint32(14, true),
      sceneLength: view.getUint32(18, true),
    },
    compressedBody: message.subarray(HEADER_BYTES),
  };
};

export const splitSharedBrowserBody = (
  { resourcesLength, sceneLength }: SharedBrowserFrameHeader,
  body: Uint8Array,
): { resources: Uint8Array; scene: Uint8Array } | null =>
  body.length === resourcesLength + sceneLength
    ? { resources: body.subarray(0, resourcesLength), scene: body.subarray(resourcesLength) }
    : null;

export const mixScenes = (left: Uint8Array, right: Uint8Array): Uint8Array<ArrayBuffer> => {
  const mixed = new Uint8Array(left.length);
  for (let index = 0; index < mixed.length; index += 1) mixed[index] = left[index] ^ right[index];
  return mixed;
};

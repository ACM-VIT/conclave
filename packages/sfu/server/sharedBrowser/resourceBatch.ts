const ENTRY_HEAD_BYTES = 13;
const COUNT_BYTES = 4;
const KIND_FONT = 3;
const FONT_HEAD_BYTES = 5;
const FONT_IS_NAMED = 1;
const MAX_ENTRIES = 100_000;

export const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(?:ttf|otf|woff|woff2)$/;

export type SceneResource = { bytes: Buffer; fontName: string | null };

const fontNameIn = (payload: Buffer): string | null => {
  if (payload[0] !== FONT_IS_NAMED) return null;
  const name = payload.subarray(FONT_HEAD_BYTES).toString("latin1").split("/").at(-1) ?? "";
  return FONT_NAME.test(name) ? name : null;
};

export const readResourceBatch = (batch: Buffer): SceneResource[] => {
  if (batch.length < COUNT_BYTES) return [];
  const count = Math.min(batch.readUInt32LE(0), MAX_ENTRIES);
  const resources: SceneResource[] = [];
  let start = COUNT_BYTES;
  for (let index = 0; index < count && start + ENTRY_HEAD_BYTES <= batch.length; index += 1) {
    const payloadStart = start + ENTRY_HEAD_BYTES;
    const end = payloadStart + batch.readUInt32LE(start + ENTRY_HEAD_BYTES - 4);
    if (end > batch.length) break;
    resources.push({
      bytes: batch.subarray(start, end),
      fontName: batch[start] === KIND_FONT ? fontNameIn(batch.subarray(payloadStart, end)) : null,
    });
    start = end;
  }
  return resources;
};

export const writeResourceBatch = (resources: readonly Buffer[]): Buffer => {
  const count = Buffer.alloc(COUNT_BYTES);
  count.writeUInt32LE(resources.length);
  return Buffer.concat([count, ...resources]);
};

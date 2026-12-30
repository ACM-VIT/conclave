const COUNT_BYTES = 4;
const ENTRY_HEAD_BYTES = 13;
const KIND_IMAGE = 2;
const FORMAT_FILE = 2;
const AT_FORMAT = 8;
const AT_SHOWN_SIZE = 9;
const IMAGE_HEAD_BYTES = 17;
const SHARPER_BY = 2;
const PIXEL_BYTES = 4;

type Size = { width: number; height: number };

const bytesOf = (file: Size, shown: Size): number => {
  let { width, height } = file;
  while (width / 2 >= shown.width && height / 2 >= shown.height) {
    width = Math.floor(width / 2);
    height = Math.floor(height / 2);
  }
  return width * height * PIXEL_BYTES;
};

export const askForSharperImages = (batch: Uint8Array, roomBytes: number): number => {
  if (batch.length < COUNT_BYTES) return 0;
  const view = new DataView(batch.buffer, batch.byteOffset, batch.byteLength);
  let usedBytes = 0;
  let at = COUNT_BYTES;
  for (let left = view.getUint32(0, true); left > 0 && at + ENTRY_HEAD_BYTES <= batch.length; left -= 1) {
    const image = at + ENTRY_HEAD_BYTES;
    const length = view.getUint32(image - 4, true);
    const isImageFile =
      batch[at] === KIND_IMAGE &&
      length >= IMAGE_HEAD_BYTES &&
      image + length <= batch.length &&
      batch[image + AT_FORMAT] === FORMAT_FILE;
    at = image + length;
    if (!isImageFile) continue;
    const sizeAt = (offset: number): Size => ({
      width: view.getUint32(image + offset, true),
      height: view.getUint32(image + offset + 4, true),
    });
    const shown = sizeAt(AT_SHOWN_SIZE);
    if (shown.width === 0 || shown.height === 0) continue;
    const sharper = { width: shown.width * SHARPER_BY, height: shown.height * SHARPER_BY };
    const bytes = bytesOf(sizeAt(0), sharper);
    if (usedBytes + bytes > roomBytes) continue;
    usedBytes += bytes;
    view.setUint32(image + AT_SHOWN_SIZE, sharper.width, true);
    view.setUint32(image + AT_SHOWN_SIZE + 4, sharper.height, true);
  }
  return usedBytes;
};

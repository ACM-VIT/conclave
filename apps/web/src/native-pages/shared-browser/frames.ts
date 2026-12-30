const TRY_AGAIN_AFTER_MS = 250;
const ID_BYTES = 4;

export type AppFrame = { id: number; message: ArrayBuffer };

const nextFrame = async (): Promise<AppFrame | null> => {
  const answer = await fetch(new URL("/frames/next", location.href), { cache: "no-store" })
    .then((response) => (response.ok ? response.arrayBuffer() : null))
    .catch(() => null);
  if (!answer || answer.byteLength <= ID_BYTES) return null;
  return { id: new DataView(answer).getUint32(0), message: answer.slice(ID_BYTES) };
};

export const readFrames = async (onFrame: (frame: AppFrame) => void): Promise<never> => {
  for (;;) {
    const frame = await nextFrame();
    if (frame) onFrame(frame);
    else await new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_AFTER_MS));
  }
};

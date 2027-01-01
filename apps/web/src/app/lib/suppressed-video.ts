import type { ProducerInfo } from "./types";

export function createSuppressedVideo(
  isAudioOnly: () => boolean,
  onHiddenShare: (share: ProducerInfo | null) => void,
) {
  const producers = new Map<string, ProducerInfo>();
  let shownShareId: string | null = null;

  const findShare = () =>
    Array.from(producers.values()).filter(({ type }) => type === "screen").at(-1) ?? null;
  const report = () => onHiddenShare(findShare());

  return {
    applies: ({ producerId, kind }: Pick<ProducerInfo, "producerId" | "kind">) =>
      isAudioOnly() && kind === "video" && producerId !== shownShareId,
    add: (producer: ProducerInfo) => {
      producers.set(producer.producerId, producer);
      report();
    },
    remove: (producerId: string) => {
      if (producers.delete(producerId)) report();
    },
    clear: () => {
      producers.clear();
      report();
    },
    releaseAll: () => {
      const released = Array.from(producers.values());
      shownShareId = null;
      producers.clear();
      report();
      return released;
    },
    releaseShare: () => {
      const share = findShare();
      if (!share) return null;
      shownShareId = share.producerId;
      producers.delete(share.producerId);
      report();
      return share;
    },
  };
}

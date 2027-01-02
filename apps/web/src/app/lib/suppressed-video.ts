import type { ProducerInfo } from "./types";

const SHARE_HANDOVER_MS = 10_000;

export function createSuppressedVideo(
  isAudioOnly: () => boolean,
  onHiddenShare: (share: ProducerInfo | null) => void,
  now: () => number = () => performance.now(),
) {
  const hidden = new Map<string, ProducerInfo>();
  let wanted: { share: ProducerInfo; endedAt: number | null } | null = null;

  const findShare = () =>
    Array.from(hidden.values()).filter(({ type }) => type === "screen").at(-1) ?? null;
  const report = () => onHiddenShare(findShare());
  const wantsShare = () =>
    wanted !== null && (wanted.endedAt === null || now() - wanted.endedAt < SHARE_HANDOVER_MS);
  const remove = (producerId: string) => {
    if (wanted?.share.producerId === producerId) wanted.endedAt ??= now();
    if (hidden.delete(producerId)) report();
  };

  return {
    hide: (producer: ProducerInfo): boolean => {
      if (!isAudioOnly() || producer.kind !== "video") return false;
      if (producer.type === "screen" && wantsShare()) {
        wanted = { share: producer, endedAt: null };
        return false;
      }
      hidden.set(producer.producerId, producer);
      report();
      return true;
    },
    remove,
    prune: (isGone: (producer: ProducerInfo) => boolean) => {
      for (const producer of [...hidden.values(), ...(wanted ? [wanted.share] : [])]) {
        if (isGone(producer)) remove(producer.producerId);
      }
    },
    clear: () => {
      hidden.clear();
      report();
    },
    releaseAll: () => {
      const released = Array.from(hidden.values());
      wanted = null;
      hidden.clear();
      report();
      return released;
    },
    releaseShare: () => {
      const share = findShare();
      if (!share) return null;
      wanted = { share, endedAt: null };
      hidden.delete(share.producerId);
      report();
      return share;
    },
  };
}

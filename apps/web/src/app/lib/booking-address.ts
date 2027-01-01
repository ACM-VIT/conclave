import type { SchedulingEventType } from "@/lib/scheduling";

const FOLLOWS_TITLE_PREFIX = "conclave:booking-address-follows-title:";
const ADDRESS_MAX_LENGTH = 80;

export const slugWhileTyping = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, ADDRESS_MAX_LENGTH);

export const slugify = (value: string): string =>
  slugWhileTyping(value).replace(/-$/, "");

export const addressFollowsTitle = (eventType: SchedulingEventType): boolean => {
  if (eventType.isActive) return false;
  if (eventType.updatedAt === eventType.createdAt) return true;
  try {
    return (
      window.localStorage.getItem(FOLLOWS_TITLE_PREFIX + eventType.id) ===
      String(eventType.updatedAt)
    );
  } catch {
    return false;
  }
};

export const recordAddressFollowsTitle = (
  eventType: SchedulingEventType,
  follows: boolean,
): void => {
  const key = FOLLOWS_TITLE_PREFIX + eventType.id;
  try {
    if (follows && !eventType.isActive) {
      window.localStorage.setItem(key, String(eventType.updatedAt));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
  }
};

export const addressForTitle = (
  title: string,
  saved: SchedulingEventType,
): string => (title === saved.title ? saved.slug : slugify(title) || saved.slug);

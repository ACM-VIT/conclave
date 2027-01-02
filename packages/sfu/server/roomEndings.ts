import type { RoomEndedNotification } from "../types.js";
import { ROOM_RECOVERY_PASS_TTL_MS } from "./roomRecoveryPass.js";
import type { WebinarLinkTarget } from "./webinar.js";

const MAX_ROOM_ENDINGS = 1_024;

export type RoomEnding = {
  notice: RoomEndedNotification;
  generation: number | null;
};

type CachedEnding = {
  ending: RoomEnding;
  webinar: { slug: string; clientId: string } | null;
  expiresAt: number;
  timer: NodeJS.Timeout;
};

export class RoomEndings {
  private readonly rooms = new Map<string, CachedEnding>();
  private readonly webinars = new Map<string, string>();

  remember(channelId: string, ending: RoomEnding, webinar: CachedEnding["webinar"]): void {
    this.clearRoom(channelId);
    if (this.rooms.size >= MAX_ROOM_ENDINGS) {
      this.clearRoom(this.rooms.keys().next().value!);
    }
    const timer = setTimeout(() => this.clearRoom(channelId), ROOM_RECOVERY_PASS_TTL_MS).unref();
    this.rooms.set(channelId, {
      ending, webinar, timer, expiresAt: Date.now() + ROOM_RECOVERY_PASS_TTL_MS,
    });
    if (webinar) this.webinars.set(webinar.slug, channelId);
  }

  forRoom(channelId: string): RoomEnding | null {
    const entry = this.rooms.get(channelId);
    if (!entry) return null;
    if (Date.now() < entry.expiresAt) return entry.ending;
    this.clearRoom(channelId);
    return null;
  }

  forWebinar(slug: string, clientId: string): { channelId: string; ending: RoomEnding } | null {
    const channelId = this.webinars.get(slug.trim().toLowerCase());
    if (channelId === undefined || this.rooms.get(channelId)?.webinar?.clientId !== clientId) return null;
    const ending = this.forRoom(channelId);
    return ending ? { channelId, ending } : null;
  }

  clearRoom(channelId: string): void {
    const entry = this.rooms.get(channelId);
    if (!entry) return;
    clearTimeout(entry.timer);
    const slug = entry.webinar?.slug;
    if (slug && this.webinars.get(slug) === channelId) this.webinars.delete(slug);
    this.rooms.delete(channelId);
  }

  supersedeRoom(channelId: string, generation: number | null): void {
    const ending = this.forRoom(channelId);
    if (ending && generation !== null && (ending.generation === null || generation > ending.generation)) {
      this.clearRoom(channelId);
    }
  }

  webinarClaimed(slug: string, channelId: string): void {
    if (this.webinars.get(slug) !== channelId) this.webinars.delete(slug);
  }
}

type PutOut = { notice: RoomEndedNotification; viewers: Set<string>; timer: NodeJS.Timeout };

export class PutOutViewers {
  private readonly rooms = new Map<string, PutOut>();

  remember(channelId: string, notice: RoomEndedNotification, viewers: readonly string[]): void {
    const earlier = this.rooms.get(channelId)?.viewers ?? [];
    this.forgetRoom(channelId);
    const timer = setTimeout(() => this.forgetRoom(channelId), ROOM_RECOVERY_PASS_TTL_MS).unref();
    this.rooms.set(channelId, { notice, viewers: new Set([...earlier, ...viewers]), timer });
  }

  noticeFor(viewer: string): RoomEndedNotification | null {
    for (const { notice, viewers } of this.rooms.values()) {
      if (viewers.has(viewer)) return notice;
    }
    return null;
  }

  forgetRoom(channelId: string): void {
    clearTimeout(this.rooms.get(channelId)?.timer);
    this.rooms.delete(channelId);
  }
}

export class WebinarLinks extends Map<string, WebinarLinkTarget> {
  constructor(private readonly endings: RoomEndings) {
    super();
  }

  override set(slug: string, target: WebinarLinkTarget): this {
    if (!target.isOnlyHeld) this.endings.webinarClaimed(slug, target.roomChannelId);
    return super.set(slug, target);
  }
}

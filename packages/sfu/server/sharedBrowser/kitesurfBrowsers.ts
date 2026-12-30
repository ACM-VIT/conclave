import type { BrowserAgentAction, BrowserAgentObservation, PageFacts } from "@conclave/shared-browser/kitesurf";
import type {
  SharedBrowserAccess,
  SharedBrowserAction,
  SharedBrowserInput,
  SharedBrowserPage,
  SharedBrowserPageSize,
  SharedBrowserState,
} from "@conclave/meeting-core/shared-browser";
import { Logger } from "../../utilities/loggers.js";
import { BrowserAssets } from "./browserAssets.js";
import { EngineLink, type OpenEngineLine } from "./engineLink.js";
import type { EngineNews, EngineSettings } from "./engineProtocol.js";

export type Announce = {
  (event: "browser:state", state: SharedBrowserState): void;
  (event: "browser:closed", notice: { closedBy?: string; roomId: string }): void;
};

export type BrowserViewer = {
  id: string;
  isPresent: () => boolean;
  show: (message: Uint8Array, onDrawn: (isDrawn: boolean) => void) => void;
};

type LaunchRequest = {
  channelId: string;
  roomId: string;
  url: string;
  size: SharedBrowserPageSize;
  controllerUserId: string;
  announce: Announce;
};

type RoomBrowser = {
  roomId: string;
  url: string;
  controllerUserId: string;
  page: SharedBrowserPage;
  announce: Announce;
  viewers: Map<string, BrowserViewer>;
  seats: Map<string, string>;
};

const stateOf = ({ roomId, url, controllerUserId, page }: RoomBrowser): SharedBrowserState => ({
  active: true,
  provider: "kitesurf",
  url,
  controllerUserId,
  page,
  roomId,
});

export class KitesurfBrowsers {
  private readonly rooms = new Map<string, RoomBrowser>();
  private readonly engine: EngineLink;
  private seatCount = 0;

  constructor(
    settings: () => EngineSettings,
    readonly assets: BrowserAssets = new BrowserAssets(),
    openLine?: OpenEngineLine,
  ) {
    this.engine = new EngineLink(
      settings,
      { onNews: (news) => this.hear(news), onLost: (reason) => this.loseEngine(reason) },
      openLine,
    );
  }

  has(channelId: string): boolean {
    return this.rooms.has(channelId);
  }

  state(channelId: string): SharedBrowserState | null {
    const room = this.rooms.get(channelId);
    return room ? stateOf(room) : null;
  }

  async launch({ channelId, size, ...request }: LaunchRequest): Promise<void> {
    const room: RoomBrowser = {
      ...request,
      page: {
        status: "starting",
        title: "",
        loading: true,
        canGoBack: false,
        canGoForward: false,
        access: "everyone",
        renderer: null,
      },
      viewers: new Map(),
      seats: new Map(),
    };
    this.rooms.set(channelId, room);
    room.announce("browser:state", stateOf(room));
    try {
      await this.engine.ask({ type: "launch", room: channelId, address: room.url, size });
    } catch (error) {
      if (this.rooms.get(channelId) === room) {
        this.forget(channelId, room);
        room.announce("browser:closed", { roomId: room.roomId });
        void this.engine
          .ask({ type: "close", room: channelId })
          .catch((problem: unknown) => Logger.warn("[SharedBrowser] Failed to close a late browser:", problem));
      }
      throw error;
    }
  }

  async close(channelId: string, closedBy?: string): Promise<void> {
    const room = this.rooms.get(channelId);
    if (!room) return;
    this.forget(channelId, room);
    room.announce("browser:closed", { closedBy, roomId: room.roomId });
    await this.engine.ask({ type: "close", room: channelId });
  }

  navigate(channelId: string, address: string): void {
    this.engine.order({ type: "navigate", room: channelId, address });
  }

  control(channelId: string, action: SharedBrowserAction): void {
    this.engine.order({ type: "control", room: channelId, action });
  }

  resize(channelId: string, size: SharedBrowserPageSize): void {
    this.engine.order({ type: "resize", room: channelId, size });
  }

  input(channelId: string, inputs: SharedBrowserInput[]): void {
    this.engine.order({ type: "inputs", room: channelId, inputs });
  }

  touch(channelId: string): void {
    this.engine.order({ type: "touch", room: channelId });
  }

  setAccess(channelId: string, access: SharedBrowserAccess): void {
    this.learn(channelId, { page: { access } });
  }

  async selection(channelId: string): Promise<string> {
    this.requireRoom(channelId);
    return this.engine.ask({ type: "selection", room: channelId });
  }

  async observe(channelId: string): Promise<BrowserAgentObservation> {
    this.requireRoom(channelId);
    return this.engine.ask({ type: "observe", room: channelId });
  }

  async perform(channelId: string, action: BrowserAgentAction): Promise<void> {
    this.requireRoom(channelId);
    return this.engine.ask({ type: "perform", room: channelId, action });
  }

  watch(channelId: string, viewer: BrowserViewer): void {
    const room = this.rooms.get(channelId);
    if (!room) return;
    this.unwatch(channelId, viewer.id);
    const seat = `${viewer.id}/${(this.seatCount += 1)}`;
    room.viewers.set(seat, viewer);
    room.seats.set(viewer.id, seat);
    this.engine.order({ type: "join", room: channelId, viewer: seat });
  }

  unwatch(channelId: string, viewerId: string): void {
    const room = this.rooms.get(channelId);
    const seat = room?.seats.get(viewerId);
    if (!room || !seat) return;
    room.seats.delete(viewerId);
    room.viewers.delete(seat);
    this.engine.order({ type: "leave", room: channelId, viewer: seat });
  }

  async shutdown(): Promise<void> {
    await Promise.allSettled([...this.rooms.keys()].map((channelId) => this.close(channelId)));
    this.engine.close();
  }

  private requireRoom(channelId: string): void {
    if (!this.rooms.has(channelId)) throw new Error("No browser session found for this room");
  }

  private forget(channelId: string, room: RoomBrowser): void {
    this.rooms.delete(channelId);
    room.viewers.clear();
    room.seats.clear();
  }

  private learn(
    channelId: string,
    { url, page }: { url?: string; page: Partial<SharedBrowserPage> },
  ): void {
    const room = this.rooms.get(channelId);
    if (!room) return;
    if (url) room.url = url;
    room.page = { ...room.page, ...page };
    room.announce("browser:state", stateOf(room));
  }

  private learnFacts(channelId: string, { url, ...page }: PageFacts): void {
    this.learn(channelId, { url, page });
  }

  private hear(news: EngineNews): void {
    switch (news.type) {
      case "status":
        this.learn(news.room, { page: { status: news.status } });
        return;
      case "facts":
        this.learnFacts(news.room, news.facts);
        return;
      case "renderer":
        if (news.compressed) this.assets.addRenderer(news.sha256, news.compressed);
        this.learn(news.room, { page: { renderer: news.sha256 } });
        return;
      case "font":
        this.assets.allowFont(news.name);
        return;
      case "frame":
        this.show(news.room, news.viewers, news.message);
        return;
      case "idle":
        Logger.info(`[SharedBrowser] Closing an unused browser in ${news.room}`);
        void this.close(news.room).catch((error: unknown) =>
          Logger.warn("[SharedBrowser] Failed to close an unused browser:", error),
        );
        return;
      case "problem":
        Logger.warn(`[SharedBrowser] ${news.room}: ${news.message}`);
    }
  }

  private show(channelId: string, seats: string[], message: Uint8Array): void {
    const room = this.rooms.get(channelId);
    if (!room) return;
    for (const seat of seats) {
      const viewer = room.viewers.get(seat);
      if (!viewer) continue;
      if (!viewer.isPresent()) {
        this.unwatch(channelId, viewer.id);
        continue;
      }
      viewer.show(message, (isDrawn) =>
        this.engine.order({ type: "drawn", room: channelId, viewer: seat, isDrawn }),
      );
    }
  }

  private loseEngine(reason: string): void {
    Logger.error(`[SharedBrowser] The browser engine stopped: ${reason}`);
    for (const [channelId, room] of [...this.rooms]) {
      this.forget(channelId, room);
      room.announce("browser:closed", { roomId: room.roomId });
    }
  }
}

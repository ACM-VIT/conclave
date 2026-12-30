import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { BrowserRunApi, KitesurfSession } from "@conclave/shared-browser/kitesurf";
import {
  MAX_RENDERERS,
  type EngineOrder,
  type EngineQuestion,
  type EngineSettings,
  type FromEngine,
  type ToEngine,
} from "./engineProtocol.js";
import { SceneRelay } from "./sceneRelay.js";

const compress = promisify(gzip);

const MESSAGES_PER_SECOND = 1_500;

type SharedPage = { session: KitesurfSession; relay: SceneRelay };

export class EngineHost {
  private readonly pages = new Map<string, SharedPage>();
  private sharedRenderers: string[] = [];
  private readonly api: BrowserRunApi;

  constructor(
    private readonly settings: EngineSettings,
    private readonly tell: (message: FromEngine) => void,
  ) {
    this.api = new BrowserRunApi(settings);
  }

  receive(message: ToEngine): void {
    if (!("call" in message)) {
      this.obey(message);
      return;
    }
    const { call, ...question } = message;
    this.answer(question).then(
      (value) => this.tell({ type: "answer", call, value }),
      (error: unknown) =>
        this.tell({
          type: "failure",
          call,
          message: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  private obey(order: EngineOrder): void {
    const page = this.pages.get(order.room);
    if (!page) return;
    const { session, relay } = page;
    switch (order.type) {
      case "navigate":
        session.navigate(order.address);
        return;
      case "control":
        if (order.action === "back") session.goBack();
        else if (order.action === "forward") session.goForward();
        else session.reload();
        return;
      case "resize":
        session.resize(order.size);
        return;
      case "inputs":
        for (const input of order.inputs) session.input(input);
        return;
      case "touch":
        session.touch();
        return;
      case "join":
        relay.join(order.viewer);
        return;
      case "leave":
        relay.leave(order.viewer);
        return;
      case "drawn":
        relay.acknowledge(order.viewer, order.isDrawn);
    }
  }

  private async answer(question: EngineQuestion): Promise<unknown> {
    switch (question.type) {
      case "launch":
        return this.launch(question.room, question.address, question.size);
      case "close":
        return this.close(question.room);
      case "selection":
        return this.require(question.room).session.selection();
      case "observe":
        return this.require(question.room).session.observe();
      case "perform":
        return this.require(question.room).session.perform(question.action);
    }
  }

  private require(room: string): SharedPage {
    const page = this.pages.get(room);
    if (!page) throw new Error("No browser session found for this room");
    return page;
  }

  private async launch(room: string, address: string, size: { width: number; height: number }): Promise<void> {
    if (this.pages.has(room)) throw new Error("Browser session already exists for this room");
    const relay = new SceneRelay({
      send: (viewers, message) => this.tell({ type: "frame", room, viewers, message }),
      restartStream: () => session.restartStream(),
      onFont: (name) => this.tell({ type: "font", name }),
      gapMs: () => this.gapMs(),
    });
    const session = new KitesurfSession({
      api: this.api,
      address,
      size,
      idleTimeoutMs: this.settings.idleTimeoutMs,
      events: {
        onStatus: (status) => this.tell({ type: "status", room, status }),
        onFacts: (facts) => this.tell({ type: "facts", room, facts }),
        onReset: () => relay.reset(),
        onResources: (batch) => relay.addResources(batch),
        onScene: (scene) => relay.addScene(scene),
        onRenderer: (sha256, read) => void this.shareRenderer(room, sha256, read),
        onIdle: () => this.tell({ type: "idle", room }),
        onProblem: (message) => this.tell({ type: "problem", room, message }),
      },
    });
    const page = { session, relay };
    this.pages.set(room, page);
    try {
      await session.start();
    } catch (error) {
      if (this.pages.get(room) === page) this.pages.delete(room);
      relay.close();
      throw error;
    }
  }

  private async close(room: string): Promise<void> {
    const page = this.pages.get(room);
    if (!page) return;
    this.pages.delete(room);
    page.relay.close();
    await page.session.close();
  }

  private gapMs(): number {
    let viewers = 0;
    for (const { relay } of this.pages.values()) viewers += relay.viewerCount;
    return (viewers * 1_000) / MESSAGES_PER_SECOND;
  }

  private async shareRenderer(room: string, sha256: string, read: () => Promise<Buffer>): Promise<void> {
    try {
      const isShared = this.sharedRenderers.includes(sha256);
      const compressed = isShared ? null : new Uint8Array(await compress(await read()));
      if (!isShared) this.sharedRenderers = [...this.sharedRenderers, sha256].slice(-MAX_RENDERERS);
      this.tell({ type: "renderer", room, sha256, compressed });
    } catch (error) {
      this.tell({
        type: "problem",
        room,
        message: error instanceof Error ? error.message : "The page renderer could not be read",
      });
    }
  }
}

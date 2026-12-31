import pageCaret from "../pageCaret.generated.json" with { type: "json" };
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { CdpConnection, type CdpEvent } from "./cdpConnection.js";
import { PageInputQueue, type PageInput } from "./pageInput.js";
import { readSceneEnvelope } from "./sceneEnvelope.js";
import { SELECTED_TEXT } from "./selection.js";

export type PageSize = { width: number; height: number };

export type PageFacts = {
    url: string;
    title: string;
    loading: boolean;
    canGoBack: boolean;
    canGoForward: boolean;
};

export type PageScene = PageSize & { bytes: Buffer };

export type RendererManifest = { sha256: string; bytes: number };

export type KitesurfPageEvents = {
    onReset: () => void;
    onResources: (batch: Buffer) => void;
    onScene: (scene: PageScene) => void;
    onFacts: (facts: PageFacts) => void;
    onLost: (reason: string) => void;
};

export type KitesurfPageOptions = {
    socketUrl: string;
    headers: Record<string, string>;
    timeoutMs: number;
    size: PageSize;
    events: KitesurfPageEvents;
};

const FRAMES_PER_SECOND = 30;
const MAX_SCENE_BYTES = 8 * 1024 * 1024;
const RENDERER_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_RENDERER_BYTES = 16 * 1024 * 1024;
const WATCH_EVERY_MS = 5_000;
const DOCUMENT_AFTER_REPLY_MS = 2_000;
const SILENT_AFTER_MS = 10_000;
const KEEP_ALIVE_EVERY_MS = 20_000;
const FACTS_AFTER_NAVIGATION_MS = 50;
const FACTS_AFTER_SCENE_MS = 2_000;
const FACTS_TIMEOUT_MS = 4_000;
const LOADING_GIVES_UP_AFTER_MS = 30_000;
const MAX_TITLE_LENGTH = 300;
const MAX_SELECTION_LENGTH = 100_000;

const ONE_VIEW_SCRIPT = `window.open = (address) => {
    try {
        const target = new URL(address, location.href);
        if (target.protocol === "http:" || target.protocol === "https:") top.location.href = target.href;
    } catch {}
    return null;
};`;

const TITLE_SCRIPT = `String(document.title).slice(0, ${MAX_TITLE_LENGTH})`;

const SELECTION_SCRIPT = `${SELECTED_TEXT}.slice(0, ${MAX_SELECTION_LENGTH})`;

const nothing = z.unknown();
const targetInfo = z.object({ targetId: z.string(), type: z.string(), url: z.string().default("") });
const targetList = z.object({ targetInfos: z.array(targetInfo) });
const createdTarget = z.object({ targetId: z.string() });
const attachedTarget = z.object({ sessionId: z.string() });
const navigationReply = z.object({ errorText: z.string().optional() });
const navigationHistory = z.object({
    currentIndex: z.number().int(),
    entries: z.array(z.object({ id: z.number(), url: z.string(), title: z.string().default("") })),
});
const evaluation = z.object({
    result: z.object({ value: z.unknown().optional() }).optional(),
    exceptionDetails: z.unknown().optional(),
});
const rendererManifest = z.object({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().positive().max(MAX_RENDERER_BYTES),
});
const rendererChunk = z.object({ dataB64: z.string() });
const sceneFrame = z.object({ data: z.string() });
const frameEvent = z.object({ frameId: z.string().optional() }).optional();
const navigatedFrame = z.object({
    frame: z.object({ id: z.string(), parentId: z.string().optional(), url: z.string() }),
});
const targetEvent = z.object({ targetInfo });

const messageOf = (error: unknown, otherwise: string): string => (error instanceof Error ? error.message : otherwise);

const isWebAddress = (address: string): boolean => /^https?:\/\//i.test(address);

export class KitesurfPage {
    private connection!: CdpConnection;
    private sessionId = "";
    private targetId = "";
    private mainFrameId = "";
    private size: PageSize;
    private readonly inputs = new PageInputQueue(
        ({ method, params }) => this.call(method, params, nothing),
        async (text) => (await this.evaluate(`${SELECTED_TEXT} === ${JSON.stringify(text)}`)) === true,
    );
    private facts: PageFacts = { url: "", title: "", loading: false, canGoBack: false, canGoForward: false };
    private lastScene: Buffer | null = null;
    private isStreaming = false;
    private isLeaving = false;
    private isAttached = false;
    private isOver = false;
    private lastHeardAt = Date.now();
    private lastKeepAliveAt = Date.now();
    private watch?: NodeJS.Timeout;
    private loadingTimer?: NodeJS.Timeout;
    private factsTimer?: NodeJS.Timeout;
    private factsDueAt = 0;
    private isReadingTitle = false;
    private isTitleStale = false;
    private documentWaiters: (() => void)[] = [];
    hasDocument = false;

    private constructor(private readonly options: KitesurfPageOptions) {
        this.size = options.size;
    }

    static async open(options: KitesurfPageOptions): Promise<KitesurfPage> {
        const page = new KitesurfPage(options);
        page.connection = await CdpConnection.open({
            url: options.socketUrl,
            headers: options.headers,
            openTimeoutMs: options.timeoutMs,
            onEvent: (event) => page.receive(event),
            onClose: (reason) => page.lose(reason),
        });
        try {
            await page.attach();
        } catch (error) {
            page.close();
            throw error;
        }
        page.isAttached = true;
        page.watch = setInterval(() => void page.check(), WATCH_EVERY_MS);
        return page;
    }

    async navigate(address: string): Promise<void> {
        this.isLeaving = true;
        this.setLoading(true, { url: address, title: "" });
        try {
            const reply = await this.call(
                "Page.navigate",
                { url: address },
                navigationReply,
                LOADING_GIVES_UP_AFTER_MS,
            );
            if (reply.errorText) throw new Error(`The page did not open: ${reply.errorText}`);
        } catch (error) {
            this.setLoading(false);
            throw error;
        } finally {
            this.isLeaving = false;
            this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
        }
    }

    async openDocument(address: string, timeoutMs: number): Promise<void> {
        let timer: NodeJS.Timeout | undefined;
        const documentReady = new Promise<void>((resolve) => this.documentWaiters.push(resolve));
        const tooLate = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("The page did not open in time")), timeoutMs);
        });
        const settled = this.navigate(address).then(() => delay(DOCUMENT_AFTER_REPLY_MS));
        settled.catch(() => undefined);
        try {
            await Promise.race([documentReady, settled, tooLate]);
        } finally {
            clearTimeout(timer);
        }
    }

    async goThroughHistory(step: -1 | 1): Promise<void> {
        const { currentIndex, entries } = await this.call("Page.getNavigationHistory", {}, navigationHistory);
        const entry = entries[currentIndex + step];
        if (!entry || !isWebAddress(entry.url)) return;
        this.setLoading(true);
        await this.call("Page.navigateToHistoryEntry", { entryId: entry.id }, nothing);
        this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
    }

    async reload(): Promise<void> {
        this.setLoading(true);
        await this.call("Page.reload", {}, nothing, LOADING_GIVES_UP_AFTER_MS);
        this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
    }

    async resize(size: PageSize): Promise<void> {
        this.size = size;
        await this.call(
            "Emulation.setDeviceMetricsOverride",
            { ...size, deviceScaleFactor: 1, mobile: false },
            nothing,
        );
    }

    input(input: PageInput): void {
        this.inputs.push(input);
    }

    async selection(): Promise<string> {
        const text = z.string().parse(await this.evaluate(SELECTION_SCRIPT));
        return text.slice(0, MAX_SELECTION_LENGTH);
    }

    async evaluate(expression: string, timeoutMs?: number): Promise<unknown> {
        const reply = await this.call(
            "Runtime.evaluate",
            { expression, returnByValue: true },
            evaluation,
            timeoutMs,
        );
        if (reply.exceptionDetails !== undefined) throw new Error("The page could not answer");
        return reply.result?.value;
    }

    async restartStream(): Promise<void> {
        this.isStreaming = false;
        await this.call("Kitesurf.stopSceneStream", {}, nothing).catch(() => undefined);
        if (this.isOver) return;
        try {
            await this.startStream();
        } catch (error) {
            this.lose(messageOf(error, "The page stream did not start again"));
        }
    }

    rendererManifest(): Promise<RendererManifest> {
        return this.call("Kitesurf.getSceneHostManifest", {}, rendererManifest);
    }

    async readRenderer({ sha256, bytes: total }: RendererManifest): Promise<Buffer> {
        const offsets = Array.from(
            { length: Math.ceil(total / RENDERER_CHUNK_BYTES) },
            (_, index) => index * RENDERER_CHUNK_BYTES,
        );
        const chunks = await Promise.all(
            offsets.map(async (offset) => {
                const length = Math.min(RENDERER_CHUNK_BYTES, total - offset);
                const { dataB64 } = await this.call(
                    "Kitesurf.readSceneHost",
                    { sha256, offset, length },
                    rendererChunk,
                    LOADING_GIVES_UP_AFTER_MS,
                );
                return Buffer.from(dataB64, "base64");
            }),
        );
        const bytes = Buffer.concat(chunks);
        if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
            throw new Error("The page renderer does not match its hash");
        }
        return bytes;
    }

    close(): void {
        this.isOver = true;
        clearInterval(this.watch);
        clearTimeout(this.loadingTimer);
        clearTimeout(this.factsTimer);
        this.connection.close();
    }

    private async attach(): Promise<void> {
        const { targetInfos } = await this.browserCall("Target.getTargets", {}, targetList);
        const pages = targetInfos.filter((target) => target.type === "page");
        const current = pages.find((target) => isWebAddress(target.url));
        this.hasDocument = Boolean(current);
        this.targetId =
            (current ?? pages[0])?.targetId ??
            (await this.browserCall("Target.createTarget", { url: "about:blank" }, createdTarget)).targetId;
        this.mainFrameId = this.targetId;
        const attached = await this.browserCall(
            "Target.attachToTarget",
            { targetId: this.targetId, flatten: true },
            attachedTarget,
        );
        this.sessionId = attached.sessionId;
        await Promise.all([
            this.call("Page.enable", {}, nothing),
            this.call("Page.addScriptToEvaluateOnNewDocument", { source: `${ONE_VIEW_SCRIPT}\n${pageCaret}` }, nothing),
            this.browserCall("Target.setDiscoverTargets", { discover: true }, nothing),
            this.resize(this.size),
        ]);
        await this.startStream();
        if (this.hasDocument) this.readFactsIn(0);
    }

    private async startStream(): Promise<void> {
        this.lastScene = null;
        this.lastHeardAt = Date.now();
        this.isStreaming = true;
        this.options.events.onReset();
        await this.call(
            "Kitesurf.startSceneStream",
            { ...this.size, fps: FRAMES_PER_SECOND, allowPartial: false },
            nothing,
        );
    }

    private call<Result>(
        method: string,
        params: Record<string, unknown>,
        result: z.ZodType<Result>,
        timeoutMs = this.options.timeoutMs,
    ): Promise<Result> {
        return this.connection.call(method, params, result, { sessionId: this.sessionId, timeoutMs });
    }

    private browserCall<Result>(
        method: string,
        params: Record<string, unknown>,
        result: z.ZodType<Result>,
    ): Promise<Result> {
        return this.connection.call(method, params, result, { timeoutMs: this.options.timeoutMs });
    }

    private receive({ method, params }: CdpEvent): void {
        this.lastHeardAt = Date.now();
        switch (method) {
            case "Kitesurf.sceneFrame":
                this.receiveScene(params);
                return;
            case "Page.frameStartedLoading":
                if (this.isMainFrame(params)) this.setLoading(true);
                return;
            case "Page.frameStoppedLoading":
                if (this.isMainFrame(params)) this.setLoading(false);
                this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
                return;
            case "Page.loadEventFired":
                this.setLoading(false);
                this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
                return;
            case "Page.domContentEventFired":
                for (const resolve of this.documentWaiters.splice(0)) resolve();
                this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
                return;
            case "Page.navigatedWithinDocument":
                for (const resolve of this.documentWaiters.splice(0)) resolve();
                this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
                return;
            case "Page.frameNavigated":
                this.receiveNavigation(params);
                return;
            case "Target.targetCreated":
            case "Target.targetInfoChanged":
                this.receiveTarget(params);
                return;
        }
    }

    private receiveScene(params: unknown): void {
        const frame = sceneFrame.safeParse(params);
        if (!frame.success || !this.isStreaming) return;
        const envelope = readSceneEnvelope(Buffer.from(frame.data.data, "base64"));
        if (!envelope) return;
        switch (envelope.kind) {
            case "alive":
                return;
            case "reset":
                this.lastScene = null;
                this.options.events.onReset();
                return;
            case "resources":
                this.options.events.onResources(envelope.batch);
                return;
            case "scene": {
                this.connection.send(
                    "Kitesurf.sceneFrameAck",
                    { seq: envelope.sequence, painted: true },
                    this.sessionId,
                );
                const { scene: bytes, width, height } = envelope;
                if (bytes.length > MAX_SCENE_BYTES || this.lastScene?.equals(bytes)) return;
                this.lastScene = bytes;
                this.options.events.onScene({ bytes, width, height });
                this.readFactsIn(FACTS_AFTER_SCENE_MS);
            }
        }
    }

    private receiveNavigation(params: unknown): void {
        const navigated = navigatedFrame.safeParse(params);
        if (!navigated.success || navigated.data.frame.parentId) return;
        const { id, url } = navigated.data.frame;
        this.mainFrameId = id;
        this.isLeaving = false;
        if (isWebAddress(url)) this.learn({ url, title: url === this.facts.url ? this.facts.title : "" });
        this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
    }

    private receiveTarget(params: unknown): void {
        const event = targetEvent.safeParse(params);
        if (!event.success) return;
        const { targetId, type, url } = event.data.targetInfo;
        if (type !== "page" || targetId === this.targetId || !isWebAddress(url)) return;
        this.connection.send("Target.closeTarget", { targetId });
        void this.navigate(url).catch(() => undefined);
    }

    private isMainFrame(params: unknown): boolean {
        const event = frameEvent.safeParse(params);
        const frameId = event.success ? event.data?.frameId : undefined;
        return frameId === undefined || frameId === this.mainFrameId;
    }

    private setLoading(loading: boolean, news: Partial<PageFacts> = {}): void {
        clearTimeout(this.loadingTimer);
        if (loading) {
            this.loadingTimer = setTimeout(() => this.learn({ loading: false }), LOADING_GIVES_UP_AFTER_MS);
        }
        this.learn({ ...news, loading });
    }

    private learn(news: Partial<PageFacts>): void {
        const { title, ...rest } = { ...this.facts, ...news };
        const next = { ...rest, title: title.slice(0, MAX_TITLE_LENGTH) };
        const isSame =
            next.url === this.facts.url &&
            next.title === this.facts.title &&
            next.loading === this.facts.loading &&
            next.canGoBack === this.facts.canGoBack &&
            next.canGoForward === this.facts.canGoForward;
        if (isSame || this.isOver) return;
        this.facts = next;
        this.options.events.onFacts(next);
    }

    private readFactsIn(delayMs: number): void {
        const dueAt = Date.now() + delayMs;
        if (this.isOver || (this.factsTimer && this.factsDueAt <= dueAt)) return;
        clearTimeout(this.factsTimer);
        this.factsDueAt = dueAt;
        this.factsTimer = setTimeout(() => {
            this.factsTimer = undefined;
            void this.readHistory();
            void this.readTitle();
        }, delayMs);
    }

    private async readHistory(): Promise<void> {
        try {
            const { currentIndex, entries } = await this.call(
                "Page.getNavigationHistory",
                {},
                navigationHistory,
                FACTS_TIMEOUT_MS,
            );
            const entry = entries[currentIndex];
            const isShown = entry && isWebAddress(entry.url) && !this.isLeaving;
            const isSamePage = entry?.url === this.facts.url && this.facts.title !== "";
            this.learn({
                ...(isShown ? { url: entry.url, title: isSamePage ? this.facts.title : entry.title } : {}),
                canGoBack: isWebAddress(entries[currentIndex - 1]?.url ?? ""),
                canGoForward: isWebAddress(entries[currentIndex + 1]?.url ?? ""),
            });
        } catch {
            this.readFactsIn(FACTS_AFTER_SCENE_MS);
        }
    }

    private async readTitle(): Promise<void> {
        if (this.isReadingTitle) {
            this.isTitleStale = true;
            return;
        }
        this.isReadingTitle = true;
        this.isTitleStale = false;
        const { url } = this.facts;
        try {
            const title = z.string().parse(await this.evaluate(TITLE_SCRIPT, FACTS_TIMEOUT_MS));
            if (url !== this.facts.url) this.isTitleStale = true;
            else if (!this.isLeaving) this.learn({ title });
        } catch {
            this.readFactsIn(FACTS_AFTER_SCENE_MS);
        } finally {
            this.isReadingTitle = false;
        }
        if (this.isTitleStale) this.readFactsIn(FACTS_AFTER_NAVIGATION_MS);
    }

    private async check(): Promise<void> {
        const now = Date.now();
        try {
            if (now - this.lastKeepAliveAt >= KEEP_ALIVE_EVERY_MS) {
                this.lastKeepAliveAt = now;
                await this.browserCall("Browser.getVersion", {}, nothing);
            }
            if (this.isStreaming && now - this.lastHeardAt >= SILENT_AFTER_MS) {
                throw new Error("The page stream went silent");
            }
        } catch (error) {
            this.lose(messageOf(error, "The page stopped answering"));
        }
    }

    private lose(reason: string): void {
        if (this.isOver) return;
        this.close();
        if (this.isAttached) this.options.events.onLost(reason);
    }
}

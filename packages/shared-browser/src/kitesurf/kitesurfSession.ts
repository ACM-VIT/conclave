import type { BrowserAgentAction, BrowserAgentObservation } from "../types.js";
import { observeForAgent, performAgentAction } from "./agent.js";
import type { BrowserRunApi, RemoteBrowser } from "./browserRunApi.js";
import {
    KitesurfPage,
    type KitesurfPageEvents,
    type PageFacts,
    type PageSize,
} from "./kitesurfPage.js";
import type { PageInput } from "./pageInput.js";

export type KitesurfStatus = "starting" | "live" | "reconnecting" | "failed";

export type KitesurfSessionEvents = Omit<KitesurfPageEvents, "onLost"> & {
    onStatus: (status: KitesurfStatus) => void;
    onRenderer: (sha256: string, read: () => Promise<Buffer>) => Promise<void>;
    onIdle: () => void;
    onProblem: (message: string) => void;
};

export type KitesurfSessionOptions = {
    api: BrowserRunApi;
    address: string;
    size: PageSize;
    idleTimeoutMs: number;
    events: KitesurfSessionEvents;
    retryDelaysMs?: readonly number[];
};

const RETRY_DELAYS_MS = [0, 500, 1_000, 2_000, 4_000, 8_000];
const MAX_SHOWN_ADDRESS_LENGTH = 2_048;
const TRIES_WITH_THE_SAME_BROWSER = 2;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class KitesurfSession {
    private remote: RemoteBrowser | null = null;
    private page: KitesurfPage | null = null;
    private address: string;
    private size: PageSize;
    private isClosed = false;
    private isConnecting = false;
    private isAddressWaiting = true;
    private idleTimer?: NodeJS.Timeout;
    private wake?: () => void;

    constructor(private readonly options: KitesurfSessionOptions) {
        this.address = options.address;
        this.size = options.size;
    }

    async start(): Promise<void> {
        this.touch();
        this.options.events.onStatus("starting");
        this.isConnecting = true;
        try {
            await this.connect();
        } catch (error) {
            await this.close();
            throw error;
        } finally {
            this.isConnecting = false;
        }
    }

    touch(): void {
        if (this.isClosed) return;
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => this.options.events.onIdle(), this.options.idleTimeoutMs);
    }

    navigate(address: string): void {
        this.address = address;
        this.isAddressWaiting = !this.page;
        if (!this.page) void this.recover();
        this.act((page) => page.navigate(address));
    }

    goBack(): void {
        this.act((page) => page.goThroughHistory(-1));
    }

    goForward(): void {
        this.act((page) => page.goThroughHistory(1));
    }

    reload(): void {
        if (!this.page) void this.recover();
        else this.act((page) => page.reload());
    }

    resize(size: PageSize): void {
        if (size.width === this.size.width && size.height === this.size.height) return;
        this.size = size;
        this.act((page) => page.resize(size));
    }

    input(input: PageInput): void {
        this.touch();
        this.page?.input(input);
    }

    restartStream(): void {
        void this.page?.restartStream().catch((error: unknown) => this.report(error));
    }

    selection(): Promise<string> {
        return this.requirePage().selection();
    }

    observe(): Promise<BrowserAgentObservation> {
        this.touch();
        return observeForAgent(this.requirePage());
    }

    perform(action: BrowserAgentAction): Promise<void> {
        this.touch();
        return performAgentAction(this.requirePage(), action);
    }

    async close(): Promise<void> {
        if (this.isClosed) return;
        this.isClosed = true;
        clearTimeout(this.idleTimer);
        this.wake?.();
        this.page?.close();
        this.page = null;
        await this.dropRemote();
    }

    private act(action: (page: KitesurfPage) => Promise<void>): void {
        this.touch();
        if (this.page) void action(this.page).catch((error: unknown) => this.report(error));
    }

    private report(error: unknown): void {
        if (!this.isClosed) this.options.events.onProblem(messageOf(error));
    }

    private requirePage(): KitesurfPage {
        if (!this.page) throw new Error("The shared browser is not connected");
        return this.page;
    }

    private async dropRemote(): Promise<void> {
        const remote = this.remote;
        this.remote = null;
        if (remote) await this.options.api.closeBrowser(remote.id).catch(() => undefined);
    }

    private async connect(): Promise<void> {
        const { api, events } = this.options;
        this.remote ??= await api.createBrowser();
        if (this.isClosed) {
            await this.dropRemote();
            throw new Error("The shared browser was closed");
        }
        const { size } = this;
        const page = await KitesurfPage.open({
            socketUrl: this.remote.socketUrl,
            headers: api.headers,
            timeoutMs: api.timeoutMs,
            size,
            events: {
                onReset: events.onReset,
                onResources: events.onResources,
                onScene: events.onScene,
                onFacts: (facts) => this.learn(facts),
                onLost: (reason) => {
                    if (this.page !== page) return;
                    this.page = null;
                    this.report(reason);
                    void this.recover();
                },
            },
        });
        if (this.isClosed) {
            page.close();
            throw new Error("The shared browser was closed");
        }
        this.page = page;
        if (this.size !== size) this.act(() => page.resize(this.size));
        if (this.isAddressWaiting || !page.hasDocument) this.navigate(this.address);
        try {
            const manifest = await page.rendererManifest();
            await events.onRenderer(manifest.sha256, () => page.readRenderer(manifest));
        } catch (error) {
            if (this.page === page) this.page = null;
            page.close();
            throw error;
        }
        if (this.page !== page) throw new Error("The shared browser lost its connection while opening");
        events.onStatus("live");
    }

    private learn(facts: PageFacts): void {
        if (facts.url) this.address = facts.url;
        this.options.events.onFacts({ ...facts, url: facts.url.slice(0, MAX_SHOWN_ADDRESS_LENGTH) });
    }

    private async recover(): Promise<void> {
        if (this.isConnecting || this.isClosed) return;
        this.isConnecting = true;
        this.options.events.onStatus("reconnecting");
        const delays = this.options.retryDelaysMs ?? RETRY_DELAYS_MS;
        for (const [tries, delayMs] of delays.entries()) {
            await this.sleep(delayMs);
            if (this.isClosed) break;
            if (tries === TRIES_WITH_THE_SAME_BROWSER) await this.dropRemote();
            try {
                await this.connect();
                this.isConnecting = false;
                return;
            } catch (error) {
                this.report(error);
            }
        }
        this.isConnecting = false;
        if (this.isClosed) return;
        await this.dropRemote();
        this.options.events.onStatus("failed");
    }

    private sleep(delayMs: number): Promise<void> {
        return new Promise((resolve) => {
            const timer = setTimeout(resolve, delayMs);
            this.wake = () => {
                clearTimeout(timer);
                resolve();
            };
        });
    }
}

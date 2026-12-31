import { z } from "zod";

export type BrowserRunConfig = {
    accountId: string;
    apiToken: string;
    baseUrl?: string;
    timeoutMs: number;
    fetchImpl?: typeof fetch;
};

export type RemoteBrowser = { id: string; socketUrl: string };

const failure = z.object({
    error: z.string().optional(),
    message: z.string().optional(),
    errors: z.array(z.object({ message: z.string().optional() })).optional(),
});
const createdBrowser = z.object({ sessionId: z.string().min(1), webSocketDebuggerUrl: z.url() });
const wrapped = z.object({ result: z.unknown().optional() });

const failureMessage = (payload: unknown, status: number): string => {
    const parsed = failure.safeParse(payload);
    const reason = parsed.success
        ? parsed.data.error ||
          parsed.data.message ||
          parsed.data.errors?.find((error) => error.message)?.message
        : undefined;
    return reason ?? `Cloudflare Browser Run returned HTTP ${status}`;
};

export class BrowserRunApi {
    readonly headers: Record<string, string>;
    readonly timeoutMs: number;
    private readonly baseUrl: string;
    private readonly fetchImpl: typeof fetch;

    constructor({ accountId, apiToken, baseUrl, timeoutMs, fetchImpl = fetch }: BrowserRunConfig) {
        this.headers = { Authorization: `Bearer ${apiToken}` };
        this.timeoutMs = timeoutMs;
        this.fetchImpl = fetchImpl;
        this.baseUrl = (
            baseUrl ||
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/browser-run`
        ).replace(/\/+$/, "");
    }

    async checkHealth(): Promise<void> {
        const sessions = await this.request("GET", "/devtools/session");
        if (!Array.isArray(sessions)) {
            throw new Error("Cloudflare Browser Run returned an invalid session list");
        }
    }

    async createBrowser(): Promise<RemoteBrowser> {
        const created = createdBrowser.safeParse(
            await this.request("POST", "/devtools/browser?browser=kitesurf"),
        );
        if (!created.success) throw new Error("Cloudflare Browser Run returned an invalid session");
        return { id: created.data.sessionId, socketUrl: created.data.webSocketDebuggerUrl };
    }

    async closeBrowser(id: string): Promise<void> {
        await this.request("DELETE", `/devtools/browser/${encodeURIComponent(id)}`);
    }

    private async request(method: string, path: string): Promise<unknown> {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
            method,
            headers: { ...this.headers, Accept: "application/json" },
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error(failureMessage(payload, response.status));
        const envelope = wrapped.safeParse(payload);
        return envelope.success && envelope.data.result !== undefined ? envelope.data.result : payload;
    }
}

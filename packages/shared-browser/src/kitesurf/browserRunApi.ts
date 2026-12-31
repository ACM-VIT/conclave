import { z } from "zod";

export type BrowserRunConfig = {
    accountId: string;
    apiToken: string;
    baseUrl?: string;
    timeoutMs: number;
    fetchImpl?: typeof fetch;
};

const failure = z.object({
    error: z.string().optional(),
    message: z.string().optional(),
    errors: z.array(z.object({ message: z.string().optional() })).optional(),
});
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
    readonly kitesurfUrl: string;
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
        this.kitesurfUrl = `${this.baseUrl.replace(/^http/, "ws")}/devtools/browser?browser=kitesurf`;
    }

    async checkHealth(): Promise<void> {
        const sessions = await this.get("/devtools/session");
        if (!Array.isArray(sessions)) {
            throw new Error("Cloudflare Browser Run returned an invalid session list");
        }
    }

    private async get(path: string): Promise<unknown> {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
            method: "GET",
            headers: { ...this.headers, Accept: "application/json" },
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error(failureMessage(payload, response.status));
        const envelope = wrapped.safeParse(payload);
        return envelope.success && envelope.data.result !== undefined ? envelope.data.result : payload;
    }
}

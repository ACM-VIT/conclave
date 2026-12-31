import WebSocket from "ws";
import { z } from "zod";

const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
const DEFAULT_CALL_TIMEOUT_MS = 10_000;

const incomingMessage = z.object({
    id: z.number().optional(),
    method: z.string().optional(),
    params: z.unknown().optional(),
    result: z.unknown().optional(),
    error: z.object({ message: z.string().default("The browser refused the command") }).optional(),
});

export type CdpEvent = { method: string; params: unknown };

type PendingCall = {
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
};

type CallOptions = { sessionId?: string; timeoutMs?: number };

export type CdpConnectionOptions = {
    url: string;
    headers: Record<string, string>;
    openTimeoutMs: number;
    signal?: AbortSignal;
    onEvent: (event: CdpEvent) => void;
    onClose: (reason: string) => void;
};

export class CdpConnection {
    private readonly pending = new Map<number, PendingCall>();
    private nextId = 0;
    private isClosed = false;

    private constructor(
        private readonly socket: WebSocket,
        private readonly options: CdpConnectionOptions,
    ) {
        socket.on("message", (data: Buffer) => this.receive(data));
        socket.on("close", (code) => this.finish(`the connection closed (${code})`));
        socket.on("error", (error) => this.finish(error.message));
    }

    static open(options: CdpConnectionOptions): Promise<CdpConnection> {
        return new Promise((resolve, reject) => {
            const socket = new WebSocket(options.url, {
                headers: options.headers,
                handshakeTimeout: options.openTimeoutMs,
                maxPayload: MAX_MESSAGE_BYTES,
                perMessageDeflate: false,
            });
            socket.binaryType = "nodebuffer";
            options.signal?.addEventListener("abort", () => socket.terminate(), { once: true });
            socket.on("error", reject);
            socket.once("open", () => resolve(new CdpConnection(socket, options)));
        });
    }

    async call<Result>(
        method: string,
        params: Record<string, unknown>,
        result: z.ZodType<Result>,
        { sessionId, timeoutMs = DEFAULT_CALL_TIMEOUT_MS }: CallOptions = {},
    ): Promise<Result> {
        if (this.isClosed) throw new Error("The browser connection is closed");
        const id = ++this.nextId;
        const reply = await new Promise<unknown>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`${method} did not answer in time`));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            this.socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
        return result.parse(reply);
    }

    send(method: string, params: Record<string, unknown>, sessionId?: string): void {
        if (this.isClosed) return;
        this.socket.send(JSON.stringify({ id: ++this.nextId, method, params, sessionId }));
    }

    close(): void {
        if (this.isClosed) return;
        this.finish("the connection was closed");
        this.socket.close();
        setTimeout(() => this.socket.terminate(), 2_000).unref();
    }

    private receive(data: Buffer): void {
        let raw: unknown;
        try {
            raw = JSON.parse(data.toString("utf8"));
        } catch {
            return;
        }
        const message = incomingMessage.safeParse(raw);
        if (!message.success) return;
        const { id, method, params, result, error } = message.data;
        if (id === undefined) {
            if (method) this.options.onEvent({ method, params });
            return;
        }
        const call = this.pending.get(id);
        if (!call) return;
        this.pending.delete(id);
        clearTimeout(call.timer);
        if (error) call.reject(new Error(error.message));
        else call.resolve(result);
    }

    private finish(reason: string): void {
        if (this.isClosed) return;
        this.isClosed = true;
        for (const call of this.pending.values()) {
            clearTimeout(call.timer);
            call.reject(new Error(`The browser connection was lost: ${reason}`));
        }
        this.pending.clear();
        this.options.onClose(reason);
    }
}

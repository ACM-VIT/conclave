import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { BrowserRunApi } from "../../src/kitesurf/browserRunApi.js";

type Command = { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
type Answer = (params: Record<string, unknown>) => unknown;

const KITESURF_PATH = "/browser-run/devtools/browser?browser=kitesurf";

export const renderer = Buffer.from("a renderer that is longer than one byte");

const envelope = (kind: number, sequence: number, payload: Buffer): Buffer => {
    const head = Buffer.alloc(11);
    head[0] = kind;
    head[1] = 2;
    head.writeUInt32LE(sequence, 3);
    return Buffer.concat([head, payload]);
};

export const sceneBytes = (text: string, width = 1280, height = 720): Buffer => {
    const head = Buffer.alloc(16);
    head.write("KSC0", "latin1");
    head.writeUInt32LE(18, 4);
    head.writeUInt32LE(width, 8);
    head.writeUInt32LE(height, 12);
    return Buffer.concat([head, Buffer.from(text)]);
};

const answers: Record<string, Answer> = {
    "Target.getTargets": () => ({ targetInfos: [{ targetId: "page-1", type: "page", url: "about:blank" }] }),
    "Target.attachToTarget": () => ({ sessionId: "attached-1" }),
    "Page.getNavigationHistory": () => ({ currentIndex: 0, entries: [{ id: 0, url: "about:blank" }] }),
    "Runtime.evaluate": () => ({ result: { value: "" } }),
    "Kitesurf.getSceneHostManifest": () => ({
        sha256: createHash("sha256").update(renderer).digest("hex"),
        bytes: renderer.length,
    }),
    "Kitesurf.readSceneHost": ({ offset, length }) => ({
        dataB64: renderer.subarray(Number(offset), Number(offset) + Number(length)).toString("base64"),
    }),
};

export const startFakeKitesurf = async (
    t: { after: (cleanUp: () => void) => void },
    {
        chromeEndpoint,
        overrides = {},
        timeoutMs = 1_000,
    }: { chromeEndpoint?: string; overrides?: Record<string, Answer>; timeoutMs?: number } = {},
) => {
    const http = createServer((req, res) => {
        requests.push({
            method: req.method ?? "",
            path: req.url ?? "",
            authorization: req.headers.authorization ?? null,
        });
        res.setHeader("Content-Type", "application/json");
        res.end("[]");
    });
    const server = new WebSocketServer({ server: http });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const host = `127.0.0.1:${(http.address() as AddressInfo).port}`;
    const commands: Command[] = [];
    const connections: { path: string; authorization: string | null }[] = [];
    const requests: { method: string; path: string; authorization: string | null }[] = [];
    let sequence = 0;
    const unanswered = new Set<string>();
    let isRefusing = false;

    const answer = (command: Command, socket: WebSocket, isKitesurf: boolean): void => {
        if (!isKitesurf && command.method.startsWith("Kitesurf.")) {
            const message = `'${command.method}' wasn't found`;
            socket.send(JSON.stringify({ id: command.id, error: { code: -32601, message } }));
            return;
        }
        const reply = { ...answers, ...overrides }[command.method];
        try {
            socket.send(JSON.stringify({ id: command.id, result: reply ? reply(command.params) : {} }));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            socket.send(JSON.stringify({ id: command.id, error: { code: -32000, message } }));
        }
    };

    server.on("connection", (socket, req) => {
        const path = req.url ?? "";
        connections.push({ path, authorization: req.headers.authorization ?? null });
        if (isRefusing) {
            socket.terminate();
            return;
        }
        const isKitesurf = path === KITESURF_PATH;
        const chrome = chromeEndpoint ? new WebSocket(chromeEndpoint) : null;
        const waiting: string[] = [];
        chrome?.on("open", () => waiting.splice(0).forEach((message) => chrome.send(message)));
        chrome?.on("message", (data) => socket.send(data.toString()));
        socket.on("close", () => chrome?.close());
        socket.on("message", (data) => {
            const text = data.toString();
            const command = JSON.parse(text) as Command;
            commands.push(command);
            if (unanswered.has(command.method)) return;
            if (!chrome || command.method.startsWith("Kitesurf.") || overrides[command.method]) answer(command, socket, isKitesurf);
            else if (chrome.readyState === WebSocket.OPEN) chrome.send(text);
            else waiting.push(text);
        });
    });
    t.after(() => {
        for (const client of server.clients) client.terminate();
        http.closeAllConnections();
        http.close();
    });

    const emit = (method: string, params?: unknown): void => {
        for (const client of server.clients) client.send(JSON.stringify({ method, params, sessionId: "attached-1" }));
    };
    const emitFrame = (frame: Buffer): void => emit("Kitesurf.sceneFrame", { data: frame.toString("base64") });
    const baseUrl = `http://${host}/browser-run`;

    return {
        baseUrl,
        commands,
        connections,
        openBrowsers: () => [...server.clients].filter((client) => client.readyState === WebSocket.OPEN).length,
        requests,
        sent: (method: string) => commands.filter((command) => command.method === method).map(({ params }) => params),
        emit,
        emitScene: (scene: Buffer) => emitFrame(envelope(3, ++sequence, scene)),
        emitResources: (batch: Buffer) => emitFrame(envelope(4, 0, batch)),
        emitReset: () => emitFrame(envelope(2, 0, Buffer.from(JSON.stringify({ t: "sceneReset" })))),
        drop: () => {
            for (const client of server.clients) client.terminate();
        },
        ignore: (method: string) => {
            unanswered.add(method);
        },
        refuse: (refusing: boolean) => {
            isRefusing = refusing;
        },
        api: new BrowserRunApi({ accountId: "account-1", apiToken: "secret-token", baseUrl, timeoutMs }),
    };
};

export const until = async (isTrue: () => boolean, what: string): Promise<void> => {
    const deadline = Date.now() + 5_000;
    while (!isTrue()) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
};

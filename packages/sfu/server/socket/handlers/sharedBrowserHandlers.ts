import { Admin } from "../../../config/classes/Admin.js";
import type { PlainTransport, Producer, RtpParameters } from "mediasoup/types";
import type { SharedBrowserState } from "@conclave/meeting-core/shared-browser";
import type { LaunchBrowserResponse } from "../../../types.js";
import { config } from "../../../config/config.js";
import { Logger } from "../../../utilities/loggers.js";
import type { ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { runDetached } from "../../runDetached.js";
import { normalizeBrowserUrl } from "../../sharedBrowser/address.js";
import { respond } from "./ack.js";
import { registerKitesurfBrowserHandlers } from "./kitesurfBrowserHandlers.js";
import {
    callBrowserService,
    describeBrowserServiceError,
    getCachedBrowserServiceCapabilities,
    getBrowserServiceCapabilities,
    getKitesurfBrowsers,
    isMissingBrowserSessionError,
    usesKitesurf,
    type BrowserServiceCapabilities,
} from "../../browserServiceClient.js";

const BROWSER_AUDIO_USER_ID_PREFIX = "shared-browser";
const BROWSER_AUDIO_PAYLOAD_TYPE = 111;
const BROWSER_AUDIO_CLOCK_RATE = 48000;
const BROWSER_AUDIO_CHANNELS = 2;

const BROWSER_VIDEO_USER_ID_PREFIX = "shared-browser-video";
const BROWSER_VIDEO_PAYLOAD_TYPE = 96;
const BROWSER_VIDEO_CLOCK_RATE = 90000;

interface BrowserServiceSessionResponse {
    success: boolean;
    error?: string;
    session?: {
        noVncUrl?: string;
        provider?: SharedBrowserState["provider"];
    };
}

const roomBrowserStates: Map<string, SharedBrowserState> = new Map();

// Launches in flight, by channel. A launch spans several awaits (capability
// probe, browser audio and video producers, the service's /launch) before the
// channel is marked active. Without this "launching" state a second launch
// passed the `active` check and leaked the first launch's producers, and a
// close (or the room closing) during a launch was lost.
const launchingBrowserChannels: Map<string, { cancelled: boolean }> = new Map();
const roomBrowserAudio: Map<
    string,
    {
        transport: PlainTransport;
        producer: Producer;
        userId: string;
        payloadType: number;
        ssrc: number;
    }
> = new Map();

const roomBrowserVideo: Map<
    string,
    {
        transport: PlainTransport;
        producer: Producer;
        userId: string;
        payloadType: number;
        ssrc: number;
    }
> = new Map();

export const getBrowserState = (channelId: string): SharedBrowserState => {
    if (usesKitesurf()) return getKitesurfBrowsers().state(channelId) ?? { active: false };
    return roomBrowserStates.get(channelId) || { active: false };
};

const setBrowserState = (channelId: string, state: SharedBrowserState): void => {
    roomBrowserStates.set(channelId, state);
};

export const clearBrowserState = (channelId: string): void => {
    if (usesKitesurf()) {
        runDetached("Closing an unused shared browser", () => getKitesurfBrowsers().close(channelId));
        return;
    }
    roomBrowserStates.delete(channelId);
};

const createBrowserAudioProducer = async (
    context: ConnectionContext,
    channelId: string
): Promise<{
    ip: string;
    port: number;
    rtcpPort: number;
    payloadType: number;
    ssrc: number;
} | null> => {
    if (!context.currentRoom) return null;

    const existing = roomBrowserAudio.get(channelId);
    if (existing) {
        return {
            ip:
                config.plainTransport.announcedIp ||
                config.webRtcTransport.listenIps[0]?.announcedIp ||
                existing.transport.tuple.localAddress,
            port: existing.transport.tuple.localPort,
            rtcpPort: existing.transport.rtcpTuple?.localPort ?? existing.transport.tuple.localPort + 1,
            payloadType: existing.payloadType,
            ssrc: existing.ssrc,
        };
    }

    const transport = await context.currentRoom.createPlainTransport();
    const ssrc = Math.floor(Math.random() * 0x7fffffff);
    const rtpParameters: RtpParameters = {
        codecs: [
            {
                mimeType: "audio/opus",
                payloadType: BROWSER_AUDIO_PAYLOAD_TYPE,
                clockRate: BROWSER_AUDIO_CLOCK_RATE,
                channels: BROWSER_AUDIO_CHANNELS,
            },
        ],
        encodings: [{ ssrc }],
        rtcp: { cname: `browser-${channelId}` },
    };

    const producer = await transport.produce({
        kind: "audio",
        rtpParameters,
        appData: { type: "webcam" },
    });

    const userId = `${BROWSER_AUDIO_USER_ID_PREFIX}:${channelId}`;
    context.currentRoom.addSystemProducer(producer, userId, "webcam");

    roomBrowserAudio.set(channelId, {
        transport,
        producer,
        userId,
        payloadType: BROWSER_AUDIO_PAYLOAD_TYPE,
        ssrc,
    });

    context.io.to(channelId).emit("newProducer", {
        producerId: producer.id,
        producerUserId: userId,
        kind: "audio",
        type: "webcam",
        paused: producer.paused,
        producerSeq: context.currentRoom.getProducerInfoById(producer.id)
            ?.producerSeq,
        roomId: context.currentRoom.id,
    });

    const targetIp =
        config.plainTransport.announcedIp ||
        config.webRtcTransport.listenIps[0]?.announcedIp ||
        transport.tuple.localAddress;

    return {
        ip: targetIp,
        port: transport.tuple.localPort,
        rtcpPort: transport.rtcpTuple?.localPort ?? transport.tuple.localPort + 1,
        payloadType: BROWSER_AUDIO_PAYLOAD_TYPE,
        ssrc,
    };
};

const cleanupBrowserAudio = async (
    channelId: string,
    context?: ConnectionContext
): Promise<void> => {
    const audio = roomBrowserAudio.get(channelId);
    if (!audio) return;

    try {
        audio.producer.close();
    } catch {
    }

    try {
        audio.transport.close();
    } catch {
    }

    if (context?.currentRoom) {
        context.currentRoom.removeSystemProducerById(audio.producer.id);
    }

    if (context?.io) {
        context.io.to(channelId).emit("producerClosed", {
            producerId: audio.producer.id,
            producerUserId: audio.userId,
            roomId: context.currentRoom?.id,
        });
    }

    roomBrowserAudio.delete(channelId);
};

const createBrowserVideoProducer = async (
    context: ConnectionContext,
    channelId: string
): Promise<{
    ip: string;
    port: number;
    rtcpPort: number;
    payloadType: number;
    ssrc: number;
} | null> => {
    if (!context.currentRoom) return null;

    const existing = roomBrowserVideo.get(channelId);
    if (existing) {
        return {
            ip:
                config.plainTransport.announcedIp ||
                config.webRtcTransport.listenIps[0]?.announcedIp ||
                existing.transport.tuple.localAddress,
            port: existing.transport.tuple.localPort,
            rtcpPort: existing.transport.rtcpTuple?.localPort ?? existing.transport.tuple.localPort + 1,
            payloadType: existing.payloadType,
            ssrc: existing.ssrc,
        };
    }

    const transport = await context.currentRoom.createPlainTransport();
    const ssrc = Math.floor(Math.random() * 0x7fffffff);
    const rtpParameters: RtpParameters = {
        codecs: [
            {
                mimeType: "video/VP8",
                payloadType: BROWSER_VIDEO_PAYLOAD_TYPE,
                clockRate: BROWSER_VIDEO_CLOCK_RATE,
            },
        ],
        encodings: [{ ssrc }],
        rtcp: { cname: `browser-video-${channelId}` },
    };

    const producer = await transport.produce({
        kind: "video",
        rtpParameters,
        appData: { type: "screen" },
    });

    const userId = `${BROWSER_VIDEO_USER_ID_PREFIX}:${channelId}`;
    context.currentRoom.addSystemProducer(producer, userId, "screen");

    roomBrowserVideo.set(channelId, {
        transport,
        producer,
        userId,
        payloadType: BROWSER_VIDEO_PAYLOAD_TYPE,
        ssrc,
    });

    context.io.to(channelId).emit("newProducer", {
        producerId: producer.id,
        producerUserId: userId,
        kind: "video",
        type: "screen",
        paused: producer.paused,
        producerSeq: context.currentRoom.getProducerInfoById(producer.id)
            ?.producerSeq,
        roomId: context.currentRoom.id,
    });

    const targetIp =
        config.plainTransport.announcedIp ||
        config.webRtcTransport.listenIps[0]?.announcedIp ||
        transport.tuple.localAddress;

    return {
        ip: targetIp,
        port: transport.tuple.localPort,
        rtcpPort: transport.rtcpTuple?.localPort ?? transport.tuple.localPort + 1,
        payloadType: BROWSER_VIDEO_PAYLOAD_TYPE,
        ssrc,
    };
};

const cleanupBrowserVideo = async (
    channelId: string,
    context?: ConnectionContext
): Promise<void> => {
    const video = roomBrowserVideo.get(channelId);
    if (!video) return;

    try {
        video.producer.close();
    } catch {
    }

    try {
        video.transport.close();
    } catch {
    }

    if (context?.currentRoom) {
        context.currentRoom.removeSystemProducerById(video.producer.id);
    }

    if (context?.io) {
        context.io.to(channelId).emit("producerClosed", {
            producerId: video.producer.id,
            producerUserId: video.userId,
            roomId: context.currentRoom?.id,
        });
    }

    roomBrowserVideo.delete(channelId);
};

const registerCapabilitiesHandler = (context: ConnectionContext): void => {
    const { socket } = context;

    socket.on(
        "browser:getCapabilities",
        async (
            callback: (
                response:
                    | ({ available: true } & BrowserServiceCapabilities)
                    | { available: false }
            ) => void,
        ) => {
            if (
                !context.currentRoom ||
                !(context.currentClient instanceof Admin) ||
                context.currentClient.isObserver
            ) {
                respond(callback, { available: false });
                return;
            }
            if (
                !takeToken(
                    socket,
                    "browser:getCapabilities",
                    RATE_LIMITS.sharedBrowserCapabilities,
                )
            ) {
                respond(callback, { available: false });
                return;
            }

            try {
                const capabilities = await getCachedBrowserServiceCapabilities();
                respond(callback, { available: true, ...capabilities });
            } catch {
                respond(callback, { available: false });
            }
        },
    );
};

export const registerSharedBrowserHandlers = (context: ConnectionContext): void => {
    const { socket } = context;

    registerCapabilitiesHandler(context);
    if (usesKitesurf()) {
        registerKitesurfBrowserHandlers(context);
        return;
    }

    socket.on(
        "browser:launch",
        async (
            data: { url?: unknown },
            callback: (response: LaunchBrowserResponse | { error: string }) => void
        ) => {
            let requestedChannelId: string | undefined;
            let launch: { cancelled: boolean } | null = null;
            try {
                const client = context.currentClient;
                const room = context.currentRoom;
                if (!client || !room) {
                    respond(callback, { error: "Not in a room" });
                    return;
                }

                if (!(client instanceof Admin) || client.isObserver) {
                    respond(callback, { error: "Only admins can launch the shared browser" });
                    return;
                }

                if (!takeToken(socket, "browser:launch", RATE_LIMITS.sharedBrowserControl)) {
                    respond(callback, { error: "Too many browser control requests; please retry shortly" });
                    return;
                }

                const url = normalizeBrowserUrl(data?.url);
                if (!url) {
                    respond(callback, { error: "Invalid or blocked browser URL" });
                    return;
                }

                const channelId = room.channelId;
                const roomId = room.id;
                const userId = client.id;
                requestedChannelId = channelId;

                const currentState = getBrowserState(channelId);
                if (currentState.active) {
                    respond(callback, { error: "Browser session already active" });
                    return;
                }
                if (launchingBrowserChannels.has(channelId)) {
                    respond(callback, { error: "Browser is already launching" });
                    return;
                }
                const activeLaunch = { cancelled: false };
                launch = activeLaunch;
                launchingBrowserChannels.set(channelId, activeLaunch);

                const capabilities = await getBrowserServiceCapabilities({ verifyBackend: false });
                let audioTarget = null;
                if (capabilities.audio) {
                    try {
                        audioTarget = await createBrowserAudioProducer(context, channelId);
                    } catch (error) {
                        Logger.error("[SharedBrowser] Failed to setup browser audio:", error);
                    }
                }

                let videoTarget = null;
                if (capabilities.video) {
                    try {
                        videoTarget = await createBrowserVideoProducer(context, channelId);
                    } catch (error) {
                        Logger.error("[SharedBrowser] Failed to setup browser video:", error);
                    }
                }

                if (activeLaunch.cancelled) {
                    await cleanupBrowserAudio(channelId, context);
                    await cleanupBrowserVideo(channelId, context);
                    respond(callback, { error: "Browser launch was cancelled" });
                    return;
                }

                const result = await callBrowserService<BrowserServiceSessionResponse>("/launch", {
                    payload: {
                        roomId: channelId,
                        url,
                        controllerUserId: userId,
                        audioTarget,
                        videoTarget,
                    },
                });

                if (!result.success) {
                    await cleanupBrowserAudio(channelId, context);
                    await cleanupBrowserVideo(channelId, context);
                    respond(callback, { error: result.error || "Failed to launch browser" });
                    return;
                }

                if (activeLaunch.cancelled) {
                    // Closed by an admin, or the room closed, while launching.
                    try {
                        await callBrowserService<{ success: boolean; error?: string }>("/close", {
                            payload: { roomId: channelId },
                        });
                    } catch (error) {
                        Logger.warn("[SharedBrowser] Failed to close a cancelled launch:", error);
                    }
                    await cleanupBrowserAudio(channelId, context);
                    await cleanupBrowserVideo(channelId, context);
                    respond(callback, { error: "Browser launch was cancelled" });
                    return;
                }

                const newState: SharedBrowserState = {
                    active: true,
                    url,
                    noVncUrl: result.session?.noVncUrl,
                    controllerUserId: userId,
                    provider: result.session?.provider ?? capabilities.provider,
                };
                setBrowserState(channelId, newState);

                context.io.to(channelId).emit("browser:state", {
                    active: true,
                    url,
                    noVncUrl: result.session?.noVncUrl,
                    controllerUserId: userId,
                    provider: newState.provider,
                    roomId,
                });

                Logger.success(`Browser launched in room ${roomId}: ${url}`);
                respond(callback, {
                    success: true,
                    noVncUrl: result.session?.noVncUrl,
                    provider: newState.provider,
                });
            } catch (error) {
                Logger.error("[SharedBrowser] Failed to launch:", error);
                if (requestedChannelId) {
                    await cleanupBrowserAudio(requestedChannelId, context);
                    await cleanupBrowserVideo(requestedChannelId, context);
                }
                respond(callback, { error: describeBrowserServiceError(error) });
            } finally {
                if (
                    launch &&
                    requestedChannelId &&
                    launchingBrowserChannels.get(requestedChannelId) === launch
                ) {
                    launchingBrowserChannels.delete(requestedChannelId);
                }
            }
        }
    );

    socket.on(
        "browser:navigate",
        async (
            data: { url?: unknown },
            callback: (response: LaunchBrowserResponse | { error: string }) => void
        ) => {
            try {
                const client = context.currentClient;
                const room = context.currentRoom;
                if (!client || !room) {
                    respond(callback, { error: "Not in a room" });
                    return;
                }

                if (!(client instanceof Admin) || client.isObserver) {
                    respond(callback, { error: "Only admins can control the shared browser" });
                    return;
                }

                if (!takeToken(socket, "browser:navigate", RATE_LIMITS.sharedBrowserControl)) {
                    respond(callback, { error: "Too many browser control requests; please retry shortly" });
                    return;
                }

                const url = normalizeBrowserUrl(data?.url);
                if (!url) {
                    respond(callback, { error: "Invalid or blocked browser URL" });
                    return;
                }

                const channelId = room.channelId;
                const roomId = room.id;
                const currentState = getBrowserState(channelId);

                if (!currentState.active) {
                    respond(callback, { error: "No active browser session" });
                    return;
                }

                const capabilities = await getBrowserServiceCapabilities({ verifyBackend: false });
                let audioTarget = null;
                if (capabilities.audio) {
                    try {
                        audioTarget = await createBrowserAudioProducer(context, channelId);
                    } catch (error) {
                        Logger.error("[SharedBrowser] Failed to setup browser audio:", error);
                    }
                }

                let videoTarget = null;
                if (capabilities.video) {
                    try {
                        videoTarget = await createBrowserVideoProducer(context, channelId);
                    } catch (error) {
                        Logger.error("[SharedBrowser] Failed to setup browser video:", error);
                    }
                }

                const result = await callBrowserService<BrowserServiceSessionResponse>("/navigate", {
                    payload: {
                        roomId: channelId,
                        url,
                        audioTarget,
                        videoTarget,
                    },
                });

                if (!result.success) {
                    respond(callback, { error: result.error || "Failed to navigate" });
                    return;
                }

                currentState.url = url;
                currentState.noVncUrl = result.session?.noVncUrl;
                setBrowserState(channelId, currentState);

                context.io.to(channelId).emit("browser:state", {
                    active: true,
                    url,
                    noVncUrl: result.session?.noVncUrl,
                    controllerUserId: currentState.controllerUserId,
                    provider: currentState.provider,
                    roomId,
                });

                Logger.info(`Browser navigated in room ${roomId}: ${url}`);
                respond(callback, {
                    success: true,
                    noVncUrl: result.session?.noVncUrl,
                    provider: currentState.provider,
                });
            } catch (error) {
                Logger.error("[SharedBrowser] Failed to navigate:", error);
                respond(callback, { error: describeBrowserServiceError(error) });
            }
        }
    );

    socket.on(
        "browser:close",
        async (callback: (response: { success: boolean } | { error: string }) => void) => {
            try {
                const client = context.currentClient;
                const room = context.currentRoom;
                if (!client || !room) {
                    respond(callback, { error: "Not in a room" });
                    return;
                }

                if (!(client instanceof Admin) || client.isObserver) {
                    respond(callback, { error: "Only admins can close the shared browser" });
                    return;
                }

                if (!takeToken(socket, "browser:close", RATE_LIMITS.sharedBrowserControl)) {
                    respond(callback, { error: "Too many browser control requests; please retry shortly" });
                    return;
                }

                const channelId = room.channelId;
                const roomId = room.id;
                const currentState = getBrowserState(channelId);

                if (!currentState.active) {
                    // A launch in flight is cancelled; it closes its own
                    // session once the browser service answers.
                    const launching = launchingBrowserChannels.get(channelId);
                    if (launching) launching.cancelled = true;
                    respond(callback, { success: true });
                    return;
                }

                await callBrowserService<{ success: boolean; error?: string }>("/close", {
                    payload: { roomId: channelId },
                });

                clearBrowserState(channelId);

                await cleanupBrowserAudio(channelId, context);
                await cleanupBrowserVideo(channelId, context);

                context.io.to(channelId).emit("browser:closed", {
                    closedBy: client.id,
                    roomId,
                });

                Logger.info(`Browser closed in room ${roomId}`);
                respond(callback, { success: true });
            } catch (error) {
                Logger.error("[SharedBrowser] Failed to close:", error);
                if (context.currentRoom) {
                    const channelId = context.currentRoom.channelId;
                    clearBrowserState(channelId);
                    await cleanupBrowserAudio(channelId, context);
                    await cleanupBrowserVideo(channelId, context);
                }
                respond(callback, { error: describeBrowserServiceError(error) });
            }
        }
    );

    socket.on("browser:getState", async (callback: (state: SharedBrowserState) => void) => {
        const room = context.currentRoom;
        if (!room) {
            respond(callback, { active: false });
            return;
        }

        const channelId = room.channelId;
        const roomId = room.id;
        const state = getBrowserState(channelId);
        if (state.active) {
            // A navigate, close or relaunch that lands while this refresh is
            // in flight replaces the session the answer describes.
            const refreshedNoVncUrl = state.noVncUrl;
            const isOvertaken = () => {
                const current = getBrowserState(channelId);
                return current !== state || current.noVncUrl !== refreshedNoVncUrl;
            };
            try {
                const response = await callBrowserService<{
                    session?: { noVncUrl?: string; currentUrl?: string };
                }>(`/sessions/${encodeURIComponent(channelId)}`);
                if (!isOvertaken()) {
                    if (!response.session) {
                        clearBrowserState(channelId);
                        await cleanupBrowserAudio(channelId, context);
                        await cleanupBrowserVideo(channelId, context);
                        context.io.to(channelId).emit("browser:closed", {
                            roomId,
                        });
                        respond(callback, { active: false, roomId });
                        return;
                    }
                    state.noVncUrl = response.session.noVncUrl ?? state.noVncUrl;
                    state.url = response.session.currentUrl ?? state.url;
                    setBrowserState(channelId, state);
                }
            } catch (error) {
                if (!isOvertaken() && isMissingBrowserSessionError(error)) {
                    clearBrowserState(channelId);
                    await cleanupBrowserAudio(channelId, context);
                    await cleanupBrowserVideo(channelId, context);
                    context.io.to(channelId).emit("browser:closed", {
                        roomId,
                    });
                    respond(callback, { active: false, roomId });
                    return;
                }
                // The cached state still lets connected viewers continue when a
                // transient refresh fails.
            }
        }
        const current = getBrowserState(channelId);
        respond(callback, {
            active: current.active,
            url: current.url,
            noVncUrl: current.noVncUrl,
            controllerUserId: current.controllerUserId,
            provider: current.provider,
            roomId,
        });
    });

    socket.on("browser:activity", async () => {
        if (!context.currentRoom || !context.currentClient) return;
        if (!(context.currentClient instanceof Admin) || context.currentClient.isObserver) return;
        if (!takeToken(socket, "browser:activity", RATE_LIMITS.sharedBrowserControl)) return;

        const channelId = context.currentRoom.channelId;
        const state = getBrowserState(channelId);
        if (!state.active) return;

        try {
            await callBrowserService<{ success: boolean; error?: string }>("/activity", {
                payload: { roomId: channelId },
            });
        } catch {
        }
    });

};

export const cleanupRoomBrowser = async (channelId: string): Promise<void> => {
    if (usesKitesurf()) {
        await getKitesurfBrowsers().close(channelId);
        return;
    }
    const launching = launchingBrowserChannels.get(channelId);
    if (launching) launching.cancelled = true;
    const state = getBrowserState(channelId);

    if (state.active) {
        try {
            await callBrowserService<{ success: boolean; error?: string }>("/close", {
                payload: { roomId: channelId },
            });
        } catch (error) {
            Logger.error("[SharedBrowser] Failed to cleanup on room close:", error);
        }
    }

    await cleanupBrowserAudio(channelId);
    await cleanupBrowserVideo(channelId);

    clearBrowserState(channelId);
};

import {
  AI_PROVIDERS,
  getProviderApiKey,
  getResponseProvider,
  isResponseModel,
  readAiEnvironment,
  isProviderApiKey,
} from "@conclave/ai/models";
import { checkProviderKey } from "@conclave/ai/server";
import { isRoomAiProvider, type RoomAiState } from "@conclave/ai/room";
import { isAiFeature } from "@conclave/ai/room-settings";
import jwt from "jsonwebtoken";
import type { Server as SocketIOServer } from "socket.io";
import { config } from "../../../config/config.js";
import { Admin } from "../../../config/classes/Admin.js";
import type { Room } from "../../../config/classes/Room.js";
import type { ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { stageChannelOf } from "../stageChannel.js";
import { refreshGameCompany } from "./gameHandlers.js";

export const announceRoomAi = (io: SocketIOServer, room: Room, state: RoomAiState): void => {
  io.to(stageChannelOf(room.channelId)).emit("ai:changed", state);
  refreshGameCompany(io, room);
};

export const registerRoomAiHandlers = (context: ConnectionContext): void => {
  const { socket, io } = context;
  const active = () => {
    const room = context.currentRoom;
    const client = context.currentClient;
    return room &&
      client &&
      !client.isObserver &&
      room.getClient(client.id) === client &&
      client.socket.id === socket.id
      ? { room, client }
      : null;
  };
  socket.on("ai:settings", (callback: (result: unknown) => void) => {
    if (typeof callback !== "function") return;
    const member = active();
    if (!member) {
      callback({ error: "Join the meeting to manage room AI." });
      return;
    }
    callback({
      state: member.room.aiCredentials.status(readAiEnvironment(process.env)),
    });
  });
  socket.on("ai:access", (input: unknown, callback: (result: unknown) => void) => {
    if (typeof callback !== "function") return;
    const member = active();
    const purpose = input && typeof input === "object" ? (input as Record<string, unknown>).purpose : undefined;
    if (!member || (purpose !== "voice" && purpose !== "speech")) { callback({error: "Join the meeting to use this AI feature."}); return; }
    if (purpose === "voice" && !(member.client instanceof Admin)) { callback({error: "Only a host can start the voice assistant."}); return; }
    if (!takeToken(socket, "ai:access", RATE_LIMITS.aiModels)) { callback({error: "Please wait before connecting again."}); return; }
    const expiresAt = Date.now() + 120_000;
    const token = jwt.sign({tokenUse: "room-ai:access", purpose, userId: member.client.id, roomId: member.room.id, clientId: member.room.clientId, channelId: member.room.channelId, sfuUrl: config.instancePublicUrl}, config.sfuSecret, {algorithm: "HS256", issuer: "conclave-sfu", audience: "conclave-web", expiresIn: "2m"});
    callback({token, expiresAt});
  });
  socket.on(
    "ai:models",
    async (input: unknown, callback: (result: unknown) => void) => {
      if (typeof callback !== "function") return;
      const member = active();
      if (!member) {
        callback({ error: "Join the meeting to load AI models." });
        return;
      }
      if (!takeToken(socket, "ai:models", RATE_LIMITS.aiModels)) {
        callback({ error: "Please wait before refreshing models." });
        return;
      }
      const data =
        input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      if (data.roomId !== member.room.id) {
        callback({ error: "The meeting changed. Reopen AI settings." });
        return;
      }
      if (
        data.apiKey !== undefined &&
        ((data.provider !== "openai" && data.provider !== "anthropic") ||
          typeof data.apiKey !== "string" ||
          data.apiKey.length > 512 ||
          !isProviderApiKey(data.provider, data.apiKey))
      ) {
        callback({ error: "Enter a valid provider key." });
        return;
      }
      const env = readAiEnvironment(process.env);
      const keyRevision = member.room.aiCredentials.keyRevision;
      const catalogs = await Promise.all(
        (["openai", "anthropic"] as const).map((provider) =>
          member.room.aiCredentials.models(provider, env, {
            ...(data.provider === provider && typeof data.apiKey === "string"
              ? { apiKey: data.apiKey.trim() }
              : {}),
            refresh: data.refresh === true,
          }),
        ),
      );
      const current = active();
      if (current?.room !== member.room || current?.client !== member.client) {
        callback({
          error: "The meeting connection changed. Please try again.",
        });
        return;
      }
      if (keyRevision !== member.room.aiCredentials.keyRevision) {
        callback({ error: "AI keys changed. Refresh models again." });
        return;
      }
      if (data.refresh === true && data.apiKey === undefined) {
        io.to(stageChannelOf(member.room.channelId)).emit(
          "ai:changed",
          member.room.aiCredentials.status(readAiEnvironment(process.env)),
        );
      }
      callback({ catalogs });
    },
  );
  socket.on(
    "ai:configure",
    async (input: unknown, callback: (result: unknown) => void) => {
      if (typeof callback !== "function") return;
      const member = active();
      if (!member) {
        callback({ error: "Join the meeting to manage room AI." });
        return;
      }
      if (!takeToken(socket, "ai:configure", RATE_LIMITS.chatImageUpload)) {
        callback({ error: "Please wait before changing room AI again." });
        return;
      }
      const data =
        input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      if (data.roomId !== member.room.id) {
        callback({ error: "The meeting changed. Reopen room AI settings." });
        return;
      }
      if (data.feature !== undefined) {
        try {
          if (!isAiFeature(data.feature)) throw new Error("Choose an AI feature.");
          member.room.aiCredentials.configureFeature(data.feature, data.settings, member.client.id, member.client instanceof Admin, readAiEnvironment(process.env));
          const state = member.room.aiCredentials.status(readAiEnvironment(process.env));
          callback({ state });
          announceRoomAi(io, member.room, state);
        } catch (error) { callback({ error: error instanceof Error ? error.message : "Could not save AI settings." }); }
        return;
      }
      if (!isRoomAiProvider(data.provider)) {
        callback({ error: "Choose a supported provider." });
        return;
      }
      try {
        const { provider, model } = data;
        const { room, client } = member;
        const env = readAiEnvironment(process.env);
        const isHost = () => client instanceof Admin;
        const appliesRequestedModel = () =>
          typeof model === "string" &&
          (typeof data.apiKey !== "string" ||
            !room.aiCredentials.hasAssistantModelSelection);
        if (
          model !== undefined &&
          model !== null &&
          (typeof model !== "string" ||
            !isResponseModel(model) ||
            getResponseProvider(model) !== provider)
        ) {
          throw new Error("Choose a supported model for this provider.");
        }
        if (model !== undefined && data.remove === true) {
          throw new Error("Remove a key or change its model separately.");
        }
        if (appliesRequestedModel() && !isHost() && getProviderApiKey(env, provider)) {
          throw new Error("Only a host can change deployment-backed models.");
        }
        if (data.remove === true) {
          room.aiCredentials.remove(provider, client.id, isHost());
        } else if (typeof data.apiKey === "string") {
          const apiKey = data.apiKey.trim();
          const operation = room.aiCredentials.beginKeyCheck(provider, apiKey, client.id, isHost());
          const check = await checkProviderKey({ provider, apiKey, env, wantedModel: model ?? undefined });
          const current = active();
          if (current?.room !== room || current.client !== client)
            throw new Error("The meeting connection changed. Please try again.");
          const { label } = AI_PROVIDERS[provider];
          if (check.result !== "accepted")
            throw new Error(check.result === "rejected" ? `${label} didn't accept this key.` : `Couldn't reach ${label}. Try again.`);
          room.aiCredentials.set(provider, apiKey, client.id, isHost(), env, {
            textModel: check.model,
            textModels: check.models,
            mayPickChatModel: model !== null,
            operation,
          });
        } else if (typeof model !== "string") {
          throw new Error("Enter an API key.");
        } else {
          room.aiCredentials.setModel(model, client.id, isHost(), env);
        }
        const state = member.room.aiCredentials.status(
          readAiEnvironment(process.env),
        );
        callback({ state });
        announceRoomAi(io, member.room, state);
      } catch (error) {
        callback({
          error:
            error instanceof Error
              ? error.message
              : "Room AI settings could not be saved.",
        });
      }
    },
  );
};

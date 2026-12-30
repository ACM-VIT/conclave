import type { RoomAiFeatureSettings } from "@conclave/ai/room-settings";
export const ROOM_AI_PROVIDERS = ["openai", "anthropic", "sarvam", "cloudflare", "typesafe"] as const;
export type RoomAiProvider = (typeof ROOM_AI_PROVIDERS)[number];
export type RoomAiState = Record<
  RoomAiProvider,
  {
    source: "deployment" | "room" | null;
    ownerId?: string;
    model?: string;
  }
> & { assistantModel: string | null; features?: RoomAiFeatureSettings };
export type RoomAiIdentity = {
  roomId: string;
  channelId: string;
  clientId: string;
  userId: string;
};

export const emptyRoomAiState = (): RoomAiState => ({
  openai: { source: null },
  anthropic: { source: null },
  sarvam: { source: null },
  cloudflare: { source: null },
  typesafe: { source: null },
  assistantModel: null,
});
export const isRoomAiProvider = (value: unknown): value is RoomAiProvider =>
  typeof value === "string" &&
  ROOM_AI_PROVIDERS.some((provider) => provider === value);

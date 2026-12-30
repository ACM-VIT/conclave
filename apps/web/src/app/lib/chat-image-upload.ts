import {
  aiConsentRefusalSchema,
  type AiConsentCompany,
} from "@conclave/meeting-core/ai-consent";
import type { Socket } from "socket.io-client";
import {
  CHAT_IMAGE_MODERATION_BLOCKED_CODE,
  CHAT_IMAGE_MODERATION_BLOCKED_MESSAGE,
  CHAT_IMAGE_SIZE_MESSAGE,
} from "./chat-images";
import { AiConsentRequiredError } from "./conclave-assistant";
import { ServerError } from "./server-error";
import type { ChatImageAttachment } from "./types";

const AUTHORIZATION_TIMEOUT_MS = 8000;
const UPLOAD_TIMEOUT_MS = 30_000;

export type SendChatImage = (
  file: File,
  caption: string,
  onProgress?: (progress: number) => void,
) => Promise<"sent" | "cancelled" | "failed">;

type UploadAuthorization = {
  token: string;
  uploadUrl: string;
  maxBytes: number;
  timeoutMs?: number;
};

const throwIfRefused = (response: unknown): void => {
  const refusal = aiConsentRefusalSchema.safeParse(response).data;
  if (refusal) throw new AiConsentRequiredError(refusal);
};

const authorizeUpload = async (
  socket: Socket,
  agreedCompanies: readonly AiConsentCompany[],
): Promise<UploadAuthorization> => {
  const response = await new Promise<UploadAuthorization | { error: string }>(
    (resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        reject(new Error("Image upload authorization timed out."));
      }, AUTHORIZATION_TIMEOUT_MS);
      socket.emit(
        "chat:imageUploadAuthorize",
        { agreedCompanies },
        (answer: UploadAuthorization | { error: string }) => {
          window.clearTimeout(timeoutId);
          resolve(answer);
        },
      );
    },
  );
  throwIfRefused(response);
  if (!response || "error" in response) {
    throw new ServerError(response?.error || "Image upload unavailable.");
  }
  return response;
};

export const uploadChatImage = async (
  socket: Socket,
  file: File,
  agreedCompanies: readonly AiConsentCompany[],
  onProgress?: (progress: number) => void,
): Promise<ChatImageAttachment> => {
  const authorization = await authorizeUpload(socket, agreedCompanies);
  if (file.size > authorization.maxBytes) throw new Error(CHAT_IMAGE_SIZE_MESSAGE);
  const uploadUrl = new URL(authorization.uploadUrl);
  uploadUrl.searchParams.set("name", file.name);

  const request = new XMLHttpRequest();
  request.open("POST", uploadUrl.toString());
  request.responseType = "json";
  request.timeout = authorization.timeoutMs ?? UPLOAD_TIMEOUT_MS;
  request.setRequestHeader("Authorization", `Bearer ${authorization.token}`);
  request.setRequestHeader("Content-Type", file.type);
  request.upload.addEventListener("progress", (event) => {
    if (event.lengthComputable) {
      onProgress?.(Math.round((event.loaded / event.total) * 100));
    }
  });
  await new Promise<void>((resolve, reject) => {
    request.addEventListener("load", () => resolve());
    request.addEventListener("error", () => {
      reject(new Error("Image upload failed. Check your connection."));
    });
    request.addEventListener("timeout", () => {
      reject(new Error("Image upload timed out. Try again."));
    });
    request.send(file);
  });

  const response = request.response as {
    image?: ChatImageAttachment;
    code?: string;
    error?: string;
  } | null;
  if (request.status >= 200 && request.status < 300 && response?.image) {
    onProgress?.(100);
    return response.image;
  }
  throwIfRefused(response);
  throw new Error(
    response?.code === CHAT_IMAGE_MODERATION_BLOCKED_CODE
      ? CHAT_IMAGE_MODERATION_BLOCKED_MESSAGE
      : response?.error || "Image upload failed.",
  );
};

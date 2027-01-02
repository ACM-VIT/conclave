import { z } from "zod";
import { holdsEmailAddress } from "@conclave/meeting-core/public-name";

export const KEPT_OUT_ERROR = "You are not allowed to join this meeting.";
export const ASKED_TOO_OFTEN_ERROR = "You can ask again in a few minutes.";

export const hostNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((name) => !holdsEmailAddress(name));

export const waitingRoomStatusSchema = z.object({
  roomId: z.string().min(1),
  message: z.string(),
  hostPresent: z.boolean(),
  hostName: hostNameSchema.nullable(),
});
export type WaitingRoomStatus = z.infer<typeof waitingRoomStatusSchema>;

export const joinRejectedSchema = z.object({
  roomId: z.string().min(1),
  hostName: hostNameSchema.nullable(),
});
export type JoinRejected = z.infer<typeof joinRejectedSchema>;

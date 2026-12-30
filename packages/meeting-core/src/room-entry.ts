import { z } from "zod";

export const roomEntryRequestSchema = z.object({
  reserve: z.boolean(),
  sharedRegistryOnly: z.boolean(),
});
export type RoomEntryRequest = z.infer<typeof roomEntryRequestSchema>;

export const roomEntrySchema = z.object({
  roomId: z.string().min(1),
  registryMode: z.enum(["local", "redis"]),
  accepting: z.boolean(),
  draining: z.boolean(),
  local: z.boolean(),
  assignment: z
    .object({
      instanceId: z.string().min(1),
      instanceUrl: z.string().optional(),
    })
    .nullable(),
  directUrl: z.string().optional(),
  rtpCapabilities: z.record(z.string(), z.unknown()).nullable(),
});
export type RoomEntry = z.infer<typeof roomEntrySchema>;

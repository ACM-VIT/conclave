import { z } from "zod";

export const joinTransportsRequestSchema = z.object({
  producer: z.boolean().optional(),
  consumer: z.boolean().optional(),
});
export type JoinTransportsRequest = z.infer<typeof joinTransportsRequestSchema>;

export type ReservedProducerIds = { audio: string; video: string };

export type JoinTransports<Transport> = {
  producer?: Transport & { producerIds: ReservedProducerIds };
  consumer?: Transport;
};

import { z } from "zod";

export const WEBCAM_TOP_LAYER_UNWANTED_VALID_MS = 25_000;

export const webcamTopLayerDemandSchema = z.object({
  roomId: z.string().min(1),
  producerId: z.string().min(1),
  wanted: z.boolean(),
  validForMs: z.number().positive().max(WEBCAM_TOP_LAYER_UNWANTED_VALID_MS),
});

export type WebcamTopLayerDemand = z.infer<typeof webcamTopLayerDemandSchema>;

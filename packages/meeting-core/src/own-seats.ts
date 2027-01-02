import { z } from "zod";

export const ownSeatsSchema = z.enum(["ask", "switch", "beside"]);

export type OwnSeats = z.infer<typeof ownSeatsSchema>;

export const ALREADY_IN_CALL_ERROR = "You are already in this call.";

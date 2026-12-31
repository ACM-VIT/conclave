import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";

export const hasSessionCookie = async (): Promise<boolean> =>
  getSessionCookie(await headers()) !== null;

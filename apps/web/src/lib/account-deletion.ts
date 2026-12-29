import { APIError, createAuthEndpoint, sensitiveSessionMiddleware } from "better-auth/api";
import { deleteSessionCookie, getAccountCookie } from "better-auth/cookies";
import { z } from "zod";
import { appleAppBundleIdentifier, appleAppSecret } from "./native-apple";
import { provenEmail } from "./proven-email";
import { revokeAppleAuthorizationForDeletion } from "@/lib/apple-token-revocation";
import { resolveSfuUrls } from "@/lib/sfu-url";
import { deleteInstantVoiceClone, ownsVoice, verifyVoiceToken } from "@/lib/tts-voice";

const SFU_DEADLINE_MS = 20_000;

const askSfu = async (url: string, secret: string, email: string) => {
  const response = await fetch(`${url}/account/delete`, {
    method: "POST",
    headers: { "x-sfu-secret": secret, "x-user-email": email },
    redirect: "manual",
    signal: AbortSignal.timeout(SFU_DEADLINE_MS),
  });
  const erased = response.ok && z.object({ success: z.literal(true) }).safeParse(await response.json()).success;
  return { erased, refused: response.status >= 400 && response.status < 500, reason: `status ${response.status}` };
};

const eraseScheduledData = async (email: string) => {
  const secret = process.env.SFU_SECRET?.trim();
  if (!secret && process.env.NODE_ENV === "production") throw new Error("Missing SFU configuration");
  for (const url of resolveSfuUrls()) {
    const { erased, refused, reason } = await askSfu(url, secret || "development-secret", email).catch((error: unknown) => ({
      erased: false, refused: false, reason: error instanceof Error ? error.message : "unknown",
    }));
    if (erased) return;
    console.warn("[auth] SFU did not delete the account data", { url, reason });
    if (refused) break;
  }
  throw new Error("Account cleanup failed");
};

const VOICE_REMAINS =
  "We could not delete your copied voice. Sign in again in this browser, open device settings, go to Voice messages and choose Delete my voice, or email conclave@acmvit.in.";

const removeCopiedVoice = async (
  token: string | undefined,
  user: { id: string; email: string },
): Promise<"deleted" | "failed" | "not-found"> => {
  if (!token) return "not-found";
  const voice = await verifyVoiceToken(token, { allowExpired: true }).catch(() => null);
  if (!voice || !ownsVoice(user, voice)) return "not-found";
  try {
    await deleteInstantVoiceClone(voice.voiceId);
    return "deleted";
  } catch (error) {
    console.warn("[auth] Copied voice deletion failed", {
      reason: error instanceof Error ? error.message : "unknown",
    });
    return "failed";
  }
};

const APPLE_ACCESS_REMAINS =
  "We could not end Conclave's access at Apple. To end it, open Settings on your iPhone, tap your name, then Sign-In & Security, then Sign in with Apple, and remove Conclave. You can also do this at account.apple.com.";

const endAppleAccess = async (
  account: Awaited<ReturnType<typeof getAccountCookie>>,
  userId: string,
): Promise<boolean> => {
  if (account?.providerId !== "apple") return true;
  const native = "nativeApple" in account && account.nativeApple === true;
  const outcome = await revokeAppleAuthorizationForDeletion({
    clientId: native ? appleAppBundleIdentifier : process.env.APPLE_CLIENT_ID,
    clientSecret: native ? appleAppSecret() : process.env.APPLE_CLIENT_SECRET,
    loadRefreshToken: async () => account.userId === userId ? account.refreshToken ?? null : null,
  });
  return outcome === "revoked";
};

export const accountDeletion = {
  id: "conclave-account-deletion",
  endpoints: {
    deleteUser: createAuthEndpoint("/delete-user", {
      method: "POST",
      use: [sensitiveSessionMiddleware],
      body: z.object({ voiceToken: z.string().max(8192).optional() }),
    }, async (ctx) => {
      const { user } = ctx.context.session;
      const email = await provenEmail(ctx, user);
      if (!email) {
        throw new APIError("FORBIDDEN", { message: "Sign in with a verified email address to delete your account." });
      }
      const notes = ["Account deleted."];
      let voiceDeleted = false;
      try {
        await eraseScheduledData(email);
        const voice = await removeCopiedVoice(ctx.body.voiceToken, { id: user.id, email });
        voiceDeleted = voice === "deleted";
        if (voice === "failed") notes.push(VOICE_REMAINS);
        if (!await endAppleAccess(await getAccountCookie(ctx), user.id)) notes.push(APPLE_ACCESS_REMAINS);
        await ctx.context.internalAdapter.deleteUser(user.id);
        await ctx.context.internalAdapter.deleteUserSessions(user.id);
      } catch (error) {
        console.error("[auth] Account deletion failed", {
          reason: error instanceof Error ? error.message : "unknown",
        });
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "We couldn't finish deleting your account. Some data may already be gone. Try again.",
        });
      }
      deleteSessionCookie(ctx);
      return ctx.json({ success: true, voiceDeleted, message: notes.join(" ") });
    }),
  },
};

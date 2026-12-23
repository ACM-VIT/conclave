import { APIError, createAuthEndpoint, sensitiveSessionMiddleware } from "better-auth/api";
import { deleteSessionCookie, getAccountCookie } from "better-auth/cookies";
import { z } from "zod";
import { appleAppBundleIdentifier, appleAppSecret } from "./native-apple";
import { revokeAppleAuthorizationForDeletion } from "@/lib/apple-token-revocation";
import { isLocalDevAuthRequest } from "@/lib/dev-auth";
import { resolveSfuUrl } from "@/lib/sfu-url";
import { deleteInstantVoiceClone, verifyVoiceToken } from "@/lib/tts-voice";

const eraseScheduledData = async (email: string) => {
  const secret = process.env.SFU_SECRET?.trim();
  if (!secret && process.env.NODE_ENV === "production") throw new Error("Missing SFU configuration");
  const response = await fetch(`${resolveSfuUrl()}/account/delete`, {
    method: "POST",
    headers: {
      "x-sfu-secret": secret || "development-secret",
      "x-user-email": email,
    },
    redirect: "error",
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error("Account cleanup failed");
  z.object({ success: z.literal(true) }).parse(await response.json());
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
      const email = user.email?.trim().toLowerCase();
      if (!email || (!user.emailVerified && !(ctx.request && isLocalDevAuthRequest(ctx.request)))) {
        throw new APIError("FORBIDDEN", { message: "Sign in with a verified email address to delete your account." });
      }
      let voiceDeleted = false;
      try {
        await eraseScheduledData(email);
        if (ctx.body.voiceToken) {
          const voice = await verifyVoiceToken(ctx.body.voiceToken, { allowExpired: true }).catch(() => null);
          if (voice?.ownerId === user.id) {
            await deleteInstantVoiceClone(voice.voiceId);
            voiceDeleted = true;
          }
        }
        const account = await getAccountCookie(ctx);
        if (account?.providerId === "apple" && account.userId === user.id && account.refreshToken) {
          const native = "nativeApple" in account && account.nativeApple === true;
          const outcome = await revokeAppleAuthorizationForDeletion({
            clientId: native ? appleAppBundleIdentifier : process.env.APPLE_CLIENT_ID,
            clientSecret: native ? appleAppSecret() : process.env.APPLE_CLIENT_SECRET,
            loadRefreshToken: async () => account.refreshToken ?? null,
          });
          if (outcome !== "revoked") throw new Error("Apple revocation failed");
        }
        await ctx.context.internalAdapter.deleteUser(user.id);
        await ctx.context.internalAdapter.deleteUserSessions(user.id);
      } catch {
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "We couldn't finish deleting your account. Some data may already be gone. Try again.",
        });
      }
      deleteSessionCookie(ctx);
      return ctx.json({ success: true, voiceDeleted });
    }),
  },
};

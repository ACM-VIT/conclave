import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie, setAccountCookie } from "better-auth/cookies";
import { decodeJwt } from "jose";
import { z } from "zod";

export const appleAppBundleIdentifier =
  process.env.APPLE_APP_BUNDLE_IDENTIFIER ||
  process.env.APPLE_APP_BUNDLE_ID ||
  "com.acmvit.conclave";

export const appleAppSecret = () => process.env.APPLE_APP_CLIENT_SECRET ||
  (process.env.APPLE_CLIENT_ID === appleAppBundleIdentifier ? process.env.APPLE_CLIENT_SECRET : undefined);

const nativeSignIn = z.object({
  provider: z.literal("apple"),
  idToken: z.object({ token: z.string() }),
});

export const bindNativeAppleGrant = createAuthMiddleware(async (ctx) => {
  const session = ctx.context.newSession;
  if (ctx.path !== "/sign-in/social" || !session) return;
  const input = nativeSignIn.safeParse(ctx.body);
  if (!input.success) return;
  const identity = decodeJwt(input.data.idToken.token);
  if (identity.aud !== appleAppBundleIdentifier) return;
  const secret = appleAppSecret();
  const code = ctx.request?.headers.get("x-conclave-apple-code")?.trim();
  try {
    if (!code || !secret) throw new Error("Missing Apple authorization");
    const response = await fetch("https://appleid.apple.com/auth/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: appleAppBundleIdentifier,
        client_secret: secret,
        grant_type: "authorization_code",
        code,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error("Apple exchange failed");
    const grant = await response.json() as { id_token?: string; refresh_token?: string };
    if (!grant.id_token || !grant.refresh_token) throw new Error("Missing Apple grant");
    const subject = decodeJwt(grant.id_token);
    if (!identity.sub || subject.sub !== identity.sub || subject.iss !== "https://appleid.apple.com" ||
        subject.aud !== appleAppBundleIdentifier) throw new Error("Mismatched Apple grant");
    await setAccountCookie(ctx, {
      providerId: "apple",
      accountId: identity.sub,
      userId: session.user.id,
      refreshToken: grant.refresh_token,
      nativeApple: true,
    });
  } catch {
    deleteSessionCookie(ctx);
    throw new APIError("BAD_REQUEST", { message: "Could not complete Apple sign-in. Sign in with Apple again." });
  }
});

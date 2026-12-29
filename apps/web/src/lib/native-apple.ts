import { createAuthMiddleware } from "better-auth/api";
import { setAccountCookie } from "better-auth/cookies";
import { decodeJwt } from "jose";
import { z } from "zod";

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";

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

const appleGrant = z.object({ id_token: z.string(), refresh_token: z.string().min(1) });

const exchangeAppleCode = async (code: string | undefined, subject: string): Promise<string> => {
  const secret = appleAppSecret();
  if (!code) throw new Error("The app sent no authorization code");
  if (!secret) throw new Error("APPLE_APP_CLIENT_SECRET is not set");
  const response = await fetch(APPLE_TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      client_id: appleAppBundleIdentifier,
      client_secret: secret,
      grant_type: "authorization_code",
      code,
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Apple answered ${response.status}`);
  const grant = appleGrant.safeParse(await response.json().catch(() => null));
  if (!grant.success) throw new Error("Apple sent no refresh token");
  const granted = decodeJwt(grant.data.id_token);
  if (granted.sub !== subject || granted.iss !== APPLE_ISSUER || granted.aud !== appleAppBundleIdentifier) {
    throw new Error("Apple's grant is for another account or app");
  }
  return grant.data.refresh_token;
};

export const bindNativeAppleGrant = createAuthMiddleware(async (ctx) => {
  const session = ctx.context.newSession;
  if (ctx.path !== "/sign-in/social" || !session) return;
  const input = nativeSignIn.safeParse(ctx.body);
  if (!input.success) return;
  const identity = decodeJwt(input.data.idToken.token);
  if (identity.aud !== appleAppBundleIdentifier || !identity.sub) return;
  const code = ctx.request?.headers.get("x-conclave-apple-code")?.trim();
  const refreshToken = await exchangeAppleCode(code, identity.sub).catch((error: unknown) => {
    console.warn("[auth] Apple access of this sign-in cannot be ended by Conclave", {
      reason: error instanceof Error ? error.message : "unknown",
    });
    return undefined;
  });
  await setAccountCookie(ctx, {
    providerId: "apple",
    accountId: identity.sub,
    userId: session.user.id,
    refreshToken,
    nativeApple: true,
  });
});

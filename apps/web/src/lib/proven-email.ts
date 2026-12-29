import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { getAccountCookie } from "better-auth/cookies";
import { z } from "zod";
import { isLocalDevAuthRuntimeEnabled } from "@/lib/dev-auth";

const PLACEHOLDER_DOMAIN = ".placeholder.invalid";

const verifiedFlag = z.union([z.boolean(), z.stringbool()]).catch(false);
const signedInUser = z.looseObject({
  id: z.string(),
  email: z.string(),
  emailVerified: verifiedFlag,
});
const sessionReply = z.looseObject({ user: signedInUser });

const provenAddress = (email: string, verified: boolean): string | null => {
  const address = email.trim().toLowerCase();
  return verified && z.email().safeParse(address).success && !address.endsWith(PLACEHOLDER_DOMAIN) ? address : null;
};

const ownAddress = (providerId: string, accountId: string): string | null => {
  const own = z.email().safeParse(`${accountId}@${providerId}${PLACEHOLDER_DOMAIN}`.toLowerCase());
  return own.success ? own.data : null;
};

export const signInAddress = (providerId: string) => ({
  mapProfileToUser: (profile: { sub: string; email?: string; email_verified?: boolean | string }) => {
    if (!profile.email || provenAddress(profile.email, verifiedFlag.parse(profile.email_verified))) return {};
    return { email: ownAddress(providerId, profile.sub) ?? "", emailVerified: false };
  },
});

type AuthContext = Parameters<typeof getAccountCookie>[0];

export const provenEmail = async (ctx: AuthContext, signedIn: unknown): Promise<string | null> => {
  const user = signedInUser.parse(signedIn);
  const proven = provenAddress(user.email, user.emailVerified);
  if (proven) return proven;
  const account = await getAccountCookie(ctx).catch(() => null);
  if (account?.userId === user.id) return ownAddress(account.providerId, account.accountId);
  return isLocalDevAuthRuntimeEnabled() ? user.email.trim().toLowerCase() || null : null;
};

export const provenSessionEmail = {
  id: "conclave-proven-session-email",
  hooks: {
    after: [{
      matcher: (ctx) => ctx.path === "/get-session",
      handler: createAuthMiddleware(async (ctx) => {
        const reply = sessionReply.safeParse(ctx.context.returned);
        if (!reply.success) return;
        const { user, ...session } = reply.data;
        return { ...session, user: { ...user, email: await provenEmail(ctx, user) ?? "" } };
      }),
    }],
  },
} satisfies BetterAuthPlugin;

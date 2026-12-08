import "server-only";

import { cookies } from "next/headers";
import { AUTH_COOKIE_NAME, checkSecret, makeCredentialVersion, verifyAuthToken } from "@/lib/auth/passphrase";
import { isConfiguredAccountRole, type AuthUser } from "@/lib/auth/types";
import { currentRegisteredUser, isCurrentAccountSession } from "@/lib/auth/accounts";
import { withAdminStatus } from "@/lib/auth/admins";
import { withRank } from "@/lib/auth/ranks";

export class AuthenticationError extends Error {
  constructor() {
    super("Authentication required");
    this.name = "AuthenticationError";
  }
}

export class AuthorizationError extends Error {
  constructor(message = "You do not have permission to perform this action") {
    super(message);
    this.name = "AuthorizationError";
  }
}

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const user = await verifyAuthToken(cookieStore.get(AUTH_COOKIE_NAME)?.value);
  if (!user) return null;

  // Signed up in the app: its role comes from the Accounts tab now, not from when it signed in.
  if (user.registered) {
    const registered = await currentRegisteredUser(user);
    return registered ? withRankAndAdmin(registered) : null;
  }

  if (isConfiguredAccountRole(user.role) && !(await isCurrentAccountSession(user))) return null;
  if (user.role === "admin") {
    const passphrase = process.env.APP_PASSPHRASE;
    if (
      !passphrase ||
      !user.accountVersion ||
      !(await checkSecret(user.accountVersion, await makeCredentialVersion(passphrase)))
    ) {
      return null;
    }
  }

  // Admin status is looked up on every request (not kept in the cookie), so removing it takes effect right away.
  return withRankAndAdmin({ role: user.role, userId: user.userId, name: user.name });
}

/** Ray's rank (role override, frozen) first, then admin status; a frozen account is never admin. */
async function withRankAndAdmin(user: AuthUser): Promise<AuthUser> {
  const ranked = await withRank(user);
  return ranked.frozen ? ranked : withAdminStatus(ranked);
}

export async function requireCurrentUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthenticationError();
  // Frozen: signed in, but every data and admin API refuses them. Their rows are untouched.
  if (user.frozen) throw new AuthorizationError("This account is frozen");
  return user;
}

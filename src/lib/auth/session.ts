import "server-only";

import { cookies, headers } from "next/headers";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth/passphrase";
import { isAccountRole, isBackerRole, type AuthUser } from "@/lib/auth/types";
import { currentRegisteredUser, isCurrentAccountSession } from "@/lib/auth/accounts";
import { withAdminStatus } from "@/lib/auth/admins";
import { withRank } from "@/lib/auth/ranks";
import { PRINCIPAL_HEADER } from "@/offline/principal";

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

/** Signed in, but Ray froze the account. Its own error so phones keep unsent writes instead of treating them as refused. */
export class FrozenError extends AuthorizationError {
  constructor() {
    super("This account is frozen");
    this.name = "FrozenError";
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

  if (isAccountRole(user.role) && !(await isCurrentAccountSession(user))) return null;
  // The shared admin login no longer exists; an old cookie from it is signed out.
  if (user.role === "admin") return null;

  // Admin status is looked up on every request (not kept in the cookie), so removing it takes effect right away.
  return withRankAndAdmin({ role: user.role, userId: user.userId, name: user.name });
}

/** Ray's rank (role override, frozen) first, then admin status; a frozen account is never admin. */
async function withRankAndAdmin(user: AuthUser): Promise<AuthUser> {
  const ranked = await withRank(user);
  return ranked.frozen ? ranked : withAdminStatus(ranked);
}

/**
 * The signed-in person, for API routes. Backers are refused everywhere except routes that pass `allowBackers`:
 * their own figures (/api/investments) and the read-only lists in createBackerRepositories.
 */
export async function requireCurrentUser({ allowBackers = false }: { allowBackers?: boolean } = {}): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthenticationError();
  // The page was opened by another account than the one now signed in. Requests that don't say are taken as they are.
  const claimed = (await headers()).get(PRINCIPAL_HEADER);
  if (claimed && claimed !== encodeURIComponent(user.userId)) throw new AuthenticationError();
  // Frozen: signed in, but every data and admin API refuses them. Their rows are untouched.
  if (user.frozen) throw new FrozenError();
  if (isBackerRole(user) && !allowBackers) throw new AuthorizationError("Backers can only look at their investments, past sessions and games");
  return user;
}

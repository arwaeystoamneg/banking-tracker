export type AuthRole = "admin" | "individual" | "employee" | "backer" | "demo";

/** Roles that come from APP_USERS_JSON rather than the shared passphrase or the demo login. */
export const CONFIGURED_ACCOUNT_ROLES = ["individual", "employee", "backer"] as const;
export type ConfiguredAccountRole = (typeof CONFIGURED_ACCOUNT_ROLES)[number];

/** Any real person's account, backers included. For sign-in and rank checks only; permissions use isConfiguredAccountRole. */
export function isAccountRole(role: AuthRole): role is ConfiguredAccountRole {
  return (CONFIGURED_ACCOUNT_ROLES as readonly string[]).includes(role);
}

/**
 * A teammate: partner or employee. Every permission check uses this, so a backer, who only ever sees their own
 * investments, is refused unless something lets them in by name.
 */
export function isConfiguredAccountRole(role: AuthRole): role is "individual" | "employee" {
  return role === "individual" || role === "employee";
}

/** Puts money in but isn't on the team: sees only the sessions and funds they have a stake in. */
export function isBackerRole(user: AuthUser): boolean {
  return user.role === "backer";
}

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

export interface AuthUser {
  role: AuthRole;
  userId: string;
  name: string;
  /** Opaque HMAC used server-side to revoke sessions when a credential changes. */
  accountVersion?: string;
  /** Signed up on the login page (Accounts tab) rather than configured in APP_USERS_JSON. */
  registered?: boolean;
  /** A registered account Ray or admin hasn't approved yet. It sees only the read-only demo. */
  pending?: boolean;
  /**
   * Admin status on a real person's account (Ray always; others Ray promoted). Their role stays
   * individual/employee so they keep their own sessions, payroll and identity; permission checks use isAdmin().
   */
  admin?: boolean;
  /** Ray froze this account (Ranks tab): it can sign in but sees nothing of the tracker; its data stays. */
  frozen?: boolean;
}

/** The account that owns the app: always admin, and the only one who can grant or remove admin status. */
export const OWNER_ACCOUNT_ID = "ray";

/** Full admin powers: the shared admin login, or a person with admin status. */
export function isAdmin(user: AuthUser): boolean {
  return user.role === "admin" || (user.admin === true && isConfiguredAccountRole(user.role) && !user.pending && !user.frozen);
}

/** Ray's APP_USERS_JSON account. A sign-up can never take the id "ray", and the shared admin login isn't Ray. */
export function isOwner(user: AuthUser): boolean {
  return user.role === "individual" && !user.registered && user.userId.toLowerCase() === OWNER_ACCOUNT_ID;
}

/** A configured account as other people see it: enough to pick them as a session's player. */
export interface TeamMember {
  id: string;
  name: string;
  /** Lets payroll find employees. Optional so older callers and fixtures still type-check. */
  role?: ConfiguredAccountRole;
}

/**
 * Privileged = can see and write the banking dataset (games, sessions, EV). Demo is the only
 * role that is not. Review of loss reports stays admin-only.
 */
export function isPrivilegedUser(user: AuthUser): boolean {
  return user.role === "admin" || (isConfiguredAccountRole(user.role) && !user.frozen);
}

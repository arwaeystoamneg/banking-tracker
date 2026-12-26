import "server-only";

import { getRepositories } from "@/lib/repositories";
import { AuthorizationError } from "@/lib/auth/session";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { listTeamMembers } from "@/lib/auth/accounts";
import { isAdmin, isConfiguredAccountRole, type AuthUser } from "@/lib/auth/types";
import { applyFundBacking } from "@/lib/tripRecords";

/** Anyone with a real (non-demo) account can see trip funds and send in their own contribution. */
export function canSeeFunds(user: AuthUser): boolean {
  return isConfiguredAccountRole(user.role) || isAdmin(user);
}

type BackingChange = Awaited<ReturnType<typeof applyFundBacking>>;

/** After a change to a trip's fund: if the fund backs the trip, bring its unpaid sessions' backers up to date. */
export async function refreshFundBacking(trip: string, user: AuthUser): Promise<BackingChange> {
  if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can set backers");
  // The store itself, not the per-user wrapper: the check above is the whole rule for backers, and a whole trip's
  // rows then save in one write instead of using up the minute's Google reads one row at a time.
  const [repos, team] = await Promise.all([getRepositories(), listTeamMembers()]);
  return applyFundBacking(trip, repos, team);
}

/**
 * The same, once the money change itself is saved. A failure here must not fail that request, or the person would
 * enter the money again; `failed` tells them to use "Update backers now" instead.
 */
export async function refreshFundBackingAfterSave(trip: string, user: AuthUser): Promise<BackingChange & { failed?: boolean }> {
  try {
    return await refreshFundBacking(trip, user);
  } catch (error) {
    console.error(`Saved, but couldn't update backers for ${trip}`, error);
    return { updated: 0, skippedPaid: 0, reimbursements: 0, missed: 0, failed: true };
  }
}

import "server-only";

import { getRepositoriesForUser } from "@/lib/repositories";
import { listTeamMembers } from "@/lib/auth/accounts";
import { isAdmin, isConfiguredAccountRole, type AuthUser } from "@/lib/auth/types";
import { applyFundBacking } from "@/lib/tripRecords";

/** Anyone with a real (non-demo) account can see trip funds and send in their own contribution. */
export function canSeeFunds(user: AuthUser): boolean {
  return isConfiguredAccountRole(user.role) || isAdmin(user);
}

/** After a change to a trip's fund: if the fund backs the trip, bring its unpaid sessions' backers up to date. */
export async function refreshFundBacking(trip: string, user: AuthUser): Promise<{ updated: number; skippedPaid: number }> {
  const [repos, team] = await Promise.all([getRepositoriesForUser(user), listTeamMembers()]);
  return applyFundBacking(trip, repos, team);
}

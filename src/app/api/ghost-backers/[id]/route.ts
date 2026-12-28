import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { listTeamMembers } from "@/lib/auth/accounts";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { refreshPersonsTrips } from "@/lib/api/tripFundAccess";
import { removeGhostFees, syncFeeWithRole } from "@/lib/backerFeeStore";
import { parseBacking } from "@/lib/backing";
import { assignGhost, listGhosts, removeGhost, unassignGhost } from "@/lib/ghostStore";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { getRepositories } from "@/lib/repositories";
import { NotFoundError } from "@/lib/repositories/types";
import { listFundEntries } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Ray or an admin hands a ghost's portfolio to a backer's account, or takes it back (`account_id: ""`). */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can assign backers");
    const { id } = await params;
    const { account_id } = z.object({ account_id: z.string().trim().toLowerCase() }).parse(await request.json());
    if (!account_id) {
      const before = (await listGhosts()).find((row) => row.ghost_id === id);
      const freed = await unassignGhost(id, user.name);
      // The fee history stays with the ghost, so the account goes back to the default one.
      const previous = (await listTeamMembers()).find((person) => person.id === before?.linked_id);
      if (previous?.role === "backer") await syncFeeWithRole(previous, true, user.name);
      for (const person of [freed.name, previous?.id]) if (person) await refreshPersonsTrips(person, user);
      return NextResponse.json(freed);
    }
    const target = (await listTeamMembers()).find((person) => person.id === account_id);
    if (!target) throw new InputError("No account with that id");
    if (target.role !== "backer") throw new InputError(`Set ${target.name}'s role to Backer under Ranks first`);
    const assigned = await assignGhost(id, target.id, user.name);
    await refreshPersonsTrips(target.id, user);
    return NextResponse.json(assigned);
  } catch (err) {
    return apiError(err);
  }
}

/** Removes a ghost made by mistake. One with money or sessions recorded has to stay. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can remove backers");
    const { id } = await params;
    const ghost = (await listGhosts()).find((row) => row.ghost_id === id);
    if (!ghost) throw new NotFoundError("GhostBackers", id);
    if (ghost.linked_id) throw new InputError("Unassign it first");
    const repos = await getRepositories();
    const [sessions, reimbursements, entries] = await Promise.all([repos.sessions.list(), repos.reimbursements.list(), listFundEntries(undefined, true)]);
    const isGhost = (name: string) => name.trim().toLowerCase() === ghost.name.toLowerCase();
    const used = [...sessions, ...reimbursements].some((row) => parseBacking(row.backing).some((share) => isGhost(share.name))) || entries.some((entry) => isGhost(entry.person) || parseBacking(entry.paid_by).some((share) => isGhost(share.name)));
    if (used) throw new InputError(`${ghost.name} has money or sessions recorded, so it can't be removed`);
    await removeGhostFees(ghost.name);
    await removeGhost(ghost);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}

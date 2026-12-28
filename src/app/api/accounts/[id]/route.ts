import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { canApproveAccounts, canManageAdmins } from "@/lib/auth/permissions";
import { reservedIdentities } from "@/lib/auth/accounts";
import { decideRegisteredAccount, findRegisteredAccount, RegistrationError, toAccountRequest } from "@/lib/auth/registered";
import { assignableGhost, assignGhost, listGhosts } from "@/lib/ghostStore";
import { refreshPersonsTrips } from "@/lib/api/tripFundAccess";
import { syncFeeWithRole } from "@/lib/backerFeeStore";
import { NotFoundError } from "@/lib/repositories/types";

export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  decision: z.enum(["approve", "approve_employee", "approve_backer", "decline"]),
  /** With approve_backer: the ghost backer whose portfolio they get. */
  ghost_id: z.string().trim().optional(),
});

/**
 * Ray or admin lets a sign-up in (as an individual, or as an employee so they land on payroll) or turns it
 * down. Takes effect on that person's next page load; approving someone already declined lets them back in.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireCurrentUser();
    if (!canApproveAccounts(user)) throw new AuthorizationError("Only Ray or admin can approve accounts");
    const { id } = await params;
    const { decision, ghost_id } = decisionSchema.parse(await request.json());
    // Once someone is in, their role and access are Ray's to change (the Ranks menu), not every admin's.
    if ((await findRegisteredAccount(id, true))?.status === "approved" && !canManageAdmins(user)) {
      throw new AuthorizationError("This account is already approved; only Ray can change it");
    }
    if (decision !== "decline") {
      // Checked before letting them in. People are matched by name, so a sign-up sharing a ghost's name would get its
      // portfolio without anyone deciding that.
      const account = await findRegisteredAccount(id);
      // Their username counts too: stakes are matched by either.
      const known = [account?.name, id].map((value) => value?.trim().toLowerCase());
      const namesake = (await listGhosts()).find((ghost) => known.includes(ghost.name.toLowerCase()) && ghost.linked_id !== id.trim().toLowerCase());
      if (namesake && !(decision === "approve_backer" && namesake.ghost_id === ghost_id)) {
        throw new InputError(`There's a ghost backer called ${namesake.name}. Approve them as a backer with that portfolio, or decline and have them sign up under another name and username.`);
      }
      if (ghost_id) await assignableGhost(ghost_id, id.trim().toLowerCase());
    }
    const updated = await decideRegisteredAccount(
      id,
      decision === "decline"
        ? { status: "declined" }
        : { status: "approved", role: decision === "approve_employee" ? "employee" : decision === "approve_backer" ? "backer" : "individual" },
      user.name,
      reservedIdentities(),
    );
    if (!updated) throw new NotFoundError("Accounts", id);
    if (decision !== "decline") {
      // The fee before the ghost: if handing it over fails they're a backer with the default fee, and it can be assigned
      // from Investments. Someone let back in as a partner or employee loses the fee they had.
      await syncFeeWithRole({ id: updated.account_id, name: updated.name }, decision === "approve_backer", user.name);
      if (ghost_id && decision === "approve_backer") {
        await assignGhost(ghost_id, updated.account_id, user.name);
        await refreshPersonsTrips(updated.account_id, user);
      }
    }
    return NextResponse.json(toAccountRequest(updated));
  } catch (err) {
    if (err instanceof RegistrationError) return apiError(new InputError("Someone else already has that name"));
    return apiError(err);
  }
}

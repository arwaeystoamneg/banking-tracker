import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { canApproveAccounts, canManageAdmins } from "@/lib/auth/permissions";
import { reservedIdentities } from "@/lib/auth/accounts";
import { decideRegisteredAccount, findRegisteredAccount, RegistrationError, toAccountRequest } from "@/lib/auth/registered";
import { syncFeeWithRole } from "@/lib/backerFeeStore";
import { NotFoundError } from "@/lib/repositories/types";

export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  decision: z.enum(["approve", "approve_employee", "approve_backer", "decline"]),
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
    const { decision } = decisionSchema.parse(await request.json());
    // Once someone is in, their role and access are Ray's to change (the Ranks menu), not every admin's.
    if ((await findRegisteredAccount(id, true))?.status === "approved" && !canManageAdmins(user)) {
      throw new AuthorizationError("This account is already approved; only Ray can change it");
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
    if (decision === "approve_backer") await syncFeeWithRole({ id: updated.account_id, name: updated.name }, true, user.name);
    return NextResponse.json(toAccountRequest(updated));
  } catch (err) {
    if (err instanceof RegistrationError) return apiError(new InputError("Someone else already has that name"));
    return apiError(err);
  }
}

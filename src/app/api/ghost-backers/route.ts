import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { listTeamMembers } from "@/lib/auth/accounts";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { startGhostFee } from "@/lib/backerFeeStore";
import { ghostNameSchema } from "@/lib/ghosts";
import { refreshPersonsTrips } from "@/lib/api/tripFundAccess";
import { createGhost, listGhosts, removeGhost } from "@/lib/ghostStore";
import { canMarkPayrollPaid, canSeeAllPayroll } from "@/lib/payroll";

export const dynamic = "force-dynamic";

/** Ghost backers and who they were assigned to, for people who can see everyone's pay. */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    return NextResponse.json(canSeeAllPayroll(user) ? await listGhosts() : [], { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/** Ray or an admin adds one by name. It starts on the default hourly fee, like any backer. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can add backers");
    const { name } = z.object({ name: ghostNameSchema }).parse(await request.json());
    const ghost = await createGhost(name, await listTeamMembers(), user.name);
    try {
      await startGhostFee(name, user.name);
    } catch (error) {
      // Not left behind without a fee: adding them again would be refused as a duplicate.
      await removeGhost(ghost).catch(() => undefined);
      throw error;
    }
    await refreshPersonsTrips(name, user);
    return NextResponse.json(ghost, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}

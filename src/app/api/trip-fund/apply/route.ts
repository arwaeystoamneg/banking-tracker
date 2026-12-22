import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { refreshFundBacking } from "@/lib/api/tripFundAccess";

export const dynamic = "force-dynamic";

/** Ray or admin: set the trip's unpaid sessions' backers to the fund's owners now (e.g. after editing a result). */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can set backers");
    const { trip } = z.object({ trip: z.string().trim().min(1) }).parse(await request.json());
    return NextResponse.json(await refreshFundBacking(trip, user));
  } catch (err) {
    return apiError(err);
  }
}

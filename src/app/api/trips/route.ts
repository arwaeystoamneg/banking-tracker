import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { isAdmin, isConfiguredAccountRole } from "@/lib/auth/types";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { todayDateString } from "@/lib/dates";
import { tripStartSchema } from "@/lib/tripFund";
import { listTripRecords, startTrip } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

/** Trips Ray started by name (some may have no sessions yet). Demo and pending sign-ups see none. */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    if (!isConfiguredAccountRole(user.role) && !isAdmin(user)) return NextResponse.json([]);
    return NextResponse.json(await listTripRecords(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/** Ray or admin starts a trip: POST { name, started_on? }. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can start a trip");
    const { name, started_on } = tripStartSchema.parse(await request.json());
    return NextResponse.json(await startTrip(name, started_on ?? todayDateString(), user.name));
  } catch (err) {
    return apiError(err);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { cardroomToday } from "@/lib/dates";
import { tripStartSchema } from "@/lib/tripFund";
import { listTripRecords, startTrip } from "@/lib/tripRecords";
import { canSeeFunds, refreshFundBackingAfterSave } from "@/lib/api/tripFundAccess";

export const dynamic = "force-dynamic";

/** Trips Ray started by name (some may have no sessions yet). Demo and pending sign-ups see none. */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    if (!canSeeFunds(user)) return NextResponse.json([]);
    return NextResponse.json(await listTripRecords(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/** Ray or admin starts a trip, or turns "the fund backs this trip" on or off: POST { name, started_on?, fund_backs? }. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can start a trip");
    const { name, started_on, fund_backs } = tripStartSchema.parse(await request.json());
    const trip = await startTrip(name, started_on ?? cardroomToday(), user.name, fund_backs);
    const backing = fund_backs ? await refreshFundBackingAfterSave(trip.name, user) : null;
    return NextResponse.json({ ...trip, backing });
  } catch (err) {
    return apiError(err);
  }
}

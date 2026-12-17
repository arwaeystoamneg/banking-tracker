import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { isAdmin, isConfiguredAccountRole } from "@/lib/auth/types";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { fundEntryCreateSchema } from "@/lib/tripFund";
import { addFundEntry, listFundEntries } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

/** GET ?trip=<name>: that trip's fund ledger. Everyone on the team can see it; demo and pending see nothing. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!isConfiguredAccountRole(user.role) && !isAdmin(user)) return NextResponse.json([]);
    const trip = request.nextUrl.searchParams.get("trip") ?? undefined;
    return NextResponse.json(await listFundEntries(trip), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/** Ray or admin records money in, out, returned, or asked for. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change a trip fund");
    const body = await request.json();
    const entries = Array.isArray(body) ? body : [body];
    if (entries.length === 0 || entries.length > 30) throw new InputError("Send 1 to 30 entries");
    const parsed = entries.map((entry) => fundEntryCreateSchema.parse(entry));
    const saved = [];
    for (const entry of parsed) saved.push(await addFundEntry(entry, user.name));
    return NextResponse.json(saved);
  } catch (err) {
    return apiError(err);
  }
}

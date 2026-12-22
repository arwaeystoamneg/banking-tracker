import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { fundEntryCreateSchema } from "@/lib/tripFund";
import { addFundEntry, listFundEntries } from "@/lib/tripRecords";
import { canSeeFunds, refreshFundBacking } from "@/lib/api/tripFundAccess";

export const dynamic = "force-dynamic";

/** GET ?trip=<name>: that trip's fund ledger. Everyone on the team can see it; demo and pending see nothing. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canSeeFunds(user)) return NextResponse.json([]);
    const trip = request.nextUrl.searchParams.get("trip") ?? undefined;
    return NextResponse.json(await listFundEntries(trip), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/**
 * Ray or admin records money in, out, returned, or asked for (one entry or a list). Anyone else on the team
 * can send in their own contribution; it waits as "pending" until Ray or an admin confirms the money arrived.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canSeeFunds(user)) throw new AuthorizationError("This account can't add to a fund");
    const body = await request.json();
    const raw = Array.isArray(body) ? body : [body];
    if (raw.length === 0 || raw.length > 30) throw new InputError("Send 1 to 30 entries");
    const parsed = raw.map((entry) => fundEntryCreateSchema.parse(entry));
    const editor = canMarkPayrollPaid(user);
    if (!editor && (parsed.length !== 1 || parsed[0].kind !== "contribution")) {
      throw new AuthorizationError("You can send in your own contribution; Ray or an admin records the rest");
    }
    const saved = [];
    for (const entry of parsed) {
      saved.push(
        editor
          ? await addFundEntry(entry, user.name)
          : await addFundEntry({ ...entry, person: user.name, person_id: user.userId }, user.name, true),
      );
    }
    const trips = [...new Set(parsed.map((entry) => entry.trip))];
    const backing = editor ? await Promise.all(trips.map((trip) => refreshFundBacking(trip, user))) : [];
    return NextResponse.json({ saved, backing });
  } catch (err) {
    return apiError(err);
  }
}

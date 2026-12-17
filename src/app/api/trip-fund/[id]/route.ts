import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { NotFoundError } from "@/lib/repositories/types";
import { getFundEntry, removeFundEntry } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

/** Ray or admin deletes a fund entry made by mistake. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change a trip fund");
    const { id } = await params;
    const { expectedVersion } = z.object({ expectedVersion: z.number().int().positive() }).parse(await request.json());
    const entry = await getFundEntry(id);
    if (!entry) throw new NotFoundError("TripFund", id);
    await removeFundEntry(id, expectedVersion);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}

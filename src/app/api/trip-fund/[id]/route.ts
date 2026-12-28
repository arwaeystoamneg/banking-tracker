import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { sameIdentity } from "@/lib/auth/permissions";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { getRepositories } from "@/lib/repositories";
import { NotFoundError } from "@/lib/repositories/types";
import { confirmFundEntry, getFundEntry, removeFundEntry } from "@/lib/tripRecords";
import type { FundEntry } from "@/lib/tripFund";
import { refreshFundBackingAfterSave } from "@/lib/api/tripFundAccess";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Ray or admin confirms a contribution someone sent in (the money arrived), so it counts. */
export async function PATCH(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can confirm money arrived");
    const { id } = await params;
    const entry = await getFundEntry(id);
    if (!entry) throw new NotFoundError("TripFund", id);
    const saved = entry.status === "pending" ? await confirmFundEntry(entry) : entry;
    const backing = await refreshFundBackingAfterSave(entry.trip, user);
    return NextResponse.json({ saved, backing });
  } catch (err) {
    return apiError(err);
  }
}

async function unmarkPaid(entry: FundEntry): Promise<void> {
  const { sessions, reimbursements } = await getRepositories();
  if (entry.session_id) {
    const session = await sessions.get(entry.session_id);
    if (session?.payroll_paid_at) await sessions.update(entry.session_id, { payroll_paid_at: "", payroll_paid_by: "", backer_paid: "" }, session._row_version);
  } else if (entry.reimbursement_id) {
    const item = await reimbursements.get(entry.reimbursement_id);
    if (item?.status === "paid") await reimbursements.update(entry.reimbursement_id, { status: "owed", paid_at: "", paid_by: "", backer_paid: "" }, item._row_version);
  }
}

/** Ray or admin deletes an entry made by mistake; anyone can take back their own unconfirmed contribution. */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const user = await requireCurrentUser();
    const { id } = await params;
    const { expectedVersion } = z.object({ expectedVersion: z.number().int().positive() }).parse(await request.json());
    const entry = await getFundEntry(id);
    if (!entry) throw new NotFoundError("TripFund", id);
    const editor = canMarkPayrollPaid(user);
    const ownPending = entry.status === "pending" && (sameIdentity(entry.person_id, user) || sameIdentity(entry.recorded_by, user));
    if (!editor && !ownPending) throw new AuthorizationError("Only Ray or an admin can change a trip fund");
    await removeFundEntry(id, expectedVersion);
    // What it paid for is owed again.
    if (entry.kind === "pay") await unmarkPaid(entry);
    const backing = editor ? await refreshFundBackingAfterSave(entry.trip, user) : null;
    return NextResponse.json({ ok: true, backing });
  } catch (err) {
    return apiError(err);
  }
}

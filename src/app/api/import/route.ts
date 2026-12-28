import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getActiveBackend } from "@/lib/repositories";
import { getMockStore, replaceMockStore } from "@/lib/repositories/mock/store";
import {
  auditEntrySchema,
  feeScheduleSchema,
  gameSchema,
  loanEntrySchema,
  roomColorSchema,
  autoTripSchema,
  lossEvidenceSchema,
  lossReportSchema,
  paytableSchema,
  payrollMemberSchema,
  reimbursementSchema,
  roundSchema,
  sessionSchema,
  sidebetSchema,
} from "@/lib/validation/schemas";
import { ghostSchema } from "@/lib/ghosts";
import { backerFeeSchema } from "@/lib/backerFees";
import { fundEntrySchema, tripRecordSchema } from "@/lib/tripFund";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { isAdmin } from "@/lib/auth/types";

const snapshotSchema = z.object({
  games: z.array(gameSchema),
  sidebets: z.array(sidebetSchema),
  paytables: z.array(paytableSchema),
  feeSchedules: z.array(feeScheduleSchema),
  sessions: z.array(sessionSchema),
  rounds: z.array(roundSchema),
  // Optional so a snapshot taken before loss reporting existed still restores cleanly.
  lossReports: z.array(lossReportSchema).default([]),
  lossEvidence: z.array(lossEvidenceSchema).default([]),
  auditLog: z.array(auditEntrySchema).default([]),
  reimbursements: z.array(reimbursementSchema).default([]),
  payrollMembers: z.array(payrollMemberSchema).default([]),
  loans: z.array(loanEntrySchema).default([]),
  roomColors: z.array(roomColorSchema).default([]),
  autoTrips: z.array(autoTripSchema).default([]),
  // Absent from snapshots taken before 2026-12-26; the current ones are then kept.
  trips: z.array(tripRecordSchema).optional(),
  tripFund: z.array(fundEntrySchema).optional(),
  backerFees: z.array(backerFeeSchema).optional(),
  ghostBackers: z.array(ghostSchema).optional(),
});

/**
 * Restores a full snapshot exactly as exported (ids and _row_version intact, so cross-tab references
 * keep working). Only wired for the mock backend for now — restoring into a live Sheets document
 * wholesale is a bigger, riskier operation than this pass covers; do it manually in Sheets if needed.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!isAdmin(user)) throw new AuthorizationError("Only an admin can restore a snapshot");

    if (getActiveBackend() !== "mock") {
      return NextResponse.json(
        { error: "not_implemented", message: "Import is only supported against the mock backend right now." },
        { status: 501 },
      );
    }

    const body = await request.json();
    const snapshot = snapshotSchema.parse(body);
    // Snapshots never contain sign-ups (password hashes aren't exported), so keep the ones already here.
    replaceMockStore({ ...snapshot, accounts: getMockStore().accounts, admins: getMockStore().admins, ranks: getMockStore().ranks, trips: snapshot.trips ?? getMockStore().trips, tripFund: snapshot.tripFund ?? getMockStore().tripFund, backerFees: snapshot.backerFees ?? getMockStore().backerFees, ghostBackers: snapshot.ghostBackers ?? getMockStore().ghostBackers });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { refreshFundBackingAfterSave } from "@/lib/api/tripFundAccess";
import { listTeamMembers } from "@/lib/auth/accounts";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { feesOf, paysNoCosts } from "@/lib/backerFees";
import { listBackerFees } from "@/lib/backerFeeStore";
import { formatBackerPaid, parseBacking } from "@/lib/backing";
import { cardroomToday } from "@/lib/dates";
import { formatMoney } from "@/lib/decimal";
import { listPeople } from "@/lib/ghostStore";
import { canMarkPayrollPaid, payrollPeople } from "@/lib/payroll";
import { getRepositories } from "@/lib/repositories";
import { ConflictError, NotFoundError } from "@/lib/repositories/types";
import { MAX_STACK_PAY, planStackPay } from "@/lib/stackPay";
import { addStackPay, listFundEntries } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  trip: z.string().trim().min(1),
  session_ids: z.array(z.string().trim().min(1)).min(1).max(MAX_STACK_PAY),
  /** The total the person saw, so a change made meanwhile is never paid unseen. */
  total: z.number().positive(),
});

/** Ray or an admin pays the player for these sessions out of the trip's fund: wages and backers' fees come off each owner's stake. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can pay from the stack");
    const { trip, session_ids, total } = bodySchema.parse(await request.json());
    const ids = [...new Set(session_ids)];
    const [repos, team, entries, fees] = await Promise.all([getRepositories(), listTeamMembers(), listFundEntries(trip), listBackerFees()]);
    const [sessions, members, people] = await Promise.all([repos.sessions.listFresh?.() ?? repos.sessions.list(), repos.payrollMembers.list(), listPeople(team)]);
    const feeOf = feesOf(fees, people);
    const plan = planStackPay({ trip, sessions, entries, employees: payrollPeople(team, members), members, people, feeOf, costFree: paysNoCosts(feeOf), date: cardroomToday() }, ids);
    if (plan.entries.length !== ids.length) {
      const why = plan.blocked.find((row) => ids.includes(row.session.session_id))?.reason;
      throw new InputError(why ? `A session can't be paid from the stack: ${why}.` : "Some of these sessions are already paid. Reload and try again.");
    }
    if (!plan.total.equals(total)) throw new InputError(`This now comes to ${formatMoney(plan.total)}. Check it and try again.`);
    if (plan.problem) throw new InputError(`${plan.problem}.`);

    // Sessions first: their version check is what stops two taps (or two people) paying the same one twice.
    const now = new Date().toISOString();
    let paid = 0;
    for (const entry of plan.entries) {
      const { session } = plan.bills.find((bill) => bill.session.session_id === entry.session_id)!;
      let marked;
      try {
        marked = await repos.sessions.update(
          session.session_id,
          {
            payroll_paid_at: now,
            payroll_paid_by: `${user.name} from the stack`,
            backer_paid: formatBackerPaid(new Map(parseBacking(session.backing).map((share) => [share.name.toLowerCase(), { name: share.name, at: now }]))),
          },
          session._row_version,
        );
      } catch (error) {
        if (error instanceof ConflictError || error instanceof NotFoundError) continue;
        throw error;
      }
      try {
        await addStackPay(entry, user.name);
      } catch (error) {
        // Without its fund entry it would look paid from someone's pocket: put it back to owed.
        await repos.sessions.update(session.session_id, { payroll_paid_at: "", payroll_paid_by: "", backer_paid: "" }, marked._row_version);
        throw error;
      }
      paid += 1;
    }
    const backing = await refreshFundBackingAfterSave(trip, user);
    return NextResponse.json({ paid, skipped: plan.entries.length - paid, backing });
  } catch (err) {
    return apiError(err);
  }
}

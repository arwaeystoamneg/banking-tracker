import { UNASSIGNED } from "@/lib/backing";
import { sessionSlips, type FeeOf } from "@/lib/backerFees";
import { d, type Decimal } from "@/lib/decimal";
import { ratesFor, sessionPay } from "@/lib/overtime";
import { payrollState, sessionEmployee, sessionHours } from "@/lib/payroll";
import { formatCharges, fundKeyOf, fundLedger, fundSessions, tripKey, type FundEntry, type FundSummary, type PaysNoCosts } from "@/lib/tripFund";
import type { TeamMember } from "@/lib/auth/types";
import type { PayrollMember, Session } from "@/lib/validation/schemas";

/**
 * Paying the player out of a trip's fund ("the stack"). Each session gets one `pay` entry holding exactly what every
 * owner is charged: their slip (share of the wage, or their hourly fee), less any leftover fee that comes to them. The
 * charges add up to the player's pay, which is the only cash that leaves. The amounts are stored, not worked out again
 * later, so changing a rate or a fee never moves money already paid.
 */
export const stackEntryId = (sessionId: string) => `tf_pay_${sessionId}`;

/** Each session is its own sheet write, and Google allows about 60 reads a minute. */
export const MAX_STACK_PAY = 15;

export interface StackBill {
  session: Session;
  employee: TeamMember;
  pay: Decimal;
  /** Fund member key → what comes out of their stake (negative when a leftover fee is more than their slip). */
  charges: Map<string, Decimal>;
}

export interface StackPlan {
  bills: StackBill[];
  /** Unpaid sessions that can't be paid from the fund, and why. */
  blocked: { session: Session; reason: string }[];
  total: Decimal;
  entries: FundEntry[];
  before: FundSummary;
  after: FundSummary;
  /** Why the whole payment can't go through, or "". */
  problem: string;
}

export interface StackData {
  trip: string;
  sessions: Session[];
  entries: FundEntry[];
  employees: TeamMember[];
  members: PayrollMember[];
  /** The team, with assigned ghosts' names. */
  people: { id: string; name: string }[];
  feeOf: FeeOf;
  costFree: PaysNoCosts;
  /** The day the money leaves the fund. */
  date: string;
}

/** What paying the trip's owed sessions (all of them, or `only`) from its fund would do. */
export function planStackPay(data: StackData, only?: string[]): StackPlan {
  const { trip, sessions, entries, employees, members, people, feeOf, costFree, date } = data;
  const played = fundSessions(sessions, trip);
  const before = fundLedger(entries, played, costFree).summary;
  const inFund = new Map(before.members.filter((m) => m.units.greaterThan(0)).map((m) => [m.key, m.name]));
  const bills: StackBill[] = [];
  const blocked: StackPlan["blocked"] = [];
  const owed = sessions
    .filter((session) => tripKey(session.trip ?? "") === tripKey(trip) && payrollState(session) === "unpaid")
    .sort((a, b) => a.date.localeCompare(b.date) || a.time_in.localeCompare(b.time_in));
  for (const session of owed) {
    const employee = sessionEmployee(session, employees);
    if (!employee) continue;
    const block = (reason: string) => blocked.push({ session, reason });
    const pay = sessionPay(session, ratesFor(employee.id, members));
    if (!pay) {
      block("no pay rate or times");
      continue;
    }
    if (!pay.greaterThan(0)) continue;
    if (session.backer_paid?.trim()) {
      block("part of it is already paid");
      continue;
    }
    const slips = sessionSlips(session, pay, sessionHours(session), feeOf);
    if (slips.some((slip) => slip.name === UNASSIGNED)) {
      block("nobody is set to back it");
      continue;
    }
    const charges = new Map<string, Decimal>();
    const outside = new Set<string>();
    const add = (name: string, amount: Decimal) => {
      const key = fundKeyOf(name, entries, people);
      if (!inFund.has(key)) outside.add(name);
      charges.set(key, (charges.get(key) ?? d(0)).plus(amount));
    };
    for (const slip of slips) {
      add(slip.name, slip.amount);
      for (const part of slip.toHouse) add(part.name, part.amount.negated());
    }
    if (outside.size > 0) {
      block(`${[...outside].join(" and ")} ${outside.size === 1 ? "has" : "have"} no money in this fund`);
      continue;
    }
    bills.push({ session, employee, pay, charges });
  }

  const chosen = only ? bills.filter((bill) => only.includes(bill.session.session_id)) : bills;
  const total = chosen.reduce((sum, bill) => sum.plus(bill.pay), d(0));
  const at = new Date().toISOString();
  const drafts = chosen.map((bill): FundEntry => ({
    entry_id: stackEntryId(bill.session.session_id),
    trip,
    date,
    kind: "pay",
    person: bill.employee.name,
    person_id: bill.employee.id,
    amount: bill.pay.toNumber(),
    category: "Pay",
    note: "",
    recorded_by: "",
    recorded_at: at,
    status: "",
    paid_by: "",
    reimbursement_id: "",
    session_id: bill.session.session_id,
    charges: formatCharges(bill.charges),
    _row_version: 1,
  }));
  const ids = new Set(drafts.map((entry) => entry.entry_id));
  const { summary: after, lumped } = fundLedger([...entries.filter((entry) => !ids.has(entry.entry_id)), ...drafts], played, costFree);
  const short = after.members.find((m) => m.dueBack.lessThan(-0.005));
  const problem = !after.balance.greaterThan(0)
    ? "The fund isn't worth enough to pay this"
    : drafts.some((entry) => lumped.has(entry.entry_id)) || short
      ? "Someone's stake isn't worth enough to cover their part"
      : "";
  return { bills, blocked, total, entries: drafts, before, after, problem: chosen.length ? problem : "" };
}

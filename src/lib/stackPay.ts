import { reimbursementSlips, UNASSIGNED } from "@/lib/backing";
import { sessionSlips, type FeeOf } from "@/lib/backerFees";
import { d, type Decimal } from "@/lib/decimal";
import { ratesFor, sessionPay } from "@/lib/overtime";
import { payrollState, sessionEmployee, sessionHours } from "@/lib/payroll";
import { reimbursementTrip } from "@/lib/reimbursementTrip";
import { formatCharges, fundKeyOf, fundLedger, fundSessions, tripKey, type FundEntry, type PaysNoCosts } from "@/lib/tripFund";
import type { TeamMember } from "@/lib/auth/types";
import type { PayrollMember, Reimbursement, Session } from "@/lib/validation/schemas";

/**
 * Money set aside from a trip's fund ("the stack"). When the fund backs the trip, each session's pay (and backers' fees)
 * and each reimbursement comes off the owners' stakes as soon as it's owed, and is held for whoever it's owed to. So
 * shares are always right, whenever the cash is handed over.
 *
 * While something is owed its `pay` entry (status "owed") isn't stored: it's worked out from the session or
 * reimbursement as it is now, so a corrected time, approved overtime or a deleted session needs nothing else. Marking it
 * paid stores the entry with the same id and the same place in the ledger, which fixes the amounts and moves nobody's
 * share. Something paid without an entry was paid from people's own pockets.
 */
export const stackEntryId = (itemId: string) => `tf_pay_${itemId}`;

/** The session or reimbursement a pay entry is for. */
export const payItemId = (entry: FundEntry) => entry.session_id || entry.reimbursement_id;

export interface SetAsideData {
  trip: string;
  sessions: Session[];
  reimbursements: Reimbursement[];
  /** The trip's stored entries. */
  entries: FundEntry[];
  /** Everyone on payroll. */
  employees: TeamMember[];
  members: PayrollMember[];
  /** The team, with assigned ghosts' names. */
  people: { id: string; name: string }[];
  feeOf: FeeOf;
  costFree: PaysNoCosts;
}

/** Everything the trip owes now, as entries for its fund. Something its owners can't be charged for is left out. */
export function setAsideEntries(data: SetAsideData): FundEntry[] {
  const { trip, sessions, reimbursements, entries, employees, members, people, feeOf, costFree } = data;
  const played = fundSessions(sessions, trip);
  const base = fundLedger(entries, played, costFree);
  // A fund that was closed out has nothing left to set aside from.
  if (base.currentShares.length === 0 && !base.summary.balance.greaterThan(0.005)) return [];

  type Item = { id: string; date: string; time: string; amount: Decimal; person: string; person_id: string; charges: { name: string; amount: Decimal }[]; session: boolean };
  const items: Item[] = [];
  for (const session of sessions) {
    if (tripKey(session.trip ?? "") !== tripKey(trip) || payrollState(session) !== "unpaid") continue;
    const employee = sessionEmployee(session, employees);
    const pay = employee ? sessionPay(session, ratesFor(employee.id, members)) : null;
    if (!employee || !pay?.greaterThan(0)) continue;
    const slips = sessionSlips(session, pay, sessionHours(session), feeOf);
    items.push({
      id: session.session_id,
      date: session.date,
      time: session.time_in,
      amount: pay,
      person: employee.name,
      person_id: employee.id,
      charges: slips.flatMap((slip) => [{ name: slip.name, amount: slip.amount }, ...slip.toHouse.map((part) => ({ name: part.name, amount: part.amount.negated() }))]),
      session: true,
    });
  }
  for (const item of reimbursements) {
    if (item.status !== "owed" || !(item.amount > 0) || tripKey(reimbursementTrip(item, sessions)) !== tripKey(trip)) continue;
    items.push({ id: item.reimbursement_id, date: item.date, time: "23:59", amount: d(item.amount), person: item.payee, person_id: item.payee_id, charges: reimbursementSlips(item), session: false });
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));

  const stored = new Set(entries.map((entry) => entry.entry_id));
  const made: FundEntry[] = [];
  for (const item of items) {
    const entry_id = stackEntryId(item.id);
    if (stored.has(entry_id) || item.charges.some((charge) => charge.name === UNASSIGNED)) continue;
    // Only people who owned some of the fund at that point can be charged through it.
    const probe = item.session ? [] : [{ session_id: item.id, date: item.date, time_in: item.time, result: null }];
    const owners = new Set(fundLedger([...entries, ...made], [...played, ...probe], costFree).snapshots.get(item.id)?.map((share) => share.key));
    const charges = new Map<string, Decimal>();
    for (const { name, amount } of item.charges) {
      const key = fundKeyOf(name, entries, people);
      charges.set(key, (charges.get(key) ?? d(0)).plus(amount));
    }
    if ([...charges.keys()].some((key) => !owners.has(key))) continue;
    made.push({
      entry_id,
      trip,
      date: item.date,
      kind: "pay",
      person: item.person,
      person_id: item.person_id,
      amount: item.amount.toNumber(),
      category: item.session ? "Pay" : "Reimbursements",
      note: "",
      recorded_by: "",
      recorded_at: "",
      status: "owed",
      paid_by: "",
      reimbursement_id: item.session ? "" : item.id,
      session_id: item.session ? item.id : "",
      charges: formatCharges(charges),
      _row_version: 1,
    });
  }
  return made;
}

/** Set-aside money by who it's for. */
export function setAsideByPerson(entries: FundEntry[]): { name: string; pay: Decimal; reimbursements: Decimal; total: Decimal }[] {
  const rows = new Map<string, { name: string; pay: Decimal; reimbursements: Decimal; total: Decimal }>();
  for (const entry of entries) {
    if (entry.kind !== "pay" || entry.status !== "owed") continue;
    const key = (entry.person_id || entry.person).toLowerCase();
    const row = rows.get(key) ?? { name: entry.person, pay: d(0), reimbursements: d(0), total: d(0) };
    if (entry.session_id) row.pay = row.pay.plus(entry.amount);
    else row.reimbursements = row.reimbursements.plus(entry.amount);
    row.total = row.total.plus(entry.amount);
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.total.comparedTo(a.total));
}

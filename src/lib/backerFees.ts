import { z } from "zod";
import { backingProblem, formatBacking, parseBacking, paySlips, sessionPaidMap, splitAmount, UNASSIGNED, type BackingShare, type PaySlip } from "@/lib/backing";
import { personKeyOf, type Person } from "@/lib/ghosts";
import { d, Decimal } from "@/lib/decimal";
import { inputDate, sheetDate } from "@/lib/validation/schemas";

/**
 * A backer on a fee pays a flat hourly rate, by their share of the session, in place of their share of the player's
 * wage and of every expense. 20% of a 5-hour session at $85/h is $85. The player's wage comes out of the fee; what's
 * left goes to HOUSE. The non-fee owners cover the fee backers' part of expenses.
 *
 * Rates are dated rows (the `BackerFees` tab), so changing one never rewrites what earlier sessions cost.
 */
export const DEFAULT_BACKER_FEE = 85;

/** Who gets what's left of a fee after the player's wage, and the expenses of a trip only fee backers own. */
export const HOUSE: BackingShare[] = [
  { name: "Ray", pct: 50 },
  { name: "Shiva Oswal", pct: 50 },
];

export const backerFeeSchema = z.object({
  fee_id: z.string().trim().min(1),
  person_id: z.string().trim().default(""),
  person: z.string().trim().default(""),
  /** First session date it applies to; "" = from the start. */
  from_date: z.union([z.literal(""), sheetDate]).default(""),
  /** Blank = no fee from that date: they pay their share of wages and expenses like any owner. */
  fee_per_hour: z.number().nonnegative().nullable().default(null),
  set_by: z.string().default(""),
  set_at: z.string().default(""),
  _row_version: z.number().int().positive(),
});
export type BackerFee = z.infer<typeof backerFeeSchema>;

export const backerFeeInputSchema = z.object({
  person_id: z.string().trim().max(80).default(""),
  person: z.string().trim().min(1).max(80),
  from_date: z.union([z.literal(""), inputDate]),
  fee_per_hour: z.number().min(0).max(10_000).nullable(),
});
export type BackerFeeInput = z.infer<typeof backerFeeInputSchema>;

/** The hourly fee a backer (by name or account id) is on for a session or expense dated `date`, or null for none. */
export type FeeOf = (name: string, date: string) => Decimal | null;

export const NO_FEES: FeeOf = () => null;

const byDate = (a: BackerFee, b: BackerFee) => a.from_date.localeCompare(b.from_date) || a.set_at.localeCompare(b.set_at);

/** `people` lets a person's other names (an assigned ghost's) find the same fee. */
export function feesOf(rows: BackerFee[], people: Person[] = []): FeeOf {
  const keyOf = personKeyOf(people);
  const sorted = [...rows].sort(byDate).map((row) => ({ ...row, keys: [keyOf(row.person), keyOf(row.person_id)] }));
  return (name, date) => {
    const key = keyOf(name);
    if (!key) return null;
    const row = sorted.findLast((candidate) => candidate.keys.includes(key) && candidate.from_date <= date);
    return row?.fee_per_hour == null ? null : d(row.fee_per_hour);
  };
}

/** Everyone with a fee row, with the row in effect on `date`, by name. */
export function currentFees(rows: BackerFee[], date: string, known: Person[] = []): { person: string; person_id: string; fee: number | null; from: string }[] {
  const keyOf = personKeyOf(known);
  const people = new Map<string, BackerFee>();
  for (const row of [...rows].sort(byDate)) {
    const key = keyOf(row.person_id || row.person);
    if (row.from_date <= date || !people.has(key)) people.set(key, row);
  }
  return [...people]
    .map(([key, row]) => ({ row, account: known.find((person) => person.id.toLowerCase() === key) }))
    .map(({ row, account }) => ({ person: account?.name ?? row.person, person_id: account?.id ?? row.person_id, fee: row.fee_per_hour, from: row.from_date }))
    .sort((a, b) => a.person.localeCompare(b.person));
}

/** The last session date this person has already paid for ("" if none): a new fee has to start after it. */
export function paidThrough(sessions: { date: string; backing: string; backer_paid?: string; payroll_paid_at: string }[], isPerson: (name: string) => boolean): string {
  let last = "";
  for (const session of sessions) {
    if (session.date <= last) continue;
    const paid = sessionPaidMap(session);
    if (parseBacking(session.backing).some((share) => isPerson(share.name) && paid.has(share.name.toLowerCase()))) last = session.date;
  }
  return last;
}

/** Fees for people who may see fund values but not rates: who is on one and when, never how much. */
export function maskFees(rows: BackerFee[], people: Person[]): BackerFee[] {
  const keyOf = personKeyOf(people);
  return rows.map((row) => {
    const id = keyOf(row.person_id || row.person);
    return { ...row, person_id: people.some((person) => person.id.toLowerCase() === id) ? id : row.person_id, fee_per_hour: row.fee_per_hour === null ? null : 0, set_by: "", set_at: row.set_at };
  });
}

export interface FeeSlip extends PaySlip {
  /** The part of the slip that is the player's pay. Across a session's slips these add up to the pay. */
  toPlayer: Decimal;
  /** The part of a fee left over for HOUSE, by person. Empty for everyone else. */
  toHouse: { name: string; amount: Decimal }[];
  /** The hourly fee this backer is on, or null when they pay their share of the wage. */
  fee: Decimal | null;
}

/**
 * A session's slips with backer fees applied. When the wage is more than the fee (approved overtime), the owners who
 * aren't on a fee make up the difference by share; if there are none, the fee backer pays the wage in full.
 */
export function sessionSlips(
  session: { date: string; backing: string; backer_paid?: string; payroll_paid_at: string },
  pay: Decimal.Value,
  hours: Decimal | null,
  feeOf: FeeOf,
): FeeSlip[] {
  const shares = parseBacking(session.backing);
  const slips: FeeSlip[] = paySlips(session, pay).map((slip) => ({ ...slip, toPlayer: slip.amount, toHouse: [], fee: null }));
  if (shares.length === 0 || backingProblem(shares) || hours === null) return slips;
  const pctOf = new Map(shares.map((share) => [share.name, share.pct]));
  const others = shares.filter((share) => !feeOf(share.name, session.date));
  let short = d(0);
  for (const slip of slips) {
    const fee = slip.name === UNASSIGNED ? null : feeOf(slip.name, session.date);
    if (!fee) continue;
    slip.fee = fee;
    const due = fee.times(hours).times(pctOf.get(slip.name) ?? 0).dividedBy(100).toDecimalPlaces(2);
    if (due.greaterThanOrEqualTo(slip.toPlayer)) {
      slip.amount = due;
      slip.toHouse = [...splitAmount(due.minus(slip.toPlayer), HOUSE)].map(([name, amount]) => ({ name, amount })).filter((part) => !part.amount.isZero());
    } else if (others.length > 0) {
      short = short.plus(slip.toPlayer.minus(due));
      slip.amount = due;
      slip.toPlayer = due;
    }
  }
  if (short.greaterThan(0)) {
    for (const [name, extra] of splitAmount(short, rescale(others))) {
      const slip = slips.find((candidate) => candidate.name === name)!;
      slip.amount = slip.amount.plus(extra);
      slip.toPlayer = slip.toPlayer.plus(extra);
    }
  }
  return slips;
}

/** The same people in the same proportions, adding to exactly 100 with any rounding on the biggest. */
function rescale(shares: BackingShare[]): BackingShare[] {
  const total = shares.reduce((sum, share) => sum + share.pct, 0);
  const scaled = shares.map((share) => ({ name: share.name, pct: Math.round((share.pct / total) * 10_000) / 100 }));
  const biggest = scaled.reduce((best, share) => (share.pct > best.pct ? share : best), scaled[0]);
  biggest.pct = Math.round((biggest.pct + 100 - scaled.reduce((sum, share) => sum + share.pct, 0)) * 100) / 100;
  return scaled.filter((share) => share.pct > 0);
}

/** Who pays an expense, given who backs the trip: everyone not on a fee, or HOUSE when they all are. */
export function expenseBacking(backing: string, date: string, feeOf: FeeOf): string {
  const shares = parseBacking(backing);
  const paying = shares.filter((share) => !feeOf(share.name, date));
  if (paying.length === shares.length) return backing;
  return formatBacking(paying.length ? rescale(paying) : HOUSE);
}

/** For fundLedger: a fund member on a fee doesn't pay the trip's costs. */
export function paysNoCosts(feeOf: FeeOf): (member: { key: string; name: string }, date: string) => boolean {
  return ({ key, name }, date) => Boolean(feeOf(key, date) ?? feeOf(name, date));
}

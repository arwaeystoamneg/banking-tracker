import { z } from "zod";
import { Decimal, d } from "@/lib/decimal";

/**
 * Trips Ray starts by name (the `Trips` tab), so a trip exists before anyone logs a session in it, and each
 * trip's fund: a pot people put money into and that pays the trip's costs (the `TripFund` tab). Both are
 * server-only stores (like Ranks), read and written through /api/trips and /api/trip-fund, never the offline
 * queue, so nothing here can get in the way of logging a session.
 */

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const tripRecordSchema = z.object({
  trip_key: z.string().trim().min(1),
  name: z.string().trim().default(""),
  started_on: z.string().default(""),
  started_by: z.string().default(""),
  started_at: z.string().default(""),
  /** When on, each of the trip's unpaid sessions is backed by the fund's owners in their shares. */
  fund_backs: z.boolean().default(false),
  _row_version: z.number().int().positive(),
});
export type TripRecord = z.infer<typeof tripRecordSchema>;

export const tripStartSchema = z.object({
  name: z.string().trim().min(1).max(60),
  started_on: dateString.optional(),
  fund_backs: z.boolean().optional(),
});

/**
 * - contribution: someone puts money in. Their share of the fund is their contributions over everyone's.
 * - payout: money out for the trip (hotel, gas, a bankroll top-up…), to `person` when it went to someone.
 * - refund: money given back to a contributor (settling up). Counts against what they're owed.
 * - income: money in that isn't anyone's stake (winnings, a rebate). Shared out by contribution share.
 * - pledge: what Ray asked someone to put in. Not money; shows who still owes their part.
 */
export const FUND_KINDS = ["contribution", "payout", "refund", "income", "pledge"] as const;
export type FundKind = (typeof FUND_KINDS)[number];

export const FUND_KIND_LABELS: Record<FundKind, string> = {
  contribution: "Put in",
  payout: "Paid out",
  refund: "Returned",
  income: "Other money in",
  pledge: "Asked for",
};

export const FUND_CATEGORIES = ["Hotel", "Travel", "Food", "Bankroll", "Pay", "Other"] as const;

export const fundEntrySchema = z.object({
  entry_id: z.string().trim().min(1),
  trip: z.string().trim().default(""),
  date: z.string().default(""),
  kind: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.enum(FUND_KINDS).catch("contribution"),
  ),
  person: z.string().trim().default(""),
  person_id: z.string().trim().default(""),
  amount: z.number().nonnegative().catch(0),
  category: z.string().trim().default(""),
  note: z.string().default(""),
  recorded_by: z.string().default(""),
  recorded_at: z.string().default(""),
  /** "pending" while a contribution someone sent in themselves waits for Ray or an admin; "" once it counts. */
  status: z.string().trim().toLowerCase().default(""),
  _row_version: z.number().int().positive(),
});
export type FundEntry = z.infer<typeof fundEntrySchema>;

export const fundEntryCreateSchema = z
  .object({
    trip: z.string().trim().min(1),
    date: dateString,
    kind: z.enum(FUND_KINDS),
    person: z.string().trim().max(80).default(""),
    person_id: z.string().trim().max(80).default(""),
    amount: z.number().positive().max(10_000_000),
    category: z.string().trim().max(40).default(""),
    note: z.string().trim().max(300).default(""),
  })
  .refine((entry) => entry.kind === "payout" || entry.kind === "income" || entry.person.length > 0, {
    message: "Pick who this is for",
    path: ["person"],
  });
export type FundEntryCreate = z.infer<typeof fundEntryCreateSchema>;

/** How every trip is keyed: its name, trimmed and case-insensitive, matching session `trip` names. */
export function tripKey(name: string): string {
  return name.trim().toLowerCase();
}

export interface FundMember {
  key: string;
  name: string;
  pledged: Decimal;
  contributed: Decimal;
  refunded: Decimal;
  /** Units owned. Each contribution buys units at the fund's value per unit at that moment. */
  units: Decimal;
  /** Share of the fund they own now (units over all units). */
  share: Decimal;
  /** Still to put in of what they were asked. */
  stillOwes: Decimal;
  /** What their units are worth now: what they'd get back if the fund closed today (negative = they'd owe). */
  dueBack: Decimal;
  /** Worth now plus what they've had back, minus what they put in. */
  gain: Decimal;
  /** What they owe toward a time the fund went below zero and was restarted. */
  shortfall: Decimal;
}

export interface FundSummary {
  totalIn: Decimal;
  totalOut: Decimal;
  /** What the fund is worth now: money in − money out + the trip's session results. */
  balance: Decimal;
  contributed: Decimal;
  income: Decimal;
  paidOut: Decimal;
  refunded: Decimal;
  /** Gross results of the trip's finished sessions, counted into the fund. */
  results: Decimal;
  pledged: Decimal;
  outstanding: Decimal;
  /** Value per unit now ($1 at the first contribution). */
  unitValue: Decimal;
  members: FundMember[];
  byCategory: { category: string; amount: Decimal }[];
  /** Contributions people sent in themselves that Ray or an admin hasn't confirmed yet. */
  pending: FundEntry[];
}

/** A session on the trip, as the fund sees it: its result (null while open) moves the fund's value. */
export interface FundSession {
  session_id: string;
  date: string;
  time_in: string;
  result: number | null;
}

export interface FundShare {
  key: string;
  name: string;
  pct: number;
}

function personKey(entry: Pick<FundEntry, "person" | "person_id">): string {
  return entry.person_id.trim().toLowerCase() || `name:${entry.person.trim().toLowerCase()}`;
}

type LedgerEvent =
  | { at: string; order: number; entry: FundEntry }
  | { at: string; order: number; session: FundSession };

/**
 * Walks the fund in time order. Money comes in by buying units at the fund's current value per unit, so
 * someone who joins after a winning (or losing) stretch owns only their fair part from then on, and session
 * results change what every unit is worth. On a given date fund entries come before that day's sessions.
 * Returns the end state and each session's ownership snapshot (who owned what when it started).
 */
export function fundLedger(entries: FundEntry[], sessions: FundSession[] = []) {
  const zero = d(0);
  const members = new Map<string, { name: string; pledged: Decimal; contributed: Decimal; refunded: Decimal; units: Decimal; shortfall: Decimal }>();
  const categories = new Map<string, Decimal>();
  const totals = { contributed: zero, income: zero, paidOut: zero, refunded: zero, pledged: zero, results: zero };
  let value = zero;
  let units = zero;
  const snapshots = new Map<string, FundShare[]>();
  const confirmed = entries.filter((entry) => entry.status !== "pending");

  const member = (entry: FundEntry) => {
    const key = personKey(entry);
    const existing = members.get(key);
    if (existing) {
      if (entry.person_id && entry.person) existing.name = entry.person;
      return existing;
    }
    const created = { name: entry.person || "Unknown", pledged: zero, contributed: zero, refunded: zero, units: zero, shortfall: zero };
    members.set(key, created);
    return created;
  };
  const unitValue = () => (units.greaterThan(0) ? value.dividedBy(units) : d(1));
  const shares = (): FundShare[] =>
    units.greaterThan(0)
      ? [...members.entries()]
          .filter(([, m]) => m.units.greaterThan(0))
          .map(([key, m]) => ({ key, name: m.name, pct: m.units.dividedBy(units).times(100).toNumber() }))
      : [];

  const events: LedgerEvent[] = [
    ...confirmed.map((entry) => ({ at: `${entry.date}|0|${entry.recorded_at}`, order: 0, entry })),
    ...sessions.map((session) => ({ at: `${session.date}|1|${session.time_in}`, order: 1, session })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  // Sessions played before anyone has put money in belong to whoever funds it first (often the starting bank is
  // recorded a few days late): they're held until the first day's contributions are in, then counted.
  let early: FundSession[] = [];
  let firstFundingDate = "";
  const flushEarly = () => {
    if (early.length === 0 || !units.greaterThan(0)) return;
    const owners = shares();
    for (const session of early) {
      snapshots.set(session.session_id, owners);
      if (session.result !== null) {
        value = value.plus(session.result);
        totals.results = totals.results.plus(session.result);
      }
    }
    early = [];
  };

  for (const event of events) {
    const date = "session" in event ? event.session.date : event.entry.date;
    const sameDayFunding = "entry" in event && event.entry.kind === "contribution" && (!firstFundingDate || date === firstFundingDate);
    if (!sameDayFunding) flushEarly();
    if ("session" in event) {
      if (!units.greaterThan(0) && !firstFundingDate) {
        early.push(event.session);
        continue;
      }
      snapshots.set(event.session.session_id, shares());
      if (event.session.result !== null) {
        value = value.plus(event.session.result);
        totals.results = totals.results.plus(event.session.result);
      }
      continue;
    }
    const entry = event.entry;
    if (entry.kind === "contribution" && !firstFundingDate) firstFundingDate = entry.date;
    const amount = d(entry.amount);
    switch (entry.kind) {
      case "contribution": {
        if (units.greaterThan(0) && !value.greaterThan(0)) {
          // The fund is worth nothing (or less): its owners are wiped out and owe any shortfall by share,
          // and the new money starts it over at $1 a unit.
          const short = value.negated();
          for (const m of members.values()) {
            if (m.units.greaterThan(0)) m.shortfall = m.shortfall.plus(short.times(m.units).dividedBy(units));
            m.units = zero;
          }
          units = zero;
          value = zero;
        }
        const m = member(entry);
        const bought = amount.dividedBy(unitValue());
        m.units = m.units.plus(bought);
        m.contributed = m.contributed.plus(amount);
        units = units.plus(bought);
        value = value.plus(amount);
        totals.contributed = totals.contributed.plus(amount);
        break;
      }
      case "refund": {
        const m = member(entry);
        const price = unitValue();
        if (price.greaterThan(0) && units.greaterThan(0)) {
          const sold = Decimal.min(amount.dividedBy(price), m.units);
          m.units = m.units.minus(sold);
          units = units.minus(sold);
        }
        m.refunded = m.refunded.plus(amount);
        value = value.minus(amount);
        totals.refunded = totals.refunded.plus(amount);
        break;
      }
      case "pledge": {
        const m = member(entry);
        m.pledged = m.pledged.plus(amount);
        totals.pledged = totals.pledged.plus(amount);
        break;
      }
      case "income":
        value = value.plus(amount);
        totals.income = totals.income.plus(amount);
        break;
      case "payout": {
        value = value.minus(amount);
        totals.paidOut = totals.paidOut.plus(amount);
        const category = entry.category || "Other";
        categories.set(category, (categories.get(category) ?? zero).plus(amount));
        break;
      }
    }
  }

  flushEarly();
  // Nobody has funded it yet: the trip's results still show in its value.
  for (const session of early) {
    snapshots.set(session.session_id, []);
    if (session.result !== null) {
      value = value.plus(session.result);
      totals.results = totals.results.plus(session.result);
    }
  }
  const price = unitValue();
  const list: FundMember[] = [...members.entries()].map(([key, m]) => {
    const owes = m.pledged.minus(m.contributed);
    const worth = m.units.times(price);
    return {
      key,
      name: m.name,
      pledged: m.pledged,
      contributed: m.contributed,
      refunded: m.refunded,
      units: m.units,
      share: units.greaterThan(0) ? m.units.dividedBy(units) : zero,
      stillOwes: owes.greaterThan(0) ? owes : zero,
      dueBack: worth,
      gain: worth.plus(m.refunded).minus(m.contributed).minus(m.shortfall),
      shortfall: m.shortfall,
    };
  });
  list.sort((a, b) => b.share.comparedTo(a.share) || b.contributed.comparedTo(a.contributed) || a.name.localeCompare(b.name));

  const summary: FundSummary = {
    totalIn: totals.contributed.plus(totals.income),
    totalOut: totals.paidOut.plus(totals.refunded),
    balance: value,
    contributed: totals.contributed,
    income: totals.income,
    paidOut: totals.paidOut,
    refunded: totals.refunded,
    results: totals.results,
    pledged: totals.pledged,
    outstanding: list.reduce((sum, m) => sum.plus(m.stillOwes), zero),
    unitValue: price,
    members: list,
    byCategory: [...categories.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount.comparedTo(a.amount)),
    pending: entries.filter((entry) => entry.status === "pending"),
  };
  return { summary, snapshots, currentShares: shares() };
}

/** The fund's balance, who owns what, who still owes, and what each person gets back if it closed now. */
export function summarizeFund(entries: FundEntry[], sessions: FundSession[] = []): FundSummary {
  return fundLedger(entries, sessions).summary;
}

/**
 * Owners' shares as a backer split ("Ray:62.5|Shiva Oswal:37.5"), adding to exactly 100 with any rounding on the
 * biggest share. `spell` maps an owner to the backer name already used in the sheet (so "Ray" stays "Ray").
 * "" when nobody owns any of it.
 */
export function sharesAsBacking(shares: FundShare[], spell: (share: FundShare) => string = (share) => share.name): string {
  if (shares.length === 0) return "";
  const rounded = shares.map((share) => ({ name: spell(share).replace(/[|:]/g, " ").trim(), pct: Math.round(share.pct * 100) / 100 }));
  const diff = Math.round((100 - rounded.reduce((sum, share) => sum + share.pct, 0)) * 100) / 100;
  if (diff !== 0) {
    const biggest = rounded.reduce((a, b) => (b.pct > a.pct ? b : a));
    biggest.pct = Math.round((biggest.pct + diff) * 100) / 100;
  }
  return rounded
    .filter((share) => share.pct > 0)
    .map((share) => `${share.name}:${share.pct}`)
    .join("|");
}

/**
 * The refunds that close the fund out: each owner's units at today's value, in cents, with any rounding cent
 * going to the biggest so they add up to the balance exactly. Empty when there's nothing to hand back.
 */
export function settleUpRefunds(summary: FundSummary): { key: string; name: string; amount: Decimal }[] {
  if (!summary.balance.greaterThan(0)) return [];
  const due = summary.members
    .filter((m) => m.dueBack.greaterThan(0))
    .map((m) => ({ key: m.key, name: m.name, amount: m.dueBack.toDecimalPlaces(2, 1) }));
  if (due.length === 0) return [];
  const total = due.reduce((sum, m) => sum.plus(m.amount), d(0));
  const diff = summary.balance.toDecimalPlaces(2, 1).minus(total);
  if (!diff.isZero()) {
    const biggest = due.reduce((a, b) => (b.amount.greaterThan(a.amount) ? b : a));
    biggest.amount = biggest.amount.plus(diff);
  }
  return due.filter((m) => m.amount.greaterThan(0));
}

/** The trip's sessions as the fund sees them. Open sessions (no buy-out yet) don't move the value. */
export function fundSessions(
  sessions: { session_id: string; date: string; time_in: string; buy_in: number; buy_out: number | null; time_out?: string; trip?: string }[],
  trip: string,
): FundSession[] {
  const key = tripKey(trip);
  return sessions
    .filter((session) => tripKey(session.trip ?? "") === key)
    .map((session) => ({
      session_id: session.session_id,
      date: session.date,
      time_in: session.time_in,
      result: session.buy_out === null || session.buy_out === undefined ? null : session.buy_out - session.buy_in,
    }));
}

/** Text to paste in the group chat: the fund's value, who owns what, and who still owes their part. */
export function fundRequestText(trip: string, summary: FundSummary): string {
  const money = (value: Decimal) => `${value.isNegative() ? "-" : ""}$${value.abs().toFixed(2).replace(/\.00$/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  const lines = [`${trip} fund: ${money(summary.balance)} (${money(summary.totalIn)} put in, ${money(summary.results)} from sessions, ${money(summary.totalOut)} out).`];
  const owners = summary.members.filter((m) => m.share.greaterThan(0));
  if (owners.length) {
    lines.push("Owners:");
    for (const m of owners) lines.push(`• ${m.name}: ${m.share.times(100).toFixed(1)}%, worth ${money(m.dueBack)}`);
  }
  const owing = summary.members.filter((m) => m.stillOwes.greaterThan(0));
  if (owing.length) {
    lines.push("Still to send:");
    for (const m of owing) lines.push(`• ${m.name}: ${money(m.stillOwes)} (of ${money(m.pledged)})`);
  }
  return lines.join("\n");
}

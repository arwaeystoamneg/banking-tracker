import { z } from "zod";
import { d, type Decimal } from "@/lib/decimal";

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
  _row_version: z.number().int().positive(),
});
export type TripRecord = z.infer<typeof tripRecordSchema>;

export const tripStartSchema = z.object({
  name: z.string().trim().min(1).max(60),
  started_on: dateString.optional(),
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
  /** Contributions over everyone's; 0 for someone who has only been asked. */
  share: Decimal;
  /** Still to put in of what they were asked. */
  stillOwes: Decimal;
  /** What they'd get back if the fund were wound up now (negative = they'd owe the fund). */
  dueBack: Decimal;
  /** Contributions they haven't had back yet, before gains or losses. */
  stake: Decimal;
}

export interface FundSummary {
  totalIn: Decimal;
  totalOut: Decimal;
  balance: Decimal;
  contributed: Decimal;
  income: Decimal;
  paidOut: Decimal;
  refunded: Decimal;
  pledged: Decimal;
  outstanding: Decimal;
  /** Fund value before anything was returned, compared with what went in: the trip's gain or loss so far. */
  gain: Decimal;
  members: FundMember[];
  byCategory: { category: string; amount: Decimal }[];
}

function personKey(entry: Pick<FundEntry, "person" | "person_id">): string {
  return entry.person_id.trim().toLowerCase() || `name:${entry.person.trim().toLowerCase()}`;
}

/** The fund's balance, who put in what, who still owes, and what each person gets back if it closed now. */
export function summarizeFund(entries: FundEntry[]): FundSummary {
  const zero = d(0);
  const members = new Map<string, { name: string; pledged: Decimal; contributed: Decimal; refunded: Decimal }>();
  const categories = new Map<string, Decimal>();
  let contributed = zero;
  let income = zero;
  let paidOut = zero;
  let refunded = zero;
  let pledged = zero;

  const member = (entry: FundEntry) => {
    const key = personKey(entry);
    const existing = members.get(key);
    if (existing) {
      if (entry.person_id) existing.name = entry.person || existing.name;
      return existing;
    }
    const created = { name: entry.person || "Unknown", pledged: zero, contributed: zero, refunded: zero };
    members.set(key, created);
    return created;
  };

  for (const entry of entries) {
    const amount = d(entry.amount);
    switch (entry.kind) {
      case "contribution": {
        const m = member(entry);
        m.contributed = m.contributed.plus(amount);
        contributed = contributed.plus(amount);
        break;
      }
      case "refund": {
        const m = member(entry);
        m.refunded = m.refunded.plus(amount);
        refunded = refunded.plus(amount);
        break;
      }
      case "pledge": {
        const m = member(entry);
        m.pledged = m.pledged.plus(amount);
        pledged = pledged.plus(amount);
        break;
      }
      case "income":
        income = income.plus(amount);
        break;
      case "payout": {
        paidOut = paidOut.plus(amount);
        const category = entry.category || "Other";
        categories.set(category, (categories.get(category) ?? zero).plus(amount));
        break;
      }
    }
  }

  const totalIn = contributed.plus(income);
  const totalOut = paidOut.plus(refunded);
  // What the pot is worth before anything was handed back; everyone's share of it is by what they put in.
  const poolValue = contributed.plus(income).minus(paidOut);

  const list: FundMember[] = [...members.entries()].map(([key, m]) => {
    const share = contributed.isZero() ? zero : m.contributed.dividedBy(contributed);
    const owes = m.pledged.minus(m.contributed);
    return {
      key,
      name: m.name,
      pledged: m.pledged,
      contributed: m.contributed,
      refunded: m.refunded,
      share,
      stillOwes: owes.greaterThan(0) ? owes : zero,
      dueBack: share.times(poolValue).minus(m.refunded),
      stake: m.contributed.minus(m.refunded),
    };
  });
  list.sort((a, b) => b.contributed.comparedTo(a.contributed) || b.pledged.comparedTo(a.pledged) || a.name.localeCompare(b.name));

  const outstanding = list.reduce((sum, m) => sum.plus(m.stillOwes), zero);
  return {
    totalIn,
    totalOut,
    balance: totalIn.minus(totalOut),
    contributed,
    income,
    paidOut,
    refunded,
    pledged,
    outstanding,
    gain: income.minus(paidOut),
    members: list,
    byCategory: [...categories.entries()]
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount.comparedTo(a.amount)),
  };
}

/**
 * The refunds that close the fund out: each contributor's share of what's left, in cents, with any rounding
 * cent going to the biggest share so they add up to the balance exactly. Empty when there's nothing to hand back.
 */
export function settleUpRefunds(summary: FundSummary): { key: string; name: string; amount: Decimal }[] {
  if (!summary.balance.greaterThan(0)) return [];
  const due = summary.members
    .filter((m) => m.dueBack.greaterThan(0))
    .map((m) => ({ key: m.key, name: m.name, amount: m.dueBack.toDecimalPlaces(2, 1) }));
  if (due.length === 0) return [];
  const total = due.reduce((sum, m) => sum.plus(m.amount), d(0));
  const target = summary.balance.toDecimalPlaces(2, 1);
  const diff = target.minus(total);
  if (!diff.isZero()) {
    const biggest = due.reduce((a, b) => (b.amount.greaterThan(a.amount) ? b : a));
    biggest.amount = biggest.amount.plus(diff);
  }
  return due.filter((m) => m.amount.greaterThan(0));
}

/** Text to paste in the group chat: the balance and who still owes their part. */
export function fundRequestText(trip: string, summary: FundSummary): string {
  const money = (value: Decimal) => `$${value.toFixed(2).replace(/\.00$/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  const lines = [`${trip} fund: ${money(summary.balance)} on hand (${money(summary.totalIn)} in, ${money(summary.totalOut)} out).`];
  const owing = summary.members.filter((m) => m.stillOwes.greaterThan(0));
  if (owing.length) {
    lines.push("Still to send:");
    for (const m of owing) lines.push(`• ${m.name}: ${money(m.stillOwes)} (of ${money(m.pledged)})`);
  } else if (summary.pledged.greaterThan(0)) {
    lines.push("Everyone has sent their part. Thanks!");
  }
  return lines.join("\n");
}

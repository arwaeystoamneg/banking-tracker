import { z } from "zod";
import { backingProblem, formatBacking, parseBacking, splitAmount } from "@/lib/backing";
import { Decimal, d } from "@/lib/decimal";
import { idsByName } from "@/lib/names";
import { inputDate, sheetDate } from "@/lib/validation/schemas";

/**
 * Trips Ray starts by name (the `Trips` tab), so a trip exists before anyone logs a session in it, and each
 * trip's fund: a pot people put money into and that pays the trip's costs (the `TripFund` tab). Both are
 * server-only stores (like Ranks), read and written through /api/trips and /api/trip-fund, never the offline
 * queue, so nothing here can get in the way of logging a session.
 */


export const tripRecordSchema = z.object({
  trip_key: z.string().trim().min(1),
  name: z.string().trim().default(""),
  started_on: sheetDate.default(""),
  started_by: z.string().default(""),
  started_at: z.string().default(""),
  /** When on, each of the trip's unpaid sessions is backed by the fund's owners in their shares. */
  fund_backs: z.boolean().default(false),
  _row_version: z.number().int().positive(),
});
export type TripRecord = z.infer<typeof tripRecordSchema>;

export const tripStartSchema = z.object({
  name: z.string().trim().min(1).max(60),
  started_on: inputDate.optional(),
  fund_backs: z.boolean().optional(),
});

/**
 * - contribution: someone puts money in. Their share of the fund is their contributions over everyone's.
 * - payout: money out for the trip (hotel, gas, a bankroll top-up…), to `person` when it went to someone.
 * - refund: money given back to a contributor (settling up). Counts against what they're owed.
 * - income: money in that isn't anyone's stake (winnings, a rebate). Shared out by contribution share.
 * - shared: a cost of the trip some people already paid themselves (housing they reimbursed). Every owner is charged
 *   their share and `paid_by` is credited, so nobody pays anyone directly. No cash moves and the value stays the same.
 * - pay: a session's pay or a reimbursement taken out of the fund. `charges` says exactly what comes out of each owner's
 *   stake (their share of it, or their hourly fee). Status "owed" while it's set aside. Never typed in. See src/lib/stackPay.ts.
 * - action: a deal for `person`: `action_pct` of every session's result from this date, however big the stack is, stopping for
 *   good once they've lost `amount` (0 = no limit). Their money is a dollar stake of its own instead of units. 0% ends it.
 *   With category "Cap" it's a ceiling instead: their share by money like everyone else, never above `action_pct`; 0% lifts it.
 * - pledge: what Ray asked someone to put in. Not money; shows who still owes their part.
 */
export const FUND_KINDS = ["contribution", "payout", "refund", "income", "pledge", "shared", "pay", "action"] as const;
export type FundKind = (typeof FUND_KINDS)[number];
/** The category that makes an `action` entry a ceiling on someone's share instead of a fixed percent. */
export const CAP = "Cap";
/** The category that makes an `action` entry (at 0%) take someone out of the fund, after that day's sessions. */
export const OUT = "Out";
/** The kinds people record by hand. */
export const ENTERED_KINDS = ["contribution", "payout", "refund", "income", "pledge", "shared", "action"] as const satisfies readonly FundKind[];

export const FUND_KIND_LABELS: Record<FundKind, string> = {
  contribution: "Put in",
  payout: "Paid out",
  refund: "Returned",
  income: "Other money in",
  pledge: "Asked for",
  shared: "Shared cost",
  pay: "Paid from the stack",
  action: "Cap or fixed %",
};

export const FUND_CATEGORIES = ["Hotel", "Travel", "Food", "Bankroll", "Other"] as const;

export const fundEntrySchema = z.object({
  entry_id: z.string().trim().min(1),
  trip: z.string().trim().default(""),
  date: sheetDate.default(""),
  kind: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    // Also reads the names the app shows ("Paid out"). Anything else is skipped: a guess could count money out as money in.
    z.preprocess((value) => FUND_KINDS.find((kind) => FUND_KIND_LABELS[kind].toLowerCase() === value) ?? value, z.enum(FUND_KINDS)),
  ),
  person: z.string().trim().default(""),
  person_id: z.string().trim().default(""),
  amount: z.number().nonnegative(),
  category: z.string().trim().default(""),
  note: z.string().default(""),
  recorded_by: z.string().default(""),
  recorded_at: z.string().default(""),
  /** "pending" while a contribution someone sent in themselves waits for Ray or an admin; "" once it counts. "owed" on pay set aside but not handed over yet (never stored). */
  status: z.string().trim().toLowerCase().default(""),
  /** Shared cost only: who paid it, as "Ray:50|Shiva Oswal:50". */
  paid_by: z.string().trim().default(""),
  /** Shared cost only: the reimbursement it came from, if any. */
  reimbursement_id: z.string().trim().default(""),
  /** Pay only: the session it's for (a reimbursement uses `reimbursement_id`), and each owner's part as "ray:117.88|kevin:64.22" (fund member keys). */
  session_id: z.string().trim().optional(),
  charges: z.string().trim().optional(),
  /** Action only: percent of each session's result. */
  action_pct: z.number().min(0).max(100).nullable().optional(),
  _row_version: z.number().int().positive(),
});
export type FundEntry = z.infer<typeof fundEntrySchema>;

export const fundEntryCreateSchema = z
  .object({
    trip: z.string().trim().min(1),
    date: inputDate,
    kind: z.enum(ENTERED_KINDS),
    person: z.string().trim().max(80).default(""),
    person_id: z.string().trim().max(80).default(""),
    amount: z.number().nonnegative().max(10_000_000),
    category: z.string().trim().max(40).default(""),
    note: z.string().trim().max(300).default(""),
    paid_by: z.string().trim().max(600).default(""),
    reimbursement_id: z.string().trim().max(80).default(""),
    action_pct: z.number().min(0).lt(100).nullable().optional(),
  })
  .refine((entry) => entry.kind === "action" || entry.amount > 0, { message: "Enter an amount", path: ["amount"] })
  .refine((entry) => entry.kind !== "action" || typeof entry.action_pct === "number", { message: "Enter their percent of the action", path: ["action_pct"] })
  .refine((entry) => entry.kind === "payout" || entry.kind === "income" || entry.kind === "shared" || entry.person.length > 0, {
    message: "Pick who this is for",
    path: ["person"],
  })
  .refine((entry) => entry.kind !== "shared" || (parseBacking(entry.paid_by).length > 0 && !backingProblem(parseBacking(entry.paid_by))), {
    message: "Say who already paid it, in shares that add up to 100%",
    path: ["paid_by"],
  });
export type FundEntryCreate = z.input<typeof fundEntryCreateSchema>;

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
  /** Shared costs they paid themselves, credited to them here. */
  covered: Decimal;
  /** Units owned. Each contribution buys units at the fund's value per unit at that moment. */
  units: Decimal;
  /** Their part of the next session's result: their units over all units, of what fixed deals leave. */
  share: Decimal;
  /** A fixed-action deal, or null for an ordinary owner. */
  fixed: FixedAction | null;
  /** Still to put in of what they were asked. */
  stillOwes: Decimal;
  /** What their units are worth now: what they'd get back if the fund closed today (negative = they'd owe). */
  dueBack: Decimal;
  /** Worth now plus what they've had back, minus what they put in or covered. */
  gain: Decimal;
  /** What they owe toward a time the fund went below zero and was restarted. */
  shortfall: Decimal;
}

export interface FixedAction {
  pct: number;
  /** `pct` is the most they can have: their share by money when that's less. */
  cap: boolean;
  /** They're pulled once they've lost this much; 0 = no limit. */
  limit: Decimal;
  /** Lost since the deal (or its last restart) began, costs included. Negative when they're up. */
  lost: Decimal;
  active: boolean;
  /** The day the limit was reached; "" if it wasn't. */
  pulledOn: string;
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
  /** Already off the owners' stakes, but still in the stack until it's handed to whoever it's owed to. */
  setAside: Decimal;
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

type Person = { id: string; name: string };

/** The fund member a typed or backer name means: a teammate by name or id, or someone already in the fund. */
export function fundKeyOf(name: string, entries: FundEntry[], team: Person[]): string {
  const typed = name.trim().replace(/\s+/g, " ").toLowerCase();
  const member = team.find((person) => person.name.trim().toLowerCase() === typed || person.id.toLowerCase() === typed);
  if (member) return member.id.toLowerCase();
  return idsByName(entries.map((entry) => ({ id: entry.person_id, name: entry.person })))(typed) ?? `name:${typed}`;
}

/** Who paid a shared cost, under the names the fund already uses for them, so a payer never counts as a second person. */
export function payerSplit(paidBy: string, entries: FundEntry[], team: Person[]): string {
  const byKey = new Map<string, { name: string; pct: number }>();
  for (const share of parseBacking(paidBy)) {
    const key = fundKeyOf(share.name, entries, team);
    const same = byKey.get(key);
    if (same) same.pct += share.pct;
    else {
      const known = entries.find((entry) => entry.person && entry.person_id.trim().toLowerCase() === key)?.person;
      byKey.set(key, { name: known ?? team.find((person) => person.id.toLowerCase() === key)?.name ?? share.name, pct: share.pct });
    }
  }
  return formatBacking([...byKey.values()]);
}

/** Pay charges as stored. The key can hold a ":" itself ("name:harry"), so the amount is what follows the last one. */
export function formatCharges(charges: Map<string, Decimal>): string {
  return [...charges].map(([key, amount]) => `${key}:${amount.toFixed(2)}`).join("|");
}

export function parseCharges(text: string | undefined): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const piece of (text ?? "").split("|")) {
    const at = piece.lastIndexOf(":");
    const amount = piece.slice(at + 1).trim();
    if (at > 0 && /^-?\d+(\.\d+)?$/.test(amount)) out.set(piece.slice(0, at).trim().toLowerCase(), d(amount));
  }
  return out;
}

type LedgerEvent = { at: string; entry: FundEntry } | { at: string; session: FundSession };

/**
 * Everything on the trip in the order the fund counts it. Day by day: money in and costs as recorded, then the
 * day's sessions, then money returned (settling up pays out what the fund is worth after those sessions). A
 * contribution recorded after a refund that day starts from what the refund left.
 *
 * A shared cost counts everyone who was in by the time it was recorded that day.
 *
 * Anything from before the first contribution's date (often the starting bank is recorded a few days late), and that
 * day's own costs, belong to whoever put money in that first day, so they come right after those contributions.
 */
function ledgerEvents(entries: FundEntry[], sessions: FundSession[]): LedgerEvent[] {
  const fundedOn = entries.filter((entry) => entry.kind === "contribution").map((entry) => entry.date).sort()[0] ?? "";
  const firstRefund = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind !== "refund") continue;
    const first = firstRefund.get(entry.date);
    if (first === undefined || entry.recorded_at < first) firstRefund.set(entry.date, entry.recorded_at);
  }
  const position = (date: string, phase: number, sub: number, time: string) =>
    `${date < fundedOn ? fundedOn : date}|${phase}|${date}|${sub}|${time}`;
  const entryPosition = (entry: FundEntry) => {
    const { date, recorded_at: at } = entry;
    if (entry.kind === "pay") {
      // Right after the session it pays for, whenever the cash is handed over; a reimbursement at the end of its day.
      const session = entry.session_id ? sessions.find((candidate) => candidate.session_id === entry.session_id) : undefined;
      return position(date, date < fundedOn ? 1 : 2, 1, `${session?.date === date ? session.time_in : "23:59"}~`);
    }
    if (entry.kind === "action" && entry.category === OUT) return position(date, 4, 0, at);
    if (entry.kind === "contribution" || entry.kind === "action" || (entry.kind === "shared" && date > fundedOn)) {
      const refunded = firstRefund.get(date);
      return position(date, date > fundedOn && refunded !== undefined && refunded < at ? 4 : 0, 0, at);
    }
    if (date < fundedOn) return position(date, 1, 0, at);
    if (entry.kind === "refund") return position(date, 4, 0, at);
    return position(date, date === fundedOn ? 1 : 0, 0, at);
  };
  return [
    ...entries.map((entry) => ({ at: entryPosition(entry), entry })),
    ...sessions.map((session) => ({ at: position(session.date, session.date < fundedOn ? 1 : 2, 1, session.time_in), session })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** True when this fund member doesn't pay the trip's costs on that date. */
export type PaysNoCosts = (member: { key: string; name: string }, date: string) => boolean;

/**
 * Walks the fund in time order. Money comes in by buying units at the fund's current value per unit, so
 * someone who joins after a winning (or losing) stretch owns only their fair part from then on, and session
 * results change what every unit is worth. See ledgerEvents for the order within a day.
 * `paysNoCosts` names the owners who don't pay the trip's costs (backers on a fee): costs then come out of the
 * others' units, so theirs keep their value.
 * Returns the end state and each session's ownership snapshot (who owned what when it started).
 */
export function fundLedger(entries: FundEntry[], sessions: FundSession[] = [], paysNoCosts: PaysNoCosts = () => false) {
  const zero = d(0);
  /** `start`: what their stake was when the deal began, moved by money in and out since; the drop from it is their loss. */
  type Deal = { pct: number; cap: boolean; limit: Decimal; start: Decimal; active: boolean; pulledOn: string };
  const members = new Map<string, { name: string; pledged: Decimal; contributed: Decimal; refunded: Decimal; covered: Decimal; units: Decimal; shortfall: Decimal; stake: Decimal; fixed: Deal | null }>();
  const categories = new Map<string, Decimal>();
  const totals = { contributed: zero, income: zero, paidOut: zero, setAside: zero, refunded: zero, pledged: zero, results: zero };
  /** What the owners' units are worth together. Fixed-action stakes are on top of this. */
  let value = zero;
  let units = zero;
  const snapshots = new Map<string, FundShare[]>();
  /** Who each shared cost was charged to, and shared costs that couldn't count (nobody in yet, or bigger than the fund). */
  const charged = new Map<string, FundShare[]>();
  const uncounted = new Set<string>();
  /** What each pay entry took out of each owner's stake, by member key. */
  const paidByStake = new Map<string, Map<string, Decimal>>();
  /** Pay entries whose charges couldn't be used (a stake got too small), so everyone paid by share. */
  const lumped = new Set<string>();
  /** How much of each reimbursement has been shared so far. */
  const sharedSoFar = new Map<string, Decimal>();
  const confirmed = entries.filter((entry) => entry.status !== "pending");

  const idOf = idsByName(confirmed.map((entry) => ({ id: entry.person_id, name: entry.person })));
  const accountIds = new Set(confirmed.map((entry) => entry.person_id.trim().toLowerCase()).filter(Boolean));
  const member = (entry: Pick<FundEntry, "person" | "person_id">) => {
    // Someone recorded once from the team list and once by typing their name is one person.
    const key = entry.person_id.trim() ? personKey(entry) : (idOf(entry.person) ?? personKey(entry));
    return memberAt(key, entry);
  };
  const memberAt = (key: string, entry: Pick<FundEntry, "person" | "person_id">) => {
    const existing = members.get(key);
    if (existing) {
      if (entry.person_id && entry.person) existing.name = entry.person;
      return existing;
    }
    const created = { name: entry.person || "Unknown", pledged: zero, contributed: zero, refunded: zero, covered: zero, units: zero, shortfall: zero, stake: zero, fixed: null };
    members.set(key, created);
    return created;
  };
  const unitValue = () => (units.greaterThan(0) ? value.dividedBy(units) : d(1));
  /** How the unit owners split what's theirs. */
  const shares = (): FundShare[] =>
    units.greaterThan(0)
      ? [...members.entries()]
          .filter(([, m]) => m.units.greaterThan(0))
          .map(([key, m]) => ({ key, name: m.name, pct: m.units.dividedBy(units).times(100).toNumber() }))
      : [];

  /** Every running deal with its percent of what happens now. What a capped person can't take goes to everyone else by money. */
  const fixedDeals = () => {
    const running = [...members.entries()].flatMap(([key, m]) => (m.fixed?.active && m.stake.greaterThan(0) ? [{ key, m, pct: m.fixed.pct, cap: m.fixed.cap }] : []));
    let below = running.filter((deal) => deal.cap);
    let rest = running.reduce((left, deal) => (deal.cap ? left : left - deal.pct), 100);
    for (;;) {
      const money = below.reduce((sum, deal) => sum.plus(deal.m.stake), Decimal.max(value, zero));
      const byMoney = new Map(below.map((deal) => [deal, deal.m.stake.times(rest).dividedBy(money).toNumber()]));
      const over = below.filter((deal) => byMoney.get(deal)! > deal.pct);
      if (over.length === 0) {
        for (const deal of below) deal.pct = byMoney.get(deal)!;
        return running;
      }
      // Holding these at their cap leaves more for the others, which can push another one over: go again.
      for (const deal of over) rest -= deal.pct;
      below = below.filter((deal) => !over.includes(deal));
    }
  };
  /** Who has what of a session starting now: fixed deals off the top, the owners by units in the rest. */
  const actionShares = (): FundShare[] => {
    const owners = shares();
    if (owners.length === 0) return owners;
    const deals = fixedDeals();
    const rest = 100 - deals.reduce((sum, deal) => sum + deal.pct, 0);
    return [...deals.map(({ key, m, pct }) => ({ key, name: m.name, pct })), ...owners.map((owner) => (deals.length ? { ...owner, pct: (owner.pct * rest) / 100 } : owner))];
  };
  /** Stops a fixed deal once its losses reach the limit, or its money is gone. Only a new deal starts it again. */
  const checkLimits = (date: string) => {
    for (const m of members.values()) {
      if (!m.fixed?.active || m.fixed.start.isZero()) continue;
      const lost = m.fixed.start.minus(m.stake);
      if ((m.fixed.limit.greaterThan(0) && lost.greaterThanOrEqualTo(m.fixed.limit)) || (!m.fixed.cap && !m.stake.greaterThan(0))) Object.assign(m.fixed, { active: false, pulledOn: date });
    }
  };

  /** The owners who pay a cost dated `date`, when only some do; null when everyone pays (or nobody would). */
  const costPayers = (date: string) => {
    const owners = [...members.entries()].filter(([, m]) => m.units.greaterThan(0));
    const paying = owners.filter(([key, m]) => !paysNoCosts({ key, name: m.name }, date));
    if (paying.length === 0 || paying.length === owners.length) return null;
    return { paying, units: paying.reduce((sum, [, m]) => sum.plus(m.units), zero) };
  };
  /** Takes a cost out of the paying owners' units at today's price. False (nothing done) if theirs aren't worth it. */
  const chargePayers = (payers: NonNullable<ReturnType<typeof costPayers>>, amount: Decimal): boolean => {
    const price = unitValue();
    if (!price.greaterThan(0) || !payers.units.times(price).greaterThan(amount)) return false;
    const sold = amount.dividedBy(price);
    for (const [, m] of payers.paying) m.units = m.units.minus(sold.times(m.units).dividedBy(payers.units));
    units = units.minus(sold);
    value = value.minus(amount);
    return true;
  };

  for (const event of ledgerEvents(confirmed, sessions)) {
    if ("session" in event) {
      snapshots.set(event.session.session_id, actionShares());
      if (event.session.result !== null) {
        let rest = d(event.session.result);
        for (const { m, pct } of units.greaterThan(0) ? fixedDeals() : []) {
          const part = d(event.session.result).times(pct).dividedBy(100);
          m.stake = m.stake.plus(part);
          rest = rest.minus(part);
        }
        value = value.plus(rest);
        checkLimits(event.session.date);
        totals.results = totals.results.plus(event.session.result);
      }
      continue;
    }
    const entry = event.entry;
    const amount = d(entry.amount);
    switch (entry.kind) {
      case "action": {
        const m = member(entry);
        const pct = entry.action_pct ?? 0;
        const cap = entry.category === CAP;
        if (cap && pct === 0 && (m.stake.isZero() || (m.stake.greaterThan(0) && unitValue().greaterThan(0)))) {
          // Cap lifted: their money buys back into the owners' pool at what it's worth.
          const bought = m.stake.dividedBy(unitValue());
          value = value.plus(m.stake);
          units = units.plus(bought);
          Object.assign(m, { units: m.units.plus(bought), stake: zero, fixed: null });
          break;
        }
        if (m.units.greaterThan(0)) {
          // An ordinary owner taking a fixed deal keeps what their units are worth.
          m.stake = m.stake.plus(m.units.times(unitValue()));
          value = value.minus(m.units.times(unitValue()));
          units = units.minus(m.units);
          m.units = zero;
        }
        // Changing a running deal keeps counting its losses; starting again after being pulled counts from now.
        const start = m.fixed?.active ? m.fixed.start : m.stake;
        m.fixed = { pct, cap, limit: amount, start, active: pct > 0, pulledOn: "" };
        checkLimits(entry.date);
        break;
      }
      case "contribution": {
        const holder = member(entry);
        // Once a stopped deal's money has all gone back, new money is an ordinary share again.
        if (holder.fixed && !holder.fixed.active && holder.stake.abs().lessThan(0.01)) Object.assign(holder, { fixed: null, stake: zero });
        if (holder.fixed) {
          holder.stake = holder.stake.plus(amount);
          holder.fixed.start = holder.fixed.start.plus(amount);
          holder.contributed = holder.contributed.plus(amount);
          totals.contributed = totals.contributed.plus(amount);
          break;
        }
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
        if (m.fixed) {
          m.stake = m.stake.minus(amount);
          m.fixed.start = m.fixed.start.minus(amount);
          m.refunded = m.refunded.plus(amount);
          totals.refunded = totals.refunded.plus(amount);
          if (m.stake.lessThan(0.005) && !m.fixed.cap) m.fixed.active = false;
          break;
        }
        const price = unitValue();
        if (price.greaterThan(0) && units.greaterThan(0)) {
          const sold = Decimal.min(amount.dividedBy(price), m.units);
          m.units = m.units.minus(sold);
          units = units.minus(sold);
        }
        m.refunded = m.refunded.plus(amount);
        value = value.minus(amount);
        totals.refunded = totals.refunded.plus(amount);
        if (value.abs().lessThan(0.005)) {
          // Everything went back. Refunds are whole cents, so a hair of a unit can be left over; without clearing it,
          // whoever holds it would own 100% of the empty fund and back the trip's next session alone.
          for (const each of members.values()) each.units = zero;
          units = zero;
        }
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
      case "shared": {
        const left = value.minus(amount);
        const paidBy = parseBacking(entry.paid_by);
        if (!units.greaterThan(0) || !left.greaterThan(0) || !amount.greaterThan(0) || paidBy.length === 0 || backingProblem(paidBy)) {
          uncounted.add(entry.entry_id);
          break;
        }
        const payers = costPayers(entry.date);
        const bearers = payers
          ? payers.paying.map(([key, m]) => ({ key, name: m.name, pct: m.units.dividedBy(payers.units).times(100).toNumber() }))
          : shares();
        if (payers && !chargePayers(payers, amount)) {
          uncounted.add(entry.entry_id);
          break;
        }
        charged.set(entry.entry_id, bearers);
        // The cost lowers what every unit is worth (or was taken from the paying owners' units just now); whoever paid
        // it gets the same money back as units at that price.
        const lowered = left.dividedBy(units);
        value = left.plus(amount);
        // Sharing the same reimbursement again (another newcomer) hands on money already in the fund's sums, so only
        // the part not shared before is new spending from someone's pocket.
        const before = (entry.reimbursement_id && sharedSoFar.get(entry.reimbursement_id)) || zero;
        const fresh = Decimal.max(amount.minus(before), zero);
        if (entry.reimbursement_id) sharedSoFar.set(entry.reimbursement_id, Decimal.max(before, amount));
        for (const [name, paid] of splitAmount(amount, paidBy)) {
          const id = name.toLowerCase();
          const m = accountIds.has(id) ? memberAt(id, { person: name, person_id: "" }) : member({ person: name, person_id: "" });
          if (m.fixed) {
            m.stake = m.stake.plus(paid);
            m.fixed.start = m.fixed.start.plus(paid);
            m.covered = m.covered.plus(paid.times(fresh).dividedBy(amount));
            value = value.minus(paid);
            continue;
          }
          const credit = paid.dividedBy(lowered);
          m.units = m.units.plus(credit);
          m.covered = m.covered.plus(paid.times(fresh).dividedBy(amount));
          units = units.plus(credit);
        }
        const category = entry.category || "Other";
        categories.set(category, (categories.get(category) ?? zero).plus(fresh));
        break;
      }
      case "pay": {
        const price = unitValue();
        const charges = new Map<string, Decimal>();
        // An owner recorded by name may have an account by now.
        for (const [key, charge] of parseCharges(entry.charges)) {
          const now = key.startsWith("name:") ? (idOf(key.slice(5)) ?? key) : key;
          charges.set(now, (charges.get(now) ?? zero).plus(charge));
        }
        const fits =
          price.greaterThan(0) &&
          [...charges.values()].reduce((sum, charge) => sum.plus(charge), zero).equals(amount) &&
          [...charges].every(([key, charge]) => members.has(key) && (members.get(key)!.fixed || members.get(key)!.units.times(price).plus(0.005).greaterThanOrEqualTo(charge)));
        const fromUnits = fits ? [...charges].reduce((sum, [key, charge]) => (members.get(key)!.fixed ? sum : sum.plus(charge)), zero) : amount;
        if (fits && value.greaterThan(fromUnits)) {
          for (const [key, charge] of charges) {
            const m = members.get(key)!;
            if (m.fixed) {
              m.stake = m.stake.minus(charge);
              continue;
            }
            const left = Decimal.max(m.units.minus(charge.dividedBy(price)), zero);
            units = units.minus(m.units).plus(left);
            m.units = left;
          }
          paidByStake.set(entry.entry_id, charges);
          value = value.minus(fromUnits);
          checkLimits(entry.date);
        } else {
          lumped.add(entry.entry_id);
          paidByStake.set(entry.entry_id, new Map(shares().map((share) => [share.key, amount.times(share.pct).dividedBy(100)])));
          value = value.minus(amount);
        }
        if (entry.status === "owed") totals.setAside = totals.setAside.plus(amount);
        else totals.paidOut = totals.paidOut.plus(amount);
        const category = entry.category || "Pay";
        categories.set(category, (categories.get(category) ?? zero).plus(amount));
        break;
      }
      case "payout": {
        let rest = amount;
        // Someone on a fixed deal who isn't on a fee pays that percent of costs too.
        for (const { key, m, pct } of entry.category === "Bankroll" ? [] : fixedDeals()) {
          if (paysNoCosts({ key, name: m.name }, entry.date)) continue;
          const part = amount.times(pct).dividedBy(100);
          m.stake = m.stake.minus(part);
          rest = rest.minus(part);
        }
        const payers = entry.category === "Bankroll" ? null : costPayers(entry.date);
        if (!payers || !chargePayers(payers, rest)) value = value.minus(rest);
        checkLimits(entry.date);
        totals.paidOut = totals.paidOut.plus(amount);
        const category = entry.category || "Other";
        categories.set(category, (categories.get(category) ?? zero).plus(amount));
        break;
      }
    }
  }

  const price = unitValue();
  const next = new Map(actionShares().map((share) => [share.key, share.pct]));
  const list: FundMember[] = [...members.entries()].map(([key, m]) => {
    const owes = m.pledged.minus(m.contributed);
    const worth = m.fixed ? m.stake : m.units.times(price);
    return {
      key,
      name: m.name,
      pledged: m.pledged,
      contributed: m.contributed,
      refunded: m.refunded,
      covered: m.covered,
      units: m.units,
      share: d(next.get(key) ?? 0).dividedBy(100),
      fixed: m.fixed && { pct: m.fixed.pct, cap: m.fixed.cap, limit: m.fixed.limit, lost: m.fixed.start.minus(m.stake), active: m.fixed.active, pulledOn: m.fixed.pulledOn },
      stillOwes: owes.greaterThan(0) ? owes : zero,
      dueBack: worth,
      gain: worth.plus(m.refunded).minus(m.contributed).minus(m.covered).minus(m.shortfall),
      shortfall: m.shortfall,
    };
  });
  list.sort((a, b) => b.share.comparedTo(a.share) || b.contributed.comparedTo(a.contributed) || a.name.localeCompare(b.name));

  const summary: FundSummary = {
    totalIn: totals.contributed.plus(totals.income),
    totalOut: totals.paidOut.plus(totals.refunded),
    balance: [...members.values()].reduce((sum, m) => sum.plus(m.stake), value),
    contributed: totals.contributed,
    income: totals.income,
    paidOut: totals.paidOut,
    refunded: totals.refunded,
    setAside: totals.setAside,
    results: totals.results,
    pledged: totals.pledged,
    outstanding: list.reduce((sum, m) => sum.plus(m.stillOwes), zero),
    unitValue: price,
    members: list,
    byCategory: [...categories.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount.comparedTo(a.amount)),
    pending: entries.filter((entry) => entry.status === "pending"),
  };
  return { summary, snapshots, charged, uncounted, paidByStake, lumped, currentShares: shares() };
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
  // Two owners the sheet spells the same way are one backer; a split can't list a name twice.
  const byName = new Map<string, { name: string; pct: number }>();
  for (const share of shares) {
    const name = spell(share).replace(/[|:@]/g, " ").replace(/\s+/g, " ").trim();
    const existing = byName.get(name.toLowerCase());
    if (existing) existing.pct += share.pct;
    else byName.set(name.toLowerCase(), { name, pct: share.pct });
  }
  const rounded = [...byName.values()].map((share) => ({ name: share.name, pct: Math.round(share.pct * 100) / 100 }));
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
  // Only a rounding cent: a real difference means some owners are below zero, and nobody else's money covers that.
  if (!diff.isZero() && diff.abs().lessThan(1)) {
    const biggest = due.reduce((a, b) => (b.amount.greaterThan(a.amount) ? b : a));
    biggest.amount = biggest.amount.plus(diff);
  }
  return due.filter((m) => m.amount.greaterThan(0));
}

/**
 * The most that can be in play before a loss would take more than someone has: past it, the money lost is another
 * person's beyond their percent (a capped backer's spare cash). Null when nobody has a share. Before pay and fees.
 */
export function maxInPlay(summary: FundSummary): Decimal | null {
  const limits = summary.members.filter((m) => m.share.greaterThan(0)).map((m) => Decimal.max(m.dueBack, 0).dividedBy(m.share));
  return limits.length ? Decimal.min(...limits) : null;
}

/** Whether someone can be taken out: an ordinary owner has to stay to take the rest of the action. */
export function canRemoveOwner(summary: FundSummary, key: string): boolean {
  return summary.members.some((m) => m.key !== key && m.units.greaterThan(0));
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
  if (summary.setAside.greaterThan(0)) lines.push(`Another ${money(summary.setAside)} is set aside for pay and reimbursements.`);
  const owners = summary.members.filter((m) => m.share.greaterThan(0));
  if (owners.length) {
    lines.push("Owners:");
    for (const m of owners) lines.push(`• ${m.name}: ${m.share.times(100).toFixed(1)}%, worth ${money(m.dueBack)}`);
  }
  for (const m of summary.members) if (m.fixed?.pulledOn && m.dueBack.greaterThan(0.005)) lines.push(`${m.name} is out (hit the loss limit): ${money(m.dueBack)} to send back.`);
  const owing = summary.members.filter((m) => m.stillOwes.greaterThan(0));
  if (owing.length) {
    lines.push("Still to send:");
    for (const m of owing) lines.push(`• ${m.name}: ${money(m.stillOwes)} (of ${money(m.pledged)})`);
  }
  return lines.join("\n");
}

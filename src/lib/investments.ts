import { backingProblem, parseBacking, reimbursementSlips, splitAmount } from "@/lib/backing";
import { paysNoCosts, sessionSlips, type FeeOf } from "@/lib/backerFees";
import { d, type Decimal } from "@/lib/decimal";
import { ratesFor, sessionPay } from "@/lib/overtime";
import { payrollState, sessionEmployee, sessionHours } from "@/lib/payroll";
import { isSessionOpen, sessionPlayerName } from "@/lib/sessionHelpers";
import { fundLedger, fundSessions, tripKey, type FundEntry } from "@/lib/tripFund";
import { payItemId } from "@/lib/stackPay";
import { sessionTrip } from "@/lib/trips";
import type { TeamMember } from "@/lib/auth/types";
import type { PayrollMember, Reimbursement, Session } from "@/lib/validation/schemas";

/**
 * One person's investments: the sessions they back, the trip funds they own part of, and what it has cost them.
 * Worked out on the server, because a backer may only be sent their own figures.
 */
export interface Stake {
  session_id: string;
  date: string;
  time_in: string;
  time_out: string;
  trip: string;
  casino: string;
  player: string;
  open: boolean;
  /** Their share of the session, in percent. */
  pct: number;
  /** The whole session's result, and their share of it. Null while it's open. */
  result: number | null;
  mine: number | null;
  buyIn: number;
  hours: number | null;
  /** What the session cost them: their hourly fee, or their share of the wage. */
  cost: number;
  costPaid: boolean;
  /** Taken from the trip's fund (paid, or set aside for the player), so the cost already came off their stake. */
  fromStack: boolean;
}

export interface FundStake {
  trip: string;
  putIn: number;
  returned: number;
  worth: number;
  share: number;
  /** Set when they have a fixed percent of the action instead of a share by what they put in. */
  fixed: { pct: number; cap: boolean; limit: number; lost: number; active: boolean } | null;
  /** Worth now + returned − put in. Only costs paid from the fund itself are already in it. */
  gain: number;
}

export interface Investments {
  person: string;
  /** Their hourly fee today, or null when they pay their share of wages and expenses. */
  fee: number | null;
  stakes: Stake[];
  funds: FundStake[];
  totals: {
    putIn: number;
    returned: number;
    worth: number;
    /** Funds' gains, plus their share of sessions on trips whose fund they aren't in. */
    result: number;
    /** Fees, or their share of wages. */
    sessionCosts: number;
    expenses: number;
    /** What's left of backers' fees after wages, when it goes to them. */
    feeIncome: number;
    net: number;
    /** Costs taken out of funds: already off what the funds are worth, and counted in the costs above. */
    fromStack: number;
    /** Costs they haven't paid yet. */
    owes: number;
  };
}

export interface InvestmentData {
  sessions: Session[];
  reimbursements: Reimbursement[];
  /** Everyone on payroll. */
  employees: TeamMember[];
  members: PayrollMember[];
  fundEntries: FundEntry[];
  feeOf: FeeOf;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const cents = (value: Decimal) => value.toDecimalPlaces(2).toNumber();

/** `person.id` is "" for a backer who has no account; `aliases` are the names of ghosts that became theirs. */
export function investmentsOf(person: { id: string; name: string; aliases?: string[] }, today: string, data: InvestmentData): Investments {
  const { sessions, reimbursements, employees, members, fundEntries, feeOf } = data;
  const isMe = (name: string) => same(name, person.name) || (person.id !== "" && same(name, person.id)) || (person.aliases ?? []).some((alias) => same(name, alias));
  const zero = d(0);

  // Funds first: a session on a trip whose fund they're in already counts in the fund's value.
  const byTrip = new Map<string, { name: string; entries: FundEntry[] }>();
  for (const entry of fundEntries) {
    const group = byTrip.get(tripKey(entry.trip)) ?? { name: entry.trip, entries: [] };
    group.entries.push(entry);
    byTrip.set(tripKey(entry.trip), group);
  }
  const funds: FundStake[] = [];
  const fundTrips = new Set<string>();
  let putIn = zero;
  let returned = zero;
  let worth = zero;
  let result = zero;
  let expenses = zero;
  let fromStack = zero;
  const fromFund = new Set(fundEntries.filter((entry) => entry.kind === "pay").map(payItemId));
  for (const [key, { name, entries }] of byTrip) {
    const { summary, uncounted, paidByStake } = fundLedger(entries, fundSessions(sessions, name), paysNoCosts(feeOf));
    const me = summary.members.filter((m) => (person.id !== "" && m.key === person.id.toLowerCase()) || isMe(m.name));
    const mine = me.filter((m) => !m.contributed.isZero() || !m.units.isZero() || !m.refunded.isZero() || !m.shortfall.isZero());
    if (mine.length === 0) continue;
    fundTrips.add(key);
    const total = (pick: (m: (typeof mine)[number]) => Decimal) => mine.reduce((sum, m) => sum.plus(pick(m)), zero);
    const gain = total((m) => m.dueBack.plus(m.refunded).minus(m.contributed).minus(m.shortfall));
    putIn = putIn.plus(total((m) => m.contributed));
    returned = returned.plus(total((m) => m.refunded));
    worth = worth.plus(total((m) => m.dueBack));
    // Pay and fees taken from the fund are listed as costs below, so they're added back to the result here.
    const taken = [...paidByStake.values()].reduce((sum, charges) => mine.reduce((all, m) => all.plus(charges.get(m.key) ?? 0), sum), zero);
    fromStack = fromStack.plus(taken);
    result = result.plus(gain).plus(taken);
    funds.push({
      trip: name,
      putIn: cents(total((m) => m.contributed)),
      returned: cents(total((m) => m.refunded)),
      worth: cents(total((m) => m.dueBack)),
      share: total((m) => m.share).toNumber(),
      fixed: ((deal) => (deal ? { pct: deal.pct, cap: deal.cap, limit: cents(deal.limit), lost: cents(deal.lost), active: deal.active } : null))(mine.find((m) => m.fixed)?.fixed),
      gain: cents(gain),
    });
    // A shared cost they paid that isn't one of the app's reimbursements: the fund credits it, so it counts as spent here.
    for (const entry of entries) {
      if (entry.kind !== "shared" || entry.reimbursement_id || uncounted.has(entry.entry_id)) continue;
      for (const [name, paid] of splitAmount(entry.amount, entry.paid_by)) if (isMe(name)) expenses = expenses.plus(paid);
    }
  }

  const stakes: Stake[] = [];
  let sessionCosts = zero;
  let feeIncome = zero;
  let owes = zero;
  for (const session of sessions) {
    const open = isSessionOpen(session) || session.buy_out === null;
    const hours = sessionHours(session);
    const employee = sessionEmployee(session, employees);
    const onPayroll = !open && employee !== undefined && payrollState(session) !== "before_tracking";
    const pay = onPayroll ? sessionPay(session, ratesFor(employee.id, members)) : null;
    const slips = pay ? sessionSlips(session, pay, hours, feeOf) : [];
    for (const slip of slips) for (const part of slip.toHouse) if (isMe(part.name)) feeIncome = feeIncome.plus(part.amount);

    const shares = parseBacking(session.backing);
    // More than one when a session was split between someone's own name and a ghost that later became theirs.
    const held = backingProblem(shares) ? [] : shares.filter((candidate) => isMe(candidate.name));
    if (held.length === 0) continue;
    const full = open ? null : d(session.buy_out!).minus(session.buy_in);
    const pieces = full === null ? null : splitAmount(full, shares);
    const mine = pieces && held.reduce((sum, share) => sum.plus(pieces.get(share.name) ?? 0), zero);
    const mySlips = slips.filter((candidate) => held.some((share) => share.name === candidate.name));
    const cost = mySlips.reduce((sum, slip) => sum.plus(slip.amount), zero);
    if (mine && !fundTrips.has(tripKey(sessionTrip(session)))) result = result.plus(mine);
    sessionCosts = sessionCosts.plus(cost);
    for (const slip of mySlips) if (!slip.paidAt && !fromFund.has(session.session_id)) owes = owes.plus(slip.amount);
    stakes.push({
      session_id: session.session_id,
      date: session.date,
      time_in: session.time_in,
      time_out: session.time_out,
      trip: sessionTrip(session),
      casino: session.casino,
      player: sessionPlayerName(session),
      open,
      pct: cents(held.reduce((sum, share) => sum.plus(share.pct), zero)),
      result: full === null ? null : cents(full),
      mine: mine === null ? null : cents(mine),
      buyIn: session.buy_in,
      hours: open || hours === null ? null : hours.toNumber(),
      cost: cents(cost),
      costPaid: mySlips.every((slip) => Boolean(slip.paidAt)),
      fromStack: fromFund.has(session.session_id),
    });
  }
  for (const item of reimbursements) {
    for (const slip of reimbursementSlips(item)) {
      if (!isMe(slip.name)) continue;
      expenses = expenses.plus(slip.amount);
      if (!slip.paidAt && !fromFund.has(item.reimbursement_id)) owes = owes.plus(slip.amount);
    }
  }
  stakes.sort((a, b) => b.date.localeCompare(a.date) || b.time_in.localeCompare(a.time_in));

  const fee = feeOf(person.name, today) ?? (person.id ? feeOf(person.id, today) : null);
  return {
    person: person.name,
    fee: fee ? fee.toNumber() : null,
    stakes,
    funds,
    totals: {
      putIn: cents(putIn),
      returned: cents(returned),
      worth: cents(worth),
      result: cents(result),
      sessionCosts: cents(sessionCosts),
      expenses: cents(expenses),
      feeIncome: cents(feeIncome),
      net: cents(result.minus(sessionCosts).minus(expenses).plus(feeIncome)),
      fromStack: cents(fromStack),
      owes: cents(owes),
    },
  };
}

/** Everyone with a stake (a backer of a session or reimbursement, or in a fund), as admins pick from. */
export function investors(data: Pick<InvestmentData, "sessions" | "reimbursements" | "fundEntries">, team: { id: string; name: string }[]): { id: string; name: string }[] {
  const found = new Map<string, { id: string; name: string }>();
  const add = (name: string, id = "") => {
    const typed = name.trim();
    if (!typed) return;
    const member = team.find((person) => (id && person.id === id.toLowerCase()) || same(person.name, typed) || same(person.id, typed));
    const key = member?.id ?? typed.toLowerCase();
    // The name used in splits when it isn't the account's own ("Ray" for Ray Tang) still matches by id.
    if (!found.has(key)) found.set(key, member ? { id: member.id, name: team.find((person) => person.id === member.id)!.name } : { id: "", name: typed });
  };
  for (const row of [...data.sessions, ...data.reimbursements]) for (const share of parseBacking(row.backing)) add(share.name);
  for (const entry of data.fundEntries) if (entry.kind === "contribution" && entry.status !== "pending") add(entry.person, entry.person_id);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

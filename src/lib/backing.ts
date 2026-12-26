import { d, type Decimal } from "@/lib/decimal";

/**
 * Who backs a session or a reimbursement, and by how much. Stored in the `backing` column as
 * "Ray Tang:80|Damon:20" — readable and hand-editable in the sheet. Blank = unassigned.
 *
 * A backer is anyone: a teammate (by name) or an outside backer typed in. The player can hold a share of
 * their own session; backers then split 100% of that session's pay by share, so a player's own share pays
 * that part of their own wage (it nets out).
 */
export interface BackingShare {
  name: string;
  /** Percent, 0 < pct ≤ 100. Shares add up to 100. */
  pct: number;
}

export const UNASSIGNED = "Unassigned";

/** Parses the column. Returns [] for blank; skips malformed pieces (a hand edit) rather than throwing. */
export function parseBacking(text: string | undefined | null): BackingShare[] {
  if (!text?.trim()) return [];
  const shares: BackingShare[] = [];
  for (const piece of text.split("|")) {
    const at = piece.lastIndexOf(":");
    if (at <= 0) continue;
    const name = piece.slice(0, at).replace(/@/g, " ").trim().replace(/\s+/g, " ");
    const pct = Number(piece.slice(at + 1).replace("%", "").trim());
    if (name && Number.isFinite(pct) && pct > 0) shares.push({ name, pct });
  }
  return shares;
}

export function formatBacking(shares: BackingShare[]): string {
  // "@" too: it separates name and date in `backer_paid`, so a name with one could never be matched as paid.
  return shares.map((share) => `${share.name.trim().replace(/[|:@]/g, " ").replace(/\s+/g, " ")}:${round2(share.pct)}`).join("|");
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Why a split can't be saved, or null if it's fine. Blank (no shares) is fine: it means unassigned. */
export function backingProblem(shares: BackingShare[]): string | null {
  if (shares.length === 0) return null;
  const names = new Set<string>();
  let total = 0;
  for (const share of shares) {
    if (!share.name.trim()) return "Every share needs a name";
    if (!(share.pct > 0) || share.pct > 100) return "Each share must be more than 0% and at most 100%";
    const key = share.name.trim().toLowerCase();
    if (names.has(key)) return `${share.name} is listed twice`;
    names.add(key);
    total += share.pct;
  }
  // Compared in hundredths: 33.33 × 3 is 99.99, which float sums put a hair past the allowed 0.01.
  if (Math.abs(Math.round(total * 100) - 100_00) > 1) return `Shares add up to ${round2(total)}%, not 100%`;
  return null;
}

/** Normalizes a stored split to canonical text, or throws a readable message. Blank stays blank. */
export function normalizeBacking(text: string): string {
  const shares = parseBacking(text);
  if (text.trim() && shares.length === 0) throw new Error("Couldn't read the split (use Name:percent|Name:percent)");
  const problem = backingProblem(shares);
  if (problem) throw new Error(problem);
  return formatBacking(shares);
}

/**
 * Splits an amount by the shares, to the cent, with any rounding cent going to the largest share so the
 * pieces add back up exactly. Unassigned (no shares) puts it all under UNASSIGNED.
 */
export function splitAmount(amount: Decimal.Value, backing: string | BackingShare[]): Map<string, Decimal> {
  const shares = typeof backing === "string" ? parseBacking(backing) : backing;
  const total = d(amount);
  const out = new Map<string, Decimal>();
  if (shares.length === 0 || backingProblem(shares)) {
    out.set(UNASSIGNED, total);
    return out;
  }
  let assigned = d(0);
  for (const share of shares) {
    const piece = total.times(share.pct).dividedBy(100).toDecimalPlaces(2);
    out.set(share.name, piece);
    assigned = assigned.plus(piece);
  }
  const largest = shares.reduce((best, share) => (share.pct > best.pct ? share : best), shares[0]);
  out.set(largest.name, out.get(largest.name)!.plus(total.minus(assigned)));
  return out;
}

/** Adds one split into a running per-backer total. */
export function addSplit(into: Map<string, Decimal>, amount: Decimal.Value, backing: string): void {
  for (const [name, piece] of splitAmount(amount, backing)) into.set(name, (into.get(name) ?? d(0)).plus(piece));
}

/** "Ray 80% · Damon 20%", or "Unassigned". */
export function describeBacking(backing: string): string {
  const shares = parseBacking(backing);
  return shares.length ? shares.map((share) => `${share.name} ${round2(share.pct)}%`).join(" · ") : UNASSIGNED;
}

/** Per-backer totals, largest first, Unassigned last. */
export function sortedTotals(totals: Map<string, Decimal>): { name: string; amount: Decimal }[] {
  return [...totals.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .filter((row) => !row.amount.isZero())
    .sort((a, b) => Number(a.name === UNASSIGNED) - Number(b.name === UNASSIGNED) || b.amount.comparedTo(a.amount));
}

/**
 * Which backers have paid their slip of a session's pay: "Ray@2026-11-24T05:00:00.000Z|Shiva Oswal@…" in the
 * session's `backer_paid` column. A session is paid in full (payroll_paid_at) once every backer has.
 */
export function parseBackerPaid(text: string | undefined | null): Map<string, { name: string; at: string }> {
  const out = new Map<string, { name: string; at: string }>();
  if (!text?.trim()) return out;
  for (const piece of text.split("|")) {
    const at = piece.lastIndexOf("@");
    const name = (at > 0 ? piece.slice(0, at) : piece).trim();
    if (name) out.set(name.toLowerCase(), { name, at: at > 0 ? piece.slice(at + 1).trim() : "" });
  }
  return out;
}

export function formatBackerPaid(paid: Map<string, { name: string; at: string }>): string {
  return [...paid.values()].map((entry) => `${entry.name.replace(/[|@]/g, " ")}@${entry.at}`).join("|");
}

/**
 * Who has paid their slip of a session. One paid as a whole before slips existed (or while unassigned) has no slip
 * record; it counts as paid by everyone in its split, so undoing one slip never un-pays the others.
 */
export function sessionPaidMap(session: { backing: string; backer_paid?: string; payroll_paid_at: string }): Map<string, { name: string; at: string }> {
  const paid = parseBackerPaid(session.backer_paid);
  if (paid.size === 0 && session.payroll_paid_at) {
    for (const share of parseBacking(session.backing)) paid.set(share.name.toLowerCase(), { name: share.name, at: session.payroll_paid_at });
  }
  return paid;
}

export interface PaySlip {
  /** The backer, or UNASSIGNED when the session has no split. */
  name: string;
  amount: Decimal;
  /** When this backer paid their part; "" while unpaid. */
  paidAt: string;
}

/**
 * One slip per backer for a session's pay. A session paid before slips existed (paid, no slip record) counts
 * every slip as paid at that time; an unassigned session is one slip that's paid when the session is.
 */
export function paySlips(
  session: { backing: string; backer_paid?: string; payroll_paid_at: string },
  pay: Decimal.Value,
): PaySlip[] {
  const pieces = splitAmount(pay, session.backing);
  const paid = sessionPaidMap(session);
  return [...pieces.entries()].map(([name, amount]) => ({
    name,
    amount,
    paidAt: name === UNASSIGNED ? session.payroll_paid_at : (paid.get(name.toLowerCase())?.at ?? ""),
  }));
}

type SlippedReimbursement = { amount: number; backing: string; backer_paid?: string; status: string; paid_at: string };

/** Who has paid their share of a reimbursement. One paid as a whole before shares existed counts every share paid. */
function reimbursementPaidMap(item: SlippedReimbursement): Map<string, { name: string; at: string }> {
  const paid = parseBackerPaid(item.backer_paid);
  if (paid.size === 0 && item.status === "paid") {
    for (const share of parseBacking(item.backing)) paid.set(share.name.toLowerCase(), { name: share.name, at: item.paid_at || "paid" });
  }
  return paid;
}

/**
 * One slip per backer for a reimbursement: their share and whether they've paid it. An unassigned reimbursement
 * is one slip, paid when the reimbursement is.
 */
export function reimbursementSlips(item: SlippedReimbursement): PaySlip[] {
  const paid = reimbursementPaidMap(item);
  return [...splitAmount(item.amount, item.backing).entries()].map(([name, amount]) => ({
    name,
    amount,
    paidAt: name === UNASSIGNED ? (item.status === "paid" ? item.paid_at || "paid" : "") : (paid.get(name.toLowerCase())?.at ?? ""),
  }));
}

/** The reimbursement's `backer_paid` after one backer pays (or un-pays) their share. */
export function reimbursementPaidWith(item: SlippedReimbursement, name: string, paid: boolean, at = new Date().toISOString()): string {
  const map = reimbursementPaidMap(item);
  if (paid) map.set(name.toLowerCase(), { name, at });
  else map.delete(name.toLowerCase());
  return formatBackerPaid(map);
}

/**
 * Settles a reimbursement from its shares: only backers still in the split count, and it's paid once every one of
 * them has paid. Returns the fields to store.
 */
export function settleReimbursementShares(
  backing: string,
  backerPaid: string,
  wasPaid: boolean,
  paidAt: string,
  paidBy: string,
  by: string,
): { backer_paid: string; status: "owed" | "paid"; paid_at: string; paid_by: string } {
  const names = parseBacking(backing).map((share) => share.name.toLowerCase());
  const paid = parseBackerPaid(backerPaid);
  for (const key of [...paid.keys()]) if (!names.includes(key)) paid.delete(key);
  const all = names.length > 0 && names.every((name) => paid.has(name));
  return {
    backer_paid: formatBackerPaid(paid),
    status: all ? "paid" : "owed",
    paid_at: all ? (wasPaid && paidAt ? paidAt : new Date().toISOString()) : "",
    paid_by: all ? (wasPaid && paidBy ? paidBy : by) : "",
  };
}

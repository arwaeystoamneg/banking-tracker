import { d, type Decimal } from "@/lib/decimal";
import type { Reimbursement } from "@/lib/validation/schemas";
import { idsByName } from "@/lib/names";
import { reimbursementSlips } from "@/lib/backing";

/** What's still owed on one reimbursement: its amount less any backer shares already paid. */
export function stillOwed(item: Reimbursement): Decimal {
  if (item.status !== "owed") return d(0);
  return reimbursementSlips(item).reduce((sum, slip) => (slip.paidAt ? sum : sum.plus(slip.amount)), d(0));
}

/** What has been paid on one reimbursement so far (all of it once paid). */
export function paidSoFar(item: Reimbursement): Decimal {
  return d(item.amount).minus(stillOwed(item));
}

export interface PersonReimbursements {
  name: string;
  /** Still owed, oldest spend first: what "Pay all" settles. */
  owedItems: Reimbursement[];
  owed: Decimal;
  paid: Decimal;
  paidCount: number;
}


/** Owed and paid totals per person, most owed first. Keyed by account id when known so name edits don't split a person. */
export function reimbursementsByPerson(items: Reimbursement[]): PersonReimbursements[] {
  const groups = new Map<string, PersonReimbursements>();
  const idOf = idsByName(items.map((item) => ({ id: item.payee_id, name: item.payee })));
  for (const item of [...items].sort(compareReimbursements)) {
    const key = item.payee_id.trim().toLowerCase() || idOf(item.payee) || `name:${item.payee.trim().toLowerCase()}`;
    const group = groups.get(key) ?? { name: item.payee.trim() || "Unknown", owedItems: [], owed: d(0), paid: d(0), paidCount: 0 };
    if (item.status === "owed") {
      group.owedItems.push(item);
      group.owed = group.owed.plus(stillOwed(item));
      group.paid = group.paid.plus(paidSoFar(item));
    } else {
      group.paid = group.paid.plus(item.amount);
      group.paidCount += 1;
    }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.owed.comparedTo(a.owed) || b.paid.comparedTo(a.paid));
}

export function totalOwed(items: Reimbursement[]): Decimal {
  return items.reduce((sum, item) => sum.plus(stillOwed(item)), d(0));
}

export function totalPaid(items: Reimbursement[]): Decimal {
  return items.reduce((sum, item) => sum.plus(paidSoFar(item)), d(0));
}

/** Owed first (oldest spend first, since those have waited longest), then paid (most recently paid first). */
export function compareReimbursements(a: Reimbursement, b: Reimbursement): number {
  if (a.status !== b.status) return a.status === "owed" ? -1 : 1;
  if (a.status === "owed") return a.date === b.date ? a.requested_at.localeCompare(b.requested_at) : a.date.localeCompare(b.date);
  return b.paid_at.localeCompare(a.paid_at);
}

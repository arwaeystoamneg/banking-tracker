"use client";

import { useState } from "react";
import { useSessions } from "@/hooks/useSessions";
import { useReimbursements } from "@/hooks/useReimbursements";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { sameIdentity } from "@/lib/auth/permissions";
import { reimbursementPaidWith, UNASSIGNED } from "@/lib/backing";
import { d, formatMoney, type Decimal } from "@/lib/decimal";
import { formatDateForDisplay } from "@/lib/dates";
import { formatHours, sessionHours } from "@/lib/payroll";
import { slipPatch } from "@/components/payroll/slips";
import type { Reimbursement, Session } from "@/lib/validation/schemas";

export interface BackerSlip {
  session: Session;
  employee: string;
  amount: Decimal;
  /** The part that is the player's pay, and what's left of an hourly fee for each person it goes to. */
  toPlayer: Decimal;
  toHouse: { name: string; amount: Decimal }[];
  fee: Decimal | null;
}

/** Who a backer on an hourly fee sends it to: each player their pay, and the rest to Ray and Shiva. Empty without a fee. */
export function feePayees(slips: BackerSlip[]): { name: string; amount: Decimal }[] {
  if (!slips.some((slip) => slip.fee)) return [];
  const totals = new Map<string, Decimal>();
  const add = (name: string, amount: Decimal) => totals.set(name, (totals.get(name) ?? d(0)).plus(amount));
  for (const slip of slips) add(slip.employee, slip.toPlayer);
  for (const slip of slips) for (const part of slip.toHouse) add(part.name, part.amount);
  return [...totals].map(([name, amount]) => ({ name, amount })).filter((row) => !row.amount.isZero());
}

export interface BackerRow {
  name: string;
  /** Unpaid slips: this backer's share of sessions they haven't paid yet. */
  wages: Decimal;
  /** Their share of reimbursements still owed. */
  owedBack: Decimal;
  /** Slips they've paid for sessions in the date window. */
  paid: Decimal;
  slips: BackerSlip[];
  /** Their unpaid share of each reimbursement still owed. */
  reimbSlips: { item: Reimbursement; amount: Decimal }[];
}

/** Plain text to send a backer: what they owe each person, session by session. */
export function slipText(row: BackerRow): string {
  const byEmployee = new Map<string, BackerSlip[]>();
  for (const slip of row.slips) byEmployee.set(slip.employee, [...(byEmployee.get(slip.employee) ?? []), slip]);
  const payees = feePayees(row.slips);
  const lines = [`Pay slip · ${row.name}`, `Owes ${formatMoney(row.wages)} in ${payees.length ? "fees" : "wages"} for ${row.slips.length} session${row.slips.length === 1 ? "" : "s"}`];
  if (payees.length) lines.push(`Send: ${payees.map((payee) => `${payee.name} ${formatMoney(payee.amount)}`).join(", ")}`);
  for (const [employee, slips] of byEmployee) {
    const subtotal = slips.reduce((sum, slip) => sum.plus(slip.amount), d(0));
    lines.push("", `${employee}: ${formatMoney(subtotal)}`);
    for (const slip of [...slips].sort((a, b) => a.session.date.localeCompare(b.session.date))) {
      lines.push(`  ${formatDateForDisplay(slip.session.date)} · ${formatHours(sessionHours(slip.session))} · ${formatMoney(slip.amount)}`);
    }
  }
  if (row.reimbSlips.length) {
    lines.push("", `Reimbursements: ${formatMoney(row.owedBack)}`);
    for (const share of [...row.reimbSlips].sort((a, b) => a.item.date.localeCompare(b.item.date))) {
      lines.push(`  ${formatDateForDisplay(share.item.date)} · ${share.item.payee} · ${share.item.reason || "Reimbursement"} · ${formatMoney(share.amount)}`);
    }
  }
  return lines.join("\n");
}

/**
 * One backer on the Pay tab: what they owe, and their unpaid slips (their share of each session's pay). The
 * backer themself, Ray or an admin can mark slips paid one by one or all at once; Copy slip makes the text to send.
 */
export function BackerSlips({ row, canMark, paidLabel }: { row: BackerRow; canMark: boolean; paidLabel: string }) {
  const user = useCurrentUser();
  const { update } = useSessions();
  const { update: updateReimbursement } = useReimbursements();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const payees = feePayees(row.slips);
  const owes = row.wages.plus(row.owedBack);
  const unassigned = row.name === UNASSIGNED;
  const mayPay = !unassigned && (canMark || sameIdentity(row.name, user));

  async function pay(slips: BackerSlip[], shares: BackerRow["reimbSlips"] = []) {
    setBusy(true);
    setMessage("");
    let failed = 0;
    for (const slip of slips) {
      try {
        await update(slip.session.session_id, slipPatch(slip.session, row.name, true), slip.session._row_version);
      } catch {
        failed += 1;
      }
    }
    for (const share of shares) {
      try {
        await updateReimbursement(share.item.reimbursement_id, { backer_paid: reimbursementPaidWith(share.item, row.name, true) }, share.item._row_version);
      } catch {
        failed += 1;
      }
    }
    setBusy(false);
    const count = slips.length + shares.length;
    setMessage(failed ? `${failed} couldn't be saved; try again.` : `Marked ${count} paid.`);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(slipText(row));
      setMessage("Slip copied.");
    } catch {
      setMessage("Couldn't copy.");
    }
  }

  return (
    <div className="py-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="block w-full text-left">
        <div className="flex items-baseline justify-between gap-3">
          <p className={`truncate text-sm font-medium ${unassigned ? "text-amber-400" : "text-foreground"}`}>
            {row.name} <span className="text-xs font-normal text-muted">{row.slips.length + row.reimbSlips.length ? `· ${row.slips.length + row.reimbSlips.length} slip${row.slips.length + row.reimbSlips.length === 1 ? "" : "s"} ${open ? "▴" : "▾"}` : ""}</span>
          </p>
          <p className={`num text-sm font-semibold ${owes.isZero() ? "text-muted" : "text-amber-400"}`}>
            {owes.isZero() ? "owes nothing" : `owes ${formatMoney(owes)}`}
          </p>
        </div>
        <p className="num text-xs text-muted">
          {formatMoney(row.wages)} unpaid {payees.length ? "fees" : "wages"} · {formatMoney(row.owedBack)} reimbursements · {formatMoney(row.paid)} {paidLabel}
        </p>
      </button>
      {open && row.slips.length + row.reimbSlips.length > 0 ? (
        <div className="mt-2 space-y-1 rounded-xl border border-border bg-surface-inset p-2">
          {row.slips.map((slip) => (
            <div key={slip.session.session_id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-strong">
                {slip.employee} · {formatDateForDisplay(slip.session.date)} · {formatHours(sessionHours(slip.session))}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="num font-semibold text-amber-400">{formatMoney(slip.amount)}</span>
                {mayPay ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pay([slip])}
                    className="min-h-8 rounded-lg border border-border px-2 text-foreground active:bg-surface-raised disabled:opacity-50"
                  >
                    Paid ✓
                  </button>
                ) : null}
              </span>
            </div>
          ))}
          {row.reimbSlips.map((share) => (
            <div key={share.item.reimbursement_id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-strong">
                Reimb · {share.item.payee} · {formatDateForDisplay(share.item.date)} · {share.item.reason || "—"}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="num font-semibold text-amber-400">{formatMoney(share.amount)}</span>
                {mayPay ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pay([], [share])}
                    className="min-h-8 rounded-lg border border-border px-2 text-foreground active:bg-surface-raised disabled:opacity-50"
                  >
                    Paid ✓
                  </button>
                ) : null}
              </span>
            </div>
          ))}
          {payees.length ? (
            <p className="num text-xs text-muted">
              Send {payees.map((payee) => `${payee.name} ${formatMoney(payee.amount)}`).join(" · ")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            {!unassigned ? (
              <button type="button" onClick={() => void copy()} className="min-h-9 rounded-lg border border-border px-3 text-xs font-medium text-foreground active:bg-surface-raised">
                Copy slip
              </button>
            ) : null}
            {mayPay && row.slips.length + row.reimbSlips.length > 1 ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void pay(row.slips, row.reimbSlips)}
                className="min-h-9 rounded-lg border border-border px-3 text-xs font-medium text-foreground active:bg-surface-raised disabled:opacity-50"
              >
                {busy ? "Saving…" : `Mark all ${row.slips.length + row.reimbSlips.length} paid`}
              </button>
            ) : null}
          </div>
          {unassigned ? <p className="text-xs text-amber-400">Set who backs these sessions and reimbursements to split them into slips.</p> : null}
        </div>
      ) : null}
      {message ? <p className="mt-1 text-xs text-emerald-400">{message}</p> : null}
    </div>
  );
}

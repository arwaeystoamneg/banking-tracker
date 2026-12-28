"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { useBackerFees } from "@/hooks/useBackerFees";
import { usePayrollMembers } from "@/hooks/usePayrollMembers";
import { useSessions } from "@/hooks/useSessions";
import { useTripFund } from "@/hooks/useTripRecords";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import { d, formatMoney } from "@/lib/decimal";
import { canMarkPayrollPaid, formatHours, payrollPeople, sessionHours } from "@/lib/payroll";
import { MAX_STACK_PAY, planStackPay } from "@/lib/stackPay";

/** Ray or an admin: pay what the trip owes its player out of the trip's fund. Shows what comes off each stake first. */
export function PayFromStack({ trip, showTrip = false }: { trip: string; showTrip?: boolean }) {
  const user = useCurrentUser();
  const team = useTeam();
  const { sessions } = useSessions();
  const { payrollMembers } = usePayrollMembers();
  const { feeOf, costFree, people, ready } = useBackerFees();
  const { entries, payFromStack } = useTripFund(trip);
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const allowed = canMarkPayrollPaid(user);

  const data = useMemo(
    () => ({ trip, sessions, entries, employees: payrollPeople(team, payrollMembers), members: payrollMembers, people, feeOf, costFree, date: todayDateString() }),
    [trip, sessions, entries, team, payrollMembers, people, feeOf, costFree],
  );
  const owed = useMemo(() => (allowed && entries.length ? planStackPay(data) : null), [allowed, entries.length, data]);
  // The oldest first, up to what one payment can hold; the rest can follow in another.
  const offered = owed?.bills.slice(0, MAX_STACK_PAY) ?? [];
  const chosen = offered.map((bill) => bill.session.session_id).filter((id) => !skipped.includes(id));
  const plan = open && owed ? planStackPay(data, chosen) : null;

  if (!owed || !owed.before.balance.greaterThan(0) || owed.bills.length + owed.blocked.length === 0) {
    return message ? <p className="text-xs text-emerald-400">{message}</p> : null;
  }
  const total = owed.bills.reduce((sum, bill) => sum.plus(bill.pay), d(0));
  const names = [...new Set(owed.bills.map((bill) => bill.employee.name))].join(" and ");

  async function pay() {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const result = await payFromStack(chosen, plan.total.toNumber());
      setMessage(
        `Paid ${result.paid} session${result.paid === 1 ? "" : "s"} from the stack.` +
          (result.skipped ? ` ${result.skipped} changed at the same moment and weren't paid.` : "") +
          (result.backing.failed ? " Tap “Update backers now” on the trip to refresh its shares." : ""),
      );
      setOpen(false);
      setSkipped([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't pay from the stack.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl bg-surface-inset p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-muted">
          {owed.bills.length ? (
            <>
              {names} {names.includes(" and ") ? "are" : "is"} owed <span className="num font-semibold text-amber-400">{formatMoney(total)}</span> for {owed.bills.length} session
              {owed.bills.length === 1 ? "" : "s"}
              {showTrip ? ` on ${trip}` : ""}.
            </>
          ) : (
            <>No unpaid session{showTrip ? ` on ${trip}` : ""} can be paid from the stack yet.</>
          )}
        </p>
        {owed.bills.length && !open ? (
          <Button variant="secondary" className="h-10 shrink-0 px-3 text-xs" onClick={() => { setOpen(true); setMessage(""); setError(""); }}>
            Pay from stack
          </Button>
        ) : null}
      </div>
      {owed.blocked.map(({ session, reason }) => (
        <p key={session.session_id} className="text-xs text-amber-400">
          {formatDateForDisplay(session.date)}: {reason}, so it can&apos;t be paid from the stack.
        </p>
      ))}
      {plan ? (
        <>
          <div className="divide-y divide-border">
            {offered.map((bill) => {
              const id = bill.session.session_id;
              return (
                <label key={id} className="flex min-h-11 items-center gap-3 text-sm text-foreground">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-emerald-600"
                    checked={!skipped.includes(id)}
                    disabled={busy}
                    onChange={(e) => setSkipped(e.target.checked ? skipped.filter((other) => other !== id) : [...skipped, id])}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {bill.employee.name} · {formatDateForDisplay(bill.session.date)} · {formatHours(sessionHours(bill.session))}
                  </span>
                  <span className="num font-semibold">{formatMoney(bill.pay)}</span>
                </label>
              );
            })}
          </div>
          {owed.bills.length > offered.length ? <p className="text-xs text-muted">The oldest {offered.length} first; pay the other {owed.bills.length - offered.length} after.</p> : null}
          {chosen.length ? (
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What changes</p>
              {plan.before.members
                .filter((m) => m.units.greaterThan(0))
                .map((m) => {
                  const after = plan.after.members.find((other) => other.key === m.key);
                  const change = (after?.dueBack ?? d(0)).minus(m.dueBack).toDecimalPlaces(2);
                  return (
                    <div key={m.key} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate text-foreground">{m.name}</span>
                      <span className="num shrink-0 text-right">
                        <span className={change.isNegative() ? "text-red-400" : "text-foreground"}>{formatMoney(change)}</span>
                        <span className="text-xs text-muted">
                          {" "}
                          · {m.share.times(100).toFixed(2)}% → {(after?.share ?? d(0)).times(100).toFixed(2)}%
                        </span>
                      </span>
                    </div>
                  );
                })}
              <p className="num text-xs text-muted">
                Stack {formatMoney(plan.before.balance)} → {formatMoney(plan.after.balance)}. Backers on a fee pay their fee; what&apos;s left of it goes to Ray&apos;s and Shiva&apos;s stakes.
              </p>
              <p className="text-xs text-muted">This records the payment. Hand over the cash yourself.</p>
            </div>
          ) : null}
          {plan.problem ? <p className="text-xs text-red-400">{plan.problem}.</p> : null}
          {!ready ? <p className="text-xs text-muted">Loading backer fees…</p> : null}
          <div className="flex gap-2">
            <Button className="h-11 flex-1 text-sm" disabled={busy || !ready || !chosen.length || Boolean(plan.problem)} onClick={() => void pay()}>
              {busy ? "Saving…" : `Pay ${formatMoney(plan.total)} from stack`}
            </Button>
            <Button variant="ghost" className="h-11 px-3 text-xs" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </>
      ) : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      {message ? <p className="text-xs text-emerald-400">{message}</p> : null}
    </div>
  );
}

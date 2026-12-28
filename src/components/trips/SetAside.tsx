import { formatMoney } from "@/lib/decimal";
import { setAsideByPerson } from "@/lib/stackPay";
import type { FundEntry } from "@/lib/tripFund";

/** Money already off the owners' stakes and held in the stack for whoever it's owed to. */
export function SetAside({ entries, className = "" }: { entries: FundEntry[]; className?: string }) {
  const rows = setAsideByPerson(entries);
  if (rows.length === 0) return null;
  return (
    <div className={`space-y-1 rounded-xl bg-surface-inset p-3 ${className}`}>
      {rows.map((row) => (
        <div key={row.name} className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">Set aside for {row.name}</p>
            <p className="num text-xs text-muted">
              {[row.pay.isZero() ? "" : `${formatMoney(row.pay)} pay`, row.reimbursements.isZero() ? "" : `${formatMoney(row.reimbursements)} reimbursements`].filter(Boolean).join(" · ")}
            </p>
          </div>
          <p className="num shrink-0 text-sm font-semibold text-amber-400">{formatMoney(row.total)}</p>
        </div>
      ))}
      <p className="text-xs text-muted">Already off everyone&apos;s stakes, and still in the stack. Mark it paid on the Pay tab when you hand it over; nobody&apos;s share changes.</p>
    </div>
  );
}

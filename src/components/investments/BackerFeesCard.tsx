"use client";

import { useState } from "react";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useBackerFees } from "@/hooks/useBackerFees";
import { currentFees, DEFAULT_BACKER_FEE } from "@/lib/backerFees";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import { parseMoneyInput } from "@/lib/decimal";
import { canMarkPayrollPaid } from "@/lib/payroll";

/** Ray or an admin: each backer's hourly fee, changed one person at a time from a chosen date. */
export function BackerFeesCard() {
  const user = useCurrentUser();
  const team = useTeam();
  const { rows, people: known, setFee, missing } = useBackerFees();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [fee, setFeeText] = useState("");
  const [from, setFrom] = useState(todayDateString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!canMarkPayrollPaid(user)) return null;

  const listed = currentFees(rows, todayDateString(), known);
  const has = (id: string, name: string) => listed.some((row) => (id && row.person_id === id) || row.person.toLowerCase() === name.toLowerCase());
  const people = [
    ...listed.map((row) => ({ id: row.person_id, name: row.person, fee: row.fee, from: row.from })),
    ...team.filter((person) => person.role === "backer" && !has(person.id, person.name)).map((person) => ({ id: person.id, name: person.name, fee: null, from: "" })),
  ];

  async function save(value: number | null) {
    if (!editing) return;
    if (value !== null && !(value >= 0)) return setError("Enter an hourly amount, like 85.");
    setBusy(true);
    setError("");
    try {
      await setFee({ person_id: editing.id, person: editing.name, from_date: from, fee_per_hour: value });
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save that fee.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-2xl border border-border bg-surface p-4">
      <h2 className="text-base font-semibold text-foreground">Backer fees</h2>
      <p className="text-xs text-muted">
        Per hour of play, by their share of the session. It covers player pay and expenses; what&apos;s left after pay goes to Ray and Shiva, half each.
      </p>
      {missing ? <p className="text-xs text-red-400">Couldn&apos;t load the fees. They need a connection.</p> : null}
      {people.length === 0 && !missing ? (
        <p className="text-sm text-muted">No backers yet. Set someone&apos;s role to Backer under Ranks and they start at ${DEFAULT_BACKER_FEE}/h.</p>
      ) : null}
      <div className="divide-y divide-border">
        {people.map((person) => (
          <div key={person.id || person.name} className="py-2">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-medium text-foreground">{person.name}</p>
              <p className="flex shrink-0 items-center gap-3">
                <span className="text-right">
                  <span className="num block text-sm font-semibold text-foreground">{person.fee === null ? "No fee" : `$${person.fee}/h`}</span>
                  {person.from ? <span className="num block text-xs text-muted">from {formatDateForDisplay(person.from)}</span> : null}
                </span>
                <button
                  type="button"
                  className="min-h-9 text-sm font-medium text-emerald-400"
                  onClick={() => {
                    setEditing({ id: person.id, name: person.name });
                    setFeeText(String(person.fee ?? DEFAULT_BACKER_FEE));
                    setFrom(todayDateString());
                    setError("");
                  }}
                >
                  Change
                </button>
              </p>
            </div>
            {editing && editing.id === person.id && editing.name === person.name ? (
              <div className="mt-2 space-y-2 rounded-xl border border-border bg-surface-raised p-3">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-xs text-muted">
                    $ per hour
                    <Input inputMode="decimal" value={fee} onChange={(e) => setFeeText(e.target.value)} className="h-11" />
                  </label>
                  <label className="space-y-1 text-xs text-muted">
                    For sessions from
                    <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-11" />
                  </label>
                </div>
                <p className="text-xs text-muted">Sessions before that date keep the old fee.</p>
                <div className="flex gap-2">
                  <Button className="h-10 flex-1 text-xs" disabled={busy || !from} onClick={() => void save(parseMoneyInput(fee))}>
                    {busy ? "Saving…" : "Save fee"}
                  </Button>
                  <Button variant="secondary" className="h-10 text-xs" disabled={busy || !from} onClick={() => void save(null)}>
                    No fee
                  </Button>
                  <Button variant="ghost" className="h-10 text-xs text-muted" disabled={busy} onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </div>
                {error ? <p className="text-xs text-red-400">{error}</p> : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

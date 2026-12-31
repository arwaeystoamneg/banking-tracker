"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { todayDateString } from "@/lib/dates";
import { formatMoney, parseMoneyInput } from "@/lib/decimal";
import { OUT, type FundEntryCreate, type FundMember } from "@/lib/tripFund";

/** Ray or an admin: take someone out of the fund. What isn't sent back yet stays on their line as owed to them. */
export function RemoveOwner({ trip, member, onAdd }: { trip: string; member: FundMember; onAdd: (entries: FundEntryCreate[]) => Promise<unknown> }) {
  const worth = Math.max(0, member.dueBack.toDecimalPlaces(2, 1).toNumber());
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const amount = sent.trim() === "" ? 0 : parseMoneyInput(sent);
  const amountOk = amount >= 0 && amount <= worth;

  async function remove() {
    if (!amountOk) return setError(`Enter what you've sent back, from 0 to ${formatMoney(worth)}.`);
    setSaving(true);
    setError("");
    const who = { trip, date: todayDateString(), person: member.name, person_id: member.key.startsWith("name:") ? "" : member.key, note: "Removed" };
    try {
      await onAdd([...(amount > 0 ? [{ ...who, kind: "refund" as const, category: "", amount }] : []), { ...who, kind: "action", category: OUT, amount: 0, action_pct: 0 }]);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  if (!open)
    return (
      <button type="button" className="-ml-1 min-h-9 px-1 text-xs text-muted underline" aria-label={`Remove ${member.name}`} onClick={() => { setSent(""); setError(""); setOpen(true); }}>
        Remove
      </button>
    );
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-surface-inset p-3">
      <p className="text-xs text-muted">
        {member.name} is out after today&apos;s sessions. Past sessions keep their share.{" "}
        {worth > 0 ? `Their stake is worth ${formatMoney(worth)}. Enter what you've already sent back; anything left shows as owed to them.` : member.dueBack.isNegative() ? `They owe ${formatMoney(member.dueBack.abs())}, which stays on their line.` : "There's nothing to send back."}
      </p>
      {worth > 0 ? <Input inputMode="decimal" value={sent} onChange={(e) => setSent(e.target.value)} placeholder="0" aria-label="Already sent back" /> : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      <div className="flex gap-2">
        <Button variant="danger" className="h-10 px-3 text-xs" disabled={saving} onClick={() => void remove()}>
          {saving ? "Saving…" : `Remove ${member.name}`}
        </Button>
        <Button variant="ghost" className="h-10 px-3 text-xs" disabled={saving} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

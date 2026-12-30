"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PersonPicker, type PickedPerson } from "@/components/ui/PersonPicker";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { useBackerFees } from "@/hooks/useBackerFees";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import { formatMoney, parseMoneyInput, type Decimal } from "@/lib/decimal";
import { CAP, type FixedAction, type FundEntryCreate } from "@/lib/tripFund";
import { Chip } from "@/components/ui/Chip";

/** Under someone's name in "Who owns it": how close a fixed deal is to its limit, or that it's over. */
export function FixedActionStatus({ fixed, left }: { fixed: FixedAction; left: Decimal }) {
  if (!fixed.active) {
    if (left.abs().lessThan(0.005)) return <p className="text-xs text-muted">Fixed deal ended, all settled.</p>;
    return (
      <p className="text-xs text-amber-400">
        {fixed.pulledOn ? `Out since ${formatDateForDisplay(fixed.pulledOn)}: lost ${formatMoney(fixed.lost)}${fixed.limit.greaterThan(0) ? ` of a ${formatMoney(fixed.limit)} limit` : ""}. ` : "Fixed deal ended. "}
        {left.isNegative() ? `They owe ${formatMoney(left.abs())}.` : `Send back ${formatMoney(left)}, then record it as Returned.`}
      </p>
    );
  }
  return (
    <p className="num text-xs text-muted">
      {fixed.cap ? `Capped at ${fixed.pct}%` : `Fixed ${fixed.pct}%`} · {fixed.limit.greaterThan(0) ? `out after losing ${formatMoney(fixed.limit)} (${formatMoney(fixed.lost.isNegative() ? 0 : fixed.lost)} so far)` : "no loss limit"}
    </p>
  );
}

/** Ray or an admin: cap someone's share, or give them a fixed percent of every session, with a loss limit. Again for the same person changes it. */
export function FixedActionForm({
  trip,
  people,
  onAdd,
  onClose,
}: {
  trip: string;
  people: { id: string; name: string }[];
  onAdd: (entries: FundEntryCreate[]) => Promise<void>;
  onClose: () => void;
}) {
  const user = useCurrentUser();
  const { feeOf } = useBackerFees();
  const [person, setPerson] = useState<PickedPerson>({ id: "", name: "", other: false });
  const [cap, setCap] = useState(true);
  const [money, setMoney] = useState("");
  const [pct, setPct] = useState("");
  const [limit, setLimit] = useState("");
  const [date, setDate] = useState(todayDateString());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const percent = Number(pct.replace("%", "").trim());
  const percentOk = pct.trim() !== "" && percent >= 0 && percent < 100;
  const loss = limit.trim() === "" ? 0 : parseMoneyInput(limit);
  const amount = money.trim() === "" ? 0 : parseMoneyInput(money);
  const fee = person.name ? feeOf(person.name, date) : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!person.name.trim()) return setError("Pick who this is.");
    if (!percentOk) return setError("Enter their percent of the action, like 10. Use 0 to end it.");
    if (!(amount >= 0)) return setError("Enter what they're putting in, like 10k, or leave it blank.");
    if (!(loss >= 0)) return setError("Enter the loss that takes them out, like 2k, or leave it blank for no limit.");
    setSaving(true);
    setSaved(false);
    setError("");
    const who = { trip, date, person: person.name.trim(), person_id: person.id };
    try {
      await onAdd([{ ...who, kind: "action", category: cap ? CAP : "", amount: loss, action_pct: percent }, ...(amount > 0 ? [{ ...who, kind: "contribution" as const, amount }] : [])]);
      setSaved(true);
      setMoney("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  const field = (label: string, value: string, set: (text: string) => void, placeholder: string) => (
    <label className="block space-y-1 text-xs text-muted">
      {label}
      <Input inputMode="decimal" value={value} onChange={(e) => { set(e.target.value); setSaved(false); }} placeholder={placeholder} disabled={saving} />
    </label>
  );
  return (
    <form onSubmit={save} className="space-y-3">
      <PersonPicker label="Who" people={people} meId={user.userId ?? ""} value={person} onChange={(next) => { setPerson(next); setSaved(false); }} disabled={saving} />
      <div className="flex gap-2">
        <Chip active={cap} onClick={() => { setCap(true); setSaved(false); }}>At most (cap)</Chip>
        <Chip active={!cap} onClick={() => { setCap(false); setSaved(false); }}>Always exactly</Chip>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {field("Money they're adding", money, setMoney, "10k")}
        {field(cap ? "Most they can have (%)" : "Percent of the action", pct, setPct, "10")}
        {field("Out after losing (optional)", limit, setLimit, "2k")}
        <label className="block space-y-1 text-xs text-muted">
          Starting
          <Input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSaved(false); }} disabled={saving} />
        </label>
      </div>
      {person.name && percentOk && percent > 0 ? (
        <p className="text-xs text-muted">
          {cap
            ? `From that day's first session, ${person.name} has their usual share by money, but never more than ${percent}% of a win or loss. The other owners take the rest.`
            : `${person.name} gets ${percent}% of every win and loss from that day's first session; the other owners split the rest.`}{" "}
          {cap ? "Fees and costs follow that share." : fee ? `They pay ${percent}% of their $${fee.toString()}/h fee, and no expenses.` : `They aren't on an hourly fee, so they pay ${percent}% of player pay and expenses.`}{" "}
          {loss > 0 ? `Once they've lost ${formatMoney(loss)}, costs included, they have no part in the next session. One big session can take them past it.` : ""}
        </p>
      ) : null}
      <p className="text-xs text-muted">To change it, enter it again with no money. {cap ? "0% lifts the cap." : "0% ends it."}</p>
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      {saved ? <p className="text-xs text-emerald-400">Saved.</p> : null}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" className="h-11 px-4" onClick={onClose} disabled={saving}>
          Done
        </Button>
      </div>
    </form>
  );
}

"use client";

import { useMemo, useState } from "react";
import { BackingEditor } from "@/components/backing/BackingEditor";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { useBackerFees } from "@/hooks/useBackerFees";
import { useGhosts } from "@/hooks/useGhosts";
import { useReimbursements } from "@/hooks/useReimbursements";
import { useSessions } from "@/hooks/useSessions";
import { parseBacking } from "@/lib/backing";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import { d, formatMoney, parseMoneyInput } from "@/lib/decimal";
import { reimbursementTrip } from "@/lib/reimbursementTrip";
import {
  FUND_CATEGORIES,
  fundKeyOf,
  fundLedger,
  fundSessions,
  payerSplit,
  sharesAsBacking,
  tripKey,
  type FundEntry,
  type FundEntryCreate,
} from "@/lib/tripFund";

/**
 * The trip's paid reimbursements and who has borne each so far: the backers who paid it, or everyone it was last
 * charged to. `missing` is the fund's current owners who haven't had a share of it yet.
 */
export function usePaidCosts(trip: string, entries: FundEntry[]) {
  const { people: team } = useGhosts();
  const { sessions } = useSessions();
  const { reimbursements } = useReimbursements();
  const { costFree } = useBackerFees();
  return useMemo(() => {
    const { summary, charged } = fundLedger(entries, fundSessions(sessions, trip), costFree);
    const today = todayDateString();
    const owners = summary.members.filter((m) => m.share.greaterThan(0) && !m.fixed && !costFree(m, today));
    return reimbursements
      // One paid from the stack already came off everyone's stakes.
      .filter((item) => item.status === "paid" && item.backing && !entries.some((entry) => entry.kind === "pay" && entry.reimbursement_id === item.reimbursement_id) && tripKey(reimbursementTrip(item, sessions)) === tripKey(trip))
      .map((item) => {
        const last = entries
          .filter((entry) => entry.reimbursement_id === item.reimbursement_id && charged.has(entry.entry_id))
          .sort((a, b) => (a.date + a.recorded_at < b.date + b.recorded_at ? 1 : -1))[0];
        const chargedTo = last ? charged.get(last.entry_id)! : null;
        const bearers = new Set(chargedTo?.map((share) => share.key) ?? parseBacking(item.backing).map((share) => fundKeyOf(share.name, entries, team)));
        return {
          item,
          split: Boolean(last),
          paidBy: chargedTo ? sharesAsBacking(chargedTo) : payerSplit(item.backing, entries, team),
          missing: owners.filter((m) => !bearers.has(m.key)).map((m) => m.name),
        };
      })
      .sort((a, b) => b.item.amount - a.item.amount);
  }, [entries, sessions, reimbursements, trip, team, costFree]);
}

/** Ray or admin: share a cost some people already paid (housing, usually) with everyone who's in the fund now. */
export function SharedCostForm({
  trip,
  entries,
  onAdd,
  onClose,
}: {
  trip: string;
  entries: FundEntry[];
  onAdd: (entries: FundEntryCreate[]) => Promise<void>;
  onClose: () => void;
}) {
  const { people: team } = useGhosts();
  const { sessions } = useSessions();
  const { costFree } = useBackerFees();
  const costs = usePaidCosts(trip, entries);
  const [costId, setCostId] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [category, setCategory] = useState("Hotel");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayDateString());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const parsed = parseMoneyInput(amount);
  const cost = costs.find((candidate) => candidate.item.reimbursement_id === costId);

  function pick(id: string) {
    setCostId(id);
    setSaved(false);
    setError("");
    const picked = costs.find((candidate) => candidate.item.reimbursement_id === id);
    setAmount(picked ? String(picked.item.amount) : "");
    setPaidBy(picked?.paidBy ?? "");
    setNote(picked?.item.reason.slice(0, 300) ?? "");
  }

  const preview = useMemo(() => {
    if (!(parsed > 0) || !paidBy) return null;
    const played = fundSessions(sessions, trip);
    const draft: FundEntry = {
      entry_id: "__draft__",
      trip,
      date,
      kind: "shared",
      person: "",
      person_id: "",
      amount: parsed,
      category,
      note: "",
      recorded_by: "",
      recorded_at: new Date().toISOString(),
      status: "",
      paid_by: payerSplit(paidBy, entries, team),
      reimbursement_id: costId,
      _row_version: 1,
    };
    const before = fundLedger(entries, played, costFree).summary;
    const after = fundLedger([...entries, draft], played, costFree);
    if (after.uncounted.has(draft.entry_id)) return { counts: false as const };
    const changes = after.summary.members
      .map((m) => ({ key: m.key, name: m.name, share: m.share, change: m.dueBack.minus(before.members.find((b) => b.key === m.key)?.dueBack ?? d(0)).toDecimalPlaces(2) }))
      .filter((row) => !row.change.isZero())
      .sort((a, b) => a.change.comparedTo(b.change));
    return { counts: true as const, changes };
  }, [parsed, paidBy, sessions, trip, date, category, entries, team, costId, costFree]);

  async function save() {
    if (!(parsed > 0)) return setError("Enter an amount, like 500 or 1.5k.");
    if (!paidBy) return setError("Say who already paid it.");
    setSaving(true);
    setError("");
    try {
      await onAdd([{ trip, date, kind: "shared", amount: parsed, category, note: note.trim(), paid_by: paidBy, reimbursement_id: costId }]);
      pick("");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      {costs.length > 0 ? (
        <label className="block space-y-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted">Which cost</span>
          <select
            value={costId}
            onChange={(e) => pick(e.target.value)}
            disabled={saving}
            className="h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-foreground"
          >
            <option value="">Something else</option>
            {costs.map(({ item, split }) => (
              <option key={item.reimbursement_id} value={item.reimbursement_id}>
                {formatMoney(item.amount)} · {item.reason || "No reason"} · {formatDateForDisplay(item.date)}
                {split ? " (shared before)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <Input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setSaved(false); }} placeholder="Amount" aria-label="Amount" disabled={saving} />
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" disabled={saving} />
      </div>
      <p className="text-xs text-muted">
        Everyone in the fund on this date shares it, except backers on an hourly fee. If someone joined partway through, enter only the part that covers their time.
      </p>

      <BackingEditor
        key={costId}
        value={paidBy}
        onSave={async (backing) => setPaidBy(backing)}
        title="Who already paid it"
        hint={cost?.split ? "Everyone it was shared with last time." : "They get credited for what they paid."}
        saveLabel="Use this split"
      />

      <div className="flex flex-wrap gap-2">
        {FUND_CATEGORIES.map((option) => (
          <Chip key={option} active={category === option} onClick={() => setCategory(option)}>
            {option}
          </Chip>
        ))}
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={300} disabled={saving} />

      {preview ? (
        <div className="space-y-1 rounded-xl border border-border p-3">
          {!preview.counts ? (
            <p className="text-sm text-amber-400">The fund has to be worth more than this cost on that date, with someone already in it.</p>
          ) : preview.changes.length === 0 ? (
            <p className="text-sm text-muted">Nothing changes: the people who paid it already own the fund in the same shares.</p>
          ) : (
            <>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">What each person&apos;s part of the fund changes by</p>
              {preview.changes.map((row) => (
                <p key={row.key} className="flex items-baseline justify-between gap-3 text-sm text-foreground">
                  <span className="min-w-0 truncate">{row.name}</span>
                  <span className="num shrink-0">
                    <span className={row.change.isNegative() ? "text-red-400" : "text-emerald-400"}>
                      {row.change.isNegative() ? "" : "+"}
                      {formatMoney(row.change)}
                    </span>
                    <span className="text-xs text-muted"> · owns {row.share.times(100).toFixed(1)}%</span>
                  </span>
                </p>
              ))}
              <p className="text-xs text-muted">Nobody sends money. It moves between their parts of the fund, and backs later sessions in the new shares.</p>
            </>
          )}
        </div>
      ) : null}

      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      {saved ? <p className="text-xs text-emerald-400">Shared.</p> : null}
      <div className="flex gap-2">
        <Button className="h-11 flex-1" disabled={saving || preview?.counts === false} onClick={() => void save()}>
          {saving ? "Saving…" : "Share this cost"}
        </Button>
        <Button variant="secondary" className="h-11 px-4" onClick={onClose} disabled={saving}>
          Done
        </Button>
      </div>
    </div>
  );
}

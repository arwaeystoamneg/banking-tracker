"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { PersonPicker, type PickedPerson } from "@/components/ui/PersonPicker";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { useTripFund } from "@/hooks/useTripRecords";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { formatMoney, parseMoneyInput } from "@/lib/decimal";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import {
  FUND_CATEGORIES,
  FUND_KIND_LABELS,
  fundRequestText,
  settleUpRefunds,
  summarizeFund,
  type FundEntry,
  type FundKind,
} from "@/lib/tripFund";

const RECORD_KINDS: FundKind[] = ["contribution", "payout", "pledge", "refund", "income"];
const KIND_HINTS: Record<FundKind, string> = {
  contribution: "Someone sent money into the fund.",
  payout: "The fund paid for something. Pick who got it if it went to a person.",
  pledge: "How much you're asking this person to put in. It isn't money yet; they show as owing until they send it.",
  refund: "Money handed back to someone who put in.",
  income: "Money in that isn't anyone's stake, like winnings or a rebate. It's shared by what each person put in.",
};
const NOBODY: PickedPerson = { id: "", name: "", other: false };

function Row({ label, value, tone }: { label: string; value: string; tone?: "good" | "warn" | "bad" }) {
  const color = tone === "good" ? "text-emerald-400" : tone === "warn" ? "text-amber-400" : tone === "bad" ? "text-red-400" : "text-foreground";
  return (
    <div className="rounded-xl bg-surface-inset px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`num text-base font-semibold ${color}`}>{value}</p>
    </div>
  );
}

/** A trip's fund: what's in it, who put what in, who still owes, what's been spent, and settling up. */
export function TripFund({ trip }: { trip: string }) {
  const user = useCurrentUser();
  const canEdit = canMarkPayrollPaid(user);
  const { entries, isLoading, error, add, remove } = useTripFund(trip);
  const summary = useMemo(() => summarizeFund(entries), [entries]);
  const history = useMemo(
    () => [...entries].sort((a, b) => (a.date === b.date ? b.recorded_at.localeCompare(a.recorded_at) : b.date.localeCompare(a.date))),
    [entries],
  );
  const [recording, setRecording] = useState(false);
  const [copied, setCopied] = useState("");
  const [confirmSettle, setConfirmSettle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const refunds = settleUpRefunds(summary);

  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(fundRequestText(trip, summary));
      setCopied("Copied ✓");
    } catch {
      setCopied("Couldn't copy");
    }
    setTimeout(() => setCopied(""), 2500);
  }

  async function settleUp() {
    if (!confirmSettle) {
      setConfirmSettle(true);
      return;
    }
    setBusy(true);
    setActionError("");
    try {
      const date = todayDateString();
      await add(
        refunds.map((refund) => {
          const id = refund.key.startsWith("name:") ? "" : refund.key;
          return { trip, date, kind: "refund" as const, person: refund.name, person_id: id, amount: refund.amount.toNumber(), category: "", note: "Settle up" };
        }),
      );
      setConfirmSettle(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Trip fund</p>
          <p className={`num text-3xl font-semibold tracking-tight ${summary.balance.isNegative() ? "text-red-400" : "text-foreground"}`}>
            {formatMoney(summary.balance)}
          </p>
          <p className="text-xs text-muted">{summary.balance.isNegative() ? "The fund is short: more went out than came in." : "on hand"}</p>
        </div>
        {canEdit && !recording ? (
          <Button className="h-10 px-4 text-sm" onClick={() => setRecording(true)}>
            + Record
          </Button>
        ) : null}
      </div>

      {isLoading ? <p className="text-sm text-muted">Loading…</p> : null}
      {error ? <p className="text-xs text-red-400">Couldn&apos;t load the fund. It needs a connection.</p> : null}

      {recording ? <RecordForm trip={trip} onAdd={add} onClose={() => setRecording(false)} /> : null}

      {!isLoading && entries.length === 0 && !recording ? (
        <p className="text-sm text-muted">
          Nothing in it yet.{" "}
          {canEdit ? "Record what each person is putting in (or ask them for an amount first), then what the fund pays for." : ""}
        </p>
      ) : null}

      {entries.length > 0 ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Row label="Put in" value={formatMoney(summary.totalIn)} />
            <Row label="Paid out" value={formatMoney(summary.totalOut)} />
            <Row label="Still owed" value={formatMoney(summary.outstanding)} tone={summary.outstanding.greaterThan(0) ? "warn" : undefined} />
          </div>

          {summary.members.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">People</p>
              <div className="divide-y divide-border">
                {summary.members.map((m) => (
                  <div key={m.key} className="flex items-baseline justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{m.name}</p>
                      <p className="text-xs text-muted">
                        <span className="num">{formatMoney(m.contributed)}</span> in
                        {m.contributed.greaterThan(0) ? <span className="num"> · {m.share.times(100).toFixed(0)}%</span> : null}
                        {m.refunded.greaterThan(0) ? <span className="num"> · {formatMoney(m.refunded)} back</span> : null}
                        {m.pledged.greaterThan(0) ? <span className="num"> · asked {formatMoney(m.pledged)}</span> : null}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {m.stillOwes.greaterThan(0) ? (
                        <p className="num text-sm font-semibold text-amber-400">owes {formatMoney(m.stillOwes)}</p>
                      ) : null}
                      {m.contributed.greaterThan(0) ? (
                        <p className={`num text-xs ${m.dueBack.isNegative() ? "text-red-400" : "text-muted-strong"}`}>
                          {m.dueBack.isNegative() ? `would owe ${formatMoney(m.dueBack.abs())}` : `gets back ${formatMoney(m.dueBack)}`}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted">“Gets back” is each person&apos;s share of what&apos;s left if the fund closed today, split by what they put in.</p>
            </div>
          ) : null}

          {summary.byCategory.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Spent on</p>
              <div className="flex flex-wrap gap-2">
                {summary.byCategory.map((c) => (
                  <span key={c.category} className="rounded-full border border-border px-3 py-1 text-xs text-muted-strong">
                    {c.category} <span className="num font-semibold text-foreground">{formatMoney(c.amount)}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="h-10 px-3 text-xs" onClick={() => void copyRequest()}>
              {copied || (summary.outstanding.greaterThan(0) ? "Copy reminder for the group" : "Copy fund summary")}
            </Button>
            {canEdit && refunds.length > 0 ? (
              <Button variant={confirmSettle ? "danger" : "secondary"} className="h-10 px-3 text-xs" disabled={busy} onClick={() => void settleUp()}>
                {busy ? "Saving…" : confirmSettle ? `Tap again: return ${formatMoney(summary.balance)}` : "Settle up"}
              </Button>
            ) : null}
            {confirmSettle && !busy ? (
              <Button variant="ghost" className="h-10 px-3 text-xs" onClick={() => setConfirmSettle(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
          {confirmSettle ? (
            <p className="text-xs text-muted">
              Records the money going back: {refunds.map((r) => `${r.name} ${formatMoney(r.amount)}`).join(", ")}. Send it yourself; this only records it.
            </p>
          ) : null}
          {actionError ? <p className="text-xs text-red-400">{actionError}</p> : null}

          <History entries={history} canEdit={canEdit} onRemove={remove} />
        </>
      ) : null}
    </section>
  );
}

function History({ entries, canEdit, onRemove }: { entries: FundEntry[]; canEdit: boolean; onRemove: (entry: FundEntry) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState("");
  const [error, setError] = useState("");
  const shown = open ? entries : entries.slice(0, 5);

  async function removeEntry(entry: FundEntry) {
    if (confirming !== entry.entry_id) {
      setConfirming(entry.entry_id);
      return;
    }
    setError("");
    try {
      await onRemove(entry);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete that.");
    }
    setConfirming("");
  }

  return (
    <div className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">History</p>
      <div className="divide-y divide-border">
        {shown.map((entry) => {
          const out = entry.kind === "payout" || entry.kind === "refund";
          const tone = entry.kind === "pledge" ? "text-muted-strong" : out ? "text-red-400" : "text-emerald-400";
          const sign = entry.kind === "pledge" ? "" : out ? "−" : "+";
          return (
            <div key={entry.entry_id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm text-foreground">
                  {FUND_KIND_LABELS[entry.kind]}
                  {entry.person ? (entry.kind === "payout" || entry.kind === "refund" ? ` to ${entry.person}` : entry.kind === "pledge" ? ` of ${entry.person}` : ` by ${entry.person}`) : ""}
                  {entry.category ? ` · ${entry.category}` : ""}
                </p>
                <p className="truncate text-xs text-muted">
                  <span className="num">{formatDateForDisplay(entry.date)}</span>
                  {entry.note ? ` · ${entry.note}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <p className={`num text-sm font-semibold ${tone}`}>
                  {sign}
                  {formatMoney(entry.amount)}
                </p>
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => void removeEntry(entry)}
                    className={`min-h-9 rounded-lg px-2 text-xs ${confirming === entry.entry_id ? "bg-red-600/90 text-white" : "text-muted active:text-foreground"}`}
                    aria-label="Delete entry"
                  >
                    {confirming === entry.entry_id ? "Delete?" : "✕"}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {entries.length > 5 ? (
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-xs text-muted underline active:text-foreground">
          {open ? "Show less" : `Show all ${entries.length}`}
        </button>
      ) : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
    </div>
  );
}

function RecordForm({
  trip,
  onAdd,
  onClose,
}: {
  trip: string;
  onAdd: (entries: Parameters<ReturnType<typeof useTripFund>["add"]>[0]) => Promise<void>;
  onClose: () => void;
}) {
  const user = useCurrentUser();
  const team = useTeam();
  const [kind, setKind] = useState<FundKind>("contribution");
  const [person, setPerson] = useState<PickedPerson>(NOBODY);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<string>("Hotel");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayDateString());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const needsPerson = kind !== "payout" && kind !== "income";
  const parsed = parseMoneyInput(amount);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!(parsed > 0)) return setError("Enter an amount, like 500 or 1.5k.");
    if (needsPerson && !person.name.trim()) return setError("Pick who this is.");
    setSaving(true);
    setError("");
    try {
      await onAdd([
        {
          trip,
          date,
          kind,
          person: person.name.trim(),
          person_id: person.id,
          amount: parsed,
          category: kind === "payout" ? category : "",
          note: note.trim(),
        },
      ]);
      setAmount("");
      setNote("");
      setPerson(NOBODY);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-border bg-surface-inset p-3">
      <div className="flex flex-wrap gap-2">
        {RECORD_KINDS.map((option) => (
          <Chip key={option} active={kind === option} onClick={() => setKind(option)}>
            {FUND_KIND_LABELS[option]}
          </Chip>
        ))}
      </div>
      <p className="text-xs text-muted">{KIND_HINTS[kind]}</p>

      <PersonPicker
        label={kind === "payout" ? "Paid to (optional)" : kind === "income" ? "From (optional)" : kind === "refund" ? "Returned to" : kind === "pledge" ? "Asking" : "Who put it in"}
        people={team}
        meId={user.userId ?? ""}
        value={person}
        onChange={setPerson}
        disabled={saving}
      />

      {kind === "payout" ? (
        <fieldset className="space-y-2" disabled={saving}>
          <legend className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">For</legend>
          <div className="flex flex-wrap gap-2">
            {FUND_CATEGORIES.map((option) => (
              <Chip key={option} active={category === option} onClick={() => setCategory(option)}>
                {option}
              </Chip>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" aria-label="Amount" />
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={300} />

      {error ? <p className="text-xs text-red-400">{error}</p> : null}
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

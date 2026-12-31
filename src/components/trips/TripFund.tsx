"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useGhosts } from "@/hooks/useGhosts";
import { useBackerFees } from "@/hooks/useBackerFees";
import { SharedCostForm, usePaidCosts } from "@/components/trips/SharedCostForm";
import { SetAside } from "@/components/trips/SetAside";
import { RemoveOwner } from "@/components/trips/RemoveOwner";
import { FixedActionForm, FixedActionStatus } from "@/components/trips/FixedAction";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { PersonPicker, type PickedPerson } from "@/components/ui/PersonPicker";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { useStartedTrips, useTripFund, type BackingResult } from "@/hooks/useTripRecords";
import { useSessions } from "@/hooks/useSessions";
import { sameIdentity } from "@/lib/auth/permissions";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { formatMoney, parseMoneyInput } from "@/lib/decimal";
import { describeBacking } from "@/lib/backing";
import { formatDateForDisplay, todayDateString } from "@/lib/dates";
import {
  CAP,
  OUT,
  canRemoveOwner,
  maxInPlay,
  FUND_CATEGORIES,
  FUND_KIND_LABELS,
  fundLedger,
  fundRequestText,
  fundSessions,
  settleUpRefunds,
  type FundEntry,
  type ENTERED_KINDS,
} from "@/lib/tripFund";

type RecordKind = (typeof ENTERED_KINDS)[number];
const RECORD_KINDS: RecordKind[] = ["contribution", "action", "payout", "shared", "pledge", "refund", "income"];
const KIND_HINTS: Record<RecordKind, string> = {
  contribution: "Someone sent money into the fund.",
  action: "Limit someone's percent of each session (a cap), or give them the same percent whatever the stack is worth. The other owners take the rest.",
  payout: "The fund paid for something. Pick who got it if it went to a person. Wages, fees and reimbursements come off by themselves.",
  shared: "Some of you already paid for this (like housing). Everyone in the fund gets charged their share, and whoever paid gets credited.",
  pledge: "How much you're asking this person to put in. It isn't money yet; they show as owing until they send it.",
  refund: "Money handed back to someone who put in.",
  income: "Money in that isn't anyone's stake, like winnings or a rebate. It's shared by what each person put in.",
};
const NOBODY: PickedPerson = { id: "", name: "", other: false };

/**
 * A trip's fund: what it's worth (money in − out + the trip's session results), who owns what share of it,
 * and settling up. Shares work like units: money put in later buys in at the fund's value then.
 */
export function TripFund({ trip }: { trip: string }) {
  const user = useCurrentUser();
  const canEdit = canMarkPayrollPaid(user);
  const { entries, isLoading, error, add, confirm, remove, applyBacking } = useTripFund(trip);
  const { sessions } = useSessions();
  const { costFree, ready: feesReady, missing: feesMissing } = useBackerFees();
  const { startedTrips, setFundBacks } = useStartedTrips();
  const record = startedTrips.find((candidate) => candidate.name.toLowerCase() === trip.toLowerCase());
  const tripSessions = useMemo(() => fundSessions(sessions, trip), [sessions, trip]);
  const { summary, uncounted, lumped } = useMemo(() => fundLedger(entries, tripSessions, costFree), [entries, tripSessions, costFree]);
  const paidCosts = usePaidCosts(trip, entries);
  const toShare = paidCosts.find((cost) => cost.missing.length > 0);
  const history = useMemo(
    () =>
      entries
        .filter((entry) => entry.status !== "pending" && entry.status !== "owed")
        .sort((a, b) => (a.date === b.date ? b.recorded_at.localeCompare(a.recorded_at) : b.date.localeCompare(a.date))),
    [entries],
  );
  const [recording, setRecording] = useState(false);
  const [startKind, setStartKind] = useState<RecordKind>("contribution");
  const [copied, setCopied] = useState("");
  const [confirmSettle, setConfirmSettle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [backingNote, setBackingNote] = useState("");

  const refunds = settleUpRefunds(summary);
  const most = maxInPlay(summary);
  // Only worth saying when it's less than the whole fund: someone's cash is in the stack beyond their share.
  const playLimit = most && most.plus(1).lessThan(summary.balance) ? most : null;
  const overLimit = playLimit ? sessions.find((s) => s.buy_out === null && (s.trip ?? "").trim().toLowerCase() === trip.trim().toLowerCase() && playLimit.lessThan(s.buy_in)) : undefined;
  const owners = summary.members.filter((m) => m.share.greaterThan(0) || m.contributed.greaterThan(0) || m.pledged.greaterThan(0));
  const fundBacks = record?.fund_backs ?? false;
  const describe = (result: BackingResult | null | undefined) =>
    result?.failed
      ? "Saved, but the backers weren't updated. Tap “Update backers now” to try again."
      : result
      ? `${result.updated} session${result.updated === 1 ? "" : "s"} now backed by the owners' shares` +
        (result.reimbursements ? `, ${result.reimbursements} reimbursement${result.reimbursements === 1 ? "" : "s"} too` : "") +
        (result.skippedPaid ? `; ${result.skippedPaid} with a slip already paid kept their backers.` : ".") +
        (result.missed ? ` ${result.missed} changed at the same moment; tap “Update backers now” again.` : "")
      : "";

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    try {
      await work();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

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
    // Without the fees, backers would be charged the trip's costs and get too little back.
    if (!feesReady) return setActionError("Still loading backer fees. Try again in a moment, with a connection.");
    if (!confirmSettle) return setConfirmSettle(true);
    await act(async () => {
      const date = todayDateString();
      await add(
        refunds.map((refund) => ({
          trip,
          date,
          kind: "refund" as const,
          person: refund.name,
          person_id: refund.key.startsWith("name:") ? "" : refund.key,
          amount: refund.amount.toNumber(),
          category: "",
          note: "Settle up",
        })),
      );
      setConfirmSettle(false);
    });
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Trip fund</p>
          <p className={`num text-3xl font-semibold tracking-tight ${summary.balance.isNegative() ? "text-red-400" : "text-foreground"}`}>
            {formatMoney(summary.balance)}
          </p>
          <p className="text-xs text-muted">
            {summary.balance.isNegative() ? "Below zero: its owners owe the difference." : "worth now"}
            {entries.length || tripSessions.length ? (
              <span className="num"> · {formatMoney(summary.contributed)} in · sessions {summary.results.isNegative() ? "" : "+"}{formatMoney(summary.results)}{summary.totalOut.greaterThan(0) ? ` · ${formatMoney(summary.totalOut)} out` : ""}</span>
            ) : null}
            {summary.setAside.greaterThan(0) ? (
              <span className="num block">
                + {formatMoney(summary.setAside)} set aside = {formatMoney(summary.balance.plus(summary.setAside))} in the stack
              </span>
            ) : null}
          </p>
        </div>
        {!recording ? (
          <Button className="h-10 shrink-0 px-4 text-sm" onClick={() => { setStartKind("contribution"); setRecording(true); }}>
            {canEdit ? "+ Record" : "+ I put in"}
          </Button>
        ) : null}
      </div>

      {!isLoading && playLimit ? (
        <div className={`rounded-xl p-3 ${overLimit ? "border border-amber-500/30 bg-amber-500/5" : "bg-surface-inset"}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Effective stack max</p>
          <p className="num text-xl font-semibold text-foreground">{formatMoney(playLimit.toDecimalPlaces(0, 1))}</p>
          <p className="text-xs text-muted">
            Lose up to this and everyone only loses their own percent. Past it, someone&apos;s stake is gone and the rest comes out of the others&apos; cash. Counts every buy-in until the session ends, before pay and fees.
          </p>
          {overLimit ? <p className="text-xs text-amber-400">The open session has {formatMoney(overLimit.buy_in)} in play, over the max.</p> : null}
        </div>
      ) : null}
      {isLoading ? <p className="text-sm text-muted">Loading…</p> : null}
      {error ? <p className="text-xs text-red-400">Couldn&apos;t load the fund. It needs a connection.</p> : null}
      {!error && feesMissing ? <p className="text-xs text-red-400">Couldn&apos;t load backer fees, so shares here may be off. Reload with a connection.</p> : null}

      {recording ? (
        canEdit ? (
          <RecordForm trip={trip} entries={entries} startKind={startKind} onAdd={(list) => add(list).then((result) => setBackingNote(result.backing.some((b) => b.failed || b.missed) ? describe(result.backing.find((b) => b.failed || b.missed)) : ""))} onClose={() => setRecording(false)} />
        ) : (
          <SelfContributionForm trip={trip} onAdd={(list) => add(list).then(() => undefined)} onClose={() => setRecording(false)} />
        )
      ) : null}

      {canEdit && !recording && toShare ? (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-inset p-3">
          <p className="min-w-0 text-xs text-muted">
            {toShare.missing.join(" and ")} {toShare.missing.length === 1 ? "hasn't" : "haven't"} shared a cost already paid:{" "}
            <span className="num text-foreground">{formatMoney(toShare.item.amount)}</span> {toShare.item.reason}
          </p>
          <Button variant="secondary" className="h-10 shrink-0 px-3 text-xs" onClick={() => { setStartKind("shared"); setRecording(true); }}>
            Share a cost
          </Button>
        </div>
      ) : null}

      <SetAside entries={entries} />

      {summary.pending.length > 0 ? (
        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-amber-300">Waiting for {canEdit ? "you" : "Ray"} to confirm</p>
          {summary.pending.map((entry) => {
            const mine = sameIdentity(entry.person_id, user) || sameIdentity(entry.recorded_by, user);
            return (
              <div key={entry.entry_id} className="flex items-center justify-between gap-2 py-1">
                <p className="min-w-0 truncate text-sm text-foreground">
                  {entry.person} <span className="num font-semibold">{formatMoney(entry.amount)}</span>
                  <span className="text-xs text-muted"> · {formatDateForDisplay(entry.date)}{entry.note ? ` · ${entry.note}` : ""}</span>
                </p>
                <div className="flex shrink-0 gap-1">
                  {canEdit ? (
                    <Button className="h-9 px-3 text-xs" disabled={busy} onClick={() => void act(() => confirm(entry))}>
                      Got it
                    </Button>
                  ) : null}
                  {canEdit || mine ? (
                    <Button variant="ghost" className="h-9 px-2 text-xs" disabled={busy} onClick={() => void act(() => remove(entry))}>
                      ✕
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
          <p className="text-xs text-muted">It counts toward ownership once {canEdit ? "you confirm" : "Ray confirms"} the money arrived.</p>
        </div>
      ) : null}

      {!isLoading && entries.length === 0 && !recording ? (
        <p className="text-sm text-muted">
          Nobody has put money in yet.{" "}
          {canEdit ? "Record what each person puts in (or ask them for an amount first). The trip's session results then move the fund's value." : "Tap “+ I put in” when you send money, and Ray confirms it."}
        </p>
      ) : null}

      {owners.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Who owns it</p>
          <div className="divide-y divide-border">
            {owners.map((m) => (
              <div key={m.key} className="flex items-baseline justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {m.name}
                    {m.share.greaterThan(0) ? <span className="num ml-2 text-base font-semibold">{m.share.times(100).toFixed(1)}%</span> : null}
                  </p>
                  <p className="text-xs text-muted">
                    <span className="num">{formatMoney(m.contributed)}</span> in
                    {m.refunded.greaterThan(0) ? <span className="num"> · {formatMoney(m.refunded)} back</span> : null}
                    {m.covered.greaterThan(0) ? <span className="num"> · {formatMoney(m.covered)} of shared costs paid</span> : null}
                    {m.pledged.greaterThan(0) ? <span className="num"> · asked {formatMoney(m.pledged)}</span> : null}
                  </p>
                  {m.fixed ? <FixedActionStatus fixed={m.fixed} left={m.dueBack} /> : null}
                  {canEdit && feesReady && m.share.greaterThan(0) && canRemoveOwner(summary, m.key) ? <RemoveOwner trip={trip} member={m} onAdd={add} /> : null}
                </div>
                <div className="shrink-0 text-right">
                  <p className={`num text-sm font-semibold ${m.dueBack.isNegative() ? "text-red-400" : "text-foreground"}`}>{formatMoney(m.dueBack)}</p>
                  <p className={`num text-xs ${m.gain.isNegative() ? "text-red-400" : "text-emerald-400"}`}>
                    {m.gain.isNegative() ? "" : "+"}
                    {formatMoney(m.gain)}
                  </p>
                  {m.stillOwes.greaterThan(0) ? <p className="num text-xs font-semibold text-amber-400">owes {formatMoney(m.stillOwes)}</p> : null}
                  {m.shortfall.greaterThan(0) ? <p className="num text-xs text-red-400">owes {formatMoney(m.shortfall)} shortfall</p> : null}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">
            Share = their part of the next session. {owners.some((m) => m.fixed?.active) ? "Capped and fixed percents come off first; the rest is split by what everyone else owns. " : ""}Money put in later buys in at the fund&apos;s value that day, so wins and losses before then stay
            with whoever owned it.
          </p>
        </div>
      ) : null}

      {canEdit && owners.length > 0 ? (
        <div className="space-y-2 rounded-xl bg-surface-inset p-3">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 accent-emerald-600"
              checked={fundBacks}
              disabled={busy}
              onChange={(e) => {
                const on = e.target.checked;
                void act(async () => setBackingNote(describe(await setFundBacks(trip, on)) || (on ? "" : "Sessions keep the backers they have.")));
              }}
            />
            <span className="text-sm text-foreground">
              Owners back this trip&apos;s sessions
              <span className="block text-xs text-muted">
                Each unpaid session&apos;s backers become the owners&apos; shares when it started. Its pay, backers&apos; fees and the trip&apos;s reimbursements come off those stakes by themselves and are set aside until
                you mark them paid. New sessions get this too. Sessions with a slip already paid keep their backers.
              </span>
            </span>
          </label>
          {fundBacks ? (
            <Button variant="secondary" className="h-9 px-3 text-xs" disabled={busy} onClick={() => void act(async () => setBackingNote(describe(await applyBacking())))}>
              Update backers now
            </Button>
          ) : null}
          {backingNote ? <p className="text-xs text-muted">{backingNote}</p> : null}
        </div>
      ) : !canEdit && fundBacks ? (
        <p className="text-xs text-muted">This trip&apos;s pay and reimbursements come out of the fund, off the owners&apos; stakes.</p>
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

      {entries.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" className="h-10 px-3 text-xs" onClick={() => void copyRequest()}>
            {copied || (summary.outstanding.greaterThan(0) ? "Copy reminder for the group" : "Copy fund summary")}
          </Button>
          {canEdit && refunds.length > 0 ? (
            <Button variant={confirmSettle ? "danger" : "secondary"} className="h-10 px-3 text-xs" disabled={busy} onClick={() => void settleUp()}>
              {busy && confirmSettle ? "Saving…" : confirmSettle ? `Tap again: return ${formatMoney(summary.balance)}` : "Settle up"}
            </Button>
          ) : null}
          {confirmSettle && !busy ? (
            <Button variant="ghost" className="h-10 px-3 text-xs" onClick={() => setConfirmSettle(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}
      {confirmSettle ? (
        <p className="text-xs text-muted">
          Records the money going back: {refunds.map((r) => `${r.name} ${formatMoney(r.amount)}`).join(", ")}. Send it yourself; this only records it.
        </p>
      ) : null}
      {actionError ? <p className="text-xs text-red-400">{actionError}</p> : null}

      {history.length > 0 ? <History entries={history} uncounted={uncounted} lumped={lumped} canEdit={canEdit} onRemove={(entry) => remove(entry).then(() => undefined)} /> : null}
    </section>
  );
}

function SelfContributionForm({
  trip,
  onAdd,
  onClose,
}: {
  trip: string;
  onAdd: (entries: Parameters<ReturnType<typeof useTripFund>["add"]>[0]) => Promise<void>;
  onClose: () => void;
}) {
  const user = useCurrentUser();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayDateString());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const parsed = parseMoneyInput(amount);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!(parsed > 0)) return setError("Enter an amount, like 500 or 1.5k.");
    setSaving(true);
    setError("");
    try {
      await onAdd([{ trip, date, kind: "contribution", person: user.name, person_id: user.userId, amount: parsed, category: "", note: note.trim() }]);
      setSent(true);
      setAmount("");
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send that.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-border bg-surface-inset p-3">
      <p className="text-xs text-muted">How much did you send into the fund? Ray confirms it arrived, then it counts toward your share.</p>
      <div className="grid grid-cols-2 gap-2">
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" aria-label="Amount" />
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, e.g. Zelle (optional)" aria-label="Note" maxLength={300} />
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      {sent ? <p className="text-xs text-emerald-400">Sent. It shows as waiting until Ray confirms.</p> : null}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1" disabled={saving}>
          {saving ? "Sending…" : "Send"}
        </Button>
        <Button type="button" variant="secondary" className="h-11 px-4" onClick={onClose} disabled={saving}>
          Done
        </Button>
      </div>
    </form>
  );
}

function History({ entries, uncounted, lumped, canEdit, onRemove }: { entries: FundEntry[]; uncounted: Set<string>; lumped: Set<string>; canEdit: boolean; onRemove: (entry: FundEntry) => Promise<void> }) {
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
          const out = entry.kind === "payout" || entry.kind === "refund" || entry.kind === "pay";
          const plain = entry.kind === "pledge" || entry.kind === "shared" || entry.kind === "action";
          const tone = plain ? "text-muted-strong" : out ? "text-red-400" : "text-emerald-400";
          const sign = plain ? "" : out ? "−" : "+";
          return (
            <div key={entry.entry_id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm text-foreground">
                  {FUND_KIND_LABELS[entry.kind]}
                  {entry.person ? (out ? ` to ${entry.person}` : entry.kind === "pledge" ? ` of ${entry.person}` : entry.kind === "action" ? ` for ${entry.person}` : ` by ${entry.person}`) : ""}
                  {entry.category ? ` · ${entry.category}` : ""}
                </p>
                <p className="truncate text-xs text-muted">
                  <span className="num">{formatDateForDisplay(entry.date)}</span>
                  {entry.kind === "shared" ? ` · paid by ${describeBacking(entry.paid_by)}` : ""}
                  {entry.kind === "action" && entry.action_pct ? (entry.amount ? ` · out after losing ${formatMoney(entry.amount)}` : " · no loss limit") : ""}
                  {entry.note ? ` · ${entry.note}` : ""}
                </p>
                {lumped.has(entry.entry_id) ? (
                  <p className="text-xs text-amber-400">Taken from everyone by share: someone&apos;s stake no longer covers their part.</p>
                ) : null}
                {uncounted.has(entry.entry_id) ? (
                  <p className="text-xs text-amber-400">Not counted: the fund was worth less than this that day.</p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <p className={`num text-sm font-semibold ${tone}`}>
                  {sign}
                  {entry.kind === "action" ? (entry.action_pct ? `${entry.category === CAP ? "max " : ""}${entry.action_pct}%` : entry.category === CAP ? "lifted" : entry.category === OUT ? "out" : "ended") : formatMoney(entry.amount)}
                </p>
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => void removeEntry(entry)}
                    className={`min-h-9 rounded-lg px-2 text-xs ${confirming === entry.entry_id ? "bg-red-600/90 text-white" : "text-muted active:text-foreground"}`}
                    aria-label="Delete entry"
                  >
                    {confirming === entry.entry_id ? (entry.kind === "pay" ? "Undo pay?" : "Delete?") : "✕"}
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
  entries,
  startKind,
  onAdd,
  onClose,
}: {
  trip: string;
  entries: FundEntry[];
  startKind: RecordKind;
  onAdd: (entries: Parameters<ReturnType<typeof useTripFund>["add"]>[0]) => Promise<void>;
  onClose: () => void;
}) {
  const user = useCurrentUser();
  const accounts = useTeam();
  const { ghosts } = useGhosts();
  // A ghost is saved by name: the server drops an id that isn't an account's.
  const team = [...accounts, ...ghosts.filter((ghost) => !ghost.linked_id).map((ghost) => ({ id: ghost.ghost_id, name: ghost.name }))];
  const [kind, setKind] = useState<RecordKind>(startKind);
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

  const choice = (
    <>
      <div className="flex flex-wrap gap-2">
        {RECORD_KINDS.map((option) => (
          <Chip key={option} active={kind === option} onClick={() => setKind(option)}>
            {FUND_KIND_LABELS[option]}
          </Chip>
        ))}
      </div>
      <p className="text-xs text-muted">{KIND_HINTS[kind]}</p>
    </>
  );
  if (kind === "action") {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-surface-inset p-3">
        {choice}
        <FixedActionForm trip={trip} people={team} onAdd={onAdd} onClose={onClose} />
      </div>
    );
  }
  if (kind === "shared") {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-surface-inset p-3">
        {choice}
        <SharedCostForm trip={trip} entries={entries} onAdd={onAdd} onClose={onClose} />
      </div>
    );
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-border bg-surface-inset p-3">
      {choice}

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

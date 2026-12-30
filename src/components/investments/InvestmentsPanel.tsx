"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PnlChart } from "@/components/stats/PnlChart";
import { Button } from "@/components/ui/Button";
import { formatDateForDisplay, formatTimeRange } from "@/lib/dates";
import { d, formatMoney } from "@/lib/decimal";
import type { Investments, Stake } from "@/lib/investments";
import { sessionCardroom } from "@/lib/names";
import { formatHours, PAYROLL_START_DATE } from "@/lib/payroll";
import { computeResultStats } from "@/lib/stats/resultStats";
import type { Session } from "@/lib/validation/schemas";

interface Answer {
  investments: Investments;
  /** Everyone with a stake; only admins get any. */
  people: { id: string; name: string }[];
}

const tone = (value: number) => (value < 0 ? "text-red-400" : value > 0 ? "text-emerald-400" : "text-foreground");
const signed = (value: number) => `${value > 0 ? "+" : ""}${formatMoney(value)}`;
const whole = (value: number) => `${value < 0 ? "-" : ""}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;

/** Their share of each session as a session of its own, for the same stats and chart the Stats page uses. */
function asSessions(stakes: Stake[]): Session[] {
  return stakes.map((stake) => ({
    session_id: stake.session_id,
    date: stake.date,
    time_in: stake.time_in,
    time_out: stake.open ? "" : stake.time_out,
    casino: stake.casino,
    player: stake.player,
    logged_by: stake.player,
    buy_in: 0,
    buy_out: stake.mine,
    low_stack: null,
    high_stack: null,
  })) as unknown as Session[];
}

/** What someone has invested and how it's going. Admins can look at anyone with a stake; everyone else gets their own. */
export function InvestmentsPanel({ selfId }: { selfId: string }) {
  const [person, setPerson] = useState("");
  const [shown, setShown] = useState(20);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["investments", person],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await fetch(`/api/investments${person ? `?person=${encodeURIComponent(person)}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Couldn't load investments (${res.status})`);
      return (await res.json()) as Answer;
    },
  });
  const stakes = data?.investments.stakes;
  const own = useMemo(() => asSessions(stakes ?? []), [stakes]);
  const stats = useMemo(() => computeResultStats(own), [own]);

  if (isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (!data) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-red-400">{error?.message ?? "Couldn't load investments"}. It needs a connection.</p>
        <Button variant="secondary" className="h-10 text-sm" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const { investments, people } = data;
  const { totals, funds, fee } = investments;
  const others = people.filter((candidate) => candidate.id !== selfId);
  const none = investments.stakes.length === 0 && funds.length === 0 && totals.expenses === 0;
  const winRate = stats.completedCount ? Math.round((stats.winningCount / stats.completedCount) * 100) : null;
  const line = (label: string, value: string, className = "text-foreground") => (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-muted">{label}</span>
      <span className={`num font-semibold ${className}`}>{value}</span>
    </div>
  );
  const tile = (label: string, value: string, className = "text-foreground", sub = "") => (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={`num text-base font-semibold ${className}`}>{value}</p>
      {sub ? <p className="num text-xs text-muted">{sub}</p> : null}
    </div>
  );

  return (
    <div className="space-y-4">
      {people.length > 0 ? (
        <label className="block space-y-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted">Whose</span>
          <select
            value={person}
            onChange={(e) => {
              setPerson(e.target.value);
              setShown(20);
            }}
            className="h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-foreground"
          >
            <option value="">Mine</option>
            {others.map((candidate) => (
              <option key={candidate.id || candidate.name} value={candidate.id || candidate.name}>
                {candidate.name}
                {candidate.id ? "" : " (no account)"}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {none ? (
        <p className="rounded-2xl border border-border bg-surface p-4 text-sm text-muted">
          {person ? `${investments.person} has` : "You have"} no stakes yet. Sessions and trip funds show here once there&apos;s a share in one.
        </p>
      ) : (
        <>
          <section className="rounded-2xl border border-border bg-surface p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Overall profit after costs</p>
            <p className={`num text-3xl font-semibold tracking-tight ${tone(totals.net)}`}>{signed(totals.net)}</p>
            <div className="mt-2 divide-y divide-border">
              {line("Share of results", signed(totals.result), tone(totals.result))}
              {totals.sessionCosts ? line(fee === null ? "Player pay" : `Fees ($${fee}/h by share)`, `-${formatMoney(totals.sessionCosts)}`) : null}
              {totals.expenses ? line("Expenses", `-${formatMoney(totals.expenses)}`) : null}
              {totals.feeIncome ? line("From backers' fees", `+${formatMoney(totals.feeIncome)}`) : null}
              {totals.owes ? line("Costs not paid yet", formatMoney(totals.owes), "text-amber-400") : null}
            </div>
            {fee !== null ? <p className="mt-1 text-xs text-muted">The hourly fee covers player pay and all expenses.</p> : null}
            {investments.stakes.some((stake) => stake.date < PAYROLL_START_DATE) ? (
              <p className="mt-1 text-xs text-muted">Pay before {formatDateForDisplay(PAYROLL_START_DATE)} was settled outside the app and isn&apos;t counted.</p>
            ) : null}
          </section>

          {funds.length > 0 ? (
            <section className="space-y-2 rounded-2xl border border-border bg-surface p-4">
              <h2 className="text-base font-semibold text-foreground">Money in funds</h2>
              <div className="grid grid-cols-3 gap-3">
                {tile("Put in", whole(totals.putIn))}
                {tile("Got back", whole(totals.returned))}
                {tile("Worth now", whole(totals.worth), totals.worth < 0 ? "text-red-400" : "text-foreground")}
              </div>
              <div className="divide-y divide-border">
                {funds.map((fund) => (
                  <div key={fund.trip} className="flex items-baseline justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{fund.trip}</p>
                      <p className="num text-xs text-muted">
                        {fund.fixed ? (fund.fixed.active ? `${fund.fixed.cap ? `${(fund.share * 100).toFixed(1)}% of the action (most: ${fund.fixed.pct}%)` : `${fund.fixed.pct}% of the action`}, worth ${formatMoney(fund.worth)}` : `out, ${formatMoney(fund.worth)} to come back`) : fund.share > 0 ? `owns ${(fund.share * 100).toFixed(1)}%, worth ${formatMoney(fund.worth)}` : "closed out"} · {formatMoney(fund.putIn)} in
                      </p>
                      {fund.fixed?.active && fund.fixed.limit > 0 ? (
                        <p className="num text-xs text-muted">
                          Stops after losing {formatMoney(fund.fixed.limit)}: {formatMoney(Math.max(0, fund.fixed.lost))} so far
                        </p>
                      ) : null}
                    </div>
                    <p className={`num shrink-0 text-right text-sm font-semibold ${tone(fund.gain)}`}>
                      {signed(fund.gain)}
                      {fund.putIn > 0 ? <span className="block text-xs font-normal text-muted">{((fund.gain / fund.putIn) * 100).toFixed(1)}%</span> : null}
                    </p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted">
                {totals.fromStack
                  ? `After ${formatMoney(totals.fromStack)} of ${fee === null ? "pay and expenses" : "fees"} taken from the stack, before any other costs.`
                  : `Before ${fee === null ? "player pay and expenses" : "fees"}.`}
              </p>
            </section>
          ) : null}

          {investments.stakes.length > 0 ? (
            <>
              <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-foreground">Sessions backed</h2>
                    <p className="text-xs text-muted">
                      {stats.completedCount} finished{stats.sessionCount > stats.completedCount ? ` · ${stats.sessionCount - stats.completedCount} open` : ""}. Everything here is the share, before costs.
                    </p>
                  </div>
                  <p className={`num text-xl font-semibold ${tone(stats.net.toNumber())}`}>{signed(stats.net.toNumber())}</p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {tile(
                    "Per hour",
                    stats.hourly === null ? "—" : `${whole(stats.hourly.toNumber())}/hr`,
                    stats.hourly === null ? "text-foreground" : tone(stats.hourly.toNumber()),
                    stats.hourlyRange ? `likely ${whole(stats.hourlyRange[0])} to ${whole(stats.hourlyRange[1])}` : "too few sessions to tell",
                  )}
                  {tile("Hours", formatHours(d(stats.minutes).dividedBy(60)))}
                  {tile("Win rate", winRate === null ? "—" : `${winRate}%`, "text-foreground", `${stats.winningCount} of ${stats.completedCount}`)}
                  {tile("Worst drawdown", stats.maxDrawdown.isZero() ? "None" : whole(stats.maxDrawdown.toNumber()))}
                  {tile("Best session", stats.best ? signed(stats.best.buy_out ?? 0) : "—", stats.best ? tone(stats.best.buy_out ?? 0) : undefined, stats.best ? formatDateForDisplay(stats.best.date) : "")}
                  {tile("Worst session", stats.worst ? signed(stats.worst.buy_out ?? 0) : "—", stats.worst ? tone(stats.worst.buy_out ?? 0) : undefined, stats.worst ? formatDateForDisplay(stats.worst.date) : "")}
                </div>
              </section>

              <PnlChart key={person} sessions={own} subtitle="Running total of the share, before costs" />

              <section className="rounded-2xl border border-border bg-surface p-4">
                <h2 className="text-base font-semibold text-foreground">Each session</h2>
                <div className="divide-y divide-border">
                  {investments.stakes.slice(0, shown).map((stake) => (
                    <div key={stake.session_id} className="flex items-baseline justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {formatDateForDisplay(stake.date)} · {stake.player}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {[sessionCardroom(stake.casino), stake.trip, stake.open ? "" : formatTimeRange(stake.time_in, stake.time_out)].filter(Boolean).join(" · ")}
                        </p>
                        <p className="num text-xs text-muted">
                          {stake.pct}% of {stake.result === null ? `a ${formatMoney(stake.buyIn)} buy-in` : signed(stake.result)}
                          {stake.cost ? (
                            <>
                              {" "}
                              · {fee === null ? "pay" : "fee"} {formatMoney(stake.cost)}
                              <span className={stake.costPaid || stake.fromStack ? "" : "text-amber-400"}>{stake.fromStack ? " from the stack" : stake.costPaid ? " paid" : " unpaid"}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <p className={`num shrink-0 text-sm font-semibold ${stake.mine === null ? "text-muted" : tone(stake.mine)}`}>
                        {stake.mine === null ? "Open" : signed(stake.mine)}
                      </p>
                    </div>
                  ))}
                </div>
                {investments.stakes.length > shown ? (
                  <button type="button" onClick={() => setShown(investments.stakes.length)} className="min-h-10 text-sm font-medium text-emerald-400">
                    Show all {investments.stakes.length}
                  </button>
                ) : null}
              </section>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

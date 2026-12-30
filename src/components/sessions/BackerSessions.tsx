"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ResultStatsCard } from "@/components/stats/ResultStatsCard";
import { SessionListItem } from "@/components/sessions/SessionListItem";
import { SessionTagBadges } from "@/components/sessions/SessionTags";
import { useSessions } from "@/hooks/useSessions";
import { formatDateForDisplay, formatDuration, formatTimeRange } from "@/lib/dates";
import { d, formatMoney } from "@/lib/decimal";
import { sessionMinutes } from "@/lib/payroll";
import { byPlayTimeNewestFirst, sessionPlayerName } from "@/lib/sessionHelpers";
import { sessionsByPlayer } from "@/lib/stats/resultStats";
import { groupSessionsIntoTrips, sessionTrip } from "@/lib/trips";

/** A backer's view of past sessions: overall results, then every finished session. Nothing here can be changed. */
export function BackerSessions() {
  const { sessions, isLoading } = useSessions();
  const sorted = useMemo(() => [...sessions].sort(byPlayTimeNewestFirst), [sessions]);
  const byTrip = useMemo(() => {
    const rows = groupSessionsIntoTrips(sessions).map((trip) => ({ label: trip.name, sessions: trip.sessions }));
    const loose = sessions.filter((session) => !sessionTrip(session));
    return rows.length && loose.length ? [...rows, { label: "Not in a trip", sessions: loose }] : rows;
  }, [sessions]);

  return (
    <main className="mx-auto w-full max-w-lg space-y-4 px-4 pt-4 pb-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Past sessions</h1>
        <p className="text-sm text-muted">{isLoading ? "Loading…" : `${sorted.length} finished session${sorted.length === 1 ? "" : "s"}`}</p>
      </div>
      {sorted.length > 0 ? (
        <ResultStatsCard
          title="All sessions"
          sessions={sessions}
          breakdowns={[
            { heading: "By player", rows: sessionsByPlayer(sessions) },
            { heading: "By trip", rows: byTrip },
          ]}
        />
      ) : null}
      <p className="text-xs text-muted">Whole-session results, not your share. Yours are under Invest.</p>
      <div className="space-y-3">
        {sorted.map((session) => (
          <SessionListItem key={session.session_id} session={session} />
        ))}
      </div>
    </main>
  );
}

export function BackerSession({ sessionId }: { sessionId: string }) {
  const { sessions, isLoading } = useSessions();
  const session = sessions.find((candidate) => candidate.session_id === sessionId);
  const minutes = session ? sessionMinutes(session) : null;
  const result = session?.buy_out == null ? null : d(session.buy_out).minus(session.buy_in);
  const figures: [string, string, string?][] = session
    ? [
        ["Buy in", formatMoney(session.buy_in)],
        ["Buy out", session.buy_out === null ? "—" : formatMoney(session.buy_out)],
        ["Result", result ? formatMoney(result) : "—", result ? (result.isNegative() ? "text-red-400" : "text-emerald-400") : undefined],
        ["Length", minutes ? formatDuration(minutes) : "—"],
        ["Lowest", session.low_stack === null ? "—" : formatMoney(session.low_stack)],
        ["Highest", session.high_stack === null ? "—" : formatMoney(session.high_stack)],
      ]
    : [];
  return (
    <main className="mx-auto w-full max-w-lg space-y-4 px-4 pt-4 pb-8">
      <Link href="/sessions" className="text-xs text-muted underline active:text-foreground">
        ← Past sessions
      </Link>
      {!session ? (
        <p className="text-sm text-muted">{isLoading ? "Loading…" : "Session not found, or it isn't finished yet."}</p>
      ) : (
        <>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-foreground">{sessionPlayerName(session) || "Unknown player"}</h1>
              <SessionTagBadges session={session} />
            </div>
            <p className="text-sm text-muted">
              {formatDateForDisplay(session.date)} · {formatTimeRange(session.time_in, session.time_out)}
            </p>
            {sessionTrip(session) ? <p className="text-xs text-muted">Trip: {sessionTrip(session)}</p> : null}
          </div>
          <section className="grid grid-cols-3 gap-3 rounded-2xl border border-border bg-surface p-4">
            {figures.map(([label, value, tone]) => (
              <div key={label}>
                <p className="text-xs text-muted">{label}</p>
                <p className={`num text-sm font-semibold ${tone ?? "text-foreground"}`}>{value}</p>
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}

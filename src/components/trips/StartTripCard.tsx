"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { useStartedTrips } from "@/hooks/useTripRecords";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { formatDateForDisplay } from "@/lib/dates";
import { tripHref } from "@/lib/trips";

/**
 * Stats → Trips: Ray or admin starts a trip by name (so it has a page and a fund before anyone logs a
 * session in it), and trips started with no sessions yet are listed here.
 */
export function StartTripCard({ tripsWithSessions }: { tripsWithSessions: string[] }) {
  const user = useCurrentUser();
  const canStart = canMarkPayrollPaid(user);
  const { startedTrips, startTrip } = useStartedTrips();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const withSessions = new Set(tripsWithSessions.map((trip) => trip.toLowerCase()));
  const empty = startedTrips.filter((trip) => !withSessions.has(trip.name.toLowerCase()));
  if (!canStart && empty.length === 0) return null;

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      await startTrip(name.trim());
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start it.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-2 rounded-2xl border border-border bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{canStart ? "Start a trip" : "New trips"}</p>
      {empty.map((trip) => (
        <Link
          key={trip.trip_key}
          href={tripHref(trip.name)}
          className="flex items-center justify-between rounded-xl bg-surface-inset px-3 py-2 active:bg-surface-raised"
        >
          <span className="text-sm font-medium text-foreground">{trip.name}</span>
          <span className="text-xs text-muted">
            started {trip.started_on ? formatDateForDisplay(trip.started_on) : ""} · fund →
          </span>
        </Link>
      ))}
      {canStart ? (
        <>
          <form onSubmit={start} className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Trip name, e.g. Trip 2" maxLength={60} />
            <Button type="submit" className="h-12 shrink-0 px-4 text-sm" disabled={saving || !name.trim()}>
              {saving ? "…" : "Start"}
            </Button>
          </form>
          <p className="text-xs text-muted">It gets its own page with a fund. Put sessions in it from a session or Select on Sessions, or turn on auto-add on its page.</p>
        </>
      ) : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
    </section>
  );
}

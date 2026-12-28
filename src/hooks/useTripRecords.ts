"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { refreshTabCache } from "@/offline/cache";
import type { FundEntry, FundEntryCreate, TripRecord } from "@/lib/tripFund";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load (${res.status})`);
  return (await res.json()) as T;
}

export interface BackingResult {
  updated: number;
  skippedPaid: number;
  /** Owed reimbursements on the trip whose backers were brought in line. */
  reimbursements?: number;
  /** Rows someone else changed at the same moment, left as they were. */
  missed?: number;
  /** The money was saved but the backers weren't updated. */
  failed?: boolean;
}

async function send<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(data?.message ?? "Couldn't save that. Check your connection and try again.");
  return data as T;
}

/** Trips Ray started by name. Online only; offline it's just empty and trips come from sessions as before. */
export function useStartedTrips() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["started-trips"], queryFn: () => getJson<TripRecord[]>("/api/trips"), staleTime: 15_000 });
  const startTrip = useCallback(
    async (name: string) => {
      await send("/api/trips", "POST", { name });
      await queryClient.invalidateQueries({ queryKey: ["started-trips"] });
    },
    [queryClient],
  );
  /** Ray or admin: the fund's owners back this trip's unpaid sessions (on) or not (off). */
  const setFundBacks = useCallback(
    async (name: string, on: boolean): Promise<BackingResult | null> => {
      const res = await send<{ backing: BackingResult | null }>("/api/trips", "POST", { name, fund_backs: on });
      await queryClient.invalidateQueries({ queryKey: ["started-trips"] });
      return res.backing;
    },
    [queryClient],
  );
  return { startedTrips: query.data ?? [], isLoading: query.isLoading, startTrip, setFundBacks };
}

export function useTripFund(trip: string) {
  const queryClient = useQueryClient();
  const key = ["trip-fund", trip.toLowerCase()];
  const query = useQuery({
    queryKey: key,
    queryFn: () => getJson<FundEntry[]>(`/api/trip-fund?trip=${encodeURIComponent(trip)}`),
    staleTime: 10_000,
  });
  const refresh = async () => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: ["investments"] })]);
    // Backers may have changed on the trip's sessions: pull them so the Pay tab's slips match.
    await refreshTabCache("sessions").catch(() => undefined);
  };
  const run = async <T,>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } finally {
      await refresh();
    }
  };
  // Ids for entries being sent, kept until they save: tapping Save again after an error re-sends the same entries.
  const sending = useRef(new Map<string, string[]>());
  const add = async (entries: FundEntryCreate[]) => {
    const what = JSON.stringify(entries);
    const ids = sending.current.get(what) ?? entries.map(() => `tf_${crypto.randomUUID()}`);
    sending.current.set(what, ids);
    const result = await run(() =>
      send<{ backing: BackingResult[] }>("/api/trip-fund", "POST", entries.map((entry, index) => ({ ...entry, entry_id: ids[index] }))),
    );
    sending.current.delete(what);
    return result;
  };
  return {
    entries: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    add,
    confirm: (entry: FundEntry) => run(() => send(`/api/trip-fund/${encodeURIComponent(entry.entry_id)}`, "PATCH")),
    remove: (entry: FundEntry) =>
      run(() => send(`/api/trip-fund/${encodeURIComponent(entry.entry_id)}`, "DELETE", { expectedVersion: entry._row_version })),
    /** Pays the player for these sessions out of the fund. `total` is what the screen showed; the server refuses if it differs. */
    payFromStack: (sessionIds: string[], total: number) =>
      run(() => send<{ paid: number; skipped: number; backing: BackingResult }>("/api/trip-fund/pay", "POST", { trip, session_ids: sessionIds, total })),
    applyBacking: () => run(() => send<BackingResult>("/api/trip-fund/apply", "POST", { trip })),
  };
}

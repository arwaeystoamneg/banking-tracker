"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { FundEntry, FundEntryCreate, TripRecord } from "@/lib/tripFund";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load (${res.status})`);
  return (await res.json()) as T;
}

async function send(url: string, method: string, body: unknown): Promise<void> {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(data?.message ?? "Couldn't save that. Check your connection and try again.");
  }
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
  return { startedTrips: query.data ?? [], isLoading: query.isLoading, startTrip };
}

export function useTripFund(trip: string) {
  const queryClient = useQueryClient();
  const key = ["trip-fund", trip.toLowerCase()];
  const query = useQuery({
    queryKey: key,
    queryFn: () => getJson<FundEntry[]>(`/api/trip-fund?trip=${encodeURIComponent(trip)}`),
    staleTime: 10_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const add = async (entries: FundEntryCreate[]) => {
    try {
      await send("/api/trip-fund", "POST", entries);
    } finally {
      await refresh();
    }
  };
  const remove = async (entry: FundEntry) => {
    try {
      await send(`/api/trip-fund/${encodeURIComponent(entry.entry_id)}`, "DELETE", { expectedVersion: entry._row_version });
    } finally {
      await refresh();
    }
  };
  return { entries: query.data ?? [], isLoading: query.isLoading, error: query.error, add, remove };
}

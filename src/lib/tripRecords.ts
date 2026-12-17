import "server-only";

import type { z } from "zod";
import type { CrudRepository } from "@/lib/repositories/types";
import {
  fundEntrySchema,
  tripKey,
  tripRecordSchema,
  type FundEntry,
  type FundEntryCreate,
  type TripRecord,
} from "@/lib/tripFund";

type TripCreate = Omit<TripRecord, "trip_key" | "_row_version">;
type TripStore = CrudRepository<TripRecord, TripCreate, Partial<TripCreate>>;
type EntryCreate = Omit<FundEntry, "entry_id" | "_row_version">;
type FundStore = CrudRepository<FundEntry, EntryCreate, Partial<EntryCreate>>;

const globalForTrips = globalThis as unknown as {
  __tripStore?: TripStore;
  __fundStore?: FundStore;
  __tripStoresTest?: { trips: TripStore; fund: FundStore };
};

export function setTripStoresForTests(stores: { trips: TripStore; fund: FundStore } | undefined): void {
  globalForTrips.__tripStoresTest = stores;
}

async function makeStore<T extends { _row_version: number }, C, P>(opts: {
  tab: string;
  table: "trips" | "tripFund";
  idField: string;
  makeId: () => string;
  rowSchema: z.ZodType<T>;
  tabConfigName: "TRIPS_TAB" | "TRIP_FUND_TAB";
}): Promise<CrudRepository<T, C, P>> {
  const { getActiveBackend } = await import("@/lib/repositories");
  if (getActiveBackend() === "sheets") {
    const { createSheetsRepository } = await import("@/lib/repositories/sheets/sheetsRepository");
    const tabs = await import("@/lib/repositories/sheets/tabs");
    return createSheetsRepository<T, C, P>({
      tab: opts.tab,
      tabConfig: tabs[opts.tabConfigName],
      makeId: opts.makeId,
      rowSchema: opts.rowSchema,
    });
  }
  const { createMockRepository } = await import("@/lib/repositories/mock/mockRepository");
  return createMockRepository<T, C, P>({
    tab: opts.tab,
    table: opts.table,
    idField: opts.idField,
    makeId: opts.makeId,
    rowSchema: opts.rowSchema,
  });
}

async function tripStore(): Promise<TripStore> {
  if (globalForTrips.__tripStoresTest) return globalForTrips.__tripStoresTest.trips;
  globalForTrips.__tripStore ??= await makeStore<TripRecord, TripCreate, Partial<TripCreate>>({
    tab: "Trips",
    table: "trips",
    idField: "trip_key",
    makeId: () => {
      throw new Error("Trips are keyed by name");
    },
    rowSchema: tripRecordSchema,
    tabConfigName: "TRIPS_TAB",
  });
  return globalForTrips.__tripStore;
}

async function fundStore(): Promise<FundStore> {
  if (globalForTrips.__tripStoresTest) return globalForTrips.__tripStoresTest.fund;
  globalForTrips.__fundStore ??= await makeStore<FundEntry, EntryCreate, Partial<EntryCreate>>({
    tab: "TripFund",
    table: "tripFund",
    idField: "entry_id",
    makeId: () => `tf_${crypto.randomUUID()}`,
    rowSchema: fundEntrySchema,
    tabConfigName: "TRIP_FUND_TAB",
  });
  return globalForTrips.__fundStore;
}

export async function listTripRecords(): Promise<TripRecord[]> {
  return (await (await tripStore()).list()).filter((trip) => trip.name);
}

/** Starts a trip by name. Starting one that already exists just returns it. */
export async function startTrip(name: string, startedOn: string, startedBy: string): Promise<TripRecord> {
  const repo = await tripStore();
  const key = tripKey(name);
  const existing = await repo.get(key);
  if (existing) return existing;
  return repo.create(
    { name: name.trim(), started_on: startedOn, started_by: startedBy, started_at: new Date().toISOString() },
    key,
  );
}

export async function listFundEntries(trip?: string): Promise<FundEntry[]> {
  const rows = await (await fundStore()).list();
  return trip ? rows.filter((row) => tripKey(row.trip) === tripKey(trip)) : rows;
}

export async function addFundEntry(entry: FundEntryCreate, recordedBy: string): Promise<FundEntry> {
  return (await fundStore()).create({
    ...entry,
    category: entry.kind === "payout" ? entry.category || "Other" : "",
    recorded_by: recordedBy,
    recorded_at: new Date().toISOString(),
  });
}

export async function getFundEntry(id: string): Promise<FundEntry | null> {
  return (await fundStore()).get(id);
}

export async function removeFundEntry(id: string, expectedVersion: number): Promise<void> {
  await (await fundStore()).remove(id, expectedVersion);
}

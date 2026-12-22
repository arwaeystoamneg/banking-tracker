import "server-only";

import type { z } from "zod";
import type { CrudRepository } from "@/lib/repositories/types";
import type { Repositories } from "@/lib/repositories/types";
import type { TeamMember } from "@/lib/auth/types";
import type { Session } from "@/lib/validation/schemas";
import { parseBacking } from "@/lib/backing";
import {
  fundEntrySchema,
  fundLedger,
  fundSessions,
  sharesAsBacking,
  tripKey,
  tripRecordSchema,
  type FundEntry,
  type FundEntryCreate,
  type FundShare,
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

export async function getTripRecord(name: string): Promise<TripRecord | null> {
  return (await tripStore()).get(tripKey(name));
}

/**
 * Starts a trip by name, or updates its fund setting. A trip that only exists through its sessions gets a
 * row the first time its fund setting is changed.
 */
export async function startTrip(
  name: string,
  startedOn: string,
  startedBy: string,
  fundBacks?: boolean,
): Promise<TripRecord> {
  const repo = await tripStore();
  const key = tripKey(name);
  const existing = await repo.get(key);
  if (existing) {
    if (fundBacks === undefined || existing.fund_backs === fundBacks) return existing;
    return repo.update(key, { fund_backs: fundBacks }, existing._row_version);
  }
  return repo.create(
    { name: name.trim(), started_on: startedOn, started_by: startedBy, started_at: new Date().toISOString(), fund_backs: fundBacks ?? false },
    key,
  );
}

export async function listFundEntries(trip?: string): Promise<FundEntry[]> {
  const rows = await (await fundStore()).list();
  return trip ? rows.filter((row) => tripKey(row.trip) === tripKey(trip)) : rows;
}

export async function addFundEntry(entry: FundEntryCreate, recordedBy: string, pending = false): Promise<FundEntry> {
  return (await fundStore()).create({
    ...entry,
    category: entry.kind === "payout" ? entry.category || "Other" : "",
    recorded_by: recordedBy,
    recorded_at: new Date().toISOString(),
    status: pending ? "pending" : "",
  });
}

export async function getFundEntry(id: string): Promise<FundEntry | null> {
  return (await fundStore()).get(id);
}

export async function confirmFundEntry(entry: FundEntry): Promise<FundEntry> {
  return (await fundStore()).update(entry.entry_id, { status: "" }, entry._row_version);
}

export async function removeFundEntry(id: string, expectedVersion: number): Promise<void> {
  await (await fundStore()).remove(id, expectedVersion);
}

/** The backer name a fund owner already goes by in the sheet ("Ray"), so their slips stay one person. */
function backerSpeller(sessions: Session[], team: TeamMember[]) {
  const used = new Map<string, string>();
  for (const session of sessions) for (const share of parseBacking(session.backing)) used.set(share.name.toLowerCase(), share.name);
  return (share: FundShare): string => {
    const id = share.key.startsWith("name:") ? "" : share.key;
    const member = team.find((candidate) => candidate.id === id);
    for (const candidate of [id, member?.name ?? "", share.name]) {
      const found = candidate && used.get(candidate.toLowerCase());
      if (found) return found;
    }
    return member?.name ?? share.name;
  };
}

/** Each session's backers when the fund backs its trip: the owners in their shares when it started. */
export function fundBackingFor(
  trip: string,
  entries: FundEntry[],
  sessions: Session[],
  team: TeamMember[],
): Map<string, string> {
  const { snapshots } = fundLedger(entries, fundSessions(sessions, trip));
  const spell = backerSpeller(sessions, team);
  const out = new Map<string, string>();
  for (const [id, shares] of snapshots) {
    const backing = sharesAsBacking(shares, spell);
    if (backing) out.set(id, backing);
  }
  return out;
}

/** True when a session has any pay slip paid; its backers then stay as they are. */
function anySlipPaid(session: Session): boolean {
  return Boolean(session.payroll_paid_at || session.backer_paid?.trim());
}

/**
 * When the fund backs this trip, sets every unpaid session's backers to the owners' shares when it started, so
 * pay slips go to the owners. Sessions with a slip already paid are left alone. Returns how many changed.
 */
export async function applyFundBacking(trip: string, repos: Repositories, team: TeamMember[]): Promise<{ updated: number; skippedPaid: number }> {
  const record = await getTripRecord(trip);
  if (!record?.fund_backs) return { updated: 0, skippedPaid: 0 };
  const [entries, sessions] = await Promise.all([listFundEntries(trip), repos.sessions.list()]);
  const wanted = fundBackingFor(trip, entries, sessions, team);
  let updated = 0;
  let skippedPaid = 0;
  for (const session of sessions) {
    const backing = wanted.get(session.session_id);
    if (!backing || tripKey(session.trip ?? "") !== tripKey(trip)) continue;
    if (anySlipPaid(session)) {
      if (backing !== session.backing) skippedPaid += 1;
      continue;
    }
    if (backing === session.backing) continue;
    await repos.sessions.update(session.session_id, { backing } as never, session._row_version);
    updated += 1;
  }
  return { updated, skippedPaid };
}

/**
 * The backers a new session on this trip should get from its fund, or "" when the fund doesn't back the trip
 * (or has no owners yet). Used when a session is auto-added to a trip; callers treat any failure as "".
 */
export async function fundBackingForNewSession(trip: string, session: { session_id: string; date: string; time_in: string }, sessions: Session[], team: TeamMember[]): Promise<string> {
  const record = await getTripRecord(trip);
  if (!record?.fund_backs) return "";
  const entries = await listFundEntries(trip);
  const probe = { ...session, trip, buy_in: 0, buy_out: null } as unknown as Session;
  return fundBackingFor(trip, entries, [...sessions, probe], team).get(session.session_id) ?? "";
}

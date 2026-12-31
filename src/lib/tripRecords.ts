import "server-only";

import type { z } from "zod";
import { ConflictError, NotFoundError, type CrudRepository } from "@/lib/repositories/types";
import type { Repositories } from "@/lib/repositories/types";
import type { TeamMember } from "@/lib/auth/types";
import type { PayrollMember, Reimbursement, Session } from "@/lib/validation/schemas";
import { listGhosts, listPeople } from "@/lib/ghostStore";
import { listBackerFees } from "@/lib/backerFeeStore";
import { expenseBacking, feesOf, paysNoCosts, type FeeOf } from "@/lib/backerFees";
import { reimbursementTrip } from "@/lib/reimbursementTrip";
import type { Person } from "@/lib/ghosts";
import { payrollPeople } from "@/lib/payroll";
import { setAsideEntries, stackEntryId } from "@/lib/stackPay";
import { normalizeBacking, parseBacking } from "@/lib/backing";
import {
  CAP, OUT,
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

/**
 * A trip's stored fund entries (every trip's without a name); see listFund for what's set aside too. Money recorded for a ghost that now has an account comes back
 * under the account, so it's one owner; `raw` gives the rows as stored, for backups.
 */
export async function listFundEntries(trip?: string, raw = false): Promise<FundEntry[]> {
  const [stored, ghosts] = await Promise.all([(await fundStore()).list(), raw ? [] : listGhosts()]);
  const linked = new Map(ghosts.filter((ghost) => ghost.linked_id).map((ghost) => [ghost.name.toLowerCase(), ghost.linked_id]));
  const rows = linked.size === 0 ? stored : stored.map((row) => (!row.person_id && linked.has(row.person.toLowerCase()) ? { ...row, person_id: linked.get(row.person.toLowerCase())! } : row));
  return trip ? rows.filter((row) => tripKey(row.trip) === tripKey(trip)) : rows;
}

/** `id` is made by the phone, so sending the same entry again after a lost reply returns the saved one, not a second. */
export async function addFundEntry(entry: FundEntryCreate, recordedBy: string, pending = false, id?: string): Promise<FundEntry> {
  return (await fundStore()).create(
    {
      ...entry,
      person: entry.person ?? "",
      person_id: entry.person_id ?? "",
      note: entry.note ?? "",
      category: entry.kind === "payout" || entry.kind === "shared" ? entry.category || "Other" : entry.kind === "action" && (entry.category === CAP || entry.category === OUT) ? entry.category : "",
      paid_by: entry.kind === "shared" ? normalizeBacking(entry.paid_by ?? "") : "",
      reimbursement_id: entry.kind === "shared" ? (entry.reimbursement_id ?? "") : "",
      session_id: "",
      charges: "",
      action_pct: entry.kind === "action" ? (entry.action_pct ?? 0) : null,
      recorded_by: recordedBy,
      recorded_at: new Date().toISOString(),
      status: pending ? "pending" : "",
    },
    id,
  );
}

/** Records pay or a reimbursement handed over from the fund. A row left over from an undo that didn't finish is replaced. */
export async function addStackPay(entry: FundEntry, recordedBy: string): Promise<FundEntry> {
  const store = await fundStore();
  const { entry_id, _row_version: _version, ...fields } = entry;
  void _version;
  const row = { ...fields, recorded_by: recordedBy, recorded_at: new Date().toISOString() };
  const saved = await store.create(row, entry_id);
  if (saved.recorded_at === row.recorded_at) return saved;
  await store.remove(entry_id, saved._row_version);
  return store.create(row, entry_id);
}

/** The fund entry that paid this session or reimbursement, or null when it was paid outside the fund (or not at all). */
export async function getStackPay(itemId: string): Promise<FundEntry | null> {
  return (await fundStore()).get(stackEntryId(itemId));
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
function backerSpeller(sessions: Session[], team: { id: string; name: string }[]) {
  const used = new Map<string, string>();
  for (const session of sessions) for (const share of parseBacking(session.backing)) used.set(share.name.toLowerCase(), share.name);
  return (share: FundShare): string => {
    const id = share.key.startsWith("name:") ? "" : share.key;
    const known = team.filter((candidate) => candidate.id === id);
    const member = known[0];
    for (const candidate of [id, ...known.map((person) => person.name), share.name]) {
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
  team: { id: string; name: string }[],
  feeOf: FeeOf,
): Map<string, string> {
  const { snapshots } = fundLedger(entries, fundSessions(sessions, trip), paysNoCosts(feeOf));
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

/** Who pays an expense of the trip on a date: its owners who aren't on a fee. The fund's owners if it backs the trip and has any, else the split all its sessions share. */
function tripBackingOn(trip: string, date: string, record: TripRecord | null, entries: FundEntry[], sessions: Session[], team: { id: string; name: string }[], feeOf: FeeOf): string {
  if (record?.fund_backs) {
    const probe = { session_id: "__probe__", date, time_in: "23:59", trip, buy_in: 0, buy_out: null } as unknown as Session;
    const fromFund = fundBackingFor(trip, entries, [...sessions, probe], team, feeOf).get("__probe__");
    if (fromFund) return expenseBacking(fromFund, date, feeOf);
  }
  const splits = new Set(sessions.filter((session) => tripKey(session.trip ?? "") === tripKey(trip)).map((session) => session.backing ?? ""));
  return splits.size === 1 ? expenseBacking([...splits][0], date, feeOf) : "";
}

/** Saves many backer splits, in one write where the store can. A row someone changed meanwhile is skipped, not fatal. */
async function saveBackings(
  repo: Repositories["sessions"] | Repositories["reimbursements"],
  edits: { id: string; patch: { backing: string }; expectedVersion: number }[],
): Promise<number> {
  if (repo.updateMany) return edits.length - (await repo.updateMany(edits as never)).skipped.length;
  let saved = 0;
  for (const { id, patch, expectedVersion } of edits) {
    try {
      await repo.update(id, patch as never, expectedVersion);
      saved += 1;
    } catch (error) {
      if (!(error instanceof ConflictError || error instanceof NotFoundError)) throw error;
    }
  }
  return saved;
}

/** Everything a trip's fund is worked out from. Read once and passed around, so one request sees one state. */
interface FundData {
  entries: FundEntry[];
  records: TripRecord[];
  sessions: Session[];
  reimbursements: Reimbursement[];
  members: PayrollMember[];
  employees: TeamMember[];
  people: Person[];
  feeOf: FeeOf;
}
type FundRepos = Pick<Repositories, "sessions" | "reimbursements" | "payrollMembers">;

async function loadFundData(repos: FundRepos, team: TeamMember[]): Promise<FundData> {
  const [entries, records, sessions, reimbursements, members, fees, people] = await Promise.all([
    listFundEntries(), listTripRecords(), repos.sessions.list(), repos.reimbursements.list(), repos.payrollMembers.list(), listBackerFees(), listPeople(team),
  ]);
  return { entries, records, sessions, reimbursements, members, employees: payrollPeople(team, members), people, feeOf: feesOf(fees, people) };
}

const entriesOf = (data: FundData, trip: string) => data.entries.filter((entry) => tripKey(entry.trip) === tripKey(trip));

/** What a trip has set aside for pay and reimbursements it owes: only when its fund backs it. */
function setAsideOf(data: FundData, trip: string): FundEntry[] {
  if (!data.records.find((record) => record.trip_key === tripKey(trip))?.fund_backs) return [];
  return setAsideEntries({ ...data, trip, entries: entriesOf(data, trip), costFree: paysNoCosts(data.feeOf) });
}

/** A trip's fund (every trip's without a name): its stored entries plus what's set aside now. Use this wherever shares matter. */
export async function listFund(repos: FundRepos, team: TeamMember[], trip?: string): Promise<FundEntry[]> {
  const data = await loadFundData(repos, team);
  if (trip) return [...entriesOf(data, trip), ...setAsideOf(data, trip)];
  return [...data.entries, ...data.records.flatMap((record) => setAsideOf(data, record.name))];
}

/**
 * The entry to store when this session or reimbursement is marked paid, or null when no stack covers it (it's then paid
 * from people's pockets as before). The row given is used over the stored list, which can be a few seconds old.
 */
export async function setAsideFor(item: { session: Session } | { reimbursement: Reimbursement }, repos: FundRepos, team: TeamMember[]): Promise<FundEntry | null> {
  if ("session" in item && !item.session.trip?.trim()) return null;
  const data = await loadFundData(repos, team);
  let trip: string;
  let id: string;
  if ("session" in item) {
    id = item.session.session_id;
    trip = item.session.trip!;
    data.sessions = [...data.sessions.filter((session) => session.session_id !== id), item.session];
  } else {
    id = item.reimbursement.reimbursement_id;
    trip = reimbursementTrip(item.reimbursement, data.sessions);
    data.reimbursements = [...data.reimbursements.filter((row) => row.reimbursement_id !== id), item.reimbursement];
  }
  if (!trip) return null;
  // An entry left behind by an undo that didn't finish isn't a payment.
  data.entries = data.entries.filter((entry) => entry.entry_id !== stackEntryId(id));
  const entry = setAsideOf(data, trip).find((candidate) => candidate.entry_id === stackEntryId(id));
  return entry ? { ...entry, status: "" } : null;
}

/**
 * Brings a trip's backers up to date: when its fund backs it, every unpaid session gets the owners' shares when
 * it started (so its costs go to them); and every still-owed reimbursement that belongs to the trip gets the
 * trip's split on its date (the owners', or the split its sessions share). Paid sessions and paid
 * reimbursements keep their backers. Returns how many changed, and how many changed underneath and were skipped.
 */
export async function applyFundBacking(trip: string, repos: Repositories, team: TeamMember[]): Promise<{ updated: number; skippedPaid: number; reimbursements: number; missed: number }> {
  const data = await loadFundData(repos, team);
  const record = data.records.find((candidate) => candidate.trip_key === tripKey(trip)) ?? null;
  const { sessions, reimbursements } = data;
  const stored = entriesOf(data, trip);
  let skippedPaid = 0;
  // What's set aside for one session changes the shares, and so the backers, of the ones after it: repeat until it settles.
  for (let pass = 0; pass < 6; pass += 1) {
    const entries = [...stored, ...setAsideOf(data, trip)];
    let changed = false;
    skippedPaid = 0;
    if (record?.fund_backs) {
      const wanted = fundBackingFor(trip, entries, data.sessions, data.people, data.feeOf);
      data.sessions = data.sessions.map((session) => {
        const backing = wanted.get(session.session_id);
        if (!backing || backing === session.backing || tripKey(session.trip ?? "") !== tripKey(trip)) return session;
        if (anySlipPaid(session)) {
          skippedPaid += 1;
          return session;
        }
        changed = true;
        return { ...session, backing };
      });
    }
    data.reimbursements = data.reimbursements.map((item) => {
      // A reimbursement someone has already paid part of keeps its split.
      if (item.status !== "owed" || item.backer_paid?.trim() || tripKey(reimbursementTrip(item, data.sessions)) !== tripKey(trip)) return item;
      const backing = tripBackingOn(trip, item.date, record, entries, data.sessions, data.people, data.feeOf);
      if (!backing || backing === item.backing) return item;
      changed = true;
      return { ...item, backing };
    });
    if (!changed) break;
  }
  const sessionEdits = data.sessions.flatMap((session, index) =>
    session.backing === sessions[index].backing ? [] : [{ id: session.session_id, patch: { backing: session.backing }, expectedVersion: session._row_version }],
  );
  const reimbursementEdits = data.reimbursements.flatMap((item, index) =>
    item.backing === reimbursements[index].backing ? [] : [{ id: item.reimbursement_id, patch: { backing: item.backing }, expectedVersion: item._row_version }],
  );
  const updated = await saveBackings(repos.sessions, sessionEdits);
  const changedReimbursements = await saveBackings(repos.reimbursements, reimbursementEdits);
  const missed = sessionEdits.length - updated + (reimbursementEdits.length - changedReimbursements);
  return { updated, skippedPaid, reimbursements: changedReimbursements, missed };
}

/** The backers a new reimbursement gets from the trip it belongs to, or "" (callers treat any failure as ""). */
export async function tripBackingForReimbursement(
  item: Pick<Reimbursement, "session_id" | "payee" | "payee_id" | "date">,
  repos: FundRepos,
  team: TeamMember[],
): Promise<string> {
  const trip = reimbursementTrip(item, await repos.sessions.list());
  if (!trip) return "";
  const data = await loadFundData(repos, team);
  const record = data.records.find((candidate) => candidate.trip_key === tripKey(trip)) ?? null;
  return tripBackingOn(trip, item.date, record, [...entriesOf(data, trip), ...setAsideOf(data, trip)], data.sessions, data.people, data.feeOf);
}

/**
 * The backers a new session on this trip should get from its fund, or "" when the fund doesn't back the trip
 * (or has no owners yet). Used when a session is auto-added to a trip; callers treat any failure as "".
 */
export async function fundBackingForNewSession(trip: string, session: { session_id: string; date: string; time_in: string }, repos: FundRepos, team: TeamMember[]): Promise<string> {
  const record = await getTripRecord(trip);
  if (!record?.fund_backs) return "";
  const data = await loadFundData(repos, team);
  const probe = { ...session, trip, buy_in: 0, buy_out: null } as unknown as Session;
  return fundBackingFor(trip, [...entriesOf(data, trip), ...setAsideOf(data, trip)], [...data.sessions, probe], data.people, data.feeOf).get(session.session_id) ?? "";
}

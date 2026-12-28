import "server-only";

import type { CrudRepository } from "@/lib/repositories/types";
import { backerFeeSchema, DEFAULT_BACKER_FEE, feesOf, type BackerFee, type BackerFeeInput } from "@/lib/backerFees";
import { listGhosts } from "@/lib/ghostStore";
import { personKeyOf, withGhostNames, type Person } from "@/lib/ghosts";
import { cardroomToday } from "@/lib/dates";

type FeeCreate = Omit<BackerFee, "fee_id" | "_row_version">;
type FeeStore = CrudRepository<BackerFee, FeeCreate, Partial<FeeCreate>>;
const globalForFees = globalThis as unknown as { __feeStore?: FeeStore; __feeTest?: FeeStore };

export function setBackerFeeStoreForTests(store: FeeStore | undefined): void {
  globalForFees.__feeTest = store;
}

async function store(): Promise<FeeStore> {
  if (globalForFees.__feeTest) return globalForFees.__feeTest;
  if (globalForFees.__feeStore) return globalForFees.__feeStore;
  const makeId = () => `bf_${crypto.randomUUID()}`;
  const { getActiveBackend } = await import("@/lib/repositories");
  if (getActiveBackend() === "sheets") {
    const { createSheetsRepository } = await import("@/lib/repositories/sheets/sheetsRepository");
    const { BACKER_FEES_TAB } = await import("@/lib/repositories/sheets/tabs");
    globalForFees.__feeStore = createSheetsRepository<BackerFee, FeeCreate, Partial<FeeCreate>>({
      tab: "BackerFees",
      tabConfig: BACKER_FEES_TAB,
      makeId,
      rowSchema: backerFeeSchema,
    });
  } else {
    const { createMockRepository } = await import("@/lib/repositories/mock/mockRepository");
    globalForFees.__feeStore = createMockRepository<BackerFee, FeeCreate, Partial<FeeCreate>>({
      tab: "BackerFees",
      table: "backerFees",
      idField: "fee_id",
      makeId,
      rowSchema: backerFeeSchema,
    });
  }
  return globalForFees.__feeStore;
}

export async function listBackerFees(): Promise<BackerFee[]> {
  return (await store()).list();
}

/** Sets someone's fee from a date on. The same person and date twice updates that row. */
export async function setBackerFee(input: BackerFeeInput, setBy: string, people: Person[] = []): Promise<BackerFee> {
  const repo = await store();
  const keyOf = personKeyOf(people);
  const same = (await (repo.listFresh ?? repo.list)()).find(
    (row) =>
      row.from_date === input.from_date && keyOf(row.person_id || row.person) === keyOf(input.person_id || input.person),
  );
  const fields = { ...input, set_by: setBy, set_at: new Date().toISOString() };
  return same ? repo.update(same.fee_id, fields, same._row_version) : repo.create(fields);
}

/**
 * Keeps the fee in step with the role: a new backer starts on the default fee (for everything, if they never had one),
 * and someone who stops being a backer pays their share like any owner from today.
 */
export async function syncFeeWithRole(person: { id: string; name: string }, isBacker: boolean, setBy: string): Promise<void> {
  const [rows, ghosts] = await Promise.all([listBackerFees(), listGhosts()]);
  const people = withGhostNames([person], ghosts);
  const keyOf = personKeyOf(people);
  const today = cardroomToday();
  const fee = feesOf(rows, people)(person.id, today);
  if (isBacker === Boolean(fee)) return;
  const known = rows.some((row) => [row.person_id, row.person].some((value) => value && keyOf(value) === person.id.toLowerCase()));
  await setBackerFee({ person_id: person.id, person: person.name, from_date: known ? today : "", fee_per_hour: isBacker ? DEFAULT_BACKER_FEE : null }, setBy, people);
}

/** When a ghost with its own fee goes to an account, that history replaces the default the account was given. */
export async function adoptGhostFee(ghostName: string, accountId: string): Promise<void> {
  const repo = await store();
  const rows = await (repo.listFresh ?? repo.list)();
  if (!rows.some((row) => !row.person_id && row.person.toLowerCase() === ghostName.toLowerCase())) return;
  for (const row of rows.filter((candidate) => candidate.person_id.toLowerCase() === accountId.toLowerCase())) await repo.remove(row.fee_id, row._row_version);
}

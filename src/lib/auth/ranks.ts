import "server-only";

import { z } from "zod";
import type { CrudRepository } from "@/lib/repositories/types";
import {
  CONFIGURED_ACCOUNT_ROLES,
  isAccountRole,
  isOwner,
  OWNER_ACCOUNT_ID,
  type AuthUser,
  type ConfiguredAccountRole,
  type TeamMember,
} from "@/lib/auth/types";

/**
 * Ranks Ray sets from the app's Ranks menu, stored in the sheet's `Ranks` tab: a role that overrides the
 * account's own (APP_USERS_JSON or sign-up), and `frozen`. A frozen person can still sign in, but sees nothing
 * of the tracker and the API refuses them; their sessions, pay, loans and everything else stay as they are.
 * No row means the account's own role, not frozen. Like Admins, never written through the generic data API.
 */

export const rankSchema = z.object({
  account_id: z.string().trim().min(1),
  name: z.string().default(""),
  role: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.enum(["", ...CONFIGURED_ACCOUNT_ROLES]).catch(""),
  ),
  frozen: z.boolean().default(false),
  updated_by: z.string().default(""),
  updated_at: z.string().default(""),
  _row_version: z.number().int().positive(),
});

export type Rank = z.infer<typeof rankSchema>;
type RankCreate = Omit<Rank, "account_id" | "_row_version">;
type RankPatch = Partial<RankCreate>;
type RanksStore = CrudRepository<Rank, RankCreate, RankPatch>;

const globalForRanks = globalThis as unknown as { __ranksStore?: RanksStore; __ranksTest?: RanksStore };

export function setRanksStoreForTests(store: RanksStore | undefined): void {
  globalForRanks.__ranksTest = store;
  lastRanks = new Map();
}

async function store(): Promise<RanksStore> {
  if (globalForRanks.__ranksTest) return globalForRanks.__ranksTest;
  if (globalForRanks.__ranksStore) return globalForRanks.__ranksStore;
  const noId = () => {
    throw new Error("Ranks are keyed by account id");
  };
  const { getActiveBackend } = await import("@/lib/repositories");
  if (getActiveBackend() === "sheets") {
    const { createSheetsRepository } = await import("@/lib/repositories/sheets/sheetsRepository");
    const { RANKS_TAB } = await import("@/lib/repositories/sheets/tabs");
    globalForRanks.__ranksStore = createSheetsRepository<Rank, RankCreate, RankPatch>({
      tab: "Ranks",
      tabConfig: RANKS_TAB,
      makeId: noId,
      rowSchema: rankSchema,
    });
  } else {
    const { createMockRepository } = await import("@/lib/repositories/mock/mockRepository");
    globalForRanks.__ranksStore = createMockRepository<Rank, RankCreate, RankPatch>({
      tab: "Ranks",
      table: "ranks",
      idField: "account_id",
      makeId: noId,
      rowSchema: rankSchema,
    });
  }
  return globalForRanks.__ranksStore;
}

const normalize = (id: string) => id.trim().toLowerCase();

/** Account id → rank row. Shared few-seconds-old read. */
export async function listRanks(): Promise<Map<string, Rank>> {
  return new Map((await (await store()).list()).map((rank) => [normalize(rank.account_id), rank]));
}

let lastRanks = new Map<string, Rank>();

/** Ranks, or the last ones read (none on a new server) when the tab can't be read: a failed read never changes anyone's role or blocks logging. */
async function ranksOrEmpty(): Promise<Map<string, Rank>> {
  try {
    lastRanks = await listRanks();
    return lastRanks;
  } catch (error) {
    // The last ranks this server read, so a failed read doesn't hand a backer or a frozen person their old access.
    console.error("Could not read ranks; using the last ones read", error);
    return lastRanks;
  }
}

/** Applies Ray's rank to a signed-in person. Never to Ray, the shared admin login, the demo or a pending sign-up. */
export async function withRank(user: AuthUser): Promise<AuthUser> {
  if (!isAccountRole(user.role) || user.pending || isOwner(user)) return user;
  const rank = (await ranksOrEmpty()).get(normalize(user.userId));
  if (!rank) return user;
  return {
    ...user,
    ...(rank.role ? { role: rank.role } : {}),
    ...(rank.frozen ? { frozen: true, admin: false } : {}),
  };
}

/** The team with Ray's role overrides, so payroll finds employees by their current rank. Frozen people stay listed. */
export async function teamWithRanks(team: TeamMember[]): Promise<TeamMember[]> {
  const ranks = await ranksOrEmpty();
  if (ranks.size === 0) return team;
  return team.map((member) => {
    const rank = ranks.get(normalize(member.id));
    return rank?.role && member.id !== OWNER_ACCOUNT_ID ? { ...member, role: rank.role } : member;
  });
}

export async function setRank(
  id: string,
  name: string,
  change: { role?: ConfiguredAccountRole; frozen?: boolean },
  updatedBy: string,
): Promise<void> {
  const accountId = normalize(id);
  if (accountId === OWNER_ACCOUNT_ID) return;
  const repo = await store();
  const stamp = { updated_by: updatedBy, updated_at: new Date().toISOString() };
  // The row listRanks uses for this person (the last one), however its id was typed in the sheet.
  const existing = (await (repo.listFresh ?? repo.list)()).findLast((rank) => normalize(rank.account_id) === accountId);
  if (existing) {
    await repo.update(existing.account_id, { ...change, name, ...stamp }, existing._row_version);
  } else {
    await repo.create({ name, role: change.role ?? "", frozen: change.frozen ?? false, ...stamp }, accountId);
  }
}

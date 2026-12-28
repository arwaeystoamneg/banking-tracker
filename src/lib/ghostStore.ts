import "server-only";

import type { CrudRepository } from "@/lib/repositories/types";
import { NotFoundError } from "@/lib/repositories/types";
import { InputError } from "@/lib/auth/session";
import type { TeamMember } from "@/lib/auth/types";
import { ghostSchema, withGhostNames, type Ghost, type Person } from "@/lib/ghosts";

type GhostCreate = Omit<Ghost, "ghost_id" | "_row_version">;
type GhostStore = CrudRepository<Ghost, GhostCreate, Partial<GhostCreate>>;
const globalForGhosts = globalThis as unknown as { __ghostStore?: GhostStore; __ghostTest?: GhostStore };

export function setGhostStoreForTests(store: GhostStore | undefined): void {
  globalForGhosts.__ghostTest = store;
}

async function store(): Promise<GhostStore> {
  if (globalForGhosts.__ghostTest) return globalForGhosts.__ghostTest;
  if (globalForGhosts.__ghostStore) return globalForGhosts.__ghostStore;
  const makeId = () => `gb_${crypto.randomUUID()}`;
  const { getActiveBackend } = await import("@/lib/repositories");
  if (getActiveBackend() === "sheets") {
    const { createSheetsRepository } = await import("@/lib/repositories/sheets/sheetsRepository");
    const { GHOST_BACKERS_TAB } = await import("@/lib/repositories/sheets/tabs");
    globalForGhosts.__ghostStore = createSheetsRepository<Ghost, GhostCreate, Partial<GhostCreate>>({ tab: "GhostBackers", tabConfig: GHOST_BACKERS_TAB, makeId, rowSchema: ghostSchema });
  } else {
    const { createMockRepository } = await import("@/lib/repositories/mock/mockRepository");
    globalForGhosts.__ghostStore = createMockRepository<Ghost, GhostCreate, Partial<GhostCreate>>({ tab: "GhostBackers", table: "ghostBackers", idField: "ghost_id", makeId, rowSchema: ghostSchema });
  }
  return globalForGhosts.__ghostStore;
}

export async function listGhosts(): Promise<Ghost[]> {
  return (await (await store()).list()).filter((ghost) => ghost.name);
}

async function freshGhosts(): Promise<Ghost[]> {
  const repo = await store();
  return (await (repo.listFresh ?? repo.list)()).filter((ghost) => ghost.name);
}

/** The team, with assigned ghosts' names under their account. */
export async function listPeople(team: TeamMember[]): Promise<Person[]> {
  return withGhostNames(team, await listGhosts());
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function createGhost(name: string, team: TeamMember[], by: string): Promise<Ghost> {
  if (team.some((person) => same(person.name, name) || same(person.id, name)) || same(name, "ray")) throw new InputError("Someone with an account already has that name. Use their account instead.");
  if ((await freshGhosts()).some((ghost) => same(ghost.name, name))) throw new InputError("There's already a ghost backer with that name");
  return (await store()).create({ name, linked_id: "", created_by: by, created_at: new Date().toISOString(), linked_by: "", linked_at: "" });
}

/** The ghost if it can be given to `accountId`, or a readable refusal. */
export async function assignableGhost(ghostId: string, accountId: string): Promise<Ghost> {
  const ghosts = await freshGhosts();
  const ghost = ghosts.find((row) => row.ghost_id === ghostId);
  if (!ghost) throw new NotFoundError("GhostBackers", ghostId);
  if (ghost.linked_id && ghost.linked_id !== accountId) throw new InputError(`${ghost.name} already belongs to another account`);
  return ghost;
}

/** Hands a ghost's portfolio to an account. The fee it has been on replaces the one the account started with. */
export async function assignGhost(ghostId: string, accountId: string, by: string): Promise<Ghost> {
  const id = accountId.trim().toLowerCase();
  const ghost = await assignableGhost(ghostId, id);
  if (ghost.linked_id === id) return ghost;
  const saved = await (await store()).update(ghost.ghost_id, { linked_id: id, linked_by: by, linked_at: new Date().toISOString() }, ghost._row_version);
  const { adoptGhostFee } = await import("@/lib/backerFeeStore");
  await adoptGhostFee(ghost.name, id);
  return saved;
}

export async function unassignGhost(ghostId: string, by: string): Promise<Ghost> {
  const ghost = (await freshGhosts()).find((row) => row.ghost_id === ghostId);
  if (!ghost) throw new NotFoundError("GhostBackers", ghostId);
  return (await store()).update(ghost.ghost_id, { linked_id: "", linked_by: by, linked_at: new Date().toISOString() }, ghost._row_version);
}

export async function removeGhost(ghost: Ghost): Promise<void> {
  await (await store()).remove(ghost.ghost_id, ghost._row_version);
}

import { afterEach, describe, expect, it } from "vitest";
import { setRank, setRanksStoreForTests, teamWithRanks, withRank, type Rank } from "@/lib/auth/ranks";
import { isAdmin, isPrivilegedUser, type AuthUser } from "@/lib/auth/types";
import type { CrudRepository } from "@/lib/repositories/types";

type Store = CrudRepository<Rank, Omit<Rank, "account_id" | "_row_version">, Partial<Rank>>;

function memoryStore(): Store {
  const rows: Rank[] = [];
  return {
    async list() {
      return rows.map((row) => ({ ...row }));
    },
    async get(id) {
      return rows.find((row) => row.account_id === id) ?? null;
    },
    async create(data, id) {
      const row = { ...data, account_id: id!, _row_version: 1 } as Rank;
      rows.push(row);
      return row;
    },
    async update(id, patch, version) {
      const row = rows.find((candidate) => candidate.account_id === id)!;
      if (row._row_version !== version) throw new Error("conflict");
      Object.assign(row, patch, { _row_version: version + 1 });
      return { ...row };
    },
    async remove() {
      throw new Error("unused");
    },
  };
}

const ray: AuthUser = { role: "individual", userId: "ray", name: "Ray Tang" };
const damon: AuthUser = { role: "employee", userId: "damon", name: "Damon" };
const team = [
  { id: "ray", name: "Ray Tang", role: "individual" as const },
  { id: "damon", name: "Damon", role: "employee" as const },
];

afterEach(() => setRanksStoreForTests(undefined));

describe("ranks", () => {
  it("Ray's role change overrides the account's own, for the person and for payroll's team list", async () => {
    setRanksStoreForTests(memoryStore());
    expect(await withRank(damon)).toEqual(damon);
    await setRank("Damon", "Damon", { role: "individual" }, "Ray Tang");
    expect(await withRank(damon)).toMatchObject({ role: "individual", userId: "damon" });
    expect((await teamWithRanks(team)).find((member) => member.id === "damon")?.role).toBe("individual");
    await setRank("damon", "Damon", { role: "employee" }, "Ray Tang");
    expect((await withRank(damon)).role).toBe("employee");
  });

  it("frozen keeps the account but takes every power away, admin included", async () => {
    setRanksStoreForTests(memoryStore());
    await setRank("damon", "Damon", { frozen: true }, "Ray Tang");
    const frozen = await withRank({ ...damon, admin: true });
    expect(frozen).toMatchObject({ userId: "damon", role: "employee", frozen: true, admin: false });
    expect(isAdmin({ ...frozen, admin: true })).toBe(false);
    expect(isPrivilegedUser(frozen)).toBe(false);
    // Still on the team (their sessions and pay stay).
    expect((await teamWithRanks(team)).map((member) => member.id)).toEqual(["ray", "damon"]);

    await setRank("damon", "Damon", { frozen: false }, "Ray Tang");
    expect((await withRank(damon)).frozen).toBeUndefined();
  });

  it("never touches Ray, the demo or a pending sign-up", async () => {
    setRanksStoreForTests(memoryStore());
    await setRank("ray", "Ray Tang", { frozen: true, role: "employee" }, "x");
    expect(await withRank(ray)).toEqual(ray);
    const pending: AuthUser = { role: "demo", userId: "pending_x", name: "X", registered: true, pending: true };
    expect(await withRank(pending)).toEqual(pending);
  });

  it("an unreadable Ranks tab changes nobody", async () => {
    setRanksStoreForTests({ ...memoryStore(), list: async () => Promise.reject(new Error("quota")) });
    expect(await withRank(damon)).toEqual(damon);
    expect(await teamWithRanks(team)).toEqual(team);
  });
});

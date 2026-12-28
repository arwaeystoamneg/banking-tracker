import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentFees, feesOf, maskFees, paidThrough, paysNoCosts, type BackerFee } from "@/lib/backerFees";
import { ghostNameSchema, personKeyOf, withGhostNames, type Ghost } from "@/lib/ghosts";
import { investmentsOf, investors, type InvestmentData } from "@/lib/investments";
import { fundLedger, type FundEntry } from "@/lib/tripFund";
import { sessionSchema } from "@/lib/validation/schemas";

vi.mock("server-only", () => ({}));

const ghost = (linked_id = ""): Ghost => ({ ghost_id: "g1", name: "Harry", linked_id, created_by: "Ray", created_at: "", linked_by: "", linked_at: "", _row_version: 1 });
const team = [{ id: "ray", name: "Ray Tang" }, { id: "hz", name: "Harold Z" }];
const fee = (person: string, person_id: string, fee_per_hour: number): BackerFee => ({ fee_id: person, person, person_id, from_date: "", fee_per_hour, set_by: "", set_at: "", _row_version: 1 });
const entry = (person: string, person_id: string, amount: number, at: string): FundEntry => ({
  entry_id: person + at, trip: "T", date: "2026-12-26", kind: "contribution", person, person_id, amount, category: "", note: "", recorded_by: "Ray", recorded_at: at, status: "", paid_by: "", reimbursement_id: "", _row_version: 1,
});

describe("ghost names", () => {
  it("resolve to the account only once assigned", () => {
    expect(personKeyOf(withGhostNames(team, [ghost()]))("Harry")).toBe("harry");
    const key = personKeyOf(withGhostNames(team, [ghost("hz")]));
    expect([key("harry"), key("Harold Z"), key("HZ")]).toEqual(["hz", "hz", "hz"]);
  });
  it("refuse characters the split cells use", () => {
    for (const bad of ["", "  ", "A|B", "A:5", "A@b", "--"]) expect(ghostNameSchema.safeParse(bad).success, bad).toBe(false);
    expect(ghostNameSchema.parse("  Harry   P ")).toBe("Harry P");
  });
  it("carry their fee to the account", () => {
    const people = withGhostNames(team, [ghost("hz")]);
    expect(feesOf([fee("Harry", "", 70)], people)("Harold Z", "2026-12-28")?.toNumber()).toBe(70);
    expect(feesOf([fee("Harry", "", 70)], team)("Harold Z", "2026-12-28")).toBeNull();
    expect(currentFees([fee("Harry", "", 70)], "2026-12-28", people)).toEqual([{ person: "Harold Z", person_id: "hz", fee: 70, from: "" }]);
  });
});

describe("a ghost's portfolio", () => {
  const data = (linked: string): InvestmentData => {
    const people = withGhostNames(team, linked ? [ghost(linked)] : []);
    return {
      sessions: [sessionSchema.parse({ session_id: "a", date: "2026-12-27", casino: "M8trix", buy_in: 1000, buy_out: 2000, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Damon", logged_at: "2026-12-27T00:00:00Z", owner_id: "damon", trip: "", backing: "Ray Tang:80|Harry:20", _row_version: 1 })],
      reimbursements: [], members: [], employees: [],
      fundEntries: [entry("Harry", linked, 5000, "2026-12-26T00:00:00Z")],
      feeOf: feesOf([fee("Harry", "", 70)], people),
    };
  };
  it("is the same before and after it's assigned, and listed once", () => {
    const before = investmentsOf({ id: "", name: "Harry" }, "2026-12-28", data(""));
    const after = investmentsOf({ id: "hz", name: "Harold Z", aliases: ["Harry"] }, "2026-12-28", data("hz"));
    expect(before.totals.putIn).toBe(5000);
    expect(before.totals.result).toBe(200);
    expect(after.totals).toEqual(before.totals);
    expect(investors(data("hz"), withGhostNames(team, [ghost("hz")])).filter((p) => p.id === "hz" || p.name === "Harry")).toEqual([{ id: "hz", name: "Harold Z" }]);
  });
  it("isn't visible to an account it wasn't assigned to", () => {
    const other = investmentsOf({ id: "hz", name: "Harold Z", aliases: [] }, "2026-12-28", data(""));
    expect(other.stakes).toEqual([]);
    expect(other.totals.putIn).toBe(0);
  });
});

describe("bugs found on 2026-12-28", () => {
  it("counts both shares when a session was split between someone and the ghost that became theirs", () => {
    const people = withGhostNames(team, [ghost("hz")]);
    const session = sessionSchema.parse({ session_id: "a", date: "2026-12-27", casino: "M8trix", buy_in: 1000, buy_out: 2000, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Damon", logged_at: "", owner_id: "damon", trip: "", backing: "Ray Tang:50|Harry:20|Harold Z:30", _row_version: 1 });
    const mine = investmentsOf({ id: "hz", name: "Harold Z", aliases: ["Harry"] }, "2026-12-28", { sessions: [session], reimbursements: [], members: [], employees: [], fundEntries: [], feeOf: feesOf([], people) });
    expect(mine.totals.result).toBe(500);
    expect(mine.stakes.map((s) => s.pct)).toEqual([50]);
  });
  it("finds the last session someone has paid for", () => {
    const row = (date: string, backer_paid: string, payroll_paid_at = "") => ({ date, backing: "Ray:50|Harry:50", backer_paid, payroll_paid_at });
    const isHarry = (name: string) => name === "Harry";
    expect(paidThrough([row("2026-12-20", "Harry@x"), row("2026-12-22", "Ray@x"), row("2026-12-24", "")], isHarry)).toBe("2026-12-20");
    expect(paidThrough([row("2026-12-21", "", "2026-12-22T00:00:00Z")], isHarry)).toBe("2026-12-21");
    expect(paidThrough([row("2026-12-24", "")], isHarry)).toBe("");
  });
  it("masked fees hide the rate but give the same fund shares", () => {
    const people = withGhostNames(team, [ghost("hz")]);
    const rows = [fee("Harry", "", 70)];
    const masked = maskFees(rows, people);
    expect(JSON.stringify(masked)).not.toContain("70");
    const entries = [entry("Ray Tang", "ray", 8000, "1"), entry("Harold Z", "hz", 2000, "2"), { ...entry("", "", 500, "3"), kind: "payout" as const, category: "Hotel" }];
    const worth = (paysNo: ReturnType<typeof paysNoCosts>) => fundLedger(entries, [], paysNo).summary.members.map((m) => m.dueBack.toNumber());
    // Without the ghost list, as an employee's phone sees it.
    expect(worth(paysNoCosts(feesOf(masked, team)))).toEqual(worth(paysNoCosts(feesOf(rows, people))));
    expect(worth(paysNoCosts(feesOf(masked, team)))[1]).toBe(2000);
  });
});

describe("ghost store", () => {
  const rows: Ghost[] = [];
  beforeEach(async () => {
    rows.length = 0;
    const { setGhostStoreForTests } = await import("@/lib/ghostStore");
    setGhostStoreForTests({
      list: async () => [...rows],
      create: async (input: object) => { const row = { ...input, ghost_id: `g${rows.length}`, _row_version: 1 } as Ghost; rows.push(row); return row; },
      update: async (id: string, patch: object) => { const i = rows.findIndex((row) => row.ghost_id === id); rows[i] = { ...rows[i], ...patch }; return rows[i]; },
    } as never);
    const { setBackerFeeStoreForTests } = await import("@/lib/backerFeeStore");
    setBackerFeeStoreForTests({ list: async () => [] } as never);
  });
  afterEach(async () => {
    (await import("@/lib/ghostStore")).setGhostStoreForTests(undefined);
    (await import("@/lib/backerFeeStore")).setBackerFeeStoreForTests(undefined);
  });
  it("refuses an account's name and a second ghost of the same name", async () => {
    const { createGhost } = await import("@/lib/ghostStore");
    await expect(createGhost("harold z", team as never, "Ray")).rejects.toThrow(/already has that name/);
    await createGhost("Harry", team as never, "Ray");
    await expect(createGhost("HARRY", team as never, "Ray")).rejects.toThrow(/already a ghost/);
  });
  it("gives a ghost to one account at a time", async () => {
    const { createGhost, assignGhost, unassignGhost } = await import("@/lib/ghostStore");
    const made = await createGhost("Harry", team as never, "Ray");
    expect((await assignGhost(made.ghost_id, "HZ", "Ray")).linked_id).toBe("hz");
    await expect(assignGhost(made.ghost_id, "ray", "Ray")).rejects.toThrow(/another account/);
    await unassignGhost(made.ghost_id, "Ray");
    expect((await assignGhost(made.ghost_id, "ray", "Ray")).linked_id).toBe("ray");
  });
});

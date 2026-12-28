import { beforeEach, describe, expect, it, vi } from "vitest";
import { feesOf, paysNoCosts, type BackerFee } from "@/lib/backerFees";
import { investmentsOf } from "@/lib/investments";
import { planStackPay, stackEntryId, type StackData } from "@/lib/stackPay";
import { fundEntryCreateSchema, fundLedger, fundSessions, parseCharges, type FundEntry } from "@/lib/tripFund";
import { payrollMemberSchema, sessionSchema, type Session } from "@/lib/validation/schemas";

vi.mock("server-only", () => ({}));

const people = [{ id: "ray", name: "Ray" }, { id: "agni", name: "Shiva Oswal" }, { id: "kev", name: "Kevin" }];
const damon = { id: "damon", name: "Damon", role: "employee" as const };
const fee: BackerFee = { fee_id: "f", person: "Kevin", person_id: "kev", from_date: "", fee_per_hour: 85, set_by: "", set_at: "", _row_version: 1 };
const feeOf = feesOf([fee], people);
const costFree = paysNoCosts(feeOf);
const member = payrollMemberSchema.parse({ membership_id: "m", member_id: "damon", member_name: "Damon", hourly_rate: 60, overtime_rate: 90, _row_version: 1 });
const put = (person: string, person_id: string, amount: number): FundEntry => ({
  entry_id: `c-${person}`, trip: "T", date: "2026-12-26", kind: "contribution", person, person_id, amount, category: "", note: "", recorded_by: "Ray", recorded_at: `2026-12-26T00:00:0${person.length}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1,
});
const played = (extra: Partial<Session> = {}) =>
  sessionSchema.parse({ session_id: "s1", date: "2026-12-27", casino: "M8trix", buy_in: 1000, buy_out: 1000, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Damon", logged_at: "", owner_id: "damon", trip: "T", backing: "Ray:42.44|Shiva Oswal:42.45|Kevin:15.11", _row_version: 1, ...extra });
const data = (extra: Partial<StackData> = {}): StackData => ({
  trip: "T", sessions: [played()], entries: [put("Ray", "ray", 4244), put("Shiva Oswal", "agni", 4245), put("Kevin", "kev", 1511)], employees: [damon], members: [member], people, feeOf, costFree, date: "2026-12-28", ...extra,
});
const worth = (summary: { members: { key: string; dueBack: { toNumber(): number } }[] }) => Object.fromEntries(summary.members.map((m) => [m.key, Math.round(m.dueBack.toNumber() * 100) / 100]));

describe("pay from stack", () => {
  it("takes the fee from the backer, wages from the owners, and leaves the leftover in the fund", () => {
    const plan = planStackPay(data());
    expect(plan.problem).toBe("");
    expect(plan.total.toNumber()).toBe(300);
    const charges = parseCharges(plan.entries[0].charges);
    expect(charges.get("kev")!.toNumber()).toBe(64.22);
    expect([...charges.values()].reduce((a, b) => a + b.toNumber(), 0)).toBeCloseTo(300, 10);
    expect(plan.after.balance.toNumber()).toBe(9700);
    expect(worth(plan.after).kev).toBe(1446.78);
    expect(worth(plan.after).ray + worth(plan.after).agni).toBeCloseTo(9700 - 1446.78, 2);
    expect(plan.after.members.reduce((sum, m) => sum + m.share.toNumber(), 0)).toBeCloseTo(1, 12);
  });

  it("only changes the shares of sessions after the payment", () => {
    const plan = planStackPay(data());
    const sessions = [played(), played({ session_id: "same-day", date: "2026-12-28" }), played({ session_id: "later", date: "2026-12-29" })];
    const { snapshots } = fundLedger([...data().entries, ...plan.entries], fundSessions(sessions, "T"), costFree);
    const kev = (id: string) => snapshots.get(id)!.find((s) => s.key === "kev")!.pct;
    expect(kev("s1")).toBeCloseTo(15.11, 10);
    expect(kev("same-day")).toBeCloseTo(15.11, 10);
    expect(kev("later")).toBeCloseTo((1446.78 / 9700) * 100, 6);
  });

  it("refuses paid, part-paid, unbacked, outsider-backed and unaffordable sessions", () => {
    expect(planStackPay(data({ sessions: [played({ payroll_paid_at: "2026-12-28T00:00:00Z" })] })).bills).toEqual([]);
    expect(planStackPay(data({ sessions: [played({ backer_paid: "Ray@x" })] })).blocked[0].reason).toContain("already paid");
    expect(planStackPay(data({ sessions: [played({ backing: "" })] })).blocked[0].reason).toContain("nobody");
    expect(planStackPay(data({ sessions: [played({ backing: "Ray:50|Zed:50" })] })).blocked[0].reason).toContain("Zed");
    expect(planStackPay(data({ entries: [put("Ray", "ray", 100), put("Shiva Oswal", "agni", 100), put("Kevin", "kev", 50)] })).problem).toContain("enough");
    expect(planStackPay(data({ entries: [put("Ray", "ray", 9000), put("Shiva Oswal", "agni", 4245), put("Kevin", "kev", 10)] })).problem).toContain("stake");
  });

  it("counts each cost once in a person's investments", () => {
    const plan = planStackPay(data());
    const paid = played({ payroll_paid_at: "2026-12-28T00:00:00Z", backer_paid: "Ray@x|Shiva Oswal@x|Kevin@x" });
    const base = { reimbursements: [], members: [member], employees: [damon], feeOf };
    for (const person of people) {
      const pocket = investmentsOf(person, "2026-12-28", { ...base, sessions: [paid], fundEntries: data().entries });
      const stack = investmentsOf(person, "2026-12-28", { ...base, sessions: [paid], fundEntries: [...data().entries, ...plan.entries] });
      expect(stack.totals.net, person.name).toBeCloseTo(pocket.totals.net, 2);
      expect(stack.totals.result).toBeCloseTo(0, 2);
      expect(stack.totals.worth - stack.totals.putIn, person.name).toBeCloseTo(stack.totals.net, 2);
      expect(stack.stakes[0].fromStack).toBe(true);
    }
  });

  it("falls back to everyone's share when stored charges no longer fit, and can't be typed in by hand", () => {
    const plan = planStackPay(data());
    const { summary, lumped } = fundLedger([put("Ray", "ray", 5000), put("Shiva Oswal", "agni", 5000), ...plan.entries], [], costFree);
    expect(lumped.size).toBe(1);
    expect(summary.balance.toNumber()).toBe(9700);
    expect(worth(summary)).toEqual({ ray: 4850, agni: 4850 });
    expect(fundEntryCreateSchema.safeParse({ trip: "T", date: "2026-12-28", kind: "pay", person: "Damon", amount: 5 }).success).toBe(false);
  });
});

describe("undoing pay from the stack", () => {
  const removed: string[] = [];
  let entry: { entry_id: string; _row_version: number } | null;
  beforeEach(() => {
    removed.length = 0;
    entry = { entry_id: stackEntryId("s1"), _row_version: 1 };
    vi.resetModules();
    vi.doMock("@/lib/tripRecords", () => ({
      getStackPay: async () => entry,
      removeFundEntry: async (id: string) => { removed.push(id); entry = null; },
      applyFundBacking: async () => ({}),
    }));
  });
  async function setup() {
    const { createAuthorizedRepositories } = await import("@/lib/repositories/authorized");
    let row = played({ payroll_paid_at: "2026-12-28T00:00:00Z", payroll_paid_by: "Ray from the stack", backer_paid: "Ray@x|Shiva Oswal@x|Kevin@x" });
    const sessions = { get: async () => row, list: async () => [row], update: async (_: string, patch: object) => (row = { ...row, ...patch, _row_version: row._row_version + 1 }), remove: async () => undefined };
    const none = { list: async () => [], get: async () => null };
    const repos = createAuthorizedRepositories({ sessions, rounds: none, payrollMembers: { list: async () => [member] } } as never, { role: "individual", userId: "ray", name: "Ray", admin: true } as never, [damon, { id: "ray", name: "Ray", role: "individual" }]);
    return { repos, now: () => row };
  }
  it("returns the money and clears every slip, even from one slip's undo", async () => {
    const { repos, now } = await setup();
    await repos.sessions.update("s1", { backer_paid: "Ray@x|Kevin@x" }, 1);
    expect(removed).toEqual([stackEntryId("s1")]);
    expect([now().payroll_paid_at, now().backer_paid]).toEqual(["", ""]);
  });
  it("locks what the pay was worked out from, but not the result", async () => {
    const { repos } = await setup();
    for (const patch of [{ trip: "Other" }, { backing: "Ray:100" }, { time_out: "18:00" }]) await expect(repos.sessions.update("s1", patch, 1)).rejects.toThrow("stack");
    await expect(repos.sessions.remove("s1", 1)).rejects.toThrow("stack");
    await repos.sessions.update("s1", { buy_out: 1500 }, 1);
    expect(removed).toEqual([]);
  });
});

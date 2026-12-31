import { describe, expect, it } from "vitest";
import { feesOf, paysNoCosts } from "@/lib/backerFees";
import { investmentsOf } from "@/lib/investments";
import { setAsideEntries } from "@/lib/stackPay";
import { fundEntryCreateSchema, fundLedger, fundSessions, canRemoveOwner, maxInPlay, settleUpRefunds, sharesAsBacking, type FundEntry, type FundKind } from "@/lib/tripFund";
import { payrollMemberSchema, sessionSchema, type Session } from "@/lib/validation/schemas";

let n = 0;
const row = (kind: FundKind, person: string, amount: number, date = "2026-12-01", extra: Partial<FundEntry> = {}): FundEntry => ({
  entry_id: `e${(n += 1)}`, trip: "T", date, kind, person, person_id: person.toLowerCase(), amount, category: kind === "payout" ? "Hotel" : "", note: "", recorded_by: "Ray", recorded_at: `2026-12-01T00:00:00.${String(n).padStart(3, "0")}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1, ...extra,
});
const deal = (pct: number, limit: number, date?: string) => row("action", "Max", limit, date, { action_pct: pct });
const game = (id: string, day: number, result: number) => ({ session_id: id, date: `2026-12-${String(day).padStart(2, "0")}`, time_in: "12:00", result });
const base = (limit = 2000) => [row("contribution", "Ray", 20000), row("contribution", "Shiva", 20000), deal(10, limit), row("contribution", "Max", 10000)];
const worth = (ledger: ReturnType<typeof fundLedger>) => Object.fromEntries(ledger.summary.members.map((m) => [m.name, Math.round(m.dueBack.toNumber() * 100) / 100]));
const pcts = (ledger: ReturnType<typeof fundLedger>, id: string) => Object.fromEntries(ledger.snapshots.get(id)!.map((s) => [s.name, Math.round(s.pct * 1000) / 1000]));

describe("fixed action", () => {
  it("is the same percent however big the stack gets", () => {
    const ledger = fundLedger([...base(), row("contribution", "Ray", 50000, "2026-12-03")], [game("a", 2, 5000), game("b", 4, -1000)]);
    expect(pcts(ledger, "a")).toEqual({ Max: 10, Ray: 45, Shiva: 45 });
    expect(pcts(ledger, "b").Max).toBe(10);
    expect(worth(ledger).Max).toBe(10400);
    expect(ledger.summary.balance.toNumber()).toBe(104000);
    expect(ledger.summary.members.reduce((sum, m) => sum + m.dueBack.toNumber(), 0)).toBeCloseTo(104000, 6);
    expect(sharesAsBacking(ledger.snapshots.get("a")!)).toContain("Max:10");
  });

  it("stops from the next session once the limit is lost, even if the stack recovers", () => {
    const ledger = fundLedger(base(), [game("a", 2, -15000), game("b", 3, -6000), game("c", 4, 9000)]);
    expect(pcts(ledger, "b").Max).toBe(10);
    expect(pcts(ledger, "c")).toEqual({ Ray: 50, Shiva: 50 });
    const max = ledger.summary.members.find((m) => m.name === "Max")!;
    expect([max.dueBack.toNumber(), max.share.toNumber(), max.fixed!.active, max.fixed!.pulledOn, max.fixed!.lost.toNumber()]).toEqual([7900, 0, false, "2026-12-03", 2100]);
    expect(ledger.summary.balance.toNumber()).toBe(38000);
  });

  it("can be paid back, changed, restarted or ended", () => {
    const lost = [game("a", 2, -21000)];
    const back = fundLedger([...base(), row("refund", "Max", 7900, "2026-12-03")], [...lost, game("b", 4, 1000)]);
    expect([worth(back).Max, worth(back).Ray]).toEqual([0, 11050]);
    // Raising the limit before it's reached keeps the losses so far.
    const raised = fundLedger([...base(), deal(10, 3000, "2026-12-03")], [game("a", 2, -15000), game("b", 4, -14000), game("c", 5, -1000)]);
    expect([pcts(raised, "b").Max, raised.summary.members.find((m) => m.name === "Max")!.fixed!.lost.toNumber()]).toEqual([10, 3000]);
    // After being pulled, a new deal counts from what's left.
    const again = fundLedger([...base(), deal(10, 2000, "2026-12-03")], [...lost, game("b", 4, -1000)]).summary.members.find((m) => m.name === "Max")!;
    expect([again.fixed!.active, again.fixed!.lost.toNumber(), again.dueBack.toNumber()]).toEqual([true, 100, 7800]);
    expect(pcts(fundLedger([...base(), deal(0, 0, "2026-12-03")], [game("b", 4, 1000)]), "b")).toEqual({ Ray: 50, Shiva: 50 });
  });

  it("turns an ordinary owner's share into the fixed stake at its worth", () => {
    const ledger = fundLedger([row("contribution", "Ray", 30000), row("contribution", "Max", 10000), deal(10, 0, "2026-12-03")], [game("a", 2, 4000), game("b", 4, 1000)]);
    expect([pcts(ledger, "a").Max, pcts(ledger, "b").Max]).toEqual([25, 10]);
    expect(worth(ledger)).toEqual({ Ray: 33900, Max: 11100 });
  });

  it("settles up everyone's money exactly, and never uses theirs for the owners' losses", () => {
    const ledger = fundLedger(base(), [game("a", 2, 333.33)]);
    expect(settleUpRefunds(ledger.summary).reduce((sum, r) => sum + r.amount.toNumber(), 0)).toBeCloseTo(50333.33, 2);
    const broke = fundLedger(base(), [game("a", 2, -46000)]);
    expect(worth(broke)).toEqual({ Ray: -700, Shiva: -700, Max: 5400 });
    expect(settleUpRefunds(broke.summary).map((r) => [r.name, r.amount.toNumber()])).toEqual([["Max", 5400]]);
  });

  it("pays its fee from the stake, counts it toward the limit, and shows once in investments", () => {
    const feeOf = feesOf([{ fee_id: "f", person: "Max", person_id: "max", from_date: "", fee_per_hour: 85, set_by: "", set_at: "", _row_version: 1 }]);
    const session = sessionSchema.parse({ session_id: "s", date: "2026-12-02", casino: "", buy_in: 30000, buy_out: 10400, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Damon", logged_at: "", owner_id: "damon", trip: "T", backing: "Ray:45|Shiva Oswal:45|Max:10", _row_version: 1 }) as Session;
    const entries = [row("contribution", "Ray", 20000), { ...row("contribution", "Shiva Oswal", 20000), person_id: "agni" }, deal(10, 2000), row("contribution", "Max", 10000), row("payout", "", 100, "2026-12-02")];
    const people = [{ id: "ray", name: "Ray" }, { id: "agni", name: "Shiva Oswal" }, { id: "max", name: "Max" }];
    const members = [payrollMemberSchema.parse({ membership_id: "m", member_id: "damon", member_name: "Damon", hourly_rate: 60, _row_version: 1 })];
    const employees = [{ id: "damon", name: "Damon", role: "employee" as const }];
    const owed = setAsideEntries({ trip: "T", sessions: [session], reimbursements: [], entries, employees, members, people, feeOf, costFree: paysNoCosts(feeOf) });
    const { summary, lumped } = fundLedger([...entries, ...owed], fundSessions([session], "T"), paysNoCosts(feeOf));
    const max = summary.members.find((m) => m.name === "Max")!;
    expect([lumped.size, max.dueBack.toNumber(), max.fixed!.active]).toEqual([0, 10000 - 1960 - 42.5, false]);
    expect(summary.balance.toNumber()).toBeCloseTo(50000 - 19600 - 300 - 100, 6);
    const mine = investmentsOf({ id: "max", name: "Max" }, "2026-12-03", { sessions: [session], reimbursements: [], members, employees, feeOf, fundEntries: [...entries, ...owed] });
    expect([mine.totals.result, mine.totals.sessionCosts, mine.totals.net, mine.funds[0].fixed!.active]).toEqual([-1960, 42.5, -2002.5, false]);
  });

  describe("cap", () => {
    const cap = (person: string, pct: number, date?: string, limit = 0) => row("action", person, limit, date, { action_pct: pct, category: "Cap" });
    const start = [row("contribution", "Ray", 8000), row("contribution", "Shiva", 8000), row("contribution", "Kevin", 4000)];

    it("holds a share at the cap from its date, and changes nothing before", () => {
      const ledger = fundLedger([...start, cap("Kevin", 10, "2026-12-03")], [game("a", 2, 1000), game("b", 3, -2000)]);
      expect(pcts(ledger, "a")).toEqual({ Ray: 40, Shiva: 40, Kevin: 20 });
      expect(pcts(ledger, "b")).toEqual({ Kevin: 10, Ray: 45, Shiva: 45 });
      expect(worth(ledger)).toEqual({ Ray: 7500, Shiva: 7500, Kevin: 4000 });
    });

    it("is their ordinary share when that's under the cap", () => {
      const ledger = fundLedger([row("contribution", "Ray", 38000), row("contribution", "Kevin", 2000), cap("Kevin", 10)], [game("a", 2, 4000), game("b", 3, -44000)]);
      expect(pcts(ledger, "a")).toEqual({ Kevin: 5, Ray: 95 });
      expect(worth(ledger)).toEqual({ Ray: 0, Kevin: 0 });
      expect(ledger.summary.members.find((m) => m.name === "Kevin")!.fixed!.active).toBe(true);
    });

    it("splits what two capped people can't take among the rest, pushing one over its cap if need be", () => {
      const entries = [row("contribution", "Ray", 9000), row("contribution", "Shiva", 9000), cap("Harry", 10), row("contribution", "Harry", 10000), cap("Kevin", 10), row("contribution", "Kevin", 2500)];
      const ledger = fundLedger(entries, [game("a", 2, -1000)]);
      // By money Kevin is 8.2% of everything, but 11% of what's left once Harry stops at 10%.
      expect(pcts(ledger, "a")).toEqual({ Harry: 10, Kevin: 10, Ray: 40, Shiva: 40 });
      expect(ledger.summary.balance.toNumber()).toBe(29500);
      expect(ledger.summary.members.reduce((sum, m) => sum + m.share.toNumber(), 0)).toBeCloseTo(1, 9);
    });

    it("waits for money that hasn't come in, still counts after everything is returned, and can be lifted", () => {
      const early = [row("contribution", "Ray", 10000), cap("Harry", 10), row("contribution", "Harry", 10000, "2026-12-03")];
      expect(pcts(fundLedger(early, [game("a", 2, 0), game("b", 4, 0)]), "a")).toEqual({ Ray: 100 });
      expect(pcts(fundLedger(early, [game("b", 4, 0)]), "b")).toEqual({ Harry: 10, Ray: 90 });
      const again = [...early, row("refund", "Harry", 10000, "2026-12-04"), row("contribution", "Harry", 5000, "2026-12-05")];
      expect(pcts(fundLedger(again, [game("c", 6, 0)]), "c")).toEqual({ Harry: 10, Ray: 90 });
      const lifted = fundLedger([...early, cap("Harry", 0, "2026-12-05")], [game("b", 4, 1000), game("c", 6, 0)]);
      expect(worth(lifted)).toEqual({ Ray: 10900, Harry: 10100 });
      expect(pcts(lifted, "c")).toEqual({ Ray: 51.905, Harry: 48.095 });
      expect(lifted.summary.members.find((m) => m.name === "Harry")!.fixed).toBeNull();
    });

    it("can still have a loss limit", () => {
      const ledger = fundLedger([...start, cap("Kevin", 10, "2026-12-01", 1000)], [game("a", 2, -10000), game("b", 3, 500)]);
      expect(pcts(ledger, "b")).toEqual({ Ray: 50, Shiva: 50 });
      expect(worth(ledger).Kevin).toBe(3000);
    });
  });

  describe("effective stack max and removing someone", () => {
    const cap = (person: string) => row("action", person, 0, "2026-12-01", { action_pct: 10, category: "Cap" });
    const out = (person: string, date: string) => row("action", person, 0, date, { action_pct: 0, category: "Out" });

    it("is the loss that uses up the first stake, and nobody goes past it", () => {
      const entries = [row("contribution", "Ray", 7500), row("contribution", "Shiva", 7500), cap("Harry"), row("contribution", "Harry", 15000)];
      const most = maxInPlay(fundLedger(entries).summary)!;
      expect(most.toNumber()).toBeCloseTo(15000 / 0.9, 6);
      const lost = worth(fundLedger(entries, [game("a", 2, -most.toNumber())]));
      expect([lost.Ray + 0, lost.Shiva + 0, lost.Harry]).toEqual([0, 0, 13333.33]);
      expect(maxInPlay(fundLedger([row("contribution", "Ray", 100), row("contribution", "Shiva", 300)]).summary)!.toNumber()).toBe(400);
      expect(maxInPlay(fundLedger([]).summary)).toBeNull();
    });

    it("takes a capped person out after that day's sessions, with what's not sent back still owed", () => {
      const start = [row("contribution", "Ray", 8000), row("contribution", "Shiva", 8000), cap("Kevin"), row("contribution", "Kevin", 4000)];
      const games = [game("a", 2, -1000), game("b", 3, -1000)];
      const all = fundLedger([...start, row("refund", "Kevin", 3900, "2026-12-02"), out("Kevin", "2026-12-02")], games);
      expect(pcts(all, "a").Kevin).toBe(10);
      expect(pcts(all, "b")).toEqual({ Ray: 50, Shiva: 50 });
      expect(worth(all)).toEqual({ Ray: 7050, Shiva: 7050, Kevin: 0 });
      const later = fundLedger([...start, out("Kevin", "2026-12-02")], games);
      expect(pcts(later, "a").Kevin).toBe(10);
      expect(pcts(later, "b")).toEqual({ Ray: 50, Shiva: 50 });
      expect(worth(later)).toEqual({ Ray: 7050, Shiva: 7050, Kevin: 3900 });
    });

    it("takes an ordinary owner out without moving anyone's money, and new money makes them an owner again", () => {
      const start = [row("contribution", "Ray", 9000), row("contribution", "Kevin", 1000)];
      const entries = [...start, row("refund", "Kevin", 966.66, "2026-12-02"), out("Kevin", "2026-12-02")];
      const ledger = fundLedger(entries, [game("a", 2, -333.33), game("b", 3, 0)]);
      expect(pcts(ledger, "b")).toEqual({ Ray: 100 });
      expect(worth(ledger).Ray).toBe(8700);
      expect(canRemoveOwner(ledger.summary, "ray")).toBe(false);
      expect(canRemoveOwner(fundLedger(start).summary, "kevin")).toBe(true);
      const back = fundLedger([...entries, row("contribution", "Kevin", 8700, "2026-12-04")], [game("a", 2, -333.33), game("c", 5, 0)]);
      expect(pcts(back, "c").Kevin).toBeCloseTo(50, 2);
    });
  });

  it("needs a percent under 100, and only a deal may have no amount", () => {
    const entry = { trip: "T", date: "2026-12-01", person: "Max" };
    expect(fundEntryCreateSchema.safeParse({ ...entry, kind: "action", amount: 0, action_pct: 10 }).success).toBe(true);
    for (const bad of [{ kind: "action", amount: 0 }, { kind: "action", amount: 0, action_pct: 100 }, { kind: "contribution", amount: 0 }]) expect(fundEntryCreateSchema.safeParse({ ...entry, ...bad }).success).toBe(false);
  });
});

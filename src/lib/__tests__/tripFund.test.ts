import { describe, expect, it } from "vitest";
import { fundEntryCreateSchema, fundLedger, fundRequestText, settleUpRefunds, sharesAsBacking, summarizeFund, type FundEntry, type FundKind } from "@/lib/tripFund";
import { withStartedTrips } from "@/lib/trips";

let n = 0;
function entry(kind: FundKind, amount: number, person = "", extra: Partial<FundEntry> = {}): FundEntry {
  n += 1;
  return {
    entry_id: `tf_${n}`,
    trip: "Trip 1",
    date: "2026-12-16",
    kind,
    person,
    person_id: person.toLowerCase(),
    amount,
    category: kind === "payout" ? "Hotel" : "",
    note: "",
    recorded_by: "Ray Tang",
    recorded_at: `2026-12-16T00:00:${String(n).padStart(2, "0")}Z`,
    status: "",
    _row_version: 1,
    ...extra,
  };
}

describe("trip fund", () => {
  it("balance, who still owes, and each person's share of what's left", () => {
    const s = summarizeFund([
      entry("pledge", 3000, "Ray"),
      entry("pledge", 1000, "Damon"),
      entry("contribution", 3000, "Ray"),
      entry("contribution", 500, "Damon"),
      entry("payout", 700, "", { category: "Hotel" }),
      entry("payout", 100, "", { category: "Food" }),
      entry("income", 400, ""),
    ]);
    expect(s.balance.toNumber()).toBe(3100);
    expect(s.totalIn.toNumber()).toBe(3900);
    expect(s.totalOut.toNumber()).toBe(800);
    expect(s.outstanding.toNumber()).toBe(500);
    const ray = s.members.find((m) => m.name === "Ray")!;
    const damon = s.members.find((m) => m.name === "Damon")!;
    expect(damon.stillOwes.toNumber()).toBe(500);
    expect(ray.stillOwes.toNumber()).toBe(0);
    // 3500 in, 3100 left: Ray 6/7, Damon 1/7.
    expect(ray.dueBack.toFixed(2)).toBe("2657.14");
    expect(damon.dueBack.toFixed(2)).toBe("442.86");
    expect(s.byCategory.map((c) => [c.category, c.amount.toNumber()])).toEqual([["Hotel", 700], ["Food", 100]]);
    expect(fundRequestText("Trip 1", s)).toContain("Damon: $500 (of $1,000)");
  });

  it("settling up hands back exactly the balance, and then nobody is owed anything", () => {
    const entries = [entry("contribution", 1000, "A"), entry("contribution", 1000, "B"), entry("contribution", 1000, "C"), entry("payout", 1)];
    const refunds = settleUpRefunds(summarizeFund(entries));
    expect(refunds.reduce((sum, r) => sum + r.amount.toNumber(), 0)).toBeCloseTo(2999, 6);
    const after = summarizeFund([...entries, ...refunds.map((r) => entry("refund", r.amount.toNumber(), r.name))]);
    expect(after.balance.toNumber()).toBe(0);
    for (const m of after.members) expect(Math.abs(m.dueBack.toNumber())).toBeLessThan(0.02);
    expect(settleUpRefunds(after)).toEqual([]);
  });

  it("a partial refund counts against that person only", () => {
    const s = summarizeFund([entry("contribution", 600, "A"), entry("contribution", 400, "B"), entry("refund", 100, "A")]);
    expect(s.balance.toNumber()).toBe(900);
    expect(s.members.find((m) => m.name === "A")!.dueBack.toNumber()).toBe(500);
    expect(s.members.find((m) => m.name === "B")!.dueBack.toNumber()).toBe(400);
  });

  it("money in or back needs a person; payouts don't", () => {
    const base = { trip: "Trip 1", date: "2026-12-16", amount: 10 };
    expect(fundEntryCreateSchema.safeParse({ ...base, kind: "contribution" }).success).toBe(false);
    expect(fundEntryCreateSchema.safeParse({ ...base, kind: "payout" }).success).toBe(true);
    expect(fundEntryCreateSchema.safeParse({ ...base, kind: "payout", amount: 0 }).success).toBe(false);
  });

  it("a later contributor buys in at the fund's value then, so earlier wins stay with the earlier owners", () => {
    const entries = [entry("contribution", 10000, "Ray", { date: "2026-10-01" }), entry("contribution", 10000, "Shiva", { date: "2026-10-10" })];
    const sessions = [
      { session_id: "s1", date: "2026-10-02", time_in: "18:00", result: 10000 }, // Ray alone: fund 20k
      { session_id: "s2", date: "2026-10-11", time_in: "18:00", result: 6000 }, // after Shiva's 10k buys 1/3
      { session_id: "s3", date: "2026-10-12", time_in: "18:00", result: null }, // open
    ];
    const { summary, snapshots } = fundLedger(entries, sessions);
    expect(summary.balance.toNumber()).toBe(36000);
    const ray = summary.members.find((m) => m.name === "Ray")!;
    const shiva = summary.members.find((m) => m.name === "Shiva")!;
    expect(ray.share.toFixed(4)).toBe("0.6667");
    expect(ray.dueBack.toFixed(2)).toBe("24000.00");
    expect(shiva.dueBack.toFixed(2)).toBe("12000.00");
    expect(shiva.gain.toFixed(2)).toBe("2000.00");
    expect(snapshots.get("s1")).toEqual([{ key: "ray", name: "Ray", pct: 100 }]);
    expect(sharesAsBacking(snapshots.get("s2")!)).toBe("Ray:66.67|Shiva:33.33");
    expect(sharesAsBacking(snapshots.get("s3")!, (s) => (s.key === "ray" ? "Ray" : "Shiva Oswal"))).toBe("Ray:66.67|Shiva Oswal:33.33");
  });

  it("closing out returns each owner's worth and leaves nothing", () => {
    const entries = [entry("contribution", 10000, "Ray", { date: "2026-10-21" }), entry("contribution", 10000, "Shiva", { date: "2026-10-21" })];
    const sessions = [{ session_id: "a", date: "2026-10-22", time_in: "12:00", result: 16788 }];
    const refunds = settleUpRefunds(summarizeFund(entries, sessions));
    expect(refunds.map((r) => r.amount.toNumber())).toEqual([18394, 18394]);
    const closed = summarizeFund([...entries, ...refunds.map((r) => entry("refund", r.amount.toNumber(), r.name, { date: "2026-11-17" }))], sessions);
    expect(closed.balance.toNumber()).toBe(0);
    expect(closed.members.every((m) => m.share.isZero())).toBe(true);
  });

  it("a fund that went below zero restarts with the new money, and its old owners owe the shortfall", () => {
    const entries = [entry("contribution", 1000, "A", { date: "2026-10-01" }), entry("contribution", 500, "B", { date: "2026-10-05" })];
    const s = summarizeFund(entries, [{ session_id: "x", date: "2026-10-02", time_in: "10:00", result: -1300 }]);
    expect(s.members.find((m) => m.name === "A")!.shortfall.toNumber()).toBe(300);
    expect(s.members.find((m) => m.name === "B")!.share.toNumber()).toBe(1);
  });

  it("sessions played before the starting bank was recorded belong to the first day's owners", () => {
    const entries = [entry("contribution", 40000, "Ray", { date: "2026-12-22" }), entry("contribution", 40000, "Shiva", { date: "2026-12-22" })];
    const sessions = [
      { session_id: "d10", date: "2026-12-10", time_in: "18:45", result: -4755 },
      { session_id: "d21", date: "2026-12-21", time_in: "02:00", result: -34709 },
      { session_id: "d23", date: "2026-12-23", time_in: "18:00", result: null },
    ];
    const { summary, snapshots } = fundLedger(entries, sessions);
    expect(summary.balance.toNumber()).toBe(40536);
    expect(summary.results.toNumber()).toBe(-39464);
    expect(summary.members.map((m) => m.share.toNumber())).toEqual([0.5, 0.5]);
    expect(summary.members.map((m) => m.dueBack.toNumber())).toEqual([20268, 20268]);
    expect(sharesAsBacking(snapshots.get("d10")!)).toBe("Ray:50|Shiva:50");
    expect(sharesAsBacking(snapshots.get("d23")!)).toBe("Ray:50|Shiva:50");
    // With no money in yet, results still show and nobody owns anything.
    const unfunded = fundLedger([], sessions);
    expect(unfunded.summary.balance.toNumber()).toBe(-39464);
    expect(unfunded.snapshots.get("d10")).toEqual([]);
  });

  it("a contribution waiting for confirmation doesn't count", () => {
    const s = summarizeFund([entry("contribution", 1000, "A"), entry("contribution", 1000, "B", { status: "pending" })]);
    expect(s.balance.toNumber()).toBe(1000);
    expect(s.pending).toHaveLength(1);
    expect(s.members.find((m) => m.name === "A")!.share.toNumber()).toBe(1);
  });

  it("started trips with no sessions are pickable, without duplicates", () => {
    expect(withStartedTrips(["LA Aug"], [{ name: "Trip 1" }, { name: "la aug" }])).toEqual(["Trip 1", "LA Aug"]);
  });
});

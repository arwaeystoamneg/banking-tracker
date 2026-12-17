import { describe, expect, it } from "vitest";
import { fundEntryCreateSchema, fundRequestText, settleUpRefunds, summarizeFund, type FundEntry, type FundKind } from "@/lib/tripFund";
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

  it("started trips with no sessions are pickable, without duplicates", () => {
    expect(withStartedTrips(["LA Aug"], [{ name: "Trip 1" }, { name: "la aug" }])).toEqual(["Trip 1", "LA Aug"]);
  });
});

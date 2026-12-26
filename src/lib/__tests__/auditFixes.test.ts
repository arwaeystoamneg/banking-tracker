import { describe, expect, it, vi } from "vitest";
import { backingProblem } from "@/lib/backing";
import { isEvidenceKeyFor } from "@/lib/blob/constants";
import { cardroomToday, normalizeDate } from "@/lib/dates";
import { describeCliff, findTierForAction, marginalRake, type FeeTier } from "@/lib/fees/cliff";
import { loanBalances } from "@/lib/loans";
import { baccaratBankingMoments } from "@/lib/math/baccaratSim";
import { t95 } from "@/lib/math/core";
import { safeLoginDestination } from "@/lib/auth/loginErrors";
import { fundLedger, sharesAsBacking, type FundEntry, type FundKind } from "@/lib/tripFund";
import type { LoanEntry } from "@/lib/validation/schemas";

vi.mock("server-only", () => ({}));

let n = 0;
const fund = (kind: FundKind, amount: number, person: string, date: string, extra: Partial<FundEntry> = {}): FundEntry => ({
  entry_id: `tf_${(n += 1)}`, trip: "T", date, kind, person, person_id: person.toLowerCase(), amount, category: "", note: "",
  recorded_by: "", recorded_at: `2026-12-01T00:00:${String(n).padStart(2, "0")}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1, ...extra,
});
const played = (id: string, date: string, result: number | null) => ({ session_id: id, date, time_in: "19:00", result }) as never;
const pct = (shares: { name: string; pct: number }[]) => Object.fromEntries(shares.map((share) => [share.name, Math.round(share.pct * 100) / 100]));

describe("trip fund order and people", () => {
  it("a refund counts after that day's sessions, so whoever cashed out still backs them", () => {
    const ledger = fundLedger([fund("contribution", 1000, "Ray", "2026-12-01"), fund("refund", 1000, "Ray", "2026-12-02")], [played("s", "2026-12-02", 0)]);
    expect(pct(ledger.snapshots.get("s")!)).toEqual({ Ray: 100 });
  });

  it("an emptied fund belongs to nobody, not to whoever holds the last hair of a unit", () => {
    const entries = [
      fund("contribution", 1000, "Ray", "2026-12-01"), fund("contribution", 2000, "Damon", "2026-12-01"),
      fund("refund", 1033.33, "Ray", "2026-12-02"), fund("refund", 2066.67, "Damon", "2026-12-02"),
    ];
    const ledger = fundLedger(entries, [played("won", "2026-12-01", 100), played("next", "2026-12-03", null)]);
    expect(ledger.snapshots.get("next")).toEqual([]);
  });

  it("money recorded once by account and once by typed name is one person", () => {
    const ledger = fundLedger(
      [fund("contribution", 500, "Ray", "2026-12-01"), fund("contribution", 500, "ray", "2026-12-01", { person_id: "" }), fund("contribution", 1000, "Damon", "2026-12-01")],
      [played("s", "2026-12-01", null)],
    );
    expect(ledger.snapshots.get("s")).toHaveLength(2);
    expect(ledger.snapshots.get("s")!.map((share) => Math.round(share.pct))).toEqual([50, 50]);
  });

  it("a cost paid before the money was recorded comes out of that money", () => {
    const early = fundLedger([fund("payout", 200, "", "2026-11-30"), fund("contribution", 1000, "Ray", "2026-12-01"), fund("contribution", 1000, "Damon", "2026-12-01")]);
    const later = fundLedger([fund("contribution", 1000, "Ray", "2026-12-01"), fund("contribution", 1000, "Damon", "2026-12-01"), fund("payout", 200, "", "2026-12-02")]);
    expect(early.summary.balance.toNumber()).toBe(1800);
    expect(early.summary.balance.toNumber()).toBe(later.summary.balance.toNumber());
    expect(pct(early.currentShares)).toEqual({ Ray: 50, Damon: 50 });
  });

  it("two owners spelled the same way are one backer", () => {
    expect(sharesAsBacking([{ name: "Ray", pct: 40 }, { name: "ray", pct: 60 }] as never)).toBe("Ray:100");
  });
});

describe("money and dates", () => {
  it("nets a loan entered by typed name against one entered by account", () => {
    const loan = (extra: Partial<LoanEntry>) => ({ kind: "loan", from_name: "Ray", from_id: "ray", to_name: "Damon", to_id: "damon", amount: 100, ...extra }) as LoanEntry;
    const balances = loanBalances([loan({}), loan({ kind: "repayment", from_name: "Damon", from_id: "", to_name: "Ray", to_id: "ray", amount: 40 })]);
    expect(balances).toHaveLength(1);
    expect(balances[0].amount.toNumber()).toBe(60);
  });

  it("accepts an even three-way split", () => {
    expect(backingProblem([{ name: "A", pct: 33.33 }, { name: "B", pct: 33.33 }, { name: "C", pct: 33.33 }])).toBeNull();
  });

  it("reads hand-typed dates and dates trips by the cardrooms' day", () => {
    expect(normalizeDate("12/5/2026")).toBe("2026-12-05");
    expect(cardroomToday(new Date("2026-12-26T03:00:00Z"))).toBe("2026-12-25");
  });
});

describe("math", () => {
  it("baccarat matches CLAUDE.md's closed form off balance too", () => {
    const { ev } = baccaratBankingMoments(1e12, { player: 5000, banker: 500, tie: 0, dragon: 0, pandaKoi: 0 });
    expect(ev).toBeCloseTo(0.02246 * 5000 - 0.01011 * 4500, 1);
  });

  it("fee tiers: a gap belongs to the lower tier, and a shared edge still warns", () => {
    const tier = (tierMin: number, tierMax: number | null, pdFee: number): FeeTier => ({ scheduleId: "x", basis: "tta", tierMin, tierMax, pdFee });
    const gap = [tier(1, 100, 2), tier(101, 400, 4)];
    expect(findTierForAction(gap, 100.5)?.pdFee.toNumber()).toBe(2);
    expect(marginalRake(gap, 100.5)?.toNumber()).toBe(2);
    expect(describeCliff(480, [tier(0, 500, 2), tier(500, null, 5)])?.marginalRake.toNumber()).toBe(3);
  });

  it("t at 3 degrees of freedom", () => expect(t95(3)).toBe(3.182));
});

describe("security", () => {
  it("only sends people back to this site after sign-in", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example", "/api/logout"]) expect(safeLoginDestination(bad)).toBe("/");
    expect(safeLoginDestination("/sessions?x=1")).toBe("/sessions?x=1");
  });

  it("only serves a report its own photos", () => {
    expect(isEvidenceKeyFor("loss_1", "loss-evidence/loss_1/a.jpg")).toBe(true);
    for (const bad of ["loss-evidence/loss_2/a.jpg", "https://evil.example/a.jpg", "loss-evidence/loss_1/../loss_2/a.jpg"]) expect(isEvidenceKeyFor("loss_1", bad)).toBe(false);
  });
});

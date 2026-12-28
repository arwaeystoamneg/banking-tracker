import { describe, expect, it } from "vitest";
import { currentFees, expenseBacking, feesOf, NO_FEES, paysNoCosts, sessionSlips, type BackerFee } from "@/lib/backerFees";
import { d } from "@/lib/decimal";
import { investmentsOf, investors, type InvestmentData } from "@/lib/investments";
import { fundLedger, type FundEntry } from "@/lib/tripFund";
import { payrollMemberSchema, reimbursementSchema, sessionSchema } from "@/lib/validation/schemas";

const fee = (person: string, fee_per_hour: number | null, from_date = "", person_id = ""): BackerFee => ({
  fee_id: `${person}${from_date}`, person_id, person, from_date, fee_per_hour, set_by: "Ray", set_at: "", _row_version: 1,
});
const fees = feesOf([fee("Kevin Zhao", 85, "", "gtz")]);
const row = (backing: string, extra = {}) => ({ date: "2026-12-28", backing, backer_paid: "", payroll_paid_at: "", ...extra });
const nums = (slips: ReturnType<typeof sessionSlips>) => Object.fromEntries(slips.map((s) => [s.name, [s.amount.toNumber(), s.toPlayer.toNumber()]]));

describe("backer fees", () => {
  it("20% of a 5-hour session at $85/h is $85: $60 to the player, the rest to Ray and Shiva", () => {
    const slips = sessionSlips(row("Ray:40|Shiva Oswal:40|Kevin Zhao:20"), 300, d(5), fees);
    expect(nums(slips)).toEqual({ Ray: [120, 120], "Shiva Oswal": [120, 120], "Kevin Zhao": [85, 60] });
    expect(slips[2].toHouse.map((p) => [p.name, p.amount.toNumber()])).toEqual([["Ray", 12.5], ["Shiva Oswal", 12.5]]);
  });

  it("the player always gets exactly their pay, overtime above the fee included", () => {
    // $90/h overtime is more than the $85 fee; the owners who aren't on a fee make it up.
    const slips = sessionSlips(row("Ray:40|Shiva Oswal:40|Kevin Zhao:20"), 450, d(5), fees);
    expect(nums(slips)).toEqual({ Ray: [182.5, 182.5], "Shiva Oswal": [182.5, 182.5], "Kevin Zhao": [85, 85] });
    const alone = sessionSlips(row("Kevin Zhao:100"), 450, d(5), fees);
    expect(nums(alone)).toEqual({ "Kevin Zhao": [450, 450] });
    for (const [pay, hours, backing] of [[100.01, 1.67, "Ray:33.33|Shiva Oswal:33.33|Kevin Zhao:33.34"], [77.77, 0.8, "Ray:12.5|Kevin Zhao:87.5"]] as const) {
      const total = sessionSlips(row(backing), pay, d(hours), fees).reduce((sum, s) => sum.plus(s.toPlayer), d(0));
      expect(total.toNumber()).toBe(pay);
    }
  });

  it("a new rate leaves earlier sessions alone, and no fee means an ordinary share", () => {
    const rows = [fee("Kevin Zhao", 85, "", "gtz"), fee("Kevin Zhao", 100, "2026-12-29", "gtz"), fee("Kevin Zhao", null, "2027-01-05", "gtz")];
    const of = feesOf(rows);
    expect([of("gtz", "2026-12-28"), of("kevin zhao", "2026-12-29"), of("GTZ", "2027-01-06")].map((f) => f?.toNumber() ?? null)).toEqual([85, 100, null]);
    expect(currentFees(rows, "2026-12-30")).toEqual([{ person: "Kevin Zhao", person_id: "gtz", fee: 100, from: "2026-12-29" }]);
  });

  it("without any fees the slips are what they were", () => {
    expect(nums(sessionSlips(row("Ray:50|Shiva Oswal:50"), 180, d(3), NO_FEES))).toEqual({ Ray: [90, 90], "Shiva Oswal": [90, 90] });
    expect(sessionSlips(row(""), 180, d(3), fees)).toHaveLength(1);
  });

  it("expenses skip people on a fee", () => {
    expect(expenseBacking("Ray:30|Shiva Oswal:50|Kevin Zhao:20", "2026-12-28", fees)).toBe("Ray:37.5|Shiva Oswal:62.5");
    expect(expenseBacking("Kevin Zhao:100", "2026-12-28", fees)).toBe("Ray:50|Shiva Oswal:50");
    expect(expenseBacking("Ray:50|Shiva Oswal:50", "2026-12-28", fees)).toBe("Ray:50|Shiva Oswal:50");
  });
});

let n = 0;
const entry = (kind: FundEntry["kind"], amount: number, person = "", extra: Partial<FundEntry> = {}): FundEntry => ({
  entry_id: `e${(n += 1)}`, trip: "Trip 1", date: "2026-12-26", kind, person, person_id: { Ray: "ray", "Shiva Oswal": "agni", "Kevin Zhao": "gtz" }[person] ?? "", amount,
  category: kind === "payout" ? "Hotel" : "", note: "", recorded_by: "Ray", recorded_at: `2026-12-26T00:00:${String(n).padStart(2, "0")}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1, ...extra,
});
const start = () => [entry("contribution", 40000, "Ray"), entry("contribution", 40000, "Shiva Oswal"), entry("contribution", 20000, "Kevin Zhao")];

describe("a fund with a backer on a fee", () => {
  const worth = (entries: FundEntry[]) => Object.fromEntries(fundLedger(entries, [], paysNoCosts(fees)).summary.members.map((m) => [m.name, Math.round(m.dueBack.toNumber() * 100) / 100]));

  it("costs come out of the other owners only", () => {
    expect(worth([...start(), entry("payout", 1000)])).toEqual({ Ray: 39500, "Shiva Oswal": 39500, "Kevin Zhao": 20000 });
    expect(worth([...start(), entry("payout", 1000, "", { category: "Bankroll" })])).toEqual({ Ray: 39600, "Shiva Oswal": 39600, "Kevin Zhao": 19800 });
  });

  it("a shared cost doesn't charge them, and the value stays put", () => {
    const { summary, charged } = fundLedger([...start(), entry("shared", 1950, "", { entry_id: "s", paid_by: "Ray:100" })], [], paysNoCosts(fees));
    expect(summary.balance.toNumber()).toBeCloseTo(100000, 6);
    const of = (name: string) => summary.members.find((m) => m.name === name)!.dueBack.toNumber();
    expect(of("Kevin Zhao")).toBeCloseTo(20000, 6);
    expect(of("Ray")).toBeCloseTo(40975, 6);
    expect(of("Shiva Oswal")).toBeCloseTo(39025, 6);
    expect(charged.get("s")!.map((s) => [s.name, s.pct])).toEqual([["Ray", 50], ["Shiva Oswal", 50]]);
  });

  it("wins and losses still count for everyone", () => {
    const { summary } = fundLedger(start(), [{ session_id: "a", date: "2026-12-27", time_in: "12:00", result: -5000 }], paysNoCosts(fees));
    expect(summary.members.find((m) => m.name === "Kevin Zhao")!.dueBack.toNumber()).toBe(19000);
  });
});

describe("investments", () => {
  const session = (id: string, extra = {}) =>
    sessionSchema.parse({
      session_id: id, date: "2026-12-27", casino: "M8trix", buy_in: 10000, buy_out: 12000, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon",
      logged_by: "Damon", logged_at: "2026-12-27T00:00:00Z", owner_id: "damon", trip: "Trip 1", backing: "Ray:40|Shiva Oswal:40|Kevin Zhao:20", _row_version: 1, ...extra,
    });
  const data = (): InvestmentData => ({
    sessions: [
      session("a"),
      session("b", { trip: "", buy_out: 9000, backing: "Kevin Zhao:50|Ray:50", backer_paid: "Kevin Zhao@2026-12-28T00:00:00Z" }),
      session("c", { trip: "", backing: "Ray:50|Shiva Oswal:50" }),
      session("d", { trip: "", buy_out: null, time_out: "", backing: "Kevin Zhao:10|Ray:90" }),
    ],
    reimbursements: [reimbursementSchema.parse({ reimbursement_id: "r", date: "2026-12-27", payee: "Damon", amount: 100, requested_by: "Damon", requested_at: "", backing: "Ray:50|Shiva Oswal:50", _row_version: 1 })],
    employees: [{ id: "damon", name: "Damon", role: "employee" }],
    members: [payrollMemberSchema.parse({ membership_id: "m", member_id: "damon", member_name: "Damon", added_by: "", added_at: "", hourly_rate: 60, overtime_rate: 90, _row_version: 1 })],
    fundEntries: start(),
    feeOf: fees,
  });

  it("a backer gets only sessions they back, with the fund counted once", () => {
    const kevin = investmentsOf({ id: "gtz", name: "Kevin Zhao" }, "2026-12-28", data());
    expect(kevin.stakes.map((s) => s.session_id).sort()).toEqual(["a", "b", "d"]);
    expect(kevin.fee).toBe(85);
    // Fund +$400 (20% of 2,000) and −$500 on the session outside it; fees 5h × 85 × 20% and × 50%.
    expect(kevin.totals).toMatchObject({ putIn: 20000, worth: 20400, result: -100, sessionCosts: 297.5, expenses: 0, feeIncome: 0, net: -397.5, owes: 85 });
    expect(kevin.stakes.find((s) => s.session_id === "d")).toMatchObject({ open: true, mine: null, result: null, cost: 0 });
  });

  it("Ray gets half of what's left of the fees, matched by account id", () => {
    const ray = investmentsOf({ id: "ray", name: "Ray Tang" }, "2026-12-28", data());
    // Left over: 85 − 60 and 212.50 − 150.
    expect(ray.totals.feeIncome).toBe(43.75);
    expect(ray.totals.expenses).toBe(50);
    expect(ray.fee).toBeNull();
  });

  it("everyone's money adds up: results less the player's pay and expenses", () => {
    const people = investors(data(), [{ id: "ray", name: "Ray Tang" }, { id: "agni", name: "Shiva Oswal" }, { id: "gtz", name: "Kevin Zhao" }]);
    expect(people.map((p) => p.id).sort()).toEqual(["agni", "gtz", "ray"]);
    const net = people.reduce((sum, p) => sum + investmentsOf(p, "2026-12-28", data()).totals.net, 0);
    // +2000 −1000 +2000, three paid 5-hour sessions at $60, one $100 expense.
    expect(net).toBeCloseTo(3000 - 900 - 100, 2);
  });
});

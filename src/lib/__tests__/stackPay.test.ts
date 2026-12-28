import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { feesOf, paysNoCosts, type BackerFee } from "@/lib/backerFees";
import { investmentsOf } from "@/lib/investments";
import { setAsideByPerson, setAsideEntries, stackEntryId, type SetAsideData } from "@/lib/stackPay";
import { fundEntryCreateSchema, fundLedger, fundSessions, parseCharges, settleUpRefunds, type FundEntry } from "@/lib/tripFund";
import { payrollMemberSchema, reimbursementSchema, sessionSchema, type Reimbursement, type Session } from "@/lib/validation/schemas";

vi.mock("server-only", () => ({}));

const people = [{ id: "ray", name: "Ray" }, { id: "agni", name: "Shiva Oswal" }, { id: "kev", name: "Kevin" }];
const damon = { id: "damon", name: "Damon", role: "employee" as const };
const fee: BackerFee = { fee_id: "f", person: "Kevin", person_id: "kev", from_date: "", fee_per_hour: 85, set_by: "", set_at: "", _row_version: 1 };
const feeOf = feesOf([fee], people);
const costFree = paysNoCosts(feeOf);
const member = payrollMemberSchema.parse({ membership_id: "m", member_id: "damon", member_name: "Damon", hourly_rate: 60, overtime_rate: 90, _row_version: 1 });
const put = (person: string, person_id: string, amount: number, date = "2026-12-26"): FundEntry => ({
  entry_id: `c-${person}`, trip: "T", date, kind: "contribution", person, person_id, amount, category: "", note: "", recorded_by: "Ray", recorded_at: `${date}T00:00:0${person.length}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1,
});
const funded = () => [put("Ray", "ray", 4244), put("Shiva Oswal", "agni", 4245), put("Kevin", "kev", 1511)];
const played = (extra: Partial<Session> = {}) =>
  sessionSchema.parse({ session_id: "s1", date: "2026-12-27", casino: "M8trix", buy_in: 1000, buy_out: 1000, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Damon", logged_at: "", owner_id: "damon", trip: "T", backing: "Ray:42.44|Shiva Oswal:42.45|Kevin:15.11", _row_version: 1, ...extra });
const gas = (extra: Partial<Reimbursement> = {}) =>
  reimbursementSchema.parse({ reimbursement_id: "rb1", date: "2026-12-27", payee: "Damon", payee_id: "damon", amount: 100, reason: "Gas", requested_by: "Damon", requested_at: "", owner_id: "damon", backing: "Ray:50|Shiva Oswal:50", _row_version: 1, ...extra });
const data = (extra: Partial<SetAsideData> = {}): SetAsideData => ({ trip: "T", sessions: [played()], reimbursements: [], entries: funded(), employees: [damon], members: [member], people, feeOf, costFree, ...extra });
const ledger = (entries: FundEntry[], sessions: Session[] = [played()]) => fundLedger(entries, fundSessions(sessions, "T"), costFree);
const worth = (result: ReturnType<typeof ledger>) => Object.fromEntries(result.summary.members.map((m) => [m.key, Math.round(m.dueBack.toNumber() * 100) / 100]));

describe("money set aside from the stack", () => {
  it("comes off stakes as soon as it's owed: the fee from the backer, the rest from the owners", () => {
    const owed = setAsideEntries(data({ reimbursements: [gas()] }));
    expect(owed.map((entry) => [entry.entry_id, entry.amount, entry.status])).toEqual([["tf_pay_s1", 300, "owed"], ["tf_pay_rb1", 100, "owed"]]);
    expect(parseCharges(owed[0].charges).get("kev")!.toNumber()).toBe(64.22);
    expect(parseCharges(owed[1].charges).has("kev")).toBe(false);
    const { summary } = ledger([...funded(), ...owed]);
    expect([summary.balance.toNumber(), summary.setAside.toNumber(), summary.paidOut.toNumber()]).toEqual([9600, 400, 0]);
    expect(worth(ledger([...funded(), ...owed])).kev).toBe(1446.78);
    expect(settleUpRefunds(summary).reduce((sum, refund) => sum + refund.amount.toNumber(), 0)).toBeCloseTo(9600, 2);
    expect(setAsideByPerson(owed).map((row) => [row.name, row.pay.toNumber(), row.reimbursements.toNumber()])).toEqual([["Damon", 300, 100]]);
  });

  it("the next session already uses the new shares, and handing over the cash changes nobody's", () => {
    const sessions = [played(), played({ session_id: "later", time_in: "18:00", time_out: "", buy_out: null })];
    const owed = setAsideEntries(data({ sessions }));
    const before = ledger([...funded(), ...owed], sessions);
    const paid = ledger([...funded(), ...owed.map((entry) => ({ ...entry, status: "", recorded_at: "2027-01-05T00:00:00Z" }))], sessions);
    const kev = (result: typeof before, id: string) => result.snapshots.get(id)!.find((s) => s.key === "kev")!.pct;
    expect(kev(before, "s1")).toBeCloseTo(15.11, 10);
    expect(kev(before, "later")).toBeCloseTo((1446.78 / 9700) * 100, 6);
    expect(kev(paid, "later")).toBe(kev(before, "later"));
    expect(worth(paid)).toEqual(worth(before));
    expect(paid.summary.paidOut.toNumber()).toBe(300);
  });

  it("someone who joins later doesn't pay for earlier play", () => {
    const entries = [put("Ray", "ray", 5000), put("Shiva Oswal", "agni", 5000), put("Kevin", "kev", 2000, "2026-12-28")];
    const owed = setAsideEntries(data({ entries, sessions: [played({ backing: "Ray:50|Shiva Oswal:50" })], reimbursements: [gas({ date: "2026-12-20", session_id: "s1" })] }));
    expect(worth(ledger([...entries, ...owed]))).toEqual({ ray: 4800, agni: 4800, kev: 2000 });
  });

  it("follows corrections until it's paid, and leaves out what it can't charge", () => {
    expect(setAsideEntries(data({ sessions: [played({ time_out: "18:00" })] }))[0].amount).toBe(360);
    expect(setAsideEntries(data({ sessions: [played({ overtime_status: "approved" })] }))[0].amount).toBe(450);
    for (const extra of [{ payroll_paid_at: "2026-12-28T00:00:00Z" }, { backing: "" }, { backing: "Ray:50|Zed:50" }, { trip: "Other" }, { time_out: "", buy_out: null }]) expect(setAsideEntries(data({ sessions: [played(extra)] })), JSON.stringify(extra)).toEqual([]);
    expect(setAsideEntries(data({ members: [] }))).toEqual([]);
    const closed = [...funded(), ...funded().map((entry) => ({ ...entry, entry_id: `r-${entry.person}`, kind: "refund" as const, date: "2026-12-28" }))];
    expect(setAsideEntries(data({ entries: closed }))).toEqual([]);
    expect(fundEntryCreateSchema.safeParse({ trip: "T", date: "2026-12-28", kind: "pay", person: "Damon", amount: 5 }).success).toBe(false);
  });

  it("counts each cost once in a person's investments, owed or paid", () => {
    const base = { members: [member], employees: [damon], feeOf };
    const owedRows = { sessions: [played()], reimbursements: [gas()] };
    const paidRows = { sessions: [played({ payroll_paid_at: "2026-12-28T00:00:00Z", backer_paid: "Ray@x|Shiva Oswal@x|Kevin@x" })], reimbursements: [gas({ status: "paid", paid_at: "x", backer_paid: "Ray@x|Shiva Oswal@x" })] };
    const owed = setAsideEntries(data(owedRows));
    for (const person of people) {
      const pocket = investmentsOf(person, "2026-12-28", { ...base, ...paidRows, fundEntries: funded() });
      for (const [rows, entries] of [[owedRows, owed], [paidRows, owed.map((entry) => ({ ...entry, status: "" }))]] as const) {
        const stack = investmentsOf(person, "2026-12-28", { ...base, ...rows, fundEntries: [...funded(), ...entries] });
        expect(stack.totals.net, person.name).toBeCloseTo(pocket.totals.net, 2);
        expect(stack.totals.worth - stack.totals.putIn, person.name).toBeCloseTo(stack.totals.net, 2);
        expect(stack.totals.owes).toBe(0);
      }
    }
  });

  it("falls back to everyone's share when stored charges no longer fit", () => {
    const [entry] = setAsideEntries(data());
    const { summary, lumped } = ledger([put("Ray", "ray", 5000), put("Shiva Oswal", "agni", 5000), { ...entry, status: "" }]);
    expect(lumped.size).toBe(1);
    expect(summary.members.map((m) => m.dueBack.toNumber())).toEqual([4850, 4850]);
  });
});

describe("paying and undoing from the stack", () => {
  let stored: FundEntry | null;
  let failAdd = false;
  beforeEach(() => {
    stored = null;
    failAdd = false;
    vi.resetModules();
    vi.doMock("@/lib/tripRecords", () => ({
      setAsideFor: async (item: { session?: Session; reimbursement?: Reimbursement }) => {
        const found = setAsideEntries(data({ sessions: [item.session ?? played()], reimbursements: item.reimbursement ? [item.reimbursement] : [] })).find((entry) => entry.entry_id === stackEntryId(item.session ? "s1" : "rb1"));
        return found ? { ...found, status: "" } : null;
      },
      addStackPay: async (entry: FundEntry) => {
        if (failAdd) throw new Error("no connection");
        stored = entry;
      },
      getStackPay: async () => stored,
      removeFundEntry: async () => { stored = null; },
      applyFundBacking: async () => ({}),
    }));
  });
  afterEach(() => vi.doUnmock("@/lib/tripRecords"));
  function table<T extends { _row_version: number }>(row: T) {
    let now = row;
    return { now: () => now, repo: { get: async () => now, list: async () => [now], update: async (_: string, patch: object) => (now = { ...now, ...patch, _row_version: now._row_version + 1 }), remove: async () => undefined } };
  }
  async function setup() {
    const { createAuthorizedRepositories } = await import("@/lib/repositories/authorized");
    const sessions = table(played());
    const reimbursements = table(gas());
    const repos = createAuthorizedRepositories({ sessions: sessions.repo, reimbursements: reimbursements.repo, rounds: { list: async () => [], get: async () => null }, payrollMembers: { list: async () => [member] } } as never, { role: "individual", userId: "ray", name: "Ray", admin: true } as never, [damon, { id: "ray", name: "Ray", role: "individual" }]);
    return { repos, session: sessions.now, item: reimbursements.now };
  }
  it("Paid stores what was set aside, locks it, and any undo returns all of it", async () => {
    const { repos, session } = await setup();
    await repos.sessions.update("s1", { payroll_paid_at: "x" }, 1);
    expect([stored!.entry_id, stored!.amount, stored!.date]).toEqual(["tf_pay_s1", 300, "2026-12-27"]);
    for (const patch of [{ trip: "Other" }, { backing: "Ray:100" }, { time_out: "18:00" }]) await expect(repos.sessions.update("s1", patch, 2)).rejects.toThrow("stack");
    await expect(repos.sessions.remove("s1", 2)).rejects.toThrow("stack");
    await repos.sessions.update("s1", { backer_paid: "Ray@x|Kevin@x" }, 2);
    expect([stored, session().payroll_paid_at, session().backer_paid]).toEqual([null, "", ""]);
  });
  it("does the same for a reimbursement", async () => {
    const { repos, item } = await setup();
    await repos.reimbursements.update("rb1", { status: "paid" }, 1);
    expect([stored!.reimbursement_id, stored!.amount, item().status]).toEqual(["rb1", 100, "paid"]);
    await expect(repos.reimbursements.update("rb1", { backing: "Ray:100" }, 2)).rejects.toThrow("stack");
    await repos.reimbursements.update("rb1", { status: "owed" }, 2);
    expect([stored, item().status, item().backer_paid]).toEqual([null, "owed", ""]);
  });
  it("stays owed if the fund entry can't be saved", async () => {
    const { repos, session, item } = await setup();
    failAdd = true;
    await expect(repos.sessions.update("s1", { payroll_paid_at: "x" }, 1)).rejects.toThrow("no connection");
    await expect(repos.reimbursements.update("rb1", { status: "paid" }, 1)).rejects.toThrow("no connection");
    expect([session().payroll_paid_at, session().backer_paid, item().status]).toEqual(["", "", "owed"]);
  });
});

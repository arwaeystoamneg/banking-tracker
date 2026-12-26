import { afterEach, describe, expect, it } from "vitest";
import { applyFundBacking, setTripStoresForTests } from "@/lib/tripRecords";
import type { FundEntry, TripRecord } from "@/lib/tripFund";
import { createAuthorizedRepositories, resolveSessionPlayer } from "@/lib/repositories/authorized";
import { ConflictError, type CrudRepository, type Repositories } from "@/lib/repositories/types";
import { toAppendOnly, toLossReportRepository } from "@/lib/repositories/appendOnly";
import {
  feeScheduleSchema,
  gameSchema,
  paytableSchema,
  reimbursementSchema,
  sessionSchema,
  sidebetSchema,
  type AuditEntry,
  type FeeSchedule,
  type Game,
  type LoanEntry,
  type RoomColor,
  type AutoTrip,
  type LossEvidence,
  type LossReport,
  type Paytable,
  type PayrollMember,
  type Reimbursement,
  type Round,
  type Session,
  type Sidebet,
} from "@/lib/validation/schemas";
import type { AuthUser, TeamMember } from "@/lib/auth/types";

const ray: AuthUser = { role: "individual", userId: "ray", name: "Ray Tang" };
const admin: AuthUser = { role: "admin", userId: "admin", name: "Admin" };
const dana: AuthUser = { role: "employee", userId: "dana", name: "Dana Reyes" };
const team: TeamMember[] = [
  { id: "ray", name: "Ray Tang" },
  { id: "dana", name: "Dana Reyes" },
];

function memoryRepo<T extends { _row_version: number }>(
  rows: T[],
  idField: keyof T & string,
): CrudRepository<T, Partial<T>, Partial<T>> & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    async list() {
      return [...rows];
    },
    async get(id) {
      return rows.find((row) => String(row[idField]) === id) ?? null;
    },
    async create(data, id) {
      const row = { ...data, [idField]: id, _row_version: 1 } as T;
      rows.push(row);
      return row;
    },
    async update(id, patch, expectedVersion) {
      const index = rows.findIndex((row) => String(row[idField]) === id);
      const existing = rows[index];
      if (!existing) throw new Error(`missing ${id}`);
      if (existing._row_version !== expectedVersion) throw new ConflictError("tab", id, existing);
      const updated = { ...existing, ...patch, _row_version: existing._row_version + 1 };
      rows[index] = updated;
      return updated;
    },
    async remove(id, expectedVersion) {
      const index = rows.findIndex((row) => String(row[idField]) === id);
      if (index === -1) return;
      if (rows[index]._row_version !== expectedVersion) throw new ConflictError("tab", id, rows[index]);
      removed.push(id);
      rows.splice(index, 1);
    },
  };
}

function fixtureRepos(seed: {
  games?: Game[];
  sidebets?: Sidebet[];
  paytables?: Paytable[];
  feeSchedules?: FeeSchedule[];
  sessions?: Session[];
  rounds?: Round[];
  lossReports?: LossReport[];
  lossEvidence?: LossEvidence[];
  auditLog?: AuditEntry[];
  reimbursements?: Reimbursement[];
  payrollMembers?: PayrollMember[];
  loans?: LoanEntry[];
  roomColors?: RoomColor[];
  autoTrips?: AutoTrip[];
}): Repositories & {
  games: ReturnType<typeof memoryRepo<Game>>;
  sidebets: ReturnType<typeof memoryRepo<Sidebet>>;
  paytables: ReturnType<typeof memoryRepo<Paytable>>;
  feeSchedules: ReturnType<typeof memoryRepo<FeeSchedule>>;
  sessions: ReturnType<typeof memoryRepo<Session>>;
  rounds: ReturnType<typeof memoryRepo<Round>>;
  reimbursements: ReturnType<typeof memoryRepo<Reimbursement>>;
  payrollMembers: ReturnType<typeof memoryRepo<PayrollMember>>;
  loans: ReturnType<typeof memoryRepo<LoanEntry>>;
  roomColors: ReturnType<typeof memoryRepo<RoomColor>>;
  autoTrips: ReturnType<typeof memoryRepo<AutoTrip>>;
} {
  return {
    games: memoryRepo(seed.games ?? [], "game_id"),
    sidebets: memoryRepo(seed.sidebets ?? [], "sidebet_id"),
    paytables: memoryRepo(seed.paytables ?? [], "paytable_id"),
    feeSchedules: memoryRepo(seed.feeSchedules ?? [], "schedule_id"),
    sessions: memoryRepo(seed.sessions ?? [], "session_id"),
    rounds: memoryRepo(seed.rounds ?? [], "round_id"),
    lossReports: toLossReportRepository(memoryRepo(seed.lossReports ?? [], "loss_id")),
    lossEvidence: toAppendOnly(memoryRepo(seed.lossEvidence ?? [], "evidence_id")),
    auditLog: toAppendOnly(memoryRepo(seed.auditLog ?? [], "entry_id")),
    reimbursements: memoryRepo(seed.reimbursements ?? [], "reimbursement_id"),
    payrollMembers: memoryRepo(seed.payrollMembers ?? [], "membership_id"),
    loans: memoryRepo(seed.loans ?? [], "loan_entry_id"),
    roomColors: memoryRepo(seed.roomColors ?? [], "room"),
    autoTrips: memoryRepo(seed.autoTrips ?? [], "player_key"),
  };
}

const game = gameSchema.parse({
  game_id: "g1",
  name: "Test game",
  edge_pct: 0.01,
  exposure_mult: 1,
  edited_by: "Ray Tang",
  owner_id: "",
  _row_version: 2,
});

const sidebet = sidebetSchema.parse({
  sidebet_id: "sb1",
  game_id: "g1",
  name: "Trips",
  edge_pct: 0.1,
  _row_version: 1,
});

const paytable = paytableSchema.parse({
  paytable_id: "pt1",
  sidebet_id: "sb1",
  ordinal: 1,
  outcome: "Trips",
  payout: "9:1",
  _row_version: 1,
});

const schedule = feeScheduleSchema.parse({
  schedule_id: "fs1",
  game_id: "g1",
  basis: "tta",
  tier_min: 0,
  tier_max: null,
  pd_fee: 1,
  _row_version: 1,
});

const session = sessionSchema.parse({
  session_id: "s1",
  date: "2026-08-21",
  casino: "Demo Room",
  buy_in: 1000,
  time_in: "09:00",
  logged_by: "Ray Tang",
  logged_at: "2026-08-21T16:00:00.000Z",
  owner_id: "",
  _row_version: 1,
});

describe("authorized repositories", () => {
  it("does not cascade child deletes when the parent version is stale", async () => {
    const inner = fixtureRepos({ games: [{ ...game }], sidebets: [sidebet], paytables: [paytable], feeSchedules: [schedule] });
    const repos = createAuthorizedRepositories(inner, admin);
    await expect(repos.games.remove("g1", 1)).rejects.toBeInstanceOf(ConflictError);
    expect(inner.paytables.removed).toEqual([]);
    expect(inner.sidebets.removed).toEqual([]);
    expect(inner.feeSchedules.removed).toEqual([]);
    expect(inner.games.removed).toEqual([]);
  });

  it("freezes a legacy game owner so an admin edit cannot steal it via edited_by", async () => {
    const inner = fixtureRepos({ games: [{ ...game }] });
    const repos = createAuthorizedRepositories(inner, admin);
    const updated = await repos.games.update("g1", { notes: "checked" }, 2);
    expect(updated.owner_id).toBe("Ray Tang");
    expect(updated.edited_by).toBe("Admin");
    const asRay = createAuthorizedRepositories(inner, ray);
    await expect(asRay.games.update("g1", { notes: "still mine" }, 3)).resolves.toMatchObject({ notes: "still mine" });
  });

  it("lets an admin change logged_by without dropping the field", async () => {
    const inner = fixtureRepos({ sessions: [session] });
    const repos = createAuthorizedRepositories(inner, admin);
    const updated = await repos.sessions.update("s1", { logged_by: "Other Person", notes: "fix name" }, 1);
    expect(updated.logged_by).toBe("Other Person");
    expect(updated.owner_id).toBe("Ray Tang");
  });

  it("strips logged_by from an individual patch so they cannot impersonate", async () => {
    const inner = fixtureRepos({ sessions: [{ ...session, owner_id: "ray" }] });
    const repos = createAuthorizedRepositories(inner, ray);
    const updated = await repos.sessions.update("s1", { logged_by: "Other Person", notes: "hi" }, 1);
    expect(updated.logged_by).toBe("Ray Tang");
    expect(updated.notes).toBe("hi");
  });

  it("lets a teammate log a session for another player, who can then cash it out", async () => {
    const inner = fixtureRepos({});
    const asRay = createAuthorizedRepositories(inner, ray, team);
    const created = await asRay.sessions.create(
      { date: "2026-10-15", casino: "Commerce", buy_in: 2000, time_in: "20:00", logged_by: "x", logged_at: "t", player_id: "dana" },
      "s-for-dana",
    );
    expect(created).toMatchObject({ player: "Dana Reyes", player_id: "dana", logged_by: "Ray Tang", owner_id: "ray" });

    const asDana = createAuthorizedRepositories(inner, dana, team);
    const closed = await asDana.sessions.update("s-for-dana", { buy_out: 2600, time_out: "23:30" }, 1);
    expect(closed).toMatchObject({ buy_out: 2600, time_out: "23:30", casino: "Commerce" });
  });

  it("defaults the player to the account logging it", async () => {
    const inner = fixtureRepos({});
    const repos = createAuthorizedRepositories(inner, dana, team);
    const created = await repos.sessions.create(
      { date: "2026-10-15", casino: "Bike", buy_in: 500, time_in: "12:00", logged_by: "x", logged_at: "t" },
      "s-own",
    );
    expect(created).toMatchObject({ player: "Dana Reyes", player_id: "dana" });
  });

  it("logs a finished cash session in one step, with no rounds", async () => {
    const inner = fixtureRepos({});
    const repos = createAuthorizedRepositories(inner, admin, team);
    const created = await repos.sessions.create(
      {
        date: "2026-10-14",
        casino: "Commerce",
        buy_in: 1000,
        buy_out: 1400,
        time_in: "18:00",
        time_out: "22:00",
        logged_by: "Office",
        logged_at: "t",
        player: "Walk-in Backer",
      },
      "s-done",
    );
    expect(created).toMatchObject({ player: "Walk-in Backer", player_id: "", buy_out: 1400 });
  });

  it("closes an open cash session without rounds, but not one whose rounds lack coverage", async () => {
    const inner = fixtureRepos({
      sessions: [{ ...session, owner_id: "ray" }, { ...session, session_id: "s2", owner_id: "ray" }],
      rounds: [
        { round_id: "r1", session_id: "s2", seq: 1, tta: 100, booked: 100, bonus_action: null, fee_tier: "", fee_paid: 1, result: 5, note: "", _row_version: 1 },
      ],
    });
    const repos = createAuthorizedRepositories(inner, ray, team);
    await expect(repos.sessions.update("s1", { buy_out: 900, time_out: "11:00" }, 1)).resolves.toMatchObject({ buy_out: 900 });
    await expect(repos.sessions.update("s2", { buy_out: 900, time_out: "11:00" }, 1)).rejects.toThrow(/round totals/);
    await expect(
      repos.sessions.update("s2", { buy_out: 900, time_out: "11:00", rounds_banked: 1, coverage_pct: 1, collection_paid: 1 }, 1),
    ).resolves.toMatchObject({ coverage_pct: 1 });
  });

  it("keeps the player from reassigning a session someone else logged", async () => {
    const inner = fixtureRepos({ sessions: [{ ...session, owner_id: "ray", player: "Dana Reyes", player_id: "dana" }] });
    const asDana = createAuthorizedRepositories(inner, dana, team);
    await expect(asDana.sessions.update("s1", { player_id: "ray" }, 1)).rejects.toThrow(/who played/);
    await expect(asDana.sessions.update("s1", { player_id: "dana", notes: "ok" }, 1)).resolves.toMatchObject({ notes: "ok" });
  });
});

describe("resolveSessionPlayer", () => {
  it("rejects an unknown account id and links a typed teammate name", () => {
    expect(() => resolveSessionPlayer({ player_id: "nobody" }, ray, team, "")).toThrow(/Unknown player/);
    expect(resolveSessionPlayer({ player: "dana reyes" }, admin, team, "")).toEqual({ player: "Dana Reyes", player_id: "dana" });
    expect(resolveSessionPlayer({}, admin, team, "Office")).toEqual({ player: "Office", player_id: "" });
  });
});

describe("reimbursements", () => {
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const fullTeam: TeamMember[] = [...team, { id: "sam", name: "Sam Park" }];

  function owed(overrides: Partial<Reimbursement> = {}): Reimbursement {
    return reimbursementSchema.parse({
      reimbursement_id: "rb1",
      date: "2026-10-20",
      payee: "Dana Reyes",
      payee_id: "dana",
      amount: 300,
      reason: "Buy-in from own cash",
      requested_by: "Dana Reyes",
      requested_at: "2026-10-20T20:00:00.000Z",
      owner_id: "dana",
      _row_version: 1,
      ...overrides,
    });
  }

  describe("trip backers", () => {
    afterEach(() => setTripStoresForTests(undefined));
    const onTrip = (id: string, date: string, backing = "Ray:50|Shiva Oswal:50") =>
      sessionSchema.parse({ ...session, session_id: id, date, player: "Dana Reyes", player_id: "dana", logged_by: "Dana Reyes", owner_id: "dana", buy_out: 1200, time_out: "12:00", trip: "Vegas", backing });
    const stores = (trips: TripRecord[], fund: FundEntry[]) =>
      setTripStoresForTests({ trips: memoryRepo(trips, "trip_key") as never, fund: memoryRepo(fund, "entry_id") as never });
    const fundRow = (person: string, person_id: string, amount: number): FundEntry => ({
      entry_id: `tf_${person_id}`, trip: "Vegas", date: "2026-10-17", kind: "contribution", person, person_id, amount,
      category: "", note: "", recorded_by: "Ray", recorded_at: `2026-10-17T00:00:0${amount % 7}Z`, status: "", paid_by: "", reimbursement_id: "", _row_version: 1,
    });

    it("a reimbursement filed during the payee's trip takes the trip's split; outside it stays unassigned", async () => {
      stores([], []);
      const repos = fixtureRepos({ sessions: [onTrip("v1", "2026-10-18"), onTrip("v2", "2026-10-22")] });
      const auth = createAuthorizedRepositories(repos, dana, fullTeam);
      const during = await auth.reimbursements.create({ date: "2026-10-20", amount: 40, requested_by: "x", reason: "Gas" }, "rb_in");
      expect(during.backing).toBe("Ray:50|Shiva Oswal:50");
      const after = await auth.reimbursements.create({ date: "2026-10-25", amount: 40, requested_by: "x", reason: "Gas" }, "rb_out");
      expect(after.backing ?? "").toBe("");
    });

    it("when the fund backs the trip, owed reimbursements follow the owners' shares and paid ones are left alone", async () => {
      stores(
        [{ trip_key: "vegas", name: "Vegas", started_on: "2026-10-17", started_by: "Ray", started_at: "", fund_backs: true, _row_version: 1 }],
        [fundRow("Ray", "ray", 6000), fundRow("Shiva Oswal", "agni", 4000)],
      );
      const repos = fixtureRepos({
        sessions: [onTrip("v1", "2026-10-18"), onTrip("v2", "2026-10-22")],
        reimbursements: [owed({ date: "2026-10-19" }), owed({ reimbursement_id: "rb_paid", date: "2026-10-19", status: "paid", paid_at: "x", paid_by: "Ray" })],
      });
      const result = await applyFundBacking("Vegas", createAuthorizedRepositories(repos, ray, fullTeam), fullTeam);
      expect(result).toMatchObject({ updated: 2, reimbursements: 1 });
      const rows = await repos.reimbursements.list();
      expect(rows.find((r) => r.reimbursement_id === "rb1")?.backing).toBe("Ray:60|Shiva Oswal:40");
      expect(rows.find((r) => r.reimbursement_id === "rb_paid")?.backing).toBe("");
      expect((await repos.sessions.list()).map((s) => s.backing)).toEqual(["Ray:60|Shiva Oswal:40", "Ray:60|Shiva Oswal:40"]);
    });
  });

  describe("backer shares", () => {
    const shiva: AuthUser = { role: "individual", userId: "agni", name: "Shiva Oswal" };
    const damonPayee: AuthUser = { role: "employee", userId: "dana", name: "Dana Reyes" };
    const split = () => fixtureRepos({ reimbursements: [owed({ amount: 100, backing: "Ray:50|Shiva Oswal:50" })] });

    it("each backer pays their own share; it's paid once every share is, and undoing one reopens it", async () => {
      const repos = split();
      const asShiva = createAuthorizedRepositories(repos, shiva, fullTeam);
      const half = await asShiva.reimbursements.update("rb1", { backer_paid: "Shiva Oswal@2026-12-22T10:00:00.000Z" }, 1);
      expect(half).toMatchObject({ status: "owed", paid_at: "" });
      expect(half.backer_paid).toContain("Shiva Oswal@");
      // The payee (an employee) can't mark a backer's share; nor can Shiva mark Ray's.
      await expect(
        createAuthorizedRepositories(repos, damonPayee, fullTeam).reimbursements.update("rb1", { backer_paid: `${half.backer_paid}|Ray@x` }, 2),
      ).rejects.toThrow("only mark your own share");
      const asRay = createAuthorizedRepositories(repos, ray, fullTeam);
      const full = await asRay.reimbursements.update("rb1", { backer_paid: `${half.backer_paid}|Ray@2026-12-22T11:00:00.000Z` }, 2);
      expect(full).toMatchObject({ status: "paid", paid_by: "Ray Tang" });
      expect(full.paid_at).not.toBe("");
      const reopened = await asShiva.reimbursements.update("rb1", { backer_paid: "Ray@2026-12-22T11:00:00.000Z" }, 3);
      expect(reopened).toMatchObject({ status: "owed", paid_at: "", paid_by: "" });
      // Ray's share keeps the time the server recorded for it.
      expect(reopened.backer_paid).toBe(full.backer_paid.split("|").find((piece) => piece.startsWith("Ray@")));
    });

    it("marking the whole thing paid pays every share, and undoing it clears them", async () => {
      const repos = split();
      const asRay = createAuthorizedRepositories(repos, ray, fullTeam);
      const paid = await asRay.reimbursements.update("rb1", { status: "paid" }, 1);
      expect(paid.status).toBe("paid");
      expect(paid.backer_paid).toMatch(/^Ray@.+\|Shiva Oswal@.+$/);
      const undone = await asRay.reimbursements.update("rb1", { status: "owed" }, 2);
      expect(undone).toMatchObject({ status: "owed", backer_paid: "", paid_at: "" });
    });

    it("an unassigned reimbursement has no shares to mark", async () => {
      const repos = fixtureRepos({ reimbursements: [owed()] });
      await expect(createAuthorizedRepositories(repos, ray, fullTeam).reimbursements.update("rb1", { backer_paid: "Ray@x" }, 1)).rejects.toThrow(
        "Set who pays this back",
      );
    });

    it("a fully paid one stays paid when its split changes; a partly paid one keeps shares of backers still in it", async () => {
      const repos = fixtureRepos({
        reimbursements: [
          owed({ amount: 100, backing: "Ray:50|Shiva Oswal:50", status: "paid", paid_at: "2026-12-01T00:00:00.000Z", paid_by: "Ray Tang" }),
          owed({ reimbursement_id: "rb2", amount: 100, backing: "Ray:50|Shiva Oswal:50", backer_paid: "Ray@2026-12-02T00:00:00.000Z" }),
        ],
      });
      const asRay = createAuthorizedRepositories(repos, ray, fullTeam);
      const stillPaid = await asRay.reimbursements.update("rb1", { backing: "Ray:100" }, 1);
      expect(stillPaid).toMatchObject({ status: "paid", backer_paid: "Ray@2026-12-01T00:00:00.000Z" });
      const nowPaid = await asRay.reimbursements.update("rb2", { backing: "Ray:100" }, 1);
      expect(nowPaid).toMatchObject({ status: "paid", backer_paid: "Ray@2026-12-02T00:00:00.000Z" });
    });
  });

  it("files for yourself by default and always starts owed", async () => {
    const repos = fixtureRepos({});
    const created = await createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.create(
      { date: "2026-10-20", amount: 40, requested_by: "spoofed", reason: "Gas" },
      "rb2",
    );
    expect(created).toMatchObject({ payee: "Dana Reyes", payee_id: "dana", requested_by: "Dana Reyes", owner_id: "dana" });
    expect(reimbursementSchema.parse(created).status).toBe("owed");
  });

  it("lets a teammate file on someone's behalf, linking a typed name to their account", async () => {
    const repos = fixtureRepos({});
    const created = await createAuthorizedRepositories(repos, ray, fullTeam).reimbursements.create(
      { date: "2026-10-20", amount: 40, requested_by: "Ray Tang", payee: "dana reyes" },
      "rb2",
    );
    expect(created).toMatchObject({ payee: "Dana Reyes", payee_id: "dana", requested_by: "Ray Tang" });
  });

  it("only Ray or admin sets who pays a reimbursement back; a filer's split is dropped; it must add to 100%", async () => {
    const repos = fixtureRepos({ reimbursements: [owed({ status: "paid", paid_at: "2026-10-22", paid_by: "Ray Tang" })] });
    const filed = await createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.create(
      { date: "2026-10-20", amount: 40, requested_by: "Dana Reyes", backing: "Dana Reyes:100" },
      "rb2",
    );
    expect(filed.backing ?? "").toBe("");
    await expect(createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.update("rb2", { backing: "Ray Tang:100" }, 1)).rejects.toThrow(
      "Only Ray or an admin",
    );
    const asRay = createAuthorizedRepositories(repos, ray, fullTeam);
    await expect(asRay.reimbursements.update("rb1", { backing: "Ray Tang:60|Sam Park:30" }, 1)).rejects.toThrow("90%");
    // Even on a paid one: it changes who owes, not what was paid.
    const split = await asRay.reimbursements.update("rb1", { backing: " Ray Tang:60 | Sam Park:40 " }, 1);
    expect(split).toMatchObject({ backing: "Ray Tang:60|Sam Park:40", status: "paid" });
  });

  it("ignores paid status sent on create", async () => {
    const repos = fixtureRepos({});
    await createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.create(
      { date: "2026-10-20", amount: 40, requested_by: "Dana Reyes", status: "paid" } as never,
      "rb2",
    );
    expect(reimbursementSchema.parse((await repos.reimbursements.list())[0]).status).toBe("owed");
  });

  it("lets partners and admin mark paid, stamping who and when", async () => {
    const repos = fixtureRepos({ reimbursements: [owed()] });
    const paid = await createAuthorizedRepositories(repos, ray, fullTeam).reimbursements.update(
      "rb1",
      { status: "paid", paid_by: "spoofed" },
      1,
    );
    expect(paid).toMatchObject({ status: "paid", paid_by: "Ray Tang" });
    expect(paid.paid_at).not.toBe("");
    const reopened = await createAuthorizedRepositories(repos, admin, fullTeam).reimbursements.update(
      "rb1",
      { status: "owed" },
      2,
    );
    expect(reopened).toMatchObject({ status: "owed", paid_at: "", paid_by: "" });
  });

  it("does not let an employee mark paid, even their own", async () => {
    const repos = fixtureRepos({ reimbursements: [owed()] });
    await expect(
      createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.update("rb1", { status: "paid" }, 1),
    ).rejects.toThrow("Only a partner or an admin");
  });

  it("lets the filer and the payee edit while owed, but not other teammates", async () => {
    const filedByRay = owed({ requested_by: "Ray Tang", owner_id: "ray" });
    const repos = fixtureRepos({ reimbursements: [filedByRay] });
    const asPayee = await createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.update(
      "rb1",
      { amount: 320 },
      1,
    );
    expect(asPayee.amount).toBe(320);
    await expect(
      createAuthorizedRepositories(repos, sam, fullTeam).reimbursements.update("rb1", { amount: 1 }, 2),
    ).rejects.toThrow("Only whoever filed this");
    // The payee cannot hand the reimbursement to someone else; the filer can.
    await expect(
      createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.update("rb1", { payee_id: "sam" }, 2),
    ).rejects.toThrow("change who is owed");
    const moved = await createAuthorizedRepositories(repos, ray, fullTeam).reimbursements.update(
      "rb1",
      { payee_id: "sam" },
      2,
    );
    expect(moved).toMatchObject({ payee: "Sam Park", payee_id: "sam" });
  });

  it("locks a paid reimbursement against edits and deletes except by admin", async () => {
    const repos = fixtureRepos({ reimbursements: [owed({ status: "paid", paid_by: "Ray Tang" })] });
    await expect(
      createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.update("rb1", { amount: 999 }, 1),
    ).rejects.toThrow("locked");
    await expect(createAuthorizedRepositories(repos, dana, fullTeam).reimbursements.remove("rb1", 1)).rejects.toThrow(
      "delete",
    );
    await createAuthorizedRepositories(repos, admin, fullTeam).reimbursements.remove("rb1", 1);
    expect(repos.reimbursements.removed).toEqual(["rb1"]);
  });

  it("reads a status typed into the sheet by hand", () => {
    expect(owed({ status: " Paid " as never }).status).toBe("paid");
    expect(owed({ status: "" as never }).status).toBe("owed");
  });
});

describe("session payroll", () => {
  const damonUser: AuthUser = { role: "employee", userId: "damon", name: "Damon" };
  const team: TeamMember[] = [
    { id: "ray", name: "Ray Tang", role: "individual" },
    { id: "damon", name: "Damon", role: "employee" },
    { id: "sam", name: "Sam Park", role: "individual" },
  ];
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const played = () =>
    sessionSchema.parse({
      session_id: "p1",
      date: "2026-10-10",
      buy_in: 100,
      buy_out: 150,
      time_in: "18:00",
      time_out: "22:00",
      logged_by: "Damon",
      logged_at: "2026-10-10T18:00:00Z",
      owner_id: "damon",
      player: "Damon",
      player_id: "damon",
      _row_version: 1,
    });

  it("lets Ray mark someone else's session paid, stamping who and when", async () => {
    const repos = fixtureRepos({ sessions: [played()] });
    const paid = await createAuthorizedRepositories(repos, ray, team).sessions.update(
      "p1",
      { payroll_paid_at: "x", payroll_paid_by: "spoofed" },
      1,
    );
    expect(paid.payroll_paid_by).toBe("Ray Tang");
    expect(paid.payroll_paid_at).not.toBe("x");
  });

  it("refuses everyone else, including the employee and other partners", async () => {
    for (const user of [damonUser, sam]) {
      const repos = fixtureRepos({ sessions: [played()] });
      await expect(
        createAuthorizedRepositories(repos, user, team).sessions.update("p1", { payroll_paid_at: "x" }, 1),
      ).rejects.toThrow("Only Ray or an admin");
    }
  });

  it("locks a paid session against the employee's edits", async () => {
    const repos = fixtureRepos({ sessions: [{ ...played(), payroll_paid_at: "2026-10-12", payroll_paid_by: "Ray Tang" }] });
    await expect(
      createAuthorizedRepositories(repos, damonUser, team).sessions.update("p1", { time_out: "23:59" }, 1),
    ).rejects.toThrow("has been paid");
  });

  it("won't pay someone who isn't on payroll", async () => {
    const repos = fixtureRepos({ sessions: [{ ...played(), player: "Sam Park", player_id: "sam" }] });
    await expect(
      createAuthorizedRepositories(repos, ray, team).sessions.update("p1", { payroll_paid_at: "x" }, 1),
    ).rejects.toThrow("isn't on payroll");
  });

  it("won't pay a session that is still open", async () => {
    const repos = fixtureRepos({ sessions: [{ ...played(), buy_out: null, time_out: "" }] });
    await expect(
      createAuthorizedRepositories(repos, admin, team).sessions.update("p1", { payroll_paid_at: "x" }, 1),
    ).rejects.toThrow("End the session");
  });
});

describe("payroll members", () => {
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const roster: TeamMember[] = [...team, { id: "sam", name: "Sam Park", role: "individual" }];
  const add = { member_id: "sam", member_name: "", added_by: "", added_at: "", hourly_rate: null, overtime_rate: null };

  it("lets Ray add an individual, once", async () => {
    const repos = fixtureRepos({});
    const authorized = createAuthorizedRepositories(repos, ray, roster);
    const row = await authorized.payrollMembers.create({ ...add, member_id: "SAM" }, "pm1");
    expect(row).toMatchObject({ member_id: "sam", member_name: "Sam Park", added_by: "Ray Tang" });
    await authorized.payrollMembers.create(add, "pm2");
    expect(await repos.payrollMembers.list()).toHaveLength(1);
  });

  it("refuses anyone but Ray or admin, and people without an account", async () => {
    const repos = fixtureRepos({});
    await expect(createAuthorizedRepositories(repos, sam, roster).payrollMembers.create(add, "pm1")).rejects.toThrow(
      "Only Ray or an admin",
    );
    await expect(
      createAuthorizedRepositories(repos, admin, roster).payrollMembers.create({ ...add, member_id: "stranger" }, "pm1"),
    ).rejects.toThrow("account");
  });

  it("only Ray or admin can take someone off", async () => {
    const repos = fixtureRepos({
      payrollMembers: [{ membership_id: "pm1", member_id: "sam", member_name: "Sam Park", added_by: "Ray Tang", added_at: "", hourly_rate: null, overtime_rate: null, _row_version: 1 }],
    });
    await expect(createAuthorizedRepositories(repos, sam, roster).payrollMembers.remove("pm1", 1)).rejects.toThrow(
      "Only Ray or an admin",
    );
    await createAuthorizedRepositories(repos, admin, roster).payrollMembers.remove("pm1", 1);
    expect(repos.payrollMembers.removed).toEqual(["pm1"]);
  });
});

describe("session start dates", () => {
  // 1:32am Pacific on Oct 23.
  const clock = () => new Date("2026-10-23T08:32:00Z");
  const base = { buy_in: 100, time_in: "19:30", logged_by: "Ray Tang", logged_at: "", casino: "" };

  it("fixes a session saved after midnight with the next day's date", async () => {
    const repos = fixtureRepos({});
    const created = await createAuthorizedRepositories(repos, ray, team, clock).sessions.create(
      { ...base, date: "2026-10-23" },
      "s1",
    );
    expect(created.date).toBe("2026-10-22");
  });

  it("fixes it on edit too, but leaves other edits alone", async () => {
    const repos = fixtureRepos({});
    const authorized = createAuthorizedRepositories(repos, ray, team, clock);
    await authorized.sessions.create({ ...base, date: "2026-10-22", time_in: "00:10" }, "s1");
    const edited = await authorized.sessions.update("s1", { time_in: "20:00", date: "2026-10-23" }, 1);
    expect(edited.date).toBe("2026-10-22");
    const untouched = await authorized.sessions.update("s1", { buy_in: 250 }, 2);
    expect(untouched.date).toBe("2026-10-22");
  });
});

describe("loans", () => {
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const roster: TeamMember[] = [...team, { id: "sam", name: "Sam Park" }];
  const loan = { date: "2026-10-26", kind: "loan" as const, amount: 20000, recorded_by: "x" };

  it("records a loan between two people, linking known names to accounts", async () => {
    const repos = fixtureRepos({});
    const row = await createAuthorizedRepositories(repos, ray, roster).loans.create(
      { ...loan, from_name: "Shiva", to_name: "dana reyes" },
      "ln1",
    );
    expect(row).toMatchObject({ from_name: "Shiva", from_id: "", to_name: "Dana Reyes", to_id: "dana", recorded_by: "Ray Tang", owner_id: "ray" });
  });

  it("refuses a loan to yourself and anyone without an account", async () => {
    const repos = fixtureRepos({});
    await expect(
      createAuthorizedRepositories(repos, ray, roster).loans.create({ ...loan, from_id: "ray", to_name: "ray tang" }, "ln1"),
    ).rejects.toThrow("two different people");
  });

  it("lets the recorder, either side, or admin edit; not other teammates", async () => {
    const repos = fixtureRepos({});
    await createAuthorizedRepositories(repos, ray, roster).loans.create({ ...loan, from_name: "Shiva", to_id: "dana" }, "ln1");
    const asBorrower = await createAuthorizedRepositories(repos, dana, roster).loans.update("ln1", { amount: 19000 }, 1);
    expect(asBorrower.amount).toBe(19000);
    await expect(createAuthorizedRepositories(repos, sam, roster).loans.update("ln1", { amount: 1 }, 2)).rejects.toThrow(
      "Only whoever recorded this",
    );
    await expect(createAuthorizedRepositories(repos, sam, roster).loans.remove("ln1", 2)).rejects.toThrow("delete");
    await createAuthorizedRepositories(repos, admin, roster).loans.remove("ln1", 2);
    expect(repos.loans.removed).toEqual(["ln1"]);
  });
});

describe("pay rates", () => {
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const roster: TeamMember[] = [...team, { id: "damon", name: "Damon", role: "employee" }];
  const row = { membership_id: "pm1", member_id: "damon", member_name: "Damon", added_by: "", added_at: "", hourly_rate: null, overtime_rate: null, _row_version: 1 };

  it("Ray sets rates; only the rate fields change", async () => {
    const repos = fixtureRepos({ payrollMembers: [row] });
    const updated = await createAuthorizedRepositories(repos, ray, roster).payrollMembers.update(
      "pm1",
      { hourly_rate: 60, overtime_rate: 90, member_id: "sam" } as never,
      1,
    );
    expect(updated).toMatchObject({ member_id: "damon", hourly_rate: 60, overtime_rate: 90 });
  });

  it("nobody else can change them", async () => {
    const repos = fixtureRepos({ payrollMembers: [row] });
    for (const user of [sam, dana]) {
      await expect(createAuthorizedRepositories(repos, user, roster).payrollMembers.update("pm1", { hourly_rate: 999 }, 1)).rejects.toThrow(
        "Only Ray or an admin",
      );
    }
  });
});

describe("overtime requests", () => {
  const damonUser: AuthUser = { role: "employee", userId: "damon", name: "Damon" };
  const sam: AuthUser = { role: "individual", userId: "sam", name: "Sam Park" };
  const roster: TeamMember[] = [...team, { id: "damon", name: "Damon", role: "employee" }, { id: "sam", name: "Sam Park" }];
  const played = (extra: Partial<Session> = {}) =>
    sessionSchema.parse({
      session_id: "o1", date: "2026-10-20", buy_in: 100, buy_out: 100, time_in: "18:00", time_out: "06:00",
      logged_by: "Damon", logged_at: "", owner_id: "damon", player: "Damon", player_id: "damon", _row_version: 1, ...extra,
    });

  it("new sessions join the player's auto trip; only Ray or admin turns it on", async () => {
    const repos = fixtureRepos({});
    const TRIP = "Damon Pre-Thanksgiving Internship";
    await expect(createAuthorizedRepositories(repos, damonUser, roster).autoTrips.create({ player: "Damon", trip: TRIP, updated_by: "" })).rejects.toThrow(
      "Only Ray or an admin",
    );
    await createAuthorizedRepositories(repos, ray, roster).autoTrips.create({ player: "damon", trip: TRIP, since: "2026-11-01", updated_by: "" });
    const asDamon = createAuthorizedRepositories(repos, damonUser, roster);
    const start = { casino: "", buy_in: 10000, time_in: "18:00", logged_by: "Damon", logged_at: "", player_id: "damon" };
    const joined = await asDamon.sessions.create({ ...start, date: "2026-11-14" });
    expect(joined.trip).toBe(TRIP);
    // A phone uploading a session from before it was turned on leaves that one alone.
    const older = await asDamon.sessions.create({ ...start, date: "2026-10-20", time_in: "19:00" });
    expect(older.trip).toBeFalsy();
    // Someone else's sessions aren't touched.
    const sams = await createAuthorizedRepositories(repos, sam, roster).sessions.create({ ...start, date: "2026-11-14", player_id: "sam", logged_by: "Sam Park" });
    expect(sams.trip).toBeFalsy();
    // Turned off: back to no trip.
    const row = (await repos.autoTrips.list())[0];
    await createAuthorizedRepositories(repos, ray, roster).autoTrips.remove(row.player_key, row._row_version);
    expect((await asDamon.sessions.create({ ...start, date: "2026-11-15" })).trip).toBeFalsy();
  });

  it("pays backer slips one by one: a backer marks only their own, and the session is paid when all are", async () => {
    const split = "Ray:50|Shiva Oswal:50";
    const repos = fixtureRepos({ sessions: [played({ backing: split })] });
    const shiva: AuthUser = { role: "individual", userId: "shiva", name: "Shiva Oswal", registered: true };
    await expect(createAuthorizedRepositories(repos, shiva, roster).sessions.update("o1", { backer_paid: "Ray@x" }, 1)).rejects.toThrow(
      "only mark your own slip",
    );
    const half = await createAuthorizedRepositories(repos, shiva, roster).sessions.update("o1", { backer_paid: "Shiva Oswal@x" }, 1);
    expect(half.backer_paid).toMatch(/^Shiva Oswal@20/);
    expect(half.payroll_paid_at ?? "").toBe("");
    // Pay can't change once part of it has been sent.
    await expect(createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { pay_rate: 80 }, half._row_version)).rejects.toThrow(
      "already (partly) paid",
    );
    const full = await createAuthorizedRepositories(repos, ray, roster).sessions.update(
      "o1",
      { backer_paid: `${half.backer_paid}|Ray@x` },
      half._row_version,
    );
    expect(full.payroll_paid_at).toBeTruthy();
    expect(full.backer_paid.split("|")).toHaveLength(2);
    // Undoing one slip makes the session unpaid again.
    const undone = await createAuthorizedRepositories(repos, shiva, roster).sessions.update(
      "o1",
      { backer_paid: full.backer_paid.split("|").filter((piece) => !piece.startsWith("Shiva")).join("|") },
      full._row_version,
    );
    expect(undone.payroll_paid_at).toBe("");
    // Ray's whole-session check-off pays every slip.
    const all = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { payroll_paid_at: "now" }, undone._row_version);
    expect(all.backer_paid.split("|").map((piece) => piece.split("@")[0])).toEqual(["Ray", "Shiva Oswal"]);
  });

  it("only Ray or admin sets a session's own pay rate, and an auto-added trip session inherits the trip's", async () => {
    const TRIP = "Damon Pre-Thanksgiving Internship";
    const repos = fixtureRepos({ sessions: [played({ trip: TRIP })] });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { pay_rate: 999 }, 1)).rejects.toThrow("Only Ray or an admin");
    const rated = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { pay_rate: 60, pay_rate_ot: 80 }, 1);
    expect(rated).toMatchObject({ pay_rate: 60, pay_rate_ot: 80 });
    await createAuthorizedRepositories(repos, ray, roster).autoTrips.create({ player: "damon", trip: TRIP, since: "2026-11-01", updated_by: "" });
    const start = { casino: "", buy_in: 10000, time_in: "18:00", logged_by: "Damon", logged_at: "", player_id: "damon", date: "2026-11-14" };
    const joined = await createAuthorizedRepositories(repos, damonUser, roster).sessions.create(start, "n1");
    expect(joined).toMatchObject({ trip: TRIP, pay_rate: 60, pay_rate_ot: 80 });
  });

  it("a session auto-added to a trip takes the trip's backer split when the trip's sessions all share one", async () => {
    const TRIP = "Damon Pre-Thanksgiving Internship";
    const split = "Ray:50|Shiva Oswal:50";
    const repos = fixtureRepos({ sessions: [played({ trip: TRIP, backing: split })] });
    await createAuthorizedRepositories(repos, ray, roster).autoTrips.create({ player: "damon", trip: TRIP, since: "2026-11-01", updated_by: "" });
    const asDamon = createAuthorizedRepositories(repos, damonUser, roster);
    const start = { casino: "", buy_in: 10000, time_in: "18:00", logged_by: "Damon", logged_at: "", player_id: "damon" };
    const joined = await asDamon.sessions.create({ ...start, date: "2026-11-14" }, "n1");
    expect(joined).toMatchObject({ trip: TRIP, backing: split });
    // Once the trip's sessions disagree, new ones start unassigned rather than guessing.
    await createAuthorizedRepositories(repos, ray, roster).sessions.update("n1", { backing: "Ray:100" }, joined._row_version);
    const next = await asDamon.sessions.create({ ...start, date: "2026-11-15" }, "n2");
    expect(next.trip).toBe(TRIP);
    expect(next.backing ?? "").toBe("");
  });

  it("a broken auto-trip lookup never stops a session being logged", async () => {
    const repos = fixtureRepos({});
    repos.autoTrips.list = async () => {
      throw new Error("sheet down");
    };
    const created = await createAuthorizedRepositories(repos, damonUser, roster).sessions.create({
      date: "2026-11-14", casino: "", buy_in: 10000, time_in: "18:00", logged_by: "Damon", logged_at: "", player_id: "damon",
    });
    expect(created.trip).toBeFalsy();
  });

  it("Damon requests overtime, Ray approves it", async () => {
    const repos = fixtureRepos({ sessions: [played()] });
    const asked = await createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { overtime_status: "requested" }, 1);
    expect(asked.overtime_status).toBe("requested");
    const approved = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { overtime_status: "approved" }, 2);
    expect(approved.overtime_status).toBe("approved");
  });

  it("Damon can't approve his own, can't undo a decision, and others can't request for him", async () => {
    const repos = fixtureRepos({ sessions: [played()] });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { overtime_status: "approved" }, 1)).rejects.toThrow(
      "Only Ray or an admin can approve",
    );
    await expect(createAuthorizedRepositories(repos, sam, roster).sessions.update("o1", { overtime_status: "requested" }, 1)).rejects.toThrow();
    await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { overtime_status: "declined" }, 1);
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { overtime_status: "requested" }, 2)).rejects.toThrow(
      "already been decided",
    );
  });

  it("nothing changes once the session is paid", async () => {
    const repos = fixtureRepos({ sessions: [played({ payroll_paid_at: "2026-10-25", overtime_status: "requested" })] });
    await expect(createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { overtime_status: "approved" }, 1)).rejects.toThrow(
      "already paid",
    );
  });

  it("only Ray or admin can tag a session Ray sponsored, even a paid one, and new sessions start untagged", async () => {
    const repos = fixtureRepos({ sessions: [played({ payroll_paid_at: "2026-10-25" })] });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { ray_sponsored: true }, 1)).rejects.toThrow(
      "Only Ray or an admin",
    );
    const tagged = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { ray_sponsored: true }, 1);
    expect(tagged).toMatchObject({ ray_sponsored: true, payroll_paid_at: "2026-10-25" });
    const fresh = await createAuthorizedRepositories(repos, damonUser, roster).sessions.create(
      { date: "2026-10-21", buy_in: 50, time_in: "12:00", logged_by: "Damon", logged_at: "", ray_sponsored: true } as never,
      "o2",
    );
    expect(fresh.ray_sponsored).toBeFalsy();
  });

  it("Ray or admin can tag the cardroom on anyone's session, even a paid one", async () => {
    const repos = fixtureRepos({ sessions: [played({ payroll_paid_at: "2026-10-25" })] });
    const auth = createAuthorizedRepositories(repos, ray, roster);
    const tagged = await auth.sessions.update("o1", { casino: "artichoke joes", ray_sponsored: true }, 1);
    expect(tagged).toMatchObject({ casino: "Artichoke Joe's", ray_sponsored: true, payroll_paid_at: "2026-10-25" });
    const cleared = await auth.sessions.update("o1", { casino: "" }, tagged._row_version);
    expect(cleared.casino).toBe("");
  });

  it("Ray or admin tags the game on any session, even a paid one; the player only on their own unpaid one", async () => {
    const repos = fixtureRepos({ sessions: [played({ payroll_paid_at: "2026-10-25" }), played({ session_id: "o2" })] });
    const tagged = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { game_id: "gm_3cp" }, 1);
    expect(tagged).toMatchObject({ game_id: "gm_3cp", payroll_paid_at: "2026-10-25" });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { game_id: "gm_baccarat" }, 2)).rejects.toThrow(
      "has been paid",
    );
    const own = await createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o2", { game_id: "gm_baccarat" }, 1);
    expect(own.game_id).toBe("gm_baccarat");
  });

  it("the player tags the cardroom on their own session until it's fully paid, even with one backer's slip paid", async () => {
    const repos = fixtureRepos({
      sessions: [
        played({ payroll_paid_at: "2026-10-25" }),
        played({ session_id: "o2", backing: "Ray:50|Shiva Oswal:50", backer_paid: "Ray@2026-12-22T01:47:24.308Z" }),
      ],
    });
    const damon = createAuthorizedRepositories(repos, damonUser, roster);
    const own = await damon.sessions.update("o2", { casino: "M8trix" }, 1);
    expect(own).toMatchObject({ casino: "M8trix", backer_paid: "Ray@2026-12-22T01:47:24.308Z" });
    await expect(damon.sessions.update("o1", { casino: "Bay 101" }, 1)).rejects.toThrow("has been paid");
    await expect(createAuthorizedRepositories(repos, dana, roster).sessions.update("o2", { casino: "Bay 101" }, own._row_version)).rejects.toThrow(
      "Only the person who logged this session",
    );
  });

  it("only Ray or admin sets a session's backers, on any session, and a split must add to 100%", async () => {
    const repos = fixtureRepos({ sessions: [played({ payroll_paid_at: "2026-10-25" })] });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { backing: "Damon:100" }, 1)).rejects.toThrow(
      "Only Ray or an admin",
    );
    const auth = createAuthorizedRepositories(repos, ray, roster);
    await expect(auth.sessions.update("o1", { backing: "Ray Tang:80" }, 1)).rejects.toThrow("80%");
    const split = await auth.sessions.update("o1", { backing: "Ray Tang:80|Damon:20" }, 1);
    expect(split).toMatchObject({ backing: "Ray Tang:80|Damon:20", payroll_paid_at: "2026-10-25" });
    const fresh = await createAuthorizedRepositories(repos, damonUser, roster).sessions.create(
      { date: "2026-10-21", buy_in: 50, time_in: "12:00", logged_by: "Damon", logged_at: "", casino: "", backing: "Damon:100" },
      "o9",
    );
    expect(fresh.backing ?? "").toBe("");
  });

  it("only Ray or admin sets room colors, and setting one twice updates it", async () => {
    const repos = fixtureRepos({});
    await expect(createAuthorizedRepositories(repos, damonUser, roster).roomColors.create({ room: "Oaks", color: "#8b5a2b", updated_by: "" })).rejects.toThrow(
      "Only Ray or an admin",
    );
    const auth = createAuthorizedRepositories(repos, ray, roster);
    await auth.roomColors.create({ room: "the oaks", color: "#8b5a2b", updated_by: "" });
    const again = await auth.roomColors.create({ room: "Oaks", color: "#654321", updated_by: "" });
    expect(again).toMatchObject({ room: "Oaks", color: "#654321", _row_version: 2 });
    expect(await createAuthorizedRepositories(repos, damonUser, roster).roomColors.list()).toHaveLength(1);
  });

  it("only Ray or admin puts sessions in a trip, on anyone's session", async () => {
    const repos = fixtureRepos({ sessions: [played()] });
    await expect(createAuthorizedRepositories(repos, damonUser, roster).sessions.update("o1", { trip: "LA" }, 1)).rejects.toThrow(
      "Only Ray or an admin",
    );
    const tripped = await createAuthorizedRepositories(repos, ray, roster).sessions.update("o1", { trip: "  LA Aug 2026 " }, 1);
    expect(tripped.trip).toBe("LA Aug 2026");
  });
});

describe("duplicate sessions", () => {
  it("the same session arriving under a second id is returned, not added again", async () => {
    const repos = fixtureRepos({});
    const authorized = createAuthorizedRepositories(repos, ray, team);
    const fields = { date: "2026-10-30", buy_in: 15000, time_in: "19:00", logged_by: "Ray Tang", logged_at: "", casino: "", player_id: "dana" };
    const first = await authorized.sessions.create(fields, "typed-by-hand");
    const late = await authorized.sessions.create(fields, "stuck-on-phone");
    expect(late.session_id).toBe(first.session_id);
    expect(await repos.sessions.list()).toHaveLength(1);
    // A genuinely different session that night is still added.
    await authorized.sessions.create({ ...fields, time_in: "23:30" }, "second-session");
    expect(await repos.sessions.list()).toHaveLength(2);
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as permissions from "@/lib/auth/permissions";
import { isAccountRole, isAdmin, isConfiguredAccountRole, isPrivilegedUser, type AuthUser } from "@/lib/auth/types";
import { canMarkPayrollPaid, canSeeAllPayroll } from "@/lib/payroll";

vi.mock("server-only", () => ({}));

const kevin: AuthUser = { role: "backer", userId: "gtz", name: "Kevin Zhao" };

describe("backers", () => {
  it("can sign in but have no team permissions, even with an old admin grant", () => {
    expect(isAccountRole("backer")).toBe(true);
    expect(isConfiguredAccountRole("backer")).toBe(false);
    const user = { ...kevin, admin: true };
    expect([isAdmin(user), isPrivilegedUser(user), canMarkPayrollPaid(user), canSeeAllPayroll(user)]).toEqual([false, false, false, false]);
    for (const [name, check] of Object.entries(permissions)) {
      if (!/^can(Submit|Review|SeeAll|Request|Settle|Record|Approve|Manage)/.test(name)) continue;
      expect((check as (u: AuthUser) => boolean)(user), name).toBe(false);
    }
  });

  it("get trimmed, finished sessions and the game lists, and nothing else", async () => {
    const { getRepositories, getRepositoriesForUser } = await import("@/lib/repositories");
    const all = await getRepositories();
    const secret = { payroll_paid_by: "Ray", backing: "Ray:50|Kevin:50", backer_paid: "Ray@x", pay_rate: 61, notes: "private note", partners: "P", split_terms: "S", ray_sponsored: true, overtime_status: "approved" as const };
    const row = { date: "2026-12-01", casino: "M8trix", buy_in: 1000, buy_out: 1500, time_in: "12:00", time_out: "17:00", player: "Damon", player_id: "damon", logged_by: "Shiva", logged_at: "2026-12-01T20:00:00Z", low_stack: 700, trip: "T", ...secret };
    const done = await all.sessions.create(row as never);
    const open = await all.sessions.create({ ...row, buy_out: null, time_out: "" } as never);
    const repos = await getRepositoriesForUser(kevin);
    const list = await repos.sessions.list();
    expect(list.some((s) => s.session_id === open.session_id)).toBe(false);
    const seen = list.find((s) => s.session_id === done.session_id)!;
    expect(seen).toMatchObject({ buy_in: 1000, buy_out: 1500, low_stack: 700, player: "Damon", trip: "T", logged_by: "Damon" });
    expect(seen).toMatchObject({ payroll_paid_by: "", backing: "", backer_paid: "", pay_rate: null, notes: "", partners: "", split_terms: "", ray_sponsored: false, overtime_status: "", owner_id: "" });
    for (const tab of ["games", "sidebets", "paytables", "feeSchedules", "roomColors"] as const) expect(Array.isArray(await repos[tab].list())).toBe(true);
    for (const tab of ["rounds", "reimbursements", "payrollMembers", "loans", "autoTrips", "lossReports", "lossEvidence", "auditLog"] as const) expect(() => repos[tab].list(), tab).toThrow(/no access/);
    expect(() => repos.sessions.get(done.session_id)).toThrow(/no access/);
    expect(() => repos.sessions.update(done.session_id, {}, 1)).toThrow(/no access/);
    expect(() => repos.sessions.create(row as never)).toThrow(/no access/);
    expect(() => repos.games.remove("x", 1)).toThrow(/no access/);
  });

  it("only these routes let them in", () => {
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (readFileSync(file, "utf8").includes("allowBackers")) routes.push(file);
      }
    };
    walk("src/app");
    expect(routes.sort()).toEqual(["fee-schedules", "games", "investments", "paytables", "room-colors", "sessions", "sidebets"].map((name) => path.join("src/app/api", name, "route.ts")));
  });
});

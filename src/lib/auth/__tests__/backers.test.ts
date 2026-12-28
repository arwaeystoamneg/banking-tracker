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

  it("never get the team's repositories", async () => {
    const { getRepositoriesForUser } = await import("@/lib/repositories");
    await expect(getRepositoriesForUser(kevin)).rejects.toThrow(/no access/);
  });

  it("only the investments route lets them in", () => {
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (readFileSync(file, "utf8").includes("allowBackers")) routes.push(file);
      }
    };
    walk("src/app");
    expect(routes).toEqual([path.join("src/app/api/investments/route.ts")]);
  });
});

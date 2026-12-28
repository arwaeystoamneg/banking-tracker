import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { canManageAdmins } from "@/lib/auth/permissions";
import { listTeamMembers } from "@/lib/auth/accounts";
import { grantAdmin, listAdminIds, revokeAdmin } from "@/lib/auth/admins";
import { refreshPersonsTrips } from "@/lib/api/tripFundAccess";
import { syncFeeWithRole } from "@/lib/backerFeeStore";
import { listRanks, setRank } from "@/lib/auth/ranks";
import { CONFIGURED_ACCOUNT_ROLES, OWNER_ACCOUNT_ID } from "@/lib/auth/types";

export const dynamic = "force-dynamic";

/** Everyone with an account and their rank: role, admin, frozen. Ray only. */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    if (!canManageAdmins(user)) throw new AuthorizationError("Only Ray can manage ranks");
    const [team, admins, ranks] = await Promise.all([listTeamMembers(), listAdminIds(), listRanks()]);
    return NextResponse.json(
      team.map((member) => ({
        id: member.id,
        name: member.name,
        role: member.role ?? "individual",
        admin: member.id === OWNER_ACCOUNT_ID || admins.has(member.id),
        frozen: member.id !== OWNER_ACCOUNT_ID && ranks.get(member.id)?.frozen === true,
        owner: member.id === OWNER_ACCOUNT_ID,
      })),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return apiError(err);
  }
}

const changeSchema = z.object({
  id: z.string().trim().min(1),
  admin: z.boolean().optional(),
  role: z.enum(CONFIGURED_ACCOUNT_ROLES).optional(),
  frozen: z.boolean().optional(),
});

/** Ray changes someone's rank. Nobody can change Ray's. Takes effect on that person's next page load. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canManageAdmins(user)) throw new AuthorizationError("Only Ray can change ranks");
    const { id, admin, role, frozen } = changeSchema.parse(await request.json());
    const target = (await listTeamMembers()).find((member) => member.id === id.trim().toLowerCase());
    if (!target) throw new InputError("No account with that id");
    if (target.id === OWNER_ACCOUNT_ID) throw new InputError("Ray's rank can't change");
    const willBeBacker = (role ?? target.role) === "backer";
    if (admin === true && willBeBacker) throw new InputError("A backer can't be an admin. Make them a partner first.");
    // The fee first: if it can't be saved, they stay as they were instead of becoming a backer with no fee.
    const feeChanged = role !== undefined && (await syncFeeWithRole(target, role === "backer", user.name));
    if (role === "backer") await revokeAdmin(target.id);
    if (admin === true) await grantAdmin(target.id, target.name, user.name);
    if (admin === false) await revokeAdmin(target.id);
    if (role !== undefined || frozen !== undefined) {
      await setRank(target.id, target.name, { ...(role ? { role } : {}), ...(frozen !== undefined ? { frozen } : {}) }, user.name);
    }
    if (feeChanged) await refreshPersonsTrips(target.id, user);
    return NextResponse.json({ id: target.id, admin, role, frozen });
  } catch (err) {
    return apiError(err);
  }
}

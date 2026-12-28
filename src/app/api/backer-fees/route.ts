import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { listTeamMembers } from "@/lib/auth/accounts";
import { backerFeeInputSchema } from "@/lib/backerFees";
import { listPeople } from "@/lib/ghostStore";
import { listBackerFees, setBackerFee } from "@/lib/backerFeeStore";
import { canMarkPayrollPaid, canSeeAllPayroll } from "@/lib/payroll";

export const dynamic = "force-dynamic";

/** Every backer's dated fee, for people who can see everyone's pay; nobody else gets any. */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    return NextResponse.json(canSeeAllPayroll(user) ? await listBackerFees() : [], { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/** Ray or an admin sets one person's hourly fee from a date on (null = no fee from then). */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can set backer fees");
    const input = backerFeeInputSchema.parse(await request.json());
    const typed = input.person.toLowerCase();
    const team = await listTeamMembers();
    const people = await listPeople(team);
    const found = people.find((person) => (input.person_id ? person.id === input.person_id.toLowerCase() : person.name.trim().toLowerCase() === typed || person.id === typed));
    const member = found && team.find((person) => person.id === found.id);
    return NextResponse.json(await setBackerFee(member ? { ...input, person: member.name, person_id: member.id } : { ...input, person_id: "" }, user.name, people));
  } catch (err) {
    return apiError(err);
  }
}

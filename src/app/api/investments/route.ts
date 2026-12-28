import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api/respond";
import { listTeamMembers } from "@/lib/auth/accounts";
import { AuthorizationError, requireCurrentUser } from "@/lib/auth/session";
import { isAccountRole, isAdmin } from "@/lib/auth/types";
import { feesOf } from "@/lib/backerFees";
import { listBackerFees } from "@/lib/backerFeeStore";
import { cardroomToday } from "@/lib/dates";
import { listGhosts } from "@/lib/ghostStore";
import { withGhostNames } from "@/lib/ghosts";
import { investmentsOf, investors } from "@/lib/investments";
import { payrollPeople } from "@/lib/payroll";
import { getRepositories } from "@/lib/repositories";
import { listFundEntries } from "@/lib/tripRecords";

export const dynamic = "force-dynamic";

/**
 * One person's stakes: everyone gets their own; only an admin may ask for someone else's (`?person=<id or name>`) or
 * gets the list of investors. The one data route backers can use, so nothing here may go beyond the person's own.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireCurrentUser({ allowBackers: true });
    if (user.pending || !(isAccountRole(user.role) || isAdmin(user))) throw new AuthorizationError("This account has no investments");
    const admin = isAdmin(user);
    const wanted = request.nextUrl.searchParams.get("person")?.trim() ?? "";
    if (wanted && !admin) throw new AuthorizationError("Only an admin can see someone else's investments");

    const [repos, team, fundEntries, fees, ghosts] = await Promise.all([getRepositories(), listTeamMembers(), listFundEntries(), listBackerFees(), listGhosts()]);
    const known = withGhostNames(team, ghosts);
    const [sessions, reimbursements, members] = await Promise.all([repos.sessions.list(), repos.reimbursements.list(), repos.payrollMembers.list()]);
    const data = { sessions, reimbursements, members, fundEntries, employees: payrollPeople(team, members), feeOf: feesOf(fees, known) };
    const people = admin ? investors(data, known) : [];
    // A ghost shows from the moment it's made, before it has a stake.
    if (admin) for (const ghost of ghosts) if (!ghost.linked_id && !people.some((person) => person.name.toLowerCase() === ghost.name.toLowerCase())) people.push({ id: "", name: ghost.name });
    const self = { id: user.userId, name: user.name };
    const person = wanted
      ? (people.find((candidate) => candidate.id === wanted.toLowerCase() || candidate.name.toLowerCase() === wanted.toLowerCase()) ?? { id: "", name: wanted })
      : self;
    return NextResponse.json({ investments: investmentsOf({ ...person, aliases: person.id ? ghosts.filter((ghost) => ghost.linked_id === person.id.toLowerCase()).map((ghost) => ghost.name) : [] }, cardroomToday(), data), people }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

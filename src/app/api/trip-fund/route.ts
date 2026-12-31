import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/respond";
import { AuthorizationError, InputError, requireCurrentUser } from "@/lib/auth/session";
import { listTeamMembers } from "@/lib/auth/accounts";
import type { TeamMember } from "@/lib/auth/types";
import { canMarkPayrollPaid } from "@/lib/payroll";
import { getRepositories } from "@/lib/repositories";
import { listPeople } from "@/lib/ghostStore";
import { listBackerFees } from "@/lib/backerFeeStore";
import { feesOf, paysNoCosts } from "@/lib/backerFees";
import { OUT, fundEntryCreateSchema, fundLedger, fundSessions, payerSplit, type FundEntry } from "@/lib/tripFund";
import { addFundEntry, listFund } from "@/lib/tripRecords";
import { canSeeFunds, refreshFundBackingAfterSave } from "@/lib/api/tripFundAccess";

export const dynamic = "force-dynamic";

const entryId = z.string().regex(/^tf_[0-9a-f-]{36}$/);

/** The teammate an entry names, however they were picked, so one person's money is never split between two owners. */
function fundPerson(entry: { person: string; person_id: string }, team: TeamMember[]): { person: string; person_id: string } {
  const id = entry.person_id.toLowerCase();
  const typed = entry.person.replace(/\s+/g, " ").toLowerCase();
  const member = id ? team.find((person) => person.id === id) : team.find((person) => typed && (person.name.trim().toLowerCase() === typed || person.id === typed));
  return member ? { person: member.name, person_id: member.id } : { person: entry.person, person_id: "" };
}

type NewEntry = z.output<typeof fundEntryCreateSchema>;

/** A shared cost with its payers under their teammate names, refused if the fund couldn't charge it that day. */
async function sharedCost(entry: NewEntry, id: string | undefined, team: TeamMember[]): Promise<NewEntry> {
  const repos = await getRepositories();
  const [entries, fees, people] = await Promise.all([listFund(repos, team, entry.trip), listBackerFees(), listPeople(team)]);
  if (entry.reimbursement_id && entries.some((existing) => existing.kind === "pay" && existing.reimbursement_id === entry.reimbursement_id)) throw new InputError("This was paid from the stack, so everyone in the fund has already covered it");
  const resolved: NewEntry = { ...entry, person: "", person_id: "", paid_by: payerSplit(entry.paid_by, entries, people) };
  // Sent again after a lost reply: it's already saved, so there's nothing to check.
  if (id && entries.some((existing) => existing.entry_id === id)) return resolved;
  const probe: FundEntry = { ...resolved, entry_id: "__new__", recorded_by: "", recorded_at: new Date().toISOString(), status: "", _row_version: 1 };
  const { uncounted } = fundLedger([...entries, probe], fundSessions(await repos.sessions.list(), entry.trip), paysNoCosts(feesOf(fees, people)));
  if (uncounted.has(probe.entry_id)) throw new InputError("The fund has to be worth more than this cost on that date, with someone already in it");
  return resolved;
}

/** Refuses a fixed deal that would leave the other owners with none of the action. */
async function checkAction(entry: NewEntry, team: TeamMember[]): Promise<void> {
  const [repos, fees, people] = await Promise.all([getRepositories(), listBackerFees(), listPeople(team)]);
  const entries = await listFund(repos, team, entry.trip);
  const probe: FundEntry = { ...entry, ...fundPerson(entry, team), entry_id: "__new__", recorded_by: "", recorded_at: new Date().toISOString(), status: "", _row_version: 1 };
  const { summary } = fundLedger([...entries, probe], fundSessions(await repos.sessions.list(), entry.trip), paysNoCosts(feesOf(fees, people)));
  if (entry.category === OUT) {
    if (entry.action_pct !== 0) throw new InputError("Removing someone leaves them 0%");
    if (!summary.members.some((m) => m.units.greaterThan(0))) throw new InputError("Someone without a cap has to stay in the fund. Use Settle up to close it.");
  }
  const taken = summary.members.reduce((sum, m) => sum + (m.fixed?.active && !m.fixed.cap ? m.fixed.pct : 0), 0);
  if (taken >= 100) throw new InputError(`Fixed deals would add up to ${taken}% of the action. Leave some for the other owners.`);
}

/** GET ?trip=<name>: that trip's fund ledger, with what's set aside. Everyone on the team can see it; demo and pending see nothing. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canSeeFunds(user)) return NextResponse.json([]);
    const trip = request.nextUrl.searchParams.get("trip") ?? undefined;
    return NextResponse.json(await listFund(await getRepositories(), await listTeamMembers(), trip), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}

/**
 * Ray or admin records money in, out, returned, or asked for (one entry or a list). Anyone else on the team
 * can send in their own contribution; it waits as "pending" until Ray or an admin confirms the money arrived.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireCurrentUser();
    if (!canSeeFunds(user)) throw new AuthorizationError("This account can't add to a fund");
    const body = await request.json();
    const raw = Array.isArray(body) ? body : [body];
    if (raw.length === 0 || raw.length > 30) throw new InputError("Send 1 to 30 entries");
    const parsed = raw.map((entry) => fundEntryCreateSchema.parse(entry));
    const ids = raw.map((entry) => entryId.optional().parse(entry?.entry_id));
    const editor = canMarkPayrollPaid(user);
    const team = editor ? await listTeamMembers() : [];
    if (!editor && (parsed.length !== 1 || parsed[0].kind !== "contribution")) {
      throw new AuthorizationError("You can send in your own contribution; Ray or an admin records the rest");
    }
    const saved = [];
    for (const [index, sent] of parsed.entries()) {
      if (editor && sent.kind === "action") await checkAction(sent, team);
      const entry = editor && sent.kind === "shared" ? await sharedCost(sent, ids[index], team) : sent;
      saved.push(
        editor
          ? await addFundEntry({ ...entry, ...fundPerson(entry, team) }, user.name, false, ids[index])
          : await addFundEntry({ ...entry, person: user.name, person_id: user.userId }, user.name, true, ids[index]),
      );
    }
    const trips = [...new Set(parsed.map((entry) => entry.trip))];
    const backing = editor ? await Promise.all(trips.map((trip) => refreshFundBackingAfterSave(trip, user))) : [];
    return NextResponse.json({ saved, backing });
  } catch (err) {
    return apiError(err);
  }
}

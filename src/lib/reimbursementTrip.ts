import { canonicalPerson, normalizePersonKey } from "@/lib/names";
import { sessionPlayerName } from "@/lib/sessionHelpers";
import { tripKey } from "@/lib/tripFund";
import type { Reimbursement, Session } from "@/lib/validation/schemas";

const personKeyOf = (name: string) => normalizePersonKey(canonicalPerson(name));

/**
 * Which trip a reimbursement belongs to: the trip of the session it was filed against, or else the trip the
 * payee was on that day (a trip of theirs whose sessions span the date). "" when it belongs to none.
 */
export function reimbursementTrip(item: Pick<Reimbursement, "session_id" | "payee" | "payee_id" | "date">, sessions: Session[]): string {
  if (item.session_id) {
    const linked = sessions.find((session) => session.session_id === item.session_id);
    return (linked?.trip ?? "").trim();
  }
  const payee = personKeyOf(item.payee);
  const spans = new Map<string, { name: string; first: string; last: string }>();
  for (const session of sessions) {
    const trip = (session.trip ?? "").trim();
    if (!trip) continue;
    const mine = item.payee_id && session.player_id ? session.player_id === item.payee_id : personKeyOf(sessionPlayerName(session)) === payee;
    if (!mine) continue;
    const span = spans.get(tripKey(trip)) ?? { name: trip, first: session.date, last: session.date };
    if (session.date < span.first) span.first = session.date;
    if (session.date > span.last) span.last = session.date;
    spans.set(tripKey(trip), span);
  }
  const hit = [...spans.values()].filter((span) => item.date >= span.first && item.date <= span.last);
  return hit.length === 1 ? hit[0].name : "";
}

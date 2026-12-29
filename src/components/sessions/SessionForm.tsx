"use client";

import { parseMoneyInput } from "@/lib/decimal";
import { useEffect, useMemo, useState } from "react";
import { mergedId } from "@/offline/queue";
import { useRouter } from "next/navigation";
import { useSessions } from "@/hooks/useSessions";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { EndSessionCard, optionalStack } from "@/components/sessions/SessionSummaryCard";
import { serverReachable } from "@/lib/reachable";
import { formatDateForDisplay, nowIso, startDateForTimeIn } from "@/lib/dates";
import { useLiveTime } from "@/hooks/useLiveTime";
import { getRememberedLoggedBy, getRememberedPlayer, rememberLoggedBy, rememberPlayer } from "@/lib/loggedInAs";
import type { Session } from "@/lib/validation/schemas";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { isConfiguredAccountRole } from "@/lib/auth/types";
import { canReassignSessionPlayer } from "@/lib/auth/permissions";
import { isSessionOpen, sessionPlayerName } from "@/lib/sessionHelpers";

const OTHER = "other";
const LABEL = "text-xs font-medium uppercase tracking-wide text-muted";

/**
 * Starting a session is buy-in + time in. Editing adds the end fields once a session is closed.
 * "Who played" defaults to you; teammates can log for each other with one tap.
 */
export function SessionForm({ session }: { session?: Session }) {
  const user = useCurrentUser();
  const team = useTeam();
  const router = useRouter();
  const { sessions, create, update } = useSessions();
  // Set when a save worked but the server can't be reached: stay here instead of opening a page that can't load.
  const [savedOffline, setSavedOffline] = useState<string | null>(null);
  const editing = session !== undefined;
  const isAccount = isConfiguredAccountRole(user.role);
  const closed = session !== undefined && !isSessionOpen(session);

  // Me first, then teammates. Admin is a shared login, not a person, so it only sees the team.
  const people = useMemo(() => {
    const others = team.filter((member) => member.id !== user.userId);
    return isAccount ? [{ id: user.userId, name: user.name }, ...others] : others;
  }, [team, user.userId, user.name, isAccount]);

  const [firstChoice] = useState(() => initialPlayerChoice(session, people, isAccount, user.userId));
  const [playerChoice, setPlayerChoice] = useState(firstChoice);
  const [otherName, setOtherName] = useState(() =>
    session ? (initialPlayerChoice(session, people, isAccount, user.userId) === OTHER ? sessionPlayerName(session) : "") : rememberedOtherName(),
  );
  // Sessions are dated by when they started. A new one follows time in until the date is picked by hand.
  const [pickedDate, setPickedDate] = useState(() => session?.date ?? "");
  const [buyIn, setBuyIn] = useState(() => (session ? String(session.buy_in) : ""));
  const [buyOut, setBuyOut] = useState(() => (session?.buy_out == null ? "" : String(session.buy_out)));
  const [timeIn, setTimeIn, timeInForSave] = useLiveTime(session?.time_in ?? "");
  const date = pickedDate || startDateForTimeIn(timeIn);
  const [timeOut, setTimeOut] = useState(() => session?.time_out ?? "");
  const [lowStack, setLowStack] = useState(() => (session?.low_stack == null ? "" : String(session.low_stack)));
  const [highStack, setHighStack] = useState(() => (session?.high_stack == null ? "" : String(session.high_stack)));
  const [loggedBy, setLoggedBy] = useState(() => session?.logged_by ?? (isAccount ? user.name : getRememberedLoggedBy()));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const playerLocked = session !== undefined && !canReassignSessionPlayer(user, session);
  const showPicker = people.length > 1 || !isAccount || playerChoice === OTHER;

  function selectedPlayer(): { player: string; player_id: string } {
    if (playerChoice === OTHER) return { player: otherName.trim(), player_id: "" };
    const id = playerChoice.slice(3);
    return { player: people.find((person) => person.id === id)?.name ?? "", player_id: id };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const player = selectedPlayer();
    const buyInAmount = parseMoneyInput(buyIn);
    const buyOutAmount = parseMoneyInput(buyOut);
    const time = timeInForSave();
    const startDate = pickedDate || startDateForTimeIn(time);
    const problems: string[] = [];
    if (!player.player) problems.push("who played");
    if (buyIn === "" || !Number.isFinite(buyInAmount) || buyInAmount < 0) problems.push("buy-in");
    if (!time || !startDate) problems.push("time in");
    if (closed && (buyOut === "" || !Number.isFinite(buyOutAmount) || buyOutAmount < 0)) problems.push("buy-out");
    if (closed && !timeOut) problems.push("time out");
    if (!isAccount && !loggedBy.trim()) problems.push("your name");
    if (problems.length > 0) {
      setError(`Still needed: ${problems.join(", ")}.`);
      return;
    }

    setSubmitting(true);
    setError("");
    if (!isAccount) rememberLoggedBy(loggedBy.trim());
    if (!editing) rememberPlayer(player.player_id ? `id:${player.player_id}` : `name:${player.player}`);

    try {
      const fields = {
        date: startDate,
        buy_in: buyInAmount,
        time_in: time,
        logged_by: isAccount ? (session?.logged_by ?? user.name) : loggedBy.trim(),
        // Left alone when it wasn't touched: an older row may spell the name differently from the team list.
        ...(playerLocked || (session && playerChoice === firstChoice && (playerChoice !== OTHER || player.player === sessionPlayerName(session))) ? {} : player),
        ...(closed ? { buy_out: buyOutAmount, time_out: timeOut, low_stack: optionalStack(lowStack), high_stack: optionalStack(highStack) } : {}),
      };

      if (session) {
        await update(session.session_id, fields, session._row_version, session);
        if (await serverReachable()) router.replace(`/sessions/${session.session_id}`);
        else {
          setSavedOffline(session.session_id);
          setSubmitting(false);
        }
        return;
      }

      const id = await create({
        ...fields,
        casino: "",
        notes: "",
        game_id: "",
        schedule_option: "",
        buy_out: null,
        time_out: "",
        rounds_banked: null,
        action_offered: null,
        action_booked: null,
        coverage_pct: null,
        bonus_action_booked: null,
        collection_paid: null,
        gross_wl: null,
        net_pnl: null,
        peak_drawdown: null,
        partners: "",
        split_terms: "",
        logged_at: nowIso(),
        owner_id: user.userId,
      });
      if (await serverReachable()) router.push(`/sessions/${id}`);
      else {
        setSavedOffline(id);
        setSubmitting(false);
      }
    } catch {
      setError("Could not save. Nothing was lost; check sync status and try again.");
      setSubmitting(false);
    }
  }

  // Synced since, and merged into a session already on the server: keep showing that one so it can still be ended.
  const savedMissing = savedOffline !== null && !sessions.some((s) => s.session_id === savedOffline);
  useEffect(() => {
    if (!savedMissing || !savedOffline) return;
    void mergedId("sessions", savedOffline).then((id) => {
      if (id) setSavedOffline(id);
    });
  }, [savedMissing, savedOffline]);

  if (savedOffline) {
    const saved = sessions.find((s) => s.session_id === savedOffline);
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
          <p className="font-medium text-foreground">Saved on this phone</p>
          <p className="text-muted">No signal right now. It will sync on its own when the phone reconnects — nothing is lost.</p>
        </div>
        {saved && !editing && saved.time_out === "" ? <EndSessionCard session={saved} /> : null}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {showPicker ? (
        <fieldset className="space-y-2" disabled={playerLocked}>
          <legend className={`${LABEL} mb-2`}>Who played?</legend>
          <div className="flex flex-wrap gap-2">
            {people.map((person) => (
              <Chip
                key={person.id}
                active={playerChoice === `id:${person.id}`}
                onClick={() => setPlayerChoice(`id:${person.id}`)}
              >
                {person.id === user.userId ? "Me" : person.name}
              </Chip>
            ))}
            <Chip active={playerChoice === OTHER} onClick={() => setPlayerChoice(OTHER)}>
              Someone else
            </Chip>
          </div>
          {playerChoice === OTHER ? (
            <Input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="Player's name" />
          ) : null}
        </fieldset>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className={LABEL}>Buy in</span>
          <Input value={buyIn} onChange={(e) => setBuyIn(e.target.value)} inputMode="decimal" placeholder="0" autoFocus={!editing} />
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>Time in</span>
          <Input type="time" value={timeIn} onChange={(e) => setTimeIn(e.target.value)} />
        </label>
      </div>

      {closed ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className={LABEL}>Buy out</span>
            <Input value={buyOut} onChange={(e) => setBuyOut(e.target.value)} inputMode="decimal" placeholder="0" />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>Time out</span>
            <Input type="time" value={timeOut} onChange={(e) => setTimeOut(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>Lowest (optional)</span>
            <Input value={lowStack} onChange={(e) => setLowStack(e.target.value)} inputMode="decimal" placeholder="Rough is fine" />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>Highest (optional)</span>
            <Input value={highStack} onChange={(e) => setHighStack(e.target.value)} inputMode="decimal" placeholder="Rough is fine" />
          </label>
        </div>
      ) : null}

      <label className="block space-y-1">
        <span className={LABEL}>Date started</span>
        <Input type="date" value={date} onChange={(e) => setPickedDate(e.target.value)} />
        {!editing && !pickedDate ? (
          <span className="block text-xs text-muted">
            {formatDateForDisplay(date)} — set from time in. A session that runs past midnight keeps this date.
          </span>
        ) : null}
      </label>

      {isAccount ? null : (
        <label className="block space-y-1">
          <span className={LABEL}>Your name (logged by)</span>
          <Input value={loggedBy} onChange={(e) => setLoggedBy(e.target.value)} placeholder="Name" />
        </label>
      )}

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <Button type="submit" disabled={submitting} className="h-14 w-full text-base">
        {submitting ? "Saving…" : editing ? "Save changes" : "Start session"}
      </Button>
    </form>
  );
}

function initialPlayerChoice(
  session: Session | undefined,
  people: { id: string; name: string }[],
  isAccount: boolean,
  userId: string,
): string {
  const known = (id: string) => people.some((person) => person.id === id);
  if (session) {
    if (session.player_id && known(session.player_id)) return `id:${session.player_id}`;
    const name = sessionPlayerName(session).toLowerCase();
    const byName = people.find((person) => person.name.toLowerCase() === name);
    return byName ? `id:${byName.id}` : OTHER;
  }
  if (isAccount) return `id:${userId}`;
  const remembered = getRememberedPlayer();
  if (remembered.startsWith("id:") && known(remembered.slice(3))) return remembered;
  if (remembered.startsWith("name:")) return OTHER;
  return people[0] ? `id:${people[0].id}` : OTHER;
}

function rememberedOtherName(): string {
  const remembered = getRememberedPlayer();
  return remembered.startsWith("name:") ? remembered.slice(5) : "";
}

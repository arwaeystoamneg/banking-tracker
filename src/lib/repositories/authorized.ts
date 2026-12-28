import "server-only";
import { isAdmin, isConfiguredAccountRole, type AuthUser, type TeamMember } from "@/lib/auth/types";
import { canonicalCasino, canonicalPerson, normalizePersonKey } from "@/lib/names";
import {
  canEditLoanEntry,
  canEditReimbursement,
  canRecordLoans,
  canReassignReimbursementPayee,
  canReassignSessionPlayer,
  canRequestReimbursement,
  canSettleReimbursements,
  ownsGame,
  ownsSession,
  sameIdentity,
} from "@/lib/auth/permissions";
import { listConfiguredTeamMembers } from "@/lib/auth/accounts";
import { AuthorizationError, InputError } from "@/lib/auth/session";
import type { Repositories } from "@/lib/repositories/types";
import { ConflictError, NotFoundError } from "@/lib/repositories/types";
import { createLossRepositories } from "@/lib/repositories/losses";
import type {
  FeeScheduleCreate,
  FeeSchedulePatch,
  GameCreate,
  GamePatch,
  LoanEntryCreate,
  LoanEntryPatch,
  PaytableCreate,
  PaytablePatch,
  PayrollMemberCreate,
  PayrollMemberPatch,
  RoomColorCreate,
  RoomColorPatch,
  AutoTripCreate,
  AutoTripPatch,
  ReimbursementCreate,
  ReimbursementPatch,
  RoundCreate,
  RoundPatch,
  SessionCreate,
  SessionPatch,
  SidebetCreate,
  SidebetPatch,
} from "@/lib/repositories/inferred";
import {
  roundSchema,
  sessionSchema,
  type Game,
  type Reimbursement,
  type Session,
  type Sidebet,
} from "@/lib/validation/schemas";
import { isSessionOpen, sessionPlayerName } from "@/lib/sessionHelpers";
import { canMarkPayrollPaid, payrollPeople, sessionEmployee } from "@/lib/payroll";
import { cardroomYesterday, correctFutureStartDate } from "@/lib/dates";
import { formatBackerPaid, normalizeBacking, parseBacking, parseBackerPaid, reimbursementPaidWith, sessionPaidMap, settleReimbursementShares } from "@/lib/backing";

/** The paid check-off (Ray/admin only) and the overtime request/approval. Neither is a normal edit. */
const PAID_KEYS = ["payroll_paid_at", "payroll_paid_by"];
const PAYROLL_KEYS = [...PAID_KEYS, "overtime_status", "ray_sponsored", "trip", "backing", "backer_paid", "pay_rate", "pay_rate_ot"];

/** A backer split as stored, or a 400 with the reason it can't be saved. */
function checkedBacking(text: string | undefined): string {
  try {
    return normalizeBacking(text ?? "");
  } catch (error) {
    throw new InputError(error instanceof Error ? error.message : "Invalid backer split");
  }
}

function assertOwnsGame(user: AuthUser, game: Game): void {
  if (!ownsGame(user, game)) throw new AuthorizationError("Only the game owner or an admin can change this game");
}

function assertOwnsSession(user: AuthUser, session: Session): void {
  if (!ownsSession(user, session)) {
    throw new AuthorizationError("Only the person who logged this session or an admin can change it");
  }
}

async function requiredGame(repos: Repositories, id: string): Promise<Game> {
  const game = await repos.games.get(id);
  if (!game) throw new NotFoundError("Games", id);
  return game;
}

async function requiredSidebet(repos: Repositories, id: string): Promise<Sidebet> {
  const sidebet = await repos.sidebets.get(id);
  if (!sidebet) throw new NotFoundError("Sidebets", id);
  return sidebet;
}

async function requiredReimbursement(repos: Repositories, id: string): Promise<Reimbursement> {
  const item = await repos.reimbursements.get(id);
  if (!item) throw new NotFoundError("Reimbursements", id);
  return item;
}

function samePerson(a: { player: string; player_id: string }, b: { player: string; player_id: string }): boolean {
  if (a.player_id && b.player_id) return a.player_id === b.player_id;
  return a.player.trim().toLowerCase() === b.player.trim().toLowerCase();
}

/** What can't change on a session paid from the trip's stack: the fund holds exactly what each owner was charged for it. */
const STACK_PAID_KEYS = ["trip", "backing", "date", "time_in", "time_out", "player", "player_id"] as const;

async function assertNotStackPaid(itemId: string, paid: boolean): Promise<void> {
  if (!paid) return;
  const { getStackPay } = await import("@/lib/tripRecords");
  if (await getStackPay(itemId)) throw new InputError("This was paid from the trip's stack. Mark it unpaid first.");
}

/**
 * Marks something paid. When its trip's stack covers it, the money set aside for it becomes a stored fund entry. The row goes
 * first: its version check is what stops two people paying the same thing twice. If the entry can't be saved the row
 * goes back to owed, since it would otherwise look paid from someone's pocket.
 */
async function payFromStack<T>(
  item: { session: Session } | { reimbursement: Reimbursement },
  repos: Repositories,
  team: TeamMember[],
  user: AuthUser,
  mark: () => Promise<T>,
  unmark: (marked: T) => Promise<unknown>,
): Promise<T> {
  const { addStackPay, setAsideFor } = await import("@/lib/tripRecords");
  const entry = await setAsideFor(item, repos, team);
  const marked = await mark();
  if (!entry) return marked;
  try {
    await addStackPay(entry, user.name);
  } catch (error) {
    await unmark(marked);
    throw error;
  }
  return marked;
}

/**
 * Undoing any part of something paid from the stack undoes all of it: the money goes back into the fund first, so if
 * the rest fails, trying again finishes it. True if there was a stack payment.
 */
async function returnStackPay(itemId: string): Promise<boolean> {
  const { getStackPay, removeFundEntry } = await import("@/lib/tripRecords");
  const entry = await getStackPay(itemId);
  if (entry) await removeFundEntry(entry.entry_id, entry._row_version);
  return Boolean(entry);
}

async function requiredSession(repos: Repositories, id: string): Promise<Session> {
  const session = await repos.sessions.get(id);
  if (!session) throw new NotFoundError("Sessions", id);
  return session;
}

function withoutKeys<T extends object>(value: T, keys: string[]): T {
  const copy = { ...value } as Record<string, unknown>;
  for (const key of keys) delete copy[key];
  return copy as T;
}

function assertVersion(tab: string, id: string, row: { _row_version: number }, expectedVersion: number): void {
  if (row._row_version !== expectedVersion) throw new ConflictError(tab, id, row);
}

/** Stamp owner_id onto a legacy row. It belongs to whoever logged it, even when an admin or the player is the one editing. */
function claimMissingOwnerId(user: AuthUser, ownerId: string, implicitOwner: string): { owner_id?: string } {
  if (ownerId) return {};
  const original = implicitOwner.trim();
  if (original && !sameIdentity(original, user)) return { owner_id: original };
  return isConfiguredAccountRole(user.role) ? { owner_id: user.userId } : {};
}

/**
 * Decides who played. A known account id wins and takes its configured name; a typed name that matches
 * a teammate is linked to their account; anything else is kept as a free-text player outside the team.
 * With nothing given, a configured account is logging its own session and admin falls back to logged_by.
 */
export function resolveSessionPlayer(
  input: { player?: string; player_id?: string },
  user: AuthUser,
  team: TeamMember[],
  fallbackName: string,
): { player: string; player_id: string } {
  const id = input.player_id?.trim().toLowerCase() ?? "";
  if (id) {
    const member =
      team.find((candidate) => candidate.id === id) ??
      (isConfiguredAccountRole(user.role) && id === user.userId ? { id, name: user.name } : undefined);
    if (!member) throw new InputError("Unknown player account");
    return { player: member.name, player_id: member.id };
  }
  const name = input.player?.trim() ?? "";
  if (!name) {
    if (isConfiguredAccountRole(user.role)) return { player: user.name, player_id: user.userId };
    return { player: fallbackName.trim(), player_id: "" };
  }
  const byName = team.find((candidate) => candidate.name.trim().toLowerCase() === name.toLowerCase());
  return byName ? { player: byName.name, player_id: byName.id } : { player: name, player_id: "" };
}

/** The key an auto-trip is filed under: the player's name with nicknames and spacing folded together. */
export function autoTripKey(player: string): string {
  return normalizePersonKey(canonicalPerson(player));
}

/**
 * The trip a new session joins on its own, if Ray or admin turned that on for its player. Never throws: a
 * failed lookup only means the session is saved without a trip, never that logging fails.
 */
async function autoTripFor(
  repos: Repositories,
  player: string,
  date: string,
  newSession?: { session_id: string; time_in: string },
  team: TeamMember[] = [],
): Promise<{ trip: string; backing: string; payRate: { pay_rate: number | null; pay_rate_ot: number | null } | null }> {
  const none = { trip: "", backing: "", payRate: null };
  try {
    const key = autoTripKey(player);
    if (!key) return none;
    const row = (await repos.autoTrips.list()).find((entry) => entry.player_key === key);
    if (!row?.trip || (row.since && date < row.since)) return none;
    // The new session takes the trip's backer split when every session already on the trip shares one.
    const tripKey = row.trip.trim().toLowerCase();
    const onTrip = (await repos.sessions.list()).filter((session) => (session.trip ?? "").trim().toLowerCase() === tripKey);
    const splits = new Set(onTrip.map((session) => session.backing ?? ""));
    let backing = splits.size === 1 ? [...splits][0] : "";
    // A trip its fund backs: the new session is backed by the fund's owners in their shares right now.
    if (newSession) {
      try {
        const { fundBackingForNewSession } = await import("@/lib/tripRecords");
        const fromFund = await fundBackingForNewSession(row.trip, { ...newSession, date }, repos, team);
        if (fromFund) backing = fromFund;
      } catch {
        // No fund split: keep the trip's shared split.
      }
    }
    // Likewise the trip's pay rate, when every session on it has the same one.
    const rates = new Set(onTrip.map((session) => `${session.pay_rate ?? ""}|${session.pay_rate_ot ?? ""}`));
    const [base, ot] = rates.size === 1 ? [...rates][0].split("|") : ["", ""];
    const payRate = base ? { pay_rate: Number(base), pay_rate_ot: ot ? Number(ot) : null } : null;
    return { trip: row.trip, backing, payRate };
  } catch {
    return none;
  }
}

/**
 * Wraps the data layer so every mutation is authorized even if a route handler is later
 * added outside proxy coverage. Reads remain shared for every real account.
 */
export function createAuthorizedRepositories(
  repos: Repositories,
  user: AuthUser,
  team: TeamMember[] = listConfiguredTeamMembers(),
  now: () => Date = () => new Date(),
): Repositories {
  if (user.role === "demo") throw new AuthorizationError("Demo data must use the isolated demo repository");

  const lossRepositories = createLossRepositories(repos, user);

  return {
    ...lossRepositories,
    games: {
      list: () => repos.games.list(),
      get: (id) => repos.games.get(id),
      create: (data: GameCreate, id?: string) =>
        repos.games.create(
          {
            ...data,
            edited_by: user.name,
            edited_at: new Date().toISOString(),
            owner_id: user.userId,
          },
          id,
        ),
      async update(id: string, patch: GamePatch, expectedVersion: number) {
        const game = await requiredGame(repos, id);
        assertOwnsGame(user, game);
        assertVersion("Games", id, game, expectedVersion);
        const safePatch = withoutKeys(patch, ["owner_id"]);
        return repos.games.update(
          id,
          {
            ...safePatch,
            edited_by: user.name,
            edited_at: new Date().toISOString(),
            ...claimMissingOwnerId(user, game.owner_id, game.edited_by),
          },
          expectedVersion,
        );
      },
      async remove(id: string, expectedVersion: number) {
        const game = await requiredGame(repos, id);
        assertOwnsGame(user, game);
        assertVersion("Games", id, game, expectedVersion);
        const sidebets = (await repos.sidebets.list()).filter((row) => row.game_id === id);
        for (const sidebet of sidebets) {
          const paytables = (await repos.paytables.list()).filter((row) => row.sidebet_id === sidebet.sidebet_id);
          for (const paytable of paytables) {
            await repos.paytables.remove(paytable.paytable_id, paytable._row_version);
          }
          await repos.sidebets.remove(sidebet.sidebet_id, sidebet._row_version);
        }
        const schedules = (await repos.feeSchedules.list()).filter((row) => row.game_id === id);
        for (const schedule of schedules) {
          await repos.feeSchedules.remove(schedule.schedule_id, schedule._row_version);
        }
        return repos.games.remove(id, expectedVersion);
      },
    },
    sidebets: {
      list: () => repos.sidebets.list(),
      get: (id) => repos.sidebets.get(id),
      async create(data: SidebetCreate, id?: string) {
        assertOwnsGame(user, await requiredGame(repos, data.game_id));
        return repos.sidebets.create(data, id);
      },
      async update(id: string, patch: SidebetPatch, expectedVersion: number) {
        const sidebet = await requiredSidebet(repos, id);
        assertOwnsGame(user, await requiredGame(repos, sidebet.game_id));
        assertVersion("Sidebets", id, sidebet, expectedVersion);
        if (patch.game_id && patch.game_id !== sidebet.game_id) {
          if (!isAdmin(user)) throw new AuthorizationError("A side bet cannot be moved");
          assertOwnsGame(user, await requiredGame(repos, patch.game_id));
        }
        return repos.sidebets.update(
          id,
          isAdmin(user) ? patch : withoutKeys(patch, ["game_id"]),
          expectedVersion,
        );
      },
      async remove(id: string, expectedVersion: number) {
        const sidebet = await requiredSidebet(repos, id);
        assertOwnsGame(user, await requiredGame(repos, sidebet.game_id));
        assertVersion("Sidebets", id, sidebet, expectedVersion);
        const paytables = (await repos.paytables.list()).filter((row) => row.sidebet_id === id);
        for (const paytable of paytables) {
          await repos.paytables.remove(paytable.paytable_id, paytable._row_version);
        }
        return repos.sidebets.remove(id, expectedVersion);
      },
    },
    paytables: {
      list: () => repos.paytables.list(),
      get: (id) => repos.paytables.get(id),
      async create(data: PaytableCreate, id?: string) {
        const sidebet = await requiredSidebet(repos, data.sidebet_id);
        assertOwnsGame(user, await requiredGame(repos, sidebet.game_id));
        return repos.paytables.create(data, id);
      },
      async update(id: string, patch: PaytablePatch, expectedVersion: number) {
        const row = await repos.paytables.get(id);
        if (!row) throw new NotFoundError("Paytables", id);
        const sidebet = await requiredSidebet(repos, row.sidebet_id);
        assertOwnsGame(user, await requiredGame(repos, sidebet.game_id));
        if (patch.sidebet_id && patch.sidebet_id !== row.sidebet_id) {
          throw new AuthorizationError("A paytable row cannot be moved");
        }
        return repos.paytables.update(id, withoutKeys(patch, ["sidebet_id"]), expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        const row = await repos.paytables.get(id);
        if (!row) throw new NotFoundError("Paytables", id);
        const sidebet = await requiredSidebet(repos, row.sidebet_id);
        assertOwnsGame(user, await requiredGame(repos, sidebet.game_id));
        return repos.paytables.remove(id, expectedVersion);
      },
    },
    feeSchedules: {
      list: () => repos.feeSchedules.list(),
      get: (id) => repos.feeSchedules.get(id),
      async create(data: FeeScheduleCreate, id?: string) {
        assertOwnsGame(user, await requiredGame(repos, data.game_id));
        return repos.feeSchedules.create(data, id);
      },
      async update(id: string, patch: FeeSchedulePatch, expectedVersion: number) {
        const row = await repos.feeSchedules.get(id);
        if (!row) throw new NotFoundError("FeeSchedules", id);
        assertOwnsGame(user, await requiredGame(repos, row.game_id));
        if (patch.game_id && patch.game_id !== row.game_id) {
          throw new AuthorizationError("A fee schedule cannot be moved");
        }
        return repos.feeSchedules.update(id, withoutKeys(patch, ["game_id"]), expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        const row = await repos.feeSchedules.get(id);
        if (!row) throw new NotFoundError("FeeSchedules", id);
        assertOwnsGame(user, await requiredGame(repos, row.game_id));
        return repos.feeSchedules.remove(id, expectedVersion);
      },
    },
    sessions: {
      list: () => repos.sessions.list(),
      get: (id) => repos.sessions.get(id),
      async create(input: SessionCreate, id?: string) {
        // A new session is never already paid; payroll is checked off afterwards.
        const data = withoutKeys(input, PAYROLL_KEYS);
        const stamped = isConfiguredAccountRole(user.role)
          ? {
              ...data,
              logged_by: user.name,
              logged_at: new Date().toISOString(),
              owner_id: user.userId,
            }
          : { ...data, owner_id: user.userId };
        const withPlayer = {
          ...stamped,
          ...resolveSessionPlayer(data, user, team, stamped.logged_by),
          date: correctFutureStartDate(stamped.date, stamped.time_in, now()),
        };
        // The same session arriving twice under different ids — a phone uploading a save it was stuck on after
        // someone re-entered it by hand — is one session, not two.
        const samePerson = (s: Session) =>
          withPlayer.player_id ? s.player_id === withPlayer.player_id : sessionPlayerName(s).toLowerCase() === withPlayer.player.toLowerCase();
        const duplicate = (await (repos.sessions.listFresh?.() ?? repos.sessions.list())).find(
          (s) => s.session_id !== id && samePerson(s) && s.date === withPlayer.date && s.time_in === withPlayer.time_in && s.buy_in === withPlayer.buy_in,
        );
        if (duplicate) return duplicate;
        const candidate = sessionSchema.parse({ session_id: id ?? "pending", ...withPlayer, _row_version: 1 });
        // A finished cash session (buy-out + time-out) may be logged in one step. Round totals without
        // coverage may not: coverage is what separates a bad game from an underbanked one.
        if (!isSessionOpen(candidate) && candidate.rounds_banked !== null && candidate.coverage_pct === null) {
          throw new InputError("Round totals need coverage data");
        }
        const auto = await autoTripFor(repos, withPlayer.player || stamped.logged_by, withPlayer.date, { session_id: id ?? "new", time_in: withPlayer.time_in }, team);
        return repos.sessions.create(
          auto.trip
            ? { ...withPlayer, trip: auto.trip, ...(auto.backing ? { backing: auto.backing } : {}), ...(auto.payRate ?? {}) }
            : withPlayer,
          id,
        );
      },
      async update(id: string, patch: SessionPatch, expectedVersion: number) {
        const session = await requiredSession(repos, id);
        const touchesPayroll = PAYROLL_KEYS.some((key) => key in patch);
        const approver = canMarkPayrollPaid(user);
        // Ray or admin can also tag the cardroom and the game on anyone's session alongside the payroll marks.
        const tagKeys = ["casino", "game_id"];
        const markKeys = approver ? [...PAYROLL_KEYS, ...tagKeys] : PAYROLL_KEYS;
        const payrollOnly =
          (touchesPayroll || (approver && tagKeys.some((key) => key in patch))) &&
          Object.keys(patch).every((key) => markKeys.includes(key));
        if (PAID_KEYS.some((key) => key in patch) && !approver) {
          throw new AuthorizationError("Only Ray or an admin can mark a session paid");
        }
        if ("ray_sponsored" in patch && !approver) {
          throw new AuthorizationError("Only Ray or an admin can tag a session Ray sponsored");
        }
        if ("trip" in patch && !approver) {
          throw new AuthorizationError("Only Ray or an admin can put sessions in a trip");
        }
        if ("backing" in patch && !approver) {
          throw new AuthorizationError("Only Ray or an admin can set who backs a session");
        }
        if (("pay_rate" in patch || "pay_rate_ot" in patch) && !approver) {
          throw new AuthorizationError("Only Ray or an admin can set a session's pay rate");
        }
        if ("backer_paid" in patch && !approver) {
          // A backer checks off (or undoes) only their own slip.
          const before = sessionPaidMap(session);
          const after = parseBackerPaid(patch.backer_paid);
          const changed = [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.has(key) !== after.has(key));
          if (changed.length === 0 || changed.some((key) => !sameIdentity(key, user))) {
            throw new AuthorizationError("You can only mark your own slip paid");
          }
        }
        if ("overtime_status" in patch && !approver) {
          // The player (or whoever logged it) may ask for overtime or withdraw the ask — never decide it.
          if (patch.overtime_status === "approved" || patch.overtime_status === "declined") {
            throw new AuthorizationError("Only Ray or an admin can approve overtime");
          }
          assertOwnsSession(user, session);
          if (session.overtime_status === "approved" || session.overtime_status === "declined") {
            throw new AuthorizationError("Overtime for this session has already been decided; ask Ray or an admin");
          }
        }
        // The approver checks off sessions they don't own; any other change still needs ownership.
        if (!payrollOnly) assertOwnsSession(user, session);
        assertVersion("Sessions", id, session, expectedVersion);
        if (!payrollOnly && session.payroll_paid_at && !approver) {
          throw new AuthorizationError("This session has been paid; ask Ray or an admin to change it");
        }
        if (payrollOnly) {
          const settles = "payroll_paid_at" in patch || "payroll_paid_by" in patch;
          const paying = settles && Boolean(patch.payroll_paid_at);
          // Any slip already paid counts: pay that's partly sent can't change under it.
          const willBePaid = settles ? paying : Boolean(session.payroll_paid_at) || Boolean(session.backer_paid?.trim());
          const slipping = "backer_paid" in patch && parseBackerPaid(patch.backer_paid).size > sessionPaidMap(session).size;
          if (slipping && isSessionOpen(session)) throw new InputError("End the session before marking it paid");
          const members = await (repos.payrollMembers.listFresh?.() ?? repos.payrollMembers.list());
          const onPayroll = Boolean(sessionEmployee(session, payrollPeople(team, members)));
          if (paying && isSessionOpen(session)) throw new InputError("End the session before marking it paid");
          if ((paying || slipping) && !onPayroll) throw new InputError("Whoever played this session isn't on payroll");
          const changes: SessionPatch = {};
          if ("overtime_status" in patch && patch.overtime_status !== session.overtime_status) {
            // Overtime changes what the session pays, so it can't move under a paid check-off.
            if (willBePaid) throw new InputError("This session is already paid; undo paid before changing overtime");
            if (patch.overtime_status && !onPayroll) throw new InputError("Whoever played this session isn't on payroll");
            changes.overtime_status = patch.overtime_status ?? "";
          }
          // The sponsor tag doesn't change pay, so it can flip on paid sessions and anyone's session.
          if ("ray_sponsored" in patch) changes.ray_sponsored = Boolean(patch.ray_sponsored);
          if ("trip" in patch) changes.trip = (patch.trip ?? "").trim();
          // Like the trip, the split can change on a paid session: it moves who owes, not what was paid.
          if ("backing" in patch) changes.backing = checkedBacking(patch.backing);
          if ("casino" in patch) changes.casino = patch.casino?.trim() ? canonicalCasino(patch.casino) : "";
          if ("game_id" in patch) changes.game_id = (patch.game_id ?? "").trim();
          if ("pay_rate" in patch || "pay_rate_ot" in patch) {
            if (willBePaid) throw new InputError("This session is already (partly) paid; undo paid before changing its pay rate");
            for (const key of ["pay_rate", "pay_rate_ot"] as const) {
              if (!(key in patch)) continue;
              const value = patch[key];
              if (value !== null && value !== undefined && (!Number.isFinite(value) || value < 0)) throw new InputError("Pay rates must be dollar amounts");
              changes[key] = value ?? null;
            }
          }
          const now = new Date().toISOString();
          const shares = parseBacking(changes.backing ?? session.backing);
          if (settles) {
            // Marking the whole session paid pays every backer's slip; undoing clears them all.
            Object.assign(
              changes,
              paying
                ? {
                    payroll_paid_at: now,
                    payroll_paid_by: user.name,
                    backer_paid: formatBackerPaid(new Map(shares.map((share) => [share.name.toLowerCase(), { name: share.name, at: now }]))),
                  }
                : { payroll_paid_at: "", payroll_paid_by: "", backer_paid: "" },
            );
          } else if ("backer_paid" in patch) {
            if (shares.length === 0) throw new InputError("Set who backs this session before paying slips");
            const before = sessionPaidMap(session);
            const asked = parseBackerPaid(patch.backer_paid);
            const next = new Map<string, { name: string; at: string }>();
            for (const share of shares) {
              const key = share.name.toLowerCase();
              if (asked.has(key)) next.set(key, { name: share.name, at: before.get(key)?.at || now });
            }
            changes.backer_paid = formatBackerPaid(next);
            const allPaid = shares.every((share) => next.has(share.name.toLowerCase()));
            if (allPaid && !session.payroll_paid_at) Object.assign(changes, { payroll_paid_at: now, payroll_paid_by: user.name });
            if (!allPaid && session.payroll_paid_at) Object.assign(changes, { payroll_paid_at: "", payroll_paid_by: "" });
          } else if ("backing" in patch && session.backer_paid) {
            // A new split keeps the slips of backers still on it; a fully paid session stays paid under it.
            const before = sessionPaidMap(session);
            const next = new Map<string, { name: string; at: string }>();
            for (const share of shares) {
              const key = share.name.toLowerCase();
              const at = before.get(key)?.at || (session.payroll_paid_at ? session.payroll_paid_at : "");
              if (at) next.set(key, { name: share.name, at });
            }
            changes.backer_paid = formatBackerPaid(next);
            // Everyone left in the split has already paid: that's the whole session.
            if (shares.length > 0 && next.size === shares.length && !session.payroll_paid_at) {
              Object.assign(changes, { payroll_paid_at: now, payroll_paid_by: user.name });
            }
          }
          const moved = (["trip", "backing"] as const).some((key) => key in changes && changes[key] !== (session[key] ?? ""));
          if (moved) await assertNotStackPaid(id, Boolean(session.payroll_paid_at));
          if (session.payroll_paid_at && changes.payroll_paid_at === "" && (await returnStackPay(id))) {
            Object.assign(changes, { payroll_paid_at: "", payroll_paid_by: "", backer_paid: "" });
            const undone = await repos.sessions.update(id, changes, expectedVersion);
            try {
              const { applyFundBacking } = await import("@/lib/tripRecords");
              await applyFundBacking(session.trip ?? "", repos, team);
            } catch (error) {
              console.error("Undid the payment, but couldn't update the trip's backers", error);
            }
            return undone;
          }
          if (!session.payroll_paid_at && changes.payroll_paid_at) {
            const owed = { ...session, ...changes, payroll_paid_at: "", payroll_paid_by: "" } as Session;
            const cleared = { payroll_paid_at: "", payroll_paid_by: "", backer_paid: session.backer_paid ?? "" };
            return payFromStack({ session: owed }, repos, team, user, () => repos.sessions.update(id, changes, expectedVersion), (marked) => repos.sessions.update(id, cleared, marked._row_version));
          }
          return repos.sessions.update(id, changes, expectedVersion);
        }
        let safePatch: SessionPatch = withoutKeys(patch, [
          ...PAYROLL_KEYS,
          "owner_id",
          "logged_at",
          "player",
          "player_id",
          ...(isAdmin(user) ? [] : ["logged_by"]),
        ]);
        if ("player" in patch || "player_id" in patch) {
          const next = resolveSessionPlayer(
            { player: patch.player ?? "", player_id: patch.player_id ?? "" },
            user,
            team,
            session.logged_by,
          );
          const changed = next.player !== session.player || next.player_id !== session.player_id;
          if (changed && !canReassignSessionPlayer(user, session)) {
            throw new AuthorizationError("Only the person who logged this session or an admin can change who played");
          }
          if (changed) safePatch = { ...safePatch, ...next };
        }
        if ("date" in safePatch || "time_in" in safePatch) {
          const date = safePatch.date ?? session.date;
          const corrected = correctFutureStartDate(date, safePatch.time_in ?? session.time_in, now());
          if (corrected !== date) safePatch = { ...safePatch, date: corrected };
        }
        const candidate = sessionSchema.parse({ ...session, ...safePatch });
        // Pay a backer has already sent can't change under it (the same rule as pay rates and overtime).
        if (session.backer_paid?.trim() && !approver && (["date", "time_in", "time_out", "player", "player_id"] as const).some((key) => candidate[key] !== session[key])) {
          throw new AuthorizationError("Part of this session's pay has been sent; ask Ray or an admin to change its times or player");
        }
        if (STACK_PAID_KEYS.some((key) => candidate[key] !== session[key])) await assertNotStackPaid(id, Boolean(session.payroll_paid_at));
        if (isSessionOpen(session) && !isSessionOpen(candidate)) {
          const roundCount = (await repos.rounds.list()).filter((round) => round.session_id === id).length;
          if (roundCount > 0 && candidate.coverage_pct === null) {
            throw new InputError("This session has rounds; cash out from the session page so round totals are saved");
          }
        }
        return repos.sessions.update(
          id,
          {
            ...safePatch,
            ...claimMissingOwnerId(user, session.owner_id, session.logged_by),
          },
          expectedVersion,
        );
      },
      async remove(id: string, expectedVersion: number) {
        const session = await requiredSession(repos, id);
        assertOwnsSession(user, session);
        assertVersion("Sessions", id, session, expectedVersion);
        if ((session.payroll_paid_at || session.backer_paid?.trim()) && !canMarkPayrollPaid(user)) {
          throw new AuthorizationError("This session has been paid; ask Ray or an admin to delete it");
        }
        await assertNotStackPaid(id, Boolean(session.payroll_paid_at));
        const rounds = (await repos.rounds.list()).filter((row) => row.session_id === id);
        for (const round of rounds) {
          await repos.rounds.remove(round.round_id, round._row_version);
        }
        return repos.sessions.remove(id, expectedVersion);
      },
    },
    rounds: {
      list: () => repos.rounds.list(),
      get: (id) => repos.rounds.get(id),
      async create(data: RoundCreate, id?: string) {
        const session = await requiredSession(repos, data.session_id);
        assertOwnsSession(user, session);
        if (!isSessionOpen(session)) throw new AuthorizationError("Closed sessions cannot accept round changes");
        const candidate = roundSchema.parse({ round_id: id ?? "pending", ...data, _row_version: 1 });
        if (candidate.booked > candidate.tta) {
          throw new InputError("Booked action cannot exceed offered TTA");
        }
        return repos.rounds.create(data, id);
      },
      async update(id: string, patch: RoundPatch, expectedVersion: number) {
        const round = await repos.rounds.get(id);
        if (!round) throw new NotFoundError("Rounds", id);
        const session = await requiredSession(repos, round.session_id);
        assertOwnsSession(user, session);
        if (!isSessionOpen(session)) throw new AuthorizationError("Closed sessions cannot accept round changes");
        if (patch.session_id && patch.session_id !== round.session_id) {
          throw new AuthorizationError("A round cannot be moved");
        }
        const safePatch = withoutKeys(patch, ["session_id"]);
        const candidate = roundSchema.parse({ ...round, ...safePatch });
        if (candidate.booked > candidate.tta) {
          throw new InputError("Booked action cannot exceed offered TTA");
        }
        return repos.rounds.update(id, safePatch, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        const round = await repos.rounds.get(id);
        if (!round) throw new NotFoundError("Rounds", id);
        const session = await requiredSession(repos, round.session_id);
        assertOwnsSession(user, session);
        if (!isSessionOpen(session)) throw new AuthorizationError("Closed sessions cannot accept round changes");
        return repos.rounds.remove(id, expectedVersion);
      },
    },
    reimbursements: {
      list: () => repos.reimbursements.list(),
      get: (id) => repos.reimbursements.get(id),
      async create(data: ReimbursementCreate, id?: string) {
        if (!canRequestReimbursement(user)) throw new AuthorizationError("This account cannot file reimbursements");
        // Only Ray or admin decide who pays a reimbursement back; anyone else's split is dropped.
        const fields = canMarkPayrollPaid(user)
          ? { ...withoutKeys(data, ["status", "paid_at", "paid_by"]), backing: checkedBacking(data.backing) }
          : withoutKeys(data, ["status", "paid_at", "paid_by", "backing"]);
        const stamped = isConfiguredAccountRole(user.role)
          ? { ...fields, requested_by: user.name, requested_at: new Date().toISOString(), owner_id: user.userId }
          : { ...fields, requested_at: new Date().toISOString(), owner_id: user.userId };
        const payee = resolveSessionPlayer(
          { player: data.payee ?? "", player_id: data.payee_id ?? "" },
          user,
          team,
          stamped.requested_by,
        );
        if (!payee.player) throw new InputError("Who is owed is required");
        // With no split given, it takes the backers of the trip it belongs to (the session it's filed against, or
        // the payee's trip that day). Never throws: a failed lookup only leaves it unassigned.
        let backing = "backing" in fields ? (fields.backing ?? "") : "";
        if (!backing) {
          try {
            const { tripBackingForReimbursement } = await import("@/lib/tripRecords");
            backing = await tripBackingForReimbursement(
              { session_id: data.session_id ?? "", payee: payee.player, payee_id: payee.player_id, date: data.date },
              repos,
              team,
            );
          } catch {
            backing = "";
          }
        }
        // A new reimbursement is always owed; only a settle (update) can mark it paid.
        return repos.reimbursements.create({ ...stamped, payee: payee.player, payee_id: payee.player_id, ...(backing ? { backing } : {}) }, id);
      },
      async update(id: string, patch: ReimbursementPatch, expectedVersion: number) {
        const item = await requiredReimbursement(repos, id);
        assertVersion("Reimbursements", id, item, expectedVersion);
        if ("backing" in patch && !canMarkPayrollPaid(user)) {
          throw new AuthorizationError("Only Ray or an admin can set who pays a reimbursement back");
        }
        let safePatch: ReimbursementPatch = withoutKeys(patch, [
          "owner_id",
          "requested_at",
          "payee",
          "payee_id",
          "status",
          "paid_at",
          "paid_by",
          "backing",
          "backer_paid",
          ...(isAdmin(user) ? [] : ["requested_by"]),
        ]);
        const wasPaid = item.status === "paid";
        const shares = parseBacking("backing" in patch ? patch.backing : item.backing);

        const settling = patch.status !== undefined && patch.status !== item.status && !("backer_paid" in patch);
        if (settling) {
          if (!canSettleReimbursements(user)) {
            throw new AuthorizationError("Only a partner or an admin can mark reimbursements paid");
          }
          // Paying the whole thing pays every backer's share; undoing it clears them.
          const now = new Date().toISOString();
          safePatch = {
            ...safePatch,
            ...(patch.status === "paid"
              ? {
                  status: "paid",
                  paid_at: now,
                  paid_by: user.name,
                  backer_paid: formatBackerPaid(new Map(shares.map((share) => [share.name.toLowerCase(), { name: share.name, at: now }]))),
                }
              : { status: "owed", paid_at: "", paid_by: "", backer_paid: "" }),
          };
        } else if ("backer_paid" in patch) {
          // One backer pays (or un-pays) their own share; a partner, Ray or an admin may mark anyone's.
          if (shares.length === 0) throw new InputError("Set who pays this back before marking shares paid");
          const before = parseBackerPaid(reimbursementPaidWith(item, "__none__", false));
          // The server's own record of when each share was paid, never the phone's.
          const stamp = new Date().toISOString();
          const after = new Map([...parseBackerPaid(patch.backer_paid)].map(([key, entry]) => [key, { name: entry.name, at: before.get(key)?.at || stamp }]));
          const changed = [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.has(key) !== after.has(key));
          const anyone = canSettleReimbursements(user) || canMarkPayrollPaid(user);
          if (!anyone && (changed.length === 0 || changed.some((key) => !sameIdentity(key, user)))) {
            throw new AuthorizationError("You can only mark your own share paid");
          }
          safePatch = {
            ...safePatch,
            ...settleReimbursementShares(item.backing, formatBackerPaid(after), wasPaid, item.paid_at, item.paid_by, user.name),
          };
        }

        const editsDetails = Object.keys(safePatch).some((key) => !["status", "paid_at", "paid_by", "backer_paid"].includes(key));
        if (editsDetails && !canEditReimbursement(user, item)) {
          throw new AuthorizationError(
            item.status === "paid"
              ? "A paid reimbursement is locked; mark it unpaid first"
              : "Only whoever filed this, the person owed, or an admin can change it",
          );
        }

        if ("payee" in patch || "payee_id" in patch) {
          const next = resolveSessionPlayer(
            { player: patch.payee ?? "", player_id: patch.payee_id ?? "" },
            user,
            team,
            item.requested_by,
          );
          const changed = next.player !== item.payee || next.player_id !== item.payee_id;
          if (changed && !canReassignReimbursementPayee(user, item)) {
            throw new AuthorizationError("Only whoever filed this or an admin can change who is owed");
          }
          if (changed) safePatch = { ...safePatch, payee: next.player, payee_id: next.player_id };
        }
        const amountOrPayee = (["amount", "payee", "payee_id"] as const).some((key) => key in safePatch && safePatch[key] !== item[key]);
        if (amountOrPayee && item.backer_paid?.trim() && !canMarkPayrollPaid(user)) {
          throw new AuthorizationError("Part of this has been paid back; ask Ray or an admin to change the amount or who is owed");
        }

        // The split moves who owes, not the amount, so Ray/admin can set it even on a paid reimbursement. Shares
        // already paid by backers still in the split stay paid.
        if ("backing" in patch) {
          const backing = checkedBacking(patch.backing);
          safePatch = { ...safePatch, backing };
          if (!settling && !("backer_paid" in patch)) {
            if (wasPaid) {
              // Fully paid stays fully paid under the new split.
              const at = item.paid_at || new Date().toISOString();
              safePatch = { ...safePatch, backer_paid: formatBackerPaid(new Map(parseBacking(backing).map((share) => [share.name.toLowerCase(), { name: share.name, at }]))) };
            } else if (item.backer_paid?.trim()) {
              safePatch = {
                ...safePatch,
                ...settleReimbursementShares(backing, item.backer_paid, false, "", "", user.name),
              };
            }
          }
        }
        if (wasPaid && safePatch.status === "owed" && (await returnStackPay(id))) safePatch = { ...safePatch, backer_paid: "" };
        const stays = wasPaid && safePatch.status !== "owed";
        if ((["amount", "payee", "payee_id", "date", "session_id", "backing"] as const).some((key) => key in safePatch && safePatch[key] !== item[key])) await assertNotStackPaid(id, stays);
        if (!wasPaid && safePatch.status === "paid") {
          const owed = { ...item, ...safePatch, status: "owed", paid_at: "", paid_by: "" } as Reimbursement;
          const cleared: ReimbursementPatch = { status: "owed", paid_at: "", paid_by: "", backer_paid: item.backer_paid ?? "" };
          return payFromStack({ reimbursement: owed }, repos, team, user, () => repos.reimbursements.update(id, safePatch, expectedVersion), (marked) => repos.reimbursements.update(id, cleared, marked._row_version));
        }
        return repos.reimbursements.update(id, safePatch, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        const item = await requiredReimbursement(repos, id);
        if (!canEditReimbursement(user, item)) {
          throw new AuthorizationError("Only whoever filed this, the person owed, or an admin can delete it while unpaid");
        }
        if (item.backer_paid?.trim() && !canMarkPayrollPaid(user)) {
          throw new AuthorizationError("Part of this has been paid back; ask Ray or an admin to delete it");
        }
        assertVersion("Reimbursements", id, item, expectedVersion);
        await assertNotStackPaid(id, item.status === "paid");
        return repos.reimbursements.remove(id, expectedVersion);
      },
    },
    loans: {
      list: () => repos.loans.list(),
      get: (id) => repos.loans.get(id),
      async create(data: LoanEntryCreate, id?: string) {
        if (!canRecordLoans(user)) throw new AuthorizationError("This account cannot record loans");
        const recordedBy = isConfiguredAccountRole(user.role) ? user.name : data.recorded_by;
        const from = resolveSessionPlayer({ player: data.from_name ?? "", player_id: data.from_id ?? "" }, user, team, recordedBy);
        const to = resolveSessionPlayer({ player: data.to_name ?? "", player_id: data.to_id ?? "" }, user, team, recordedBy);
        if (!from.player || !to.player) throw new InputError("Both people are required");
        if (samePerson(from, to)) throw new InputError("A loan needs two different people");
        return repos.loans.create(
          {
            ...data,
            from_name: from.player,
            from_id: from.player_id,
            to_name: to.player,
            to_id: to.player_id,
            recorded_by: recordedBy,
            recorded_at: new Date().toISOString(),
            owner_id: user.userId,
          },
          id,
        );
      },
      async update(id: string, patch: LoanEntryPatch, expectedVersion: number) {
        const entry = await repos.loans.get(id);
        if (!entry) throw new NotFoundError("Loans", id);
        if (!canEditLoanEntry(user, entry)) {
          throw new AuthorizationError("Only whoever recorded this, the two people in it, or an admin can change it");
        }
        assertVersion("Loans", id, entry, expectedVersion);
        let safePatch: LoanEntryPatch = withoutKeys(patch, [
          "owner_id",
          "recorded_at",
          "from_name",
          "from_id",
          "to_name",
          "to_id",
          ...(isAdmin(user) ? [] : ["recorded_by"]),
        ]);
        const side = (nameKey: "from_name" | "to_name", idKey: "from_id" | "to_id") =>
          nameKey in patch || idKey in patch
            ? resolveSessionPlayer({ player: patch[nameKey] ?? "", player_id: patch[idKey] ?? "" }, user, team, entry.recorded_by)
            : { player: entry[nameKey], player_id: entry[idKey] };
        const from = side("from_name", "from_id");
        const to = side("to_name", "to_id");
        if (!from.player || !to.player) throw new InputError("Both people are required");
        if (samePerson(from, to)) throw new InputError("A loan needs two different people");
        safePatch = { ...safePatch, from_name: from.player, from_id: from.player_id, to_name: to.player, to_id: to.player_id };
        return repos.loans.update(id, safePatch, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        const entry = await repos.loans.get(id);
        if (!entry) throw new NotFoundError("Loans", id);
        if (!canEditLoanEntry(user, entry)) {
          throw new AuthorizationError("Only whoever recorded this, the two people in it, or an admin can delete it");
        }
        assertVersion("Loans", id, entry, expectedVersion);
        return repos.loans.remove(id, expectedVersion);
      },
    },
    payrollMembers: {
      list: () => repos.payrollMembers.list(),
      get: (id) => repos.payrollMembers.get(id),
      async create(data: PayrollMemberCreate, id?: string) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change who is on payroll");
        const memberId = data.member_id.trim().toLowerCase();
        const member = team.find((candidate) => candidate.id === memberId);
        if (!member) throw new InputError("Payroll is for people with an account");
        const existing = (await (repos.payrollMembers.listFresh?.() ?? repos.payrollMembers.list())).find(
          (row) => row.member_id === memberId,
        );
        // Adding someone twice (two phones, or an offline retry) is a no-op rather than a duplicate row.
        if (existing) return existing;
        return repos.payrollMembers.create(
          {
            member_id: member.id,
            member_name: member.name,
            added_by: user.name,
            added_at: new Date().toISOString(),
            hourly_rate: data.hourly_rate ?? null,
            overtime_rate: data.overtime_rate ?? null,
          },
          id,
        );
      },
      async update(id: string, patch: PayrollMemberPatch, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change pay rates");
        const row = await repos.payrollMembers.get(id);
        if (!row) throw new NotFoundError("PayrollMembers", id);
        assertVersion("PayrollMembers", id, row, expectedVersion);
        const rates: PayrollMemberPatch = {};
        for (const key of ["hourly_rate", "overtime_rate"] as const) {
          if (key in patch) rates[key] = patch[key];
        }
        return repos.payrollMembers.update(id, rates, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change who is on payroll");
        const row = await repos.payrollMembers.get(id);
        if (!row) throw new NotFoundError("PayrollMembers", id);
        assertVersion("PayrollMembers", id, row, expectedVersion);
        return repos.payrollMembers.remove(id, expectedVersion);
      },
    },
    // Everyone sees the room colors; only Ray or admin picks them.
    roomColors: {
      list: () => repos.roomColors.list(),
      get: (id) => repos.roomColors.get(id),
      async create(data: RoomColorCreate) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change room colors");
        const room = canonicalCasino(data.room);
        const existing = await repos.roomColors.get(room);
        if (existing) return repos.roomColors.update(room, { color: data.color, updated_by: user.name }, existing._row_version);
        return repos.roomColors.create({ room, color: data.color, updated_by: user.name }, room);
      },
      async update(id: string, patch: RoomColorPatch, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change room colors");
        return repos.roomColors.update(id, { color: patch.color, updated_by: user.name }, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can change room colors");
        return repos.roomColors.remove(id, expectedVersion);
      },
    },
    // Everyone can see which trip a player's sessions are joining; only Ray or admin turns it on or off.
    autoTrips: {
      list: () => repos.autoTrips.list(),
      get: (id) => repos.autoTrips.get(id),
      async create(data: AutoTripCreate) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can put sessions in a trip");
        const player = canonicalPerson(data.player);
        const key = autoTripKey(player);
        if (!key) throw new InputError("Pick a player");
        const fields = { player, trip: data.trip.trim(), since: data.since ?? cardroomYesterday(), updated_by: user.name };
        const existing = await repos.autoTrips.get(key);
        if (existing) return repos.autoTrips.update(key, fields, existing._row_version);
        return repos.autoTrips.create({ ...fields }, key);
      },
      async update(id: string, patch: AutoTripPatch, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can put sessions in a trip");
        return repos.autoTrips.update(id, { ...patch, updated_by: user.name }, expectedVersion);
      },
      async remove(id: string, expectedVersion: number) {
        if (!canMarkPayrollPaid(user)) throw new AuthorizationError("Only Ray or an admin can put sessions in a trip");
        return repos.autoTrips.remove(id, expectedVersion);
      },
    },
  };
}

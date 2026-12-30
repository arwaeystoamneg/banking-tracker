import "server-only";
import { isSessionOpen, sessionPlayerName } from "@/lib/sessionHelpers";
import type { Repositories } from "@/lib/repositories/types";
import { sessionSchema, type Session } from "@/lib/validation/schemas";

/**
 * What a backer sees of a finished session: when, where, who played and how it went. Built from a fixed list of fields, so
 * pay, rates, notes, who backs it and anything added later stay hidden unless it's put here on purpose.
 */
export function sessionForBacker(session: Session): Session {
  const player = sessionPlayerName(session);
  return sessionSchema.parse({
    session_id: session.session_id,
    date: session.date,
    casino: session.casino,
    game_id: session.game_id,
    buy_in: session.buy_in,
    buy_out: session.buy_out,
    time_in: session.time_in,
    time_out: session.time_out,
    low_stack: session.low_stack,
    high_stack: session.high_stack,
    trip: session.trip,
    player,
    player_id: session.player_id,
    logged_by: player,
    logged_at: session.logged_at,
    _row_version: session._row_version,
  });
}

/** Read-only lists for backers: past sessions (trimmed) and the game reference. Everything else, and every write, refuses. */
export function createBackerRepositories(repos: Repositories): Repositories {
  const allowed: Partial<Record<keyof Repositories, { list: () => Promise<unknown[]> }>> = {
    sessions: { list: async () => (await repos.sessions.list()).filter((session) => !isSessionOpen(session)).map(sessionForBacker) },
    games: { list: async () => (await repos.games.list()).map((game) => ({ ...game, owner_id: "", edited_by: "" })) },
    sidebets: { list: () => repos.sidebets.list() },
    paytables: { list: () => repos.paytables.list() },
    feeSchedules: { list: () => repos.feeSchedules.list() },
    roomColors: { list: async () => (await repos.roomColors.list()).map((color) => ({ ...color, updated_by: "" })) },
  };
  const refuse = (): never => {
    throw new Error("Backers have no access to this");
  };
  return new Proxy({} as Repositories, {
    get(_target, tab) {
      // Asking whether this is a promise (`await repos`) isn't asking for data.
      if (typeof tab !== "string" || tab === "then") return undefined;
      const repo = allowed[tab as keyof Repositories];
      return new Proxy({}, { get: (_repo, method) => (method === "list" && repo ? repo.list : refuse) });
    },
  });
}

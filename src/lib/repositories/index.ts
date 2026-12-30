import "server-only";
import { createBackerRepositories } from "@/lib/repositories/backer";
import type { Repositories } from "@/lib/repositories/types";
import { createMockRepositories } from "@/lib/repositories/mock";
import { hasSheetsCredentials } from "@/lib/repositories/sheets/client";
import type { AuthUser } from "@/lib/auth/types";
import { getDemoRepositories } from "@/lib/repositories/demo";
import { createAuthorizedRepositories } from "@/lib/repositories/authorized";
import { listTeamMembers } from "@/lib/auth/accounts";

export * from "@/lib/repositories/types";

const globalForRepos = globalThis as unknown as { __repositories?: Repositories };

export function getActiveBackend(): "mock" | "sheets" {
  return selectedBackend();
}

function selectedBackend(): "mock" | "sheets" {
  const explicit = process.env.DATA_BACKEND;
  if (explicit === "mock" || explicit === "sheets") return explicit;
  if (hasSheetsCredentials()) return "sheets";
  // The mock keeps saves in this server's memory only. A live deploy that lost its Google settings must fail, so
  // phones keep their sessions queued, rather than accept them and forget them.
  if (process.env.NODE_ENV === "production") {
    throw new Error("Google Sheets isn't configured (or set DATA_BACKEND=mock to run on sample data)");
  }
  return "mock";
}

/**
 * Memoized on globalThis so Next's dev-server hot reload doesn't rebuild the client on every request.
 * Async so the Sheets backend (and its googleapis import) is only ever loaded when actually selected.
 */
export async function getRepositories(): Promise<Repositories> {
  if (globalForRepos.__repositories) return globalForRepos.__repositories;

  const backend = selectedBackend();
  if (backend === "sheets") {
    const { createSheetsRepositories } = await import("@/lib/repositories/sheets");
    globalForRepos.__repositories = createSheetsRepositories();
  } else {
    globalForRepos.__repositories = createMockRepositories();
  }
  return globalForRepos.__repositories;
}

export async function getRepositoriesForUser(user: AuthUser): Promise<Repositories> {
  if (user.role === "demo") return getDemoRepositories();
  // Read-only and trimmed, whichever route asks: a route that forgets to check can't hand over more than this.
  if (user.role === "backer") return createBackerRepositories(await getRepositories());
  return createAuthorizedRepositories(await getRepositories(), user, await listTeamMembers());
}

"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InvestmentsPanel } from "@/components/investments/InvestmentsPanel";
import { BACKER_ITEMS, NavBar } from "@/components/layout/BottomNav";
import { ThemeBackdrop } from "@/components/layout/ThemeBackdrop";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { BackerSession, BackerSessions } from "@/components/sessions/BackerSessions";
import type { AuthUser } from "@/lib/auth/types";
import { clearCachedTrackerData } from "@/offline/db";

/** The team pages a backer may open as they are: rooms, games and the EV calculator. Everything else shows their investments. */
const SHARED_PAGE = /^\/(casinos(\/[^/]+)?|games(\/(?!new$)[^/]+)?|ev)\/?$/;

/**
 * The app for a backer, view only: their own investments, past sessions (trimmed by the server), rooms and the EV
 * calculator. No sync and no team list. Anything the phone cached while they had more access is cleared before any page
 * reads it. The API refuses them everything else (requireCurrentUser, createBackerRepositories).
 */
export function BackerShell({ user, children }: { user: AuthUser; children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } }));
  const [cleared, setCleared] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    let current = true;
    clearCachedTrackerData(user)
      .catch((error) => console.error("Could not clear cached data", error))
      .finally(() => current && setCleared(true));
    return () => {
      current = false;
    };
  }, [user]);
  // The installed app always starts on /games; a backer's home is their investments.
  useEffect(() => {
    if (window.location.pathname === "/games" && window.matchMedia("(display-mode: standalone)").matches) router.replace("/investments");
  }, [router]);

  const sessionId = /^\/sessions\/([^/]+)\/?$/.exec(pathname)?.[1];
  const page = /^\/sessions\/?$/.test(pathname) ? (
    <BackerSessions />
  ) : sessionId && sessionId !== "new" ? (
    <BackerSession sessionId={decodeURIComponent(sessionId)} />
  ) : SHARED_PAGE.test(pathname) ? (
    children
  ) : null;

  return (
    <QueryClientProvider client={client}>
      <div className="flex min-h-dvh flex-col">
        <ThemeBackdrop />
        <div className="theme-stripe" aria-hidden />
        <div className="flex min-h-9 items-center justify-between border-b border-border bg-surface px-4 text-xs text-muted">
          <span>{user.name} · backer</span>
          <div className="flex items-center">
            <ThemeToggle userId={user.userId} />
            <form action="/api/logout" method="POST">
              <button type="submit" className="min-h-9 px-2 text-muted-strong active:text-foreground">
                Sign out
              </button>
            </form>
          </div>
        </div>
        <div className="flex-1 pb-4">
          {!page ? (
            <main className="mx-auto w-full max-w-lg space-y-4 px-4 pt-4 pb-8">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Your investments</h1>
              <InvestmentsPanel selfId={user.userId} />
            </main>
          ) : cleared ? (
            <AuthProvider user={user} team={[]}>
              {page}
            </AuthProvider>
          ) : (
            <p className="p-4 text-sm text-muted">Loading…</p>
          )}
        </div>
        <NavBar items={BACKER_ITEMS} />
      </div>
    </QueryClientProvider>
  );
}

"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InvestmentsPanel } from "@/components/investments/InvestmentsPanel";
import { ThemeBackdrop } from "@/components/layout/ThemeBackdrop";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import type { AuthUser } from "@/lib/auth/types";
import { clearCachedTrackerData } from "@/offline/db";

/**
 * The whole app for a backer: their own investments, whatever page they open. No sync, no team list, and anything the
 * phone cached while they had more access is cleared. The API refuses them everything else (requireCurrentUser).
 */
export function BackerShell({ user }: { user: AuthUser }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } }));
  useEffect(() => {
    clearCachedTrackerData(user).catch((error) => console.error("Could not clear cached data", error));
  }, [user]);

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
        <main className="mx-auto w-full max-w-lg space-y-4 px-4 pt-4 pb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Your investments</h1>
          <InvestmentsPanel selfId={user.userId} />
        </main>
      </div>
    </QueryClientProvider>
  );
}

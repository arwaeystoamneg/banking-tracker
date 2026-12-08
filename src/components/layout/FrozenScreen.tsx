"use client";

import { useEffect } from "react";
import type { AuthUser } from "@/lib/auth/types";
import { clearCachedTrackerData } from "@/offline/db";

/** What a frozen account sees instead of the app. Their records are untouched; only Ray can unfreeze them. */
export function FrozenScreen({ user }: { user: AuthUser }) {
  useEffect(() => {
    clearCachedTrackerData(user).catch((error) => console.error("Could not clear cached data", error));
  }, [user]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <p className="text-4xl" aria-hidden>
        🧊
      </p>
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Your account is frozen</h1>
      <p className="max-w-sm text-sm text-muted">
        Hi {user.name}. Ray has paused your access to the tracker. Nothing of yours has been deleted, and your sessions,
        pay and loans are kept as they are. Ask Ray if you think this is a mistake.
      </p>
      <form action="/api/logout" method="POST">
        <button
          type="submit"
          className="h-11 rounded-xl border border-border bg-surface-raised px-5 text-sm font-semibold text-foreground active:bg-neutral-800"
        >
          Sign out
        </button>
      </form>
    </main>
  );
}

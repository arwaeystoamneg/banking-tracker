"use client";

import { useEffect } from "react";
import Link from "next/link";

/** A page that crashed. The top bar, sync status and menu stay up, so logging a session still works. */
export default function PageError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 pt-8 pb-8">
      <h1 className="text-xl font-semibold text-foreground">This page hit a problem</h1>
      <p className="text-sm text-muted">Anything you saved is still on this phone and will sync as usual.</p>
      <div className="flex gap-3">
        <button type="button" onClick={() => retry()} className="h-12 flex-1 rounded-xl bg-emerald-600 text-sm font-semibold text-white active:bg-emerald-700">
          Try again
        </button>
        <Link href="/sessions" className="flex h-12 flex-1 items-center justify-center rounded-xl border border-border bg-surface-raised text-sm font-semibold text-foreground">
          Sessions
        </Link>
      </div>
    </main>
  );
}

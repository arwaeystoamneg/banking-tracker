"use client";

import { useCurrentUser } from "@/components/providers/AuthProvider";
import { RankList } from "@/components/layout/RankList";
import { canManageAdmins } from "@/lib/auth/permissions";

/** Ray only: the same rank controls as the Ranks menu in the top bar, as a page (old /admins links still work). */
export default function RanksPage() {
  const user = useCurrentUser();
  if (!canManageAdmins(user)) {
    return (
      <main className="mx-auto max-w-lg px-4 pt-4">
        <p className="text-sm text-muted">Only Ray can change ranks.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 pt-4 pb-8">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Ranks</h1>
      <RankList />
    </main>
  );
}

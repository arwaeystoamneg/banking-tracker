"use client";

import Link from "next/link";
import { BackerFeesCard } from "@/components/investments/BackerFeesCard";
import { GhostBackersCard } from "@/components/investments/GhostBackersCard";
import { InvestmentsPanel } from "@/components/investments/InvestmentsPanel";
import { useCurrentUser } from "@/components/providers/AuthProvider";

export default function InvestmentsPage() {
  const user = useCurrentUser();
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 pt-4 pb-8">
      <div>
        <Link href="/rollups" className="text-xs text-muted underline active:text-foreground">
          ← Stats
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Investments</h1>
      </div>
      {user.role === "demo" ? <p className="text-sm text-muted">Investments aren&apos;t part of the demo.</p> : <InvestmentsPanel selfId={user.userId} />}
      <GhostBackersCard />
      <BackerFeesCard />
    </main>
  );
}

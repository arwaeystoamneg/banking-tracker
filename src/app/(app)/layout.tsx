import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { listTeamMembers } from "@/lib/auth/accounts";
import { BackerShell } from "@/components/layout/BackerShell";
import { FrozenScreen } from "@/components/layout/FrozenScreen";

export default async function AppGroupLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Frozen: no shell, no team, no data — just the notice. The API refuses them too (requireCurrentUser).
  if (user.frozen) return <FrozenScreen user={user} />;
  // A backer gets their own investments and nothing else, on every page.
  if (user.role === "backer") return <BackerShell user={user} />;
  // The demo never sees real account names.
  const team = user.role === "demo" ? [] : await listTeamMembers();
  return (
    <AppShell user={user} team={team}>
      {children}
    </AppShell>
  );
}

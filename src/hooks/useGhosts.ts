"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { withGhostNames, type Ghost } from "@/lib/ghosts";
import { canSeeAllPayroll } from "@/lib/payroll";

/** Ghost backers (portfolios for people without an account yet), and everyone's names including assigned ghosts'. */
export function useGhosts() {
  const user = useCurrentUser();
  const team = useTeam();
  const queryClient = useQueryClient();
  const enabled = canSeeAllPayroll(user) && user.role !== "demo";
  const query = useQuery({
    queryKey: ["ghost-backers"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/ghost-backers", { cache: "no-store" });
      if (!res.ok) throw new Error(`Couldn't load ghost backers (${res.status})`);
      return (await res.json()) as Ghost[];
    },
  });
  const rows = query.data;
  const ghosts = useMemo(() => rows ?? [], [rows]);
  const people = useMemo(() => withGhostNames(team, ghosts), [team, ghosts]);

  async function send(method: "POST" | "PATCH" | "DELETE", id = "", body?: unknown) {
    const res = await fetch(`/api/ghost-backers${id ? `/${encodeURIComponent(id)}` : ""}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { message?: string; issues?: { message: string }[] } | null;
      throw new Error(data?.message ?? data?.issues?.[0]?.message ?? "Couldn't save that. Check your connection and try again.");
    }
    await Promise.all(["ghost-backers", "backer-fees", "investments", "trip-fund"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  }
  return {
    ghosts,
    people,
    ready: !enabled || rows !== undefined,
    missing: enabled && !rows && query.isError,
    addGhost: (name: string) => send("POST", "", { name }),
    assign: (ghostId: string, accountId: string) => send("PATCH", ghostId, { account_id: accountId }),
    removeGhost: (ghostId: string) => send("DELETE", ghostId),
  };
}

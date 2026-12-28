"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { useGhosts } from "@/hooks/useGhosts";
import { feesOf, type BackerFee, type BackerFeeInput } from "@/lib/backerFees";
import { canSeeAllPayroll } from "@/lib/payroll";

/** Backers' hourly fees. Online only; people who can't see everyone's pay get none, and see wages by share. */
export function useBackerFees() {
  const user = useCurrentUser();
  const { people, missing: ghostsMissing } = useGhosts();
  const queryClient = useQueryClient();
  const enabled = canSeeAllPayroll(user) && user.role !== "demo";
  const query = useQuery({
    queryKey: ["backer-fees"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/backer-fees", { cache: "no-store" });
      if (!res.ok) throw new Error(`Couldn't load backer fees (${res.status})`);
      return (await res.json()) as BackerFee[];
    },
  });
  const rows = query.data;
  const feeOf = useMemo(() => feesOf(rows ?? [], people), [rows, people]);
  async function setFee(input: BackerFeeInput) {
    const res = await fetch("/api/backer-fees", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "Couldn't save that fee.");
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["backer-fees"] }), queryClient.invalidateQueries({ queryKey: ["investments"] })]);
  }
  /** True when amounts that depend on fees can't be trusted because the fees haven't loaded. */
  return { rows: rows ?? [], people, feeOf, setFee, missing: ghostsMissing || (enabled && !rows && query.isError) };
}

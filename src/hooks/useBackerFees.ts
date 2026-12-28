"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { useGhosts } from "@/hooks/useGhosts";
import { feesOf, NO_FEES, paysNoCosts, type BackerFee, type BackerFeeInput } from "@/lib/backerFees";
import { refreshTabCache } from "@/offline/cache";
import { canSeeAllPayroll } from "@/lib/payroll";

/**
 * Backers' hourly fees. Online only. People who can't see everyone's pay are only told who is on a fee, not how much: they see
 * wages by share, and funds still come out right (`costFree`).
 */
export function useBackerFees() {
  const user = useCurrentUser();
  const { people, missing: ghostsMissing, ready: ghostsReady } = useGhosts();
  const queryClient = useQueryClient();
  const enabled = user.role !== "demo";
  const seesRates = canSeeAllPayroll(user);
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
  const allFees = useMemo(() => feesOf(rows ?? [], people), [rows, people]);
  const feeOf = seesRates ? allFees : NO_FEES;
  const costFree = useMemo(() => paysNoCosts(allFees), [allFees]);
  async function setFee(input: BackerFeeInput) {
    const res = await fetch("/api/backer-fees", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "Couldn't save that fee.");
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["backer-fees"] }), queryClient.invalidateQueries({ queryKey: ["investments"] }), refreshTabCache("reimbursements").catch(() => undefined)]);
  }
  /** `ready`: the fees are known, so amounts worked out from them can be saved. `missing`: true when amounts that depend on fees can't be trusted because the fees haven't loaded. */
  return { rows: rows ?? [], people, feeOf, costFree, setFee, ready: ghostsReady && (!enabled || rows !== undefined), missing: ghostsMissing || (enabled && !rows && query.isError) };
}

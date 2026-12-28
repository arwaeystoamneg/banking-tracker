"use client";

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { useReimbursements } from "@/hooks/useReimbursements";
import { useSessions } from "@/hooks/useSessions";
import type { FundEntry } from "@/lib/tripFund";
import { payItemId } from "@/lib/stackPay";

/** Changes whenever a session or reimbursement does, so what's set aside (worked out from them) is read again. */
export function useOwedStamp(): string {
  const { sessions } = useSessions();
  const { reimbursements } = useReimbursements();
  return useMemo(() => [sessions, reimbursements].map((rows) => `${rows.length}.${rows.reduce((sum, row) => sum + row._row_version, 0)}`).join("-"), [sessions, reimbursements]);
}

/** Which sessions and reimbursements are paid from a trip's stack, by id. Online only: offline it's empty and backers show as usual. */
export function useSetAside() {
  const user = useCurrentUser();
  const stamp = useOwedStamp();
  const { data } = useQuery({
    queryKey: ["trip-fund", "*", stamp],
    enabled: user.role !== "demo",
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await fetch("/api/trip-fund", { cache: "no-store" });
      if (!res.ok) throw new Error(`Couldn't load (${res.status})`);
      return (await res.json()) as FundEntry[];
    },
  });
  return useMemo(() => {
    const entries = (data ?? []).filter((entry) => entry.kind === "pay");
    return { entries, stackPaid: new Map(entries.map((entry) => [payItemId(entry), entry])) };
  }, [data]);
}

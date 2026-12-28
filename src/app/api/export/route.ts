import { NextResponse } from "next/server";
import { getRepositoriesForUser } from "@/lib/repositories";
import { apiError } from "@/lib/api/respond";
import { canSeeFunds } from "@/lib/api/tripFundAccess";
import { listFundEntries, listTripRecords } from "@/lib/tripRecords";
import { listGhosts } from "@/lib/ghostStore";
import { listBackerFees } from "@/lib/backerFeeStore";
import { requireCurrentUser } from "@/lib/auth/session";

/**
 * Snapshot every tab to a single JSON file the user can download and keep. The tabs come from the
 * repositories themselves, so a tab added later is exported without anyone remembering to list it here.
 */
export async function GET() {
  try {
    const user = await requireCurrentUser();
    const repos = await getRepositoriesForUser(user);
    const tabs = await Promise.all(
      Object.entries(repos).map(async ([name, repo]) => [name, await (repo as { list(): Promise<unknown[]> }).list()] as const),
    );
    // Trips and their funds are kept in their own stores, but they're money records and belong in a backup.
    const funds = canSeeFunds(user) ? { trips: await listTripRecords(), tripFund: await listFundEntries(undefined, true), backerFees: await listBackerFees(), ghostBackers: await listGhosts() } : {};
    const snapshot = { ...Object.fromEntries(tabs), ...funds, exportedAt: new Date().toISOString() };

    return new NextResponse(JSON.stringify(snapshot, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${user.role === "demo" ? "banking-tracker-demo" : "banking-tracker-export"}-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (err) {
    return apiError(err);
  }
}

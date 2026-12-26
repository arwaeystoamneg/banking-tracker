import "server-only";

import type { NextRequest } from "next/server";

/**
 * True when another website submitted this form. The login, sign-up and logout forms set or clear the cookie
 * without needing one, so SameSite alone doesn't stop another site signing someone out or into its own account.
 */
export function isCrossSitePost(request: NextRequest): boolean {
  return request.headers.get("sec-fetch-site") === "cross-site";
}

/** The caller's address, for rate limits. Vercel sets this header itself, so a caller can't choose it. */
export function callerAddress(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

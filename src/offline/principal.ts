/**
 * Says whose data this page is holding. Signing in as someone else in another tab swaps the cookie under this one; the
 * server then answers 401 instead of saving this person's changes as the other, or filling their phone copy with it.
 */
export const PRINCIPAL_HEADER = "x-tracker-user";

export function principalHeader(principalId: string | null): Record<string, string> {
  return principalId ? { [PRINCIPAL_HEADER]: encodeURIComponent(principalId) } : {};
}

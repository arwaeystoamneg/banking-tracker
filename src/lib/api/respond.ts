import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ConflictError, DuplicateRowError, NotFoundError } from "@/lib/repositories/types";
import { AuthenticationError, AuthorizationError, FrozenError, InputError } from "@/lib/auth/session";

const PRIVATE_TABS = new Set(["Accounts", "Admins", "Ranks"]);

export function apiError(err: unknown): NextResponse {
  if (err instanceof ConflictError) {
    // These rows are never shown to clients (Accounts holds password hashes).
    if (PRIVATE_TABS.has(err.tab)) return NextResponse.json({ error: "conflict", tab: err.tab, id: err.id }, { status: 409 });
    return NextResponse.json({ error: "conflict", tab: err.tab, id: err.id, serverRow: err.serverRow }, { status: 409 });
  }
  if (err instanceof NotFoundError) {
    return NextResponse.json({ error: "not_found", tab: err.tab, id: err.id }, { status: 404 });
  }
  if (err instanceof ZodError) {
    return NextResponse.json({ error: "invalid_input", issues: err.issues }, { status: 400 });
  }
  if (err instanceof AuthenticationError) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (err instanceof FrozenError) {
    return NextResponse.json({ error: "frozen", message: err.message }, { status: 403 });
  }
  if (err instanceof AuthorizationError) {
    return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
  }
  // request.json() on a missing or malformed body — the client's mistake, not a server fault.
  if (err instanceof SyntaxError) {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (err instanceof InputError || err instanceof DuplicateRowError) {
    return NextResponse.json({ error: "invalid_input", message: err.message }, { status: 400 });
  }
  console.error(err);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

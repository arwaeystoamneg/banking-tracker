"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export interface RankedPerson {
  id: string;
  name: string;
  role: "individual" | "employee" | "backer";
  admin: boolean;
  frozen: boolean;
  owner: boolean;
}

type Change = Partial<Pick<RankedPerson, "role" | "admin" | "frozen">>;
type Standing = "member" | "admin" | "frozen";

const standingOf = (person: RankedPerson): Standing => (person.frozen ? "frozen" : person.admin ? "admin" : "member");

/** What picking a standing sends: freezing also drops admin, and unfreezing leaves admin off. */
function standingChange(next: Standing): Change {
  if (next === "frozen") return { frozen: true, admin: false };
  if (next === "admin") return { frozen: false, admin: true };
  return { frozen: false, admin: false };
}

function Segment<T extends string>({
  value,
  options,
  onPick,
  disabled,
  label,
}: {
  value: T;
  options: { value: T; label: string; tone?: "danger" }[];
  onPick: (value: T) => void;
  disabled: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl border border-border bg-background/40 p-0.5">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => !active && onPick(option.value)}
            className={`h-9 flex-1 rounded-[10px] px-2 text-xs font-semibold disabled:opacity-50 ${
              active
                ? option.tone === "danger"
                  ? "bg-sky-500/20 text-sky-200"
                  : "bg-surface-raised text-foreground"
                : "text-muted active:text-foreground"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Ray only: every account's rank — partner or employee, and member, admin or frozen. */
export function RankList() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const { data: people = [], isLoading, error: loadError } = useQuery({
    queryKey: ["ranks"],
    queryFn: async () => {
      const response = await fetch("/api/admins", { cache: "no-store" });
      if (!response.ok) throw new Error(`Couldn't load accounts (${response.status})`);
      return (await response.json()) as RankedPerson[];
    },
  });

  async function change(person: RankedPerson, patch: Change) {
    setBusy(person.id);
    setError("");
    try {
      const response = await fetch("/api/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: person.id, ...patch }),
      });
      if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { message?: string } | null)?.message ?? `Couldn't save (${response.status})`);
      queryClient.setQueryData<RankedPerson[]>(["ranks"], (current = []) =>
        current.map((row) => (row.id === person.id ? { ...row, ...patch, ...(patch.role === "backer" ? { admin: false } : {}) } : row)),
      );
      if (patch.role) {
        // The page's team list and the fee cards follow the new role.
        router.refresh();
        for (const key of ["backer-fees", "investments"]) void queryClient.invalidateQueries({ queryKey: [key] });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      {isLoading ? <p className="text-sm text-muted">Loading…</p> : null}
      {loadError ? <p className="text-sm text-red-400">{loadError.message}</p> : null}
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {people.map((person) => (
          <li key={person.id} className="space-y-2 px-3 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className={`truncate font-medium ${person.frozen ? "text-muted" : "text-foreground"}`}>
                {person.frozen ? "🧊 " : ""}
                {person.name}
              </p>
              <p className="shrink-0 text-xs text-muted">{person.owner ? "owner" : person.id}</p>
            </div>
            {person.owner ? null : (
              <div className="grid gap-2 sm:grid-cols-2">
                <Segment
                  label={`${person.name}'s role`}
                  value={person.role}
                  disabled={busy === person.id}
                  onPick={(role) => void change(person, { role })}
                  options={[
                    { value: "individual", label: "Partner" },
                    { value: "employee", label: "Employee" },
                    { value: "backer", label: "Backer" },
                  ]}
                />
                <Segment
                  label={`${person.name}'s standing`}
                  value={standingOf(person)}
                  disabled={busy === person.id}
                  onPick={(standing) => void change(person, standingChange(standing))}
                  options={[
                    { value: "member", label: "Member" },
                    ...(person.role === "backer" ? [] : [{ value: "admin" as const, label: "Admin" }]),
                    { value: "frozen", label: "Frozen", tone: "danger" },
                  ]}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      <p className="text-xs text-muted">
        Employees are on payroll. Backers see only their own investments and pay an hourly fee (set it on the Investments page). Admins can do everything you can except change ranks. Frozen people can sign in but
        see nothing in the tracker; their sessions, pay and loans stay.
      </p>
    </div>
  );
}

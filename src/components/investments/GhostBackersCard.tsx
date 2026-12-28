"use client";

import { useState } from "react";
import { useCurrentUser, useTeam } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useGhosts } from "@/hooks/useGhosts";
import { DEFAULT_BACKER_FEE } from "@/lib/backerFees";
import { canMarkPayrollPaid } from "@/lib/payroll";

/** Ray or an admin: portfolios for backers without an account, and handing one over once they sign up. */
export function GhostBackersCard() {
  const user = useCurrentUser();
  const team = useTeam();
  const { ghosts, missing, addGhost, assign, removeGhost } = useGhosts();
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  if (!canMarkPayrollPaid(user)) return null;

  const taken = new Set(ghosts.map((ghost) => ghost.linked_id));
  const accounts = team.filter((person) => person.role === "backer" && !taken.has(person.id));
  const nameOf = (id: string) => team.find((person) => person.id === id)?.name ?? id;

  async function act(work: () => Promise<void>, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await work();
      setNote(done);
      setConfirming("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Ghost backers</h2>
        <p className="text-xs text-muted">
          A portfolio for someone without an account. Record their money and sessions under the name, then assign it once they sign up.
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Enter their name.");
          void act(async () => {
            await addGhost(name);
            setName("");
          }, `Added ${name.trim()} at $${DEFAULT_BACKER_FEE}/h. Record what they put in on the trip's page.`);
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Their name" aria-label="Ghost backer name" maxLength={60} className="h-11 min-w-0 flex-1" />
        <Button type="submit" className="h-11 shrink-0 px-4 text-sm" disabled={busy}>
          Add
        </Button>
      </form>
      {missing ? <p className="text-xs text-red-400">Couldn&apos;t load ghost backers. They need a connection.</p> : null}
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
      {note ? <p className="text-xs text-emerald-400">{note}</p> : null}
      <div className="divide-y divide-border">
        {ghosts.map((ghost) => (
          <div key={ghost.ghost_id} className="space-y-2 py-2">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-medium text-foreground">
                {ghost.name}
                <span className="text-xs font-normal text-muted">{ghost.linked_id ? ` · now ${nameOf(ghost.linked_id)}` : " · no account yet"}</span>
              </p>
              <button
                type="button"
                disabled={busy}
                className={`min-h-9 shrink-0 text-xs ${confirming === ghost.ghost_id ? "font-semibold text-red-400" : "text-muted active:text-foreground"}`}
                onClick={() => {
                  if (confirming !== ghost.ghost_id) return setConfirming(ghost.ghost_id);
                  void act(() => (ghost.linked_id ? assign(ghost.ghost_id, "") : removeGhost(ghost.ghost_id)), ghost.linked_id ? `${ghost.name} is a ghost again.` : `Removed ${ghost.name}.`);
                }}
              >
                {ghost.linked_id ? (confirming === ghost.ghost_id ? "Tap again to unassign" : "Unassign") : confirming === ghost.ghost_id ? "Tap again to remove" : "Remove"}
              </button>
            </div>
            {!ghost.linked_id && accounts.length > 0 ? (
              <div className="flex gap-2">
                <select
                  aria-label={`Account for ${ghost.name}`}
                  value={choice[ghost.ghost_id] ?? ""}
                  onChange={(e) => setChoice({ ...choice, [ghost.ghost_id]: e.target.value })}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-surface-raised px-2 text-sm text-foreground"
                >
                  <option value="">Pick their account</option>
                  {accounts.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name} ({person.id})
                    </option>
                  ))}
                </select>
                <Button
                  variant="secondary"
                  className="h-10 shrink-0 text-xs"
                  disabled={busy || !choice[ghost.ghost_id]}
                  onClick={() => void act(() => assign(ghost.ghost_id, choice[ghost.ghost_id]), `${nameOf(choice[ghost.ghost_id])} now sees ${ghost.name}'s portfolio.`)}
                >
                  Assign
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {ghosts.some((ghost) => !ghost.linked_id) && accounts.length === 0 ? (
        <p className="text-xs text-muted">When they sign up, approve them as a backer and pick their portfolio there. For someone who already has an account, set their role to Backer under Ranks first.</p>
      ) : null}
    </section>
  );
}

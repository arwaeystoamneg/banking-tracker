"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { SessionForm } from "@/components/sessions/SessionForm";
import { DeleteSessionButton } from "@/components/sessions/DeleteSessionButton";
import { useSessions } from "@/hooks/useSessions";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import { ownsSession } from "@/lib/auth/permissions";
import { mergedId } from "@/offline/queue";
import type { Session } from "@/lib/validation/schemas";

export default function EditSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const user = useCurrentUser();
  const { sessionId } = use(params);
  const { sessions, isLoading } = useSessions();
  const session = sessions.find((item) => item.session_id === sessionId);
  // The session as it was when they started editing. A sync in the middle must not reset what they've typed.
  // (Set from onInput, not onInputCapture: re-rendering before the field's own handler runs would undo the first key.)
  const [editing, setEditing] = useState<Session | null>(null);
  const router = useRouter();
  const missing = !isLoading && !session;
  useEffect(() => {
    if (!missing) return;
    void mergedId("sessions", sessionId).then((id) => {
      if (id) router.replace(`/sessions/${id}/edit`);
    });
  }, [missing, sessionId, router]);

  if (isLoading) return <p className="px-4 pt-4 text-sm text-muted">Loading…</p>;
  if (!session) return <p className="px-4 pt-4 text-sm text-muted">Session not found (try syncing).</p>;
  if (!ownsSession(user, session)) {
    return <p className="px-4 pt-4 text-sm text-muted">This session belongs to another person and cannot be edited.</p>;
  }

  const shown = editing ?? session;
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 pt-4 pb-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">Edit session</h1>
        <Link href={`/sessions/${sessionId}`} className="px-2 py-2 text-sm text-muted">
          Cancel
        </Link>
      </div>
      <div onInput={() => setEditing((held) => held ?? session)} onClick={() => setEditing((held) => held ?? session)}>
        <SessionForm key={`${shown.session_id}-${shown._row_version}`} session={shown} />
      </div>
      <DeleteSessionButton session={session} />
    </main>
  );
}

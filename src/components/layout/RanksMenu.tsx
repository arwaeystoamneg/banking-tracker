"use client";

import { useEffect, useState } from "react";
import { RankList } from "@/components/layout/RankList";

/** Ray's Ranks menu in the top bar: everyone's rank, edited right in the dropdown. */
export function RanksMenu() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`min-h-9 px-2 ${open ? "text-foreground" : "text-muted-strong"} active:text-foreground`}
      >
        Ranks {open ? "▴" : "▾"}
      </button>
      {open ? (
        <>
          <button type="button" aria-label="Close ranks" className="fixed inset-0 z-40 cursor-default bg-black/40" onClick={() => setOpen(false)} />
          <div className="fixed inset-x-0 top-9 z-50 mx-auto max-h-[calc(100dvh-5rem)] w-full max-w-lg overflow-y-auto border border-border bg-surface px-4 py-3 shadow-2xl sm:rounded-b-2xl">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">Ranks</h2>
              <button type="button" onClick={() => setOpen(false)} className="h-9 px-2 text-sm text-muted-strong active:text-foreground">
                Done
              </button>
            </div>
            <RankList />
          </div>
        </>
      ) : null}
    </>
  );
}

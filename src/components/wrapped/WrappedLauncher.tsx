"use client";

import { useEffect, useState } from "react";
import { WrappedStory } from "@/components/wrapped/WrappedStory";
import { WRAPPED_YEAR, wrappedIsOpen } from "@/lib/wrapped";

/**
 * The one-week Banking Wrapped drop: a bright banner under the top bar from WRAPPED_OPENS to WRAPPED_CLOSES,
 * opening the full-screen story. Outside that week it renders nothing.
 */
export function WrappedLauncher() {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // Checked on the phone after load (not during server render) so the clock is the viewer's, and rechecked
    // hourly so it vanishes on its own when the week ends.
    const check = () => setAvailable(wrappedIsOpen());
    check();
    const timer = setInterval(check, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  if (!available) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mx-auto mt-3 flex w-[calc(100%-2rem)] max-w-lg items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left text-white shadow-lg active:scale-[0.99]"
        style={{ background: "linear-gradient(110deg,#6d28d9,#db2777 55%,#f59e0b)" }}
      >
        <span className="min-w-0">
          <span className="block text-base font-black">Your {WRAPPED_YEAR} Banking Wrapped is here 🎁</span>
          <span className="block text-xs font-semibold opacity-90">Tap to open · gone after Thu, Dec 10</span>
        </span>
        <span className="shrink-0 text-2xl">▶</span>
      </button>
      {open ? <WrappedStory onClose={() => setOpen(false)} /> : null}
    </>
  );
}

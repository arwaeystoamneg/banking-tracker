"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSessions } from "@/hooks/useSessions";
import { useRoomColors } from "@/hooks/useRoomColors";
import { canonicalPerson, normalizePersonKey } from "@/lib/names";
import { sessionPlayerName } from "@/lib/sessionHelpers";
import { formatDateForDisplay } from "@/lib/dates";
import { computeWrapped, MONTH_NAMES, MONTHS, WRAPPED_YEAR, wrappedSummaryText, type WrappedLine, type WrappedStats } from "@/lib/wrapped";

const SLIDE_MS = 6500;

function money(value: number, signed = true): string {
  const sign = value < 0 ? "−" : signed && value > 0 ? "+" : "";
  return `${sign}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;
}

/** Counts up to `value` when it first shows. */
function CountUp({ value, format, active }: { value: number; format: (n: number) => string; active: boolean }) {
  const [shown, setShown] = useState(0);
  const [reduced] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  useEffect(() => {
    if (!active || reduced) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1300);
      setShown(value * (1 - Math.pow(1 - t, 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, active, reduced]);
  return <>{format(!active ? 0 : reduced ? value : shown)}</>;
}

function hueOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** A square "cover" for a room or a person: their colour, rings, and big initials. */
function Cover({ name, color, size = 56 }: { name: string; color?: string; size?: number }) {
  const base = color ?? `hsl(${hueOf(name)} 80% 55%)`;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" className="shrink-0 rounded-md shadow-lg" aria-hidden>
      <defs>
        <linearGradient id={`g-${hueOf(name)}-${size}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={base} />
          <stop offset="1" stopColor="#111" />
        </linearGradient>
      </defs>
      <rect width="56" height="56" rx="6" fill={`url(#g-${hueOf(name)}-${size})`} />
      <circle cx="44" cy="12" r="18" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
      <circle cx="44" cy="12" r="10" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
      <text x="8" y="47" fill="#fff" fontSize="20" fontWeight="800" fontFamily="inherit">
        {initials}
      </text>
    </svg>
  );
}

function TopList({ lines, colorOf, unit = "h" }: { lines: WrappedLine[]; colorOf?: (name: string) => string; unit?: string }) {
  return (
    <ol className="space-y-3">
      {lines.map((line, i) => (
        <li key={line.name} className="wrapped-rise flex items-center gap-3" style={{ animationDelay: `${200 + i * 140}ms` }}>
          <span className="w-6 text-right text-2xl font-black opacity-80">{i + 1}</span>
          <Cover name={line.name} color={colorOf?.(line.name)} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-bold">{line.name}</span>
            <span className="block text-sm opacity-80">
              {Math.round(line.hours)}
              {unit} · {line.sessions} session{line.sessions === 1 ? "" : "s"} · {money(line.net)}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

interface Slide {
  key: string;
  background: string;
  ink?: string;
  body: (active: boolean) => ReactNode;
}

function buildSlides(stats: WrappedStats, colorOf: (room: string) => string, whoChooser: ReactNode, copy: () => void, copied: string): Slide[] {
  const slides: Slide[] = [];
  const team = stats.who === "The team";
  const you = team ? "You" : stats.who;

  slides.push({
    key: "intro",
    background: "linear-gradient(160deg,#1d0f3d 0%,#6d28d9 45%,#ec4899 100%)",
    body: () => (
      <div className="flex h-full flex-col justify-between">
        <div className="wrapped-rise space-y-3 pt-10">
          <p className="text-sm font-bold uppercase tracking-[0.3em] opacity-80">{stats.year}</p>
          <h1 className="text-5xl leading-[0.95] font-black">
            Banking
            <br />
            Wrapped
          </h1>
          <p className="text-lg opacity-90">A year at the felt, the cards, the late nights, the bank.</p>
        </div>
        <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          <p className="text-xs font-semibold uppercase tracking-wider opacity-80">Whose year?</p>
          {whoChooser}
          <p className="text-xs opacity-70">Tap to start · tap left to go back · hold to pause</p>
        </div>
      </div>
    ),
  });

  slides.push({
    key: "hours",
    background: "linear-gradient(200deg,#022c22 0%,#059669 55%,#a3e635 100%)",
    body: (active) => (
      <div className="flex h-full flex-col justify-center gap-4">
        <p className="wrapped-rise text-2xl font-bold">{you} banked</p>
        <p className="wrapped-pop text-7xl leading-none font-black tracking-tight">
          <CountUp value={stats.hours} active={active} format={(n) => Math.round(n).toLocaleString("en-US")} />
          <span className="block text-3xl">hours</span>
        </p>
        <p className="wrapped-rise text-lg" style={{ animationDelay: "500ms" }}>
          across <b>{stats.sessions}</b> sessions on <b>{stats.daysPlayed}</b> different days.
        </p>
        <p className="wrapped-rise text-base opacity-90" style={{ animationDelay: "900ms" }}>
          That&apos;s {(stats.hours / 24).toFixed(1)} full days, round the clock, at the table.
        </p>
      </div>
    ),
  });

  slides.push({
    key: "money",
    background: stats.net >= 0 ? "linear-gradient(180deg,#0c0a09 0%,#b45309 50%,#facc15 100%)" : "linear-gradient(180deg,#0c0a09 0%,#7f1d1d 50%,#f43f5e 100%)",
    body: (active) => (
      <div className="flex h-full flex-col justify-center gap-4">
        <p className="wrapped-rise text-2xl font-bold">The bank finished the year</p>
        <p className="wrapped-pop text-6xl leading-none font-black tracking-tight">
          <CountUp value={stats.net} active={active} format={(n) => money(n)} />
        </p>
        {stats.hourly !== null ? (
          <p className="wrapped-rise text-xl" style={{ animationDelay: "500ms" }}>
            That&apos;s <b>{money(stats.hourly)}</b> for every hour banked.
          </p>
        ) : null}
        {stats.winRate !== null ? (
          <p className="wrapped-rise text-lg opacity-90" style={{ animationDelay: "900ms" }}>
            Up in {Math.round(stats.winRate * 100)}% of sessions.
          </p>
        ) : null}
      </div>
    ),
  });

  if (stats.rooms.length) {
    slides.push({
      key: "rooms",
      background: "linear-gradient(170deg,#0b1026 0%,#1d4ed8 60%,#22d3ee 100%)",
      body: () => (
        <div className="flex h-full flex-col justify-center gap-6">
          <h2 className="wrapped-rise text-3xl leading-tight font-black">
            {team ? "Your" : `${stats.who}'s`} top cardrooms
          </h2>
          <TopList lines={stats.rooms} colorOf={colorOf} />
        </div>
      ),
    });
  }

  if (team && stats.players.length > 1) {
    slides.push({
      key: "players",
      background: "linear-gradient(190deg,#1a0b2e 0%,#be185d 55%,#fb923c 100%)",
      body: () => (
        <div className="flex h-full flex-col justify-center gap-6">
          <h2 className="wrapped-rise text-3xl leading-tight font-black">Who put in the hours</h2>
          <TopList lines={stats.players} />
        </div>
      ),
    });
  }

  if (stats.peakMonth !== null) {
    const max = Math.max(...stats.months.map((month) => month.hours), 1);
    slides.push({
      key: "months",
      background: "linear-gradient(160deg,#111827 0%,#7c3aed 55%,#22c55e 100%)",
      body: () => (
        <div className="flex h-full flex-col justify-center gap-5">
          <p className="wrapped-rise text-2xl font-bold">The bank peaked in</p>
          <p className="wrapped-pop text-6xl leading-none font-black">{MONTH_NAMES[stats.peakMonth!]}</p>
          <p className="wrapped-rise text-lg" style={{ animationDelay: "400ms" }}>
            {Math.round(stats.months[stats.peakMonth!].hours)} hours · {money(stats.months[stats.peakMonth!].net)}
          </p>
          <div className="flex h-36 items-end gap-1.5" role="img" aria-label="Hours banked each month">
            {stats.months.map((month, i) => (
              <div key={MONTHS[i]} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <div
                  className="wrapped-grow w-full rounded-t"
                  style={{
                    height: `${Math.max(2, (month.hours / max) * 100)}%`,
                    background: i === stats.peakMonth ? "#fef08a" : "rgba(255,255,255,0.35)",
                    animationDelay: `${300 + i * 60}ms`,
                  }}
                />
                <span className="text-[10px] font-semibold opacity-80">{MONTHS[i][0]}</span>
              </div>
            ))}
          </div>
        </div>
      ),
    });
  }

  if (stats.best) {
    const best = stats.best;
    slides.push({
      key: "best",
      background: "linear-gradient(200deg,#052e16 0%,#16a34a 50%,#fde047 100%)",
      body: (active) => (
        <div className="flex h-full flex-col justify-center gap-4">
          <p className="wrapped-rise text-2xl font-bold">The best night of the year</p>
          <p className="wrapped-pop text-7xl leading-none font-black">
            <CountUp value={best.net} active={active} format={(n) => money(n)} />
          </p>
          <div className="wrapped-rise flex items-center gap-3" style={{ animationDelay: "500ms" }}>
            {best.room ? <Cover name={best.room} color={colorOf(best.room)} size={64} /> : null}
            <p className="text-lg">
              <b>{best.player}</b>
              {best.room ? ` at ${best.room}` : ""}
              <br />
              <span className="opacity-90">
                {formatDateForDisplay(best.date)} · {best.hours.toFixed(1)}h
              </span>
            </p>
          </div>
        </div>
      ),
    });
  }

  if (stats.worst && stats.worst.net < 0) {
    const worst = stats.worst;
    slides.push({
      key: "worst",
      background: "linear-gradient(180deg,#0f172a 0%,#4338ca 55%,#f472b6 100%)",
      body: (active) => (
        <div className="flex h-full flex-col justify-center gap-4">
          <p className="wrapped-rise text-2xl font-bold">And the night that tested you</p>
          <p className="wrapped-pop text-7xl leading-none font-black">
            <CountUp value={worst.net} active={active} format={(n) => money(n)} />
          </p>
          <p className="wrapped-rise text-lg" style={{ animationDelay: "500ms" }}>
            <b>{worst.player}</b>
            {worst.room ? ` at ${worst.room}` : ""} · {formatDateForDisplay(worst.date)}
          </p>
          <p className="wrapped-rise text-base opacity-90" style={{ animationDelay: "900ms" }}>
            The bank came back. It always does, over enough hands.
          </p>
        </div>
      ),
    });
  }

  if (stats.streak.days > 1 || stats.longest) {
    slides.push({
      key: "streak",
      background: "linear-gradient(160deg,#1c1917 0%,#ea580c 55%,#fde68a 100%)",
      body: (active) => (
        <div className="flex h-full flex-col justify-center gap-8">
          {stats.streak.days > 1 ? (
            <div className="space-y-2">
              <p className="wrapped-rise text-2xl font-bold">Longest streak</p>
              <p className="wrapped-pop text-7xl leading-none font-black">
                <CountUp value={stats.streak.days} active={active} format={(n) => String(Math.round(n))} />
                <span className="block text-3xl">days in a row</span>
              </p>
              <p className="text-base opacity-90">
                {formatDateForDisplay(stats.streak.from)} – {formatDateForDisplay(stats.streak.to)}
              </p>
            </div>
          ) : null}
          {stats.longest ? (
            <div className="wrapped-rise space-y-1" style={{ animationDelay: "700ms" }}>
              <p className="text-xl font-bold">Longest session</p>
              <p className="text-4xl font-black">{stats.longest.hours.toFixed(1)} hours</p>
              <p className="text-base opacity-90">
                {stats.longest.player} · {formatDateForDisplay(stats.longest.date)}
              </p>
            </div>
          ) : null}
        </div>
      ),
    });
  }

  if (stats.trips.length) {
    slides.push({
      key: "trips",
      background: "linear-gradient(200deg,#082f49 0%,#0d9488 55%,#fef3c7 100%)",
      body: () => (
        <div className="flex h-full flex-col justify-center gap-6">
          <div className="space-y-1">
            <p className="wrapped-rise text-2xl font-bold">You went on</p>
            <p className="wrapped-pop text-6xl leading-none font-black">
              {stats.trips.length} trip{stats.trips.length === 1 ? "" : "s"}
            </p>
          </div>
          <TopList lines={stats.trips.slice(0, 4)} />
        </div>
      ),
    });
  }

  slides.push({
    key: "type",
    background: "linear-gradient(170deg,#2e1065 0%,#db2777 50%,#f59e0b 100%)",
    body: () => (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <p className="wrapped-rise text-xl font-bold">{team ? "Your" : `${stats.who}'s`} banking type is</p>
        <p className="wrapped-pop text-8xl">{stats.personality.emoji}</p>
        <p className="wrapped-pop text-5xl leading-none font-black" style={{ animationDelay: "250ms" }}>
          {stats.personality.title}
        </p>
        <p className="wrapped-rise max-w-xs text-lg" style={{ animationDelay: "600ms" }}>
          {stats.personality.blurb}
        </p>
      </div>
    ),
  });

  slides.push({
    key: "summary",
    background: "linear-gradient(160deg,#18181b 0%,#3f3f46 100%)",
    body: () => (
      <div className="flex h-full flex-col justify-center gap-4">
        <div
          className="wrapped-pop space-y-4 rounded-3xl p-5 shadow-2xl"
          style={{ background: "linear-gradient(150deg,#7c3aed,#ec4899 55%,#f59e0b)" }}
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-black uppercase tracking-[0.25em]">{stats.year} Wrapped</p>
            <span className="text-3xl">{stats.personality.emoji}</span>
          </div>
          <p className="text-3xl leading-tight font-black">{stats.who}</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <SummaryStat label="Hours" value={Math.round(stats.hours).toLocaleString("en-US")} />
            <SummaryStat label="Net" value={money(stats.net)} />
            <SummaryStat label="Per hour" value={stats.hourly === null ? "—" : money(stats.hourly)} />
            <SummaryStat label="Sessions" value={String(stats.sessions)} />
            <SummaryStat label="Top room" value={stats.rooms[0]?.name ?? "—"} />
            <SummaryStat label="Type" value={stats.personality.title} />
          </div>
        </div>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            copy();
          }}
          className="min-h-12 rounded-full bg-white px-6 text-base font-bold text-black active:scale-95"
        >
          {copied || "Copy to share"}
        </button>
        <p className="text-center text-xs opacity-70">Here for one week only. See you next December.</p>
      </div>
    ),
  });

  return slides;
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wider opacity-80">{label}</p>
      <p className="truncate text-lg font-black">{value}</p>
    </div>
  );
}

/** The full-screen story. Tap right for next, left for back, hold to pause; it advances on its own. */
export function WrappedStory({ onClose }: { onClose: () => void }) {
  const { sessions } = useSessions();
  const { colorOf } = useRoomColors();
  const [who, setWho] = useState("");
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState("");
  const pressedAt = useRef(0);

  const people = useMemo(() => {
    const names = new Map<string, string>();
    for (const session of sessions) {
      if (!(session.date ?? "").startsWith(`${WRAPPED_YEAR}-`)) continue;
      const name = canonicalPerson(sessionPlayerName(session));
      const key = normalizePersonKey(name);
      if (key && !names.has(key)) names.set(key, name);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }, [sessions]);
  const stats = useMemo(() => computeWrapped(sessions, WRAPPED_YEAR, who || undefined), [sessions, who]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(wrappedSummaryText(stats));
      setCopied("Copied ✓");
    } catch {
      setCopied("Couldn't copy");
    }
  }

  const chooser = (
    <div className="flex flex-wrap gap-2">
      {["", ...people].map((name) => (
        <button
          key={name || "team"}
          type="button"
          onClick={() => {
            setWho(name);
            setCopied("");
          }}
          className={`min-h-10 rounded-full px-4 text-sm font-bold transition ${who === name ? "bg-white text-black" : "bg-white/15 text-white"}`}
        >
          {name || "The team"}
        </button>
      ))}
    </div>
  );
  const slides = buildSlides(stats, (room) => colorOf(room), chooser, () => void copy(), copied);
  const last = slides.length - 1;
  const current = Math.min(index, last);

  useEffect(() => {
    if (paused || current === last || current === 0) return;
    const timer = setTimeout(() => setIndex((i) => Math.min(i + 1, last)), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [current, paused, last]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") setIndex((i) => Math.min(i + 1, last));
      if (event.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, last]);

  const slide = slides[current];
  const style: CSSProperties = { background: slide.background, color: slide.ink ?? "#fff" };

  return (
    <div className="fixed inset-0 z-[100] flex justify-center bg-black" role="dialog" aria-modal="true" aria-label={`${stats.year} Banking Wrapped`}>
      <style>{`
        @keyframes wrapped-rise { from { opacity: 0; transform: translateY(18px) } to { opacity: 1; transform: none } }
        @keyframes wrapped-pop { 0% { opacity: 0; transform: scale(.85) } 60% { opacity: 1; transform: scale(1.04) } 100% { transform: scale(1) } }
        @keyframes wrapped-grow { from { transform: scaleY(0) } to { transform: scaleY(1) } }
        @keyframes wrapped-fill { from { width: 0 } to { width: 100% } }
        .wrapped-rise { animation: wrapped-rise .6s cubic-bezier(.2,.8,.2,1) both }
        .wrapped-pop { animation: wrapped-pop .7s cubic-bezier(.2,.8,.2,1) both }
        .wrapped-grow { transform-origin: bottom; animation: wrapped-grow .7s cubic-bezier(.2,.8,.2,1) both }
        @media (prefers-reduced-motion: reduce) { .wrapped-rise, .wrapped-pop, .wrapped-grow { animation: none } }
      `}</style>
      <div
        key={`${slide.key}-${who}`}
        className="relative h-full w-full max-w-md overflow-hidden select-none"
        style={style}
        onPointerDown={() => {
          pressedAt.current = Date.now();
          setPaused(true);
        }}
        onPointerUp={(event) => {
          setPaused(false);
          // A long press was a pause, not a tap.
          if (Date.now() - pressedAt.current > 350) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.clientX - rect.left < rect.width * 0.3) setIndex(Math.max(current - 1, 0));
          else if (current < last) setIndex(current + 1);
        }}
        onPointerCancel={() => setPaused(false)}
      >
        <div className="absolute inset-x-3 top-3 z-10 flex gap-1">
          {slides.map((s, i) => (
            <div key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <div
                className="h-full bg-white"
                style={
                  i < current
                    ? { width: "100%" }
                    : i === current && current !== 0 && current !== last
                      ? { animation: `wrapped-fill ${SLIDE_MS}ms linear both`, animationPlayState: paused ? "paused" : "running" }
                      : { width: i === current ? "100%" : 0 }
                }
              />
            </div>
          ))}
        </div>
        <button
          type="button"
          aria-label="Close"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={onClose}
          className="absolute top-6 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/25 text-xl text-white"
        >
          ×
        </button>
        <div className="h-full px-6 pt-12 pb-10">{slide.body(true)}</div>
      </div>
    </div>
  );
}

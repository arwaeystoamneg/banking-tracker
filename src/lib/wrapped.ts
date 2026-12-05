import { sessionMinutes } from "@/lib/payroll";
import { canonicalPerson, normalizePersonKey, sessionCardrooms } from "@/lib/names";
import { isSessionOpen, sessionPlayerName } from "@/lib/sessionHelpers";
import { sessionTrip } from "@/lib/trips";
import type { Session } from "@/lib/validation/schemas";

/**
 * Banking Wrapped: a once-a-year, Wrapped-style look back, shown for one week only. It opens from a button
 * that appears between WRAPPED_OPENS and WRAPPED_CLOSES (cardroom time) and is gone after.
 */
export const WRAPPED_YEAR = 2026;
export const WRAPPED_OPENS = "2026-12-04T00:00:00-08:00";
export const WRAPPED_CLOSES = "2026-12-11T00:00:00-08:00";

export function wrappedIsOpen(now: Date = new Date()): boolean {
  const t = now.getTime();
  return t >= Date.parse(WRAPPED_OPENS) && t < Date.parse(WRAPPED_CLOSES);
}

export interface WrappedLine {
  name: string;
  hours: number;
  sessions: number;
  net: number;
}

export interface WrappedNight {
  date: string;
  player: string;
  room: string;
  net: number;
  hours: number;
}

export interface WrappedStats {
  year: number;
  /** "The team", or the one player this Wrapped is for. */
  who: string;
  sessions: number;
  hours: number;
  daysPlayed: number;
  net: number;
  hourly: number | null;
  winRate: number | null;
  rooms: WrappedLine[];
  players: WrappedLine[];
  best: WrappedNight | null;
  worst: WrappedNight | null;
  longest: WrappedNight | null;
  /** Hours and net for each month, January first. */
  months: { hours: number; net: number }[];
  peakMonth: number | null;
  trips: WrappedLine[];
  streak: { days: number; from: string; to: string };
  /** Share of sessions that started at 8pm or later (or before 4am). */
  nightShare: number;
  personality: { title: string; blurb: string; emoji: string };
}

const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

function startHour(session: Session): number | null {
  const match = /^(\d{1,2}):\d{2}/.exec(session.time_in ?? "");
  return match ? Number(match[1]) : null;
}

function addTo(map: Map<string, WrappedLine>, name: string, hours: number, net: number) {
  const key = name.toLowerCase();
  const line = map.get(key) ?? { name, hours: 0, sessions: 0, net: 0 };
  line.hours += hours;
  line.sessions += 1;
  line.net += net;
  map.set(key, line);
}

/** The finished sessions of `year` (optionally one player's) rolled up for Wrapped. */
export function computeWrapped(all: Session[], year: number = WRAPPED_YEAR, player?: string): WrappedStats {
  const playerKey = player ? normalizePersonKey(player) : "";
  const sessions = all.filter(
    (session) =>
      (session.date ?? "").startsWith(`${year}-`) &&
      !isSessionOpen(session) &&
      session.buy_out !== null &&
      session.buy_out !== undefined &&
      (!playerKey || normalizePersonKey(sessionPlayerName(session)) === playerKey),
  );

  const rooms = new Map<string, WrappedLine>();
  const players = new Map<string, WrappedLine>();
  const trips = new Map<string, WrappedLine>();
  const months = Array.from({ length: 12 }, () => ({ hours: 0, net: 0 }));
  const days = new Set<string>();
  let hours = 0;
  let net = 0;
  let timedNet = 0;
  let wins = 0;
  let late = 0;
  let timedStarts = 0;
  let best: WrappedNight | null = null;
  let worst: WrappedNight | null = null;
  let longest: WrappedNight | null = null;

  for (const session of sessions) {
    const minutes = sessionMinutes(session);
    const h = minutes === null ? 0 : minutes / 60;
    const result = (session.buy_out ?? 0) - session.buy_in;
    const who = canonicalPerson(sessionPlayerName(session)) || "Someone";
    const roomList = sessionCardrooms(session.casino ?? "");
    const room = roomList.length === 1 ? roomList[0] : roomList.length > 1 ? "Several rooms" : "";
    hours += h;
    net += result;
    if (minutes !== null) timedNet += result;
    if (result > 0) wins += 1;
    days.add(session.date);
    const month = Number(session.date.slice(5, 7)) - 1;
    if (month >= 0 && month < 12) {
      months[month].hours += h;
      months[month].net += result;
    }
    for (const name of roomList) addTo(rooms, name, h, result);
    addTo(players, who, h, result);
    const trip = sessionTrip(session);
    if (trip) addTo(trips, trip, h, result);
    const night: WrappedNight = { date: session.date, player: who, room, net: result, hours: h };
    if (!best || result > best.net) best = night;
    if (!worst || result < worst.net) worst = night;
    if (minutes !== null && (!longest || h > longest.hours)) longest = night;
    const start = startHour(session);
    if (start !== null) {
      timedStarts += 1;
      if (start >= 20 || start < 4) late += 1;
    }
  }

  const sortedDays = [...days].sort();
  let streak = { days: 0, from: "", to: "" };
  let run = { days: 0, from: "", to: "" };
  for (let i = 0; i < sortedDays.length; i += 1) {
    const contiguous = i > 0 && dayNumber(sortedDays[i]) - dayNumber(sortedDays[i - 1]) === 1;
    run = contiguous ? { days: run.days + 1, from: run.from, to: sortedDays[i] } : { days: 1, from: sortedDays[i], to: sortedDays[i] };
    if (run.days > streak.days) streak = { ...run };
  }

  const byHours = (map: Map<string, WrappedLine>) => [...map.values()].sort((a, b) => b.hours - a.hours || b.sessions - a.sessions);
  const roomLines = byHours(rooms).filter((line) => line.name);
  const peak = months.reduce((bestIndex, month, i) => (month.hours > (bestIndex === null ? 0 : months[bestIndex].hours) ? i : bestIndex), null as number | null);
  const hourly = hours > 0 ? timedNet / hours : null;
  const winRate = sessions.length ? wins / sessions.length : null;
  const nightShare = timedStarts ? late / timedStarts : 0;

  const stats: WrappedStats = {
    year,
    who: player ? canonicalPerson(player) : "The team",
    sessions: sessions.length,
    hours,
    daysPlayed: days.size,
    net,
    hourly,
    winRate,
    rooms: roomLines.slice(0, 5),
    players: byHours(players).slice(0, 5),
    best,
    worst,
    longest,
    months,
    peakMonth: peak,
    trips: [...trips.values()].sort((a, b) => b.net - a.net),
    streak,
    nightShare,
    personality: { title: "", blurb: "", emoji: "" },
  };
  stats.personality = personalityOf(stats, roomLines.length);
  return stats;
}

/** A playful banking "type" from the year's numbers, first match wins. */
export function personalityOf(stats: WrappedStats, roomCount: number): WrappedStats["personality"] {
  const perDay = stats.daysPlayed ? stats.hours / stats.daysPlayed : 0;
  if (stats.sessions === 0) return { title: "The Rookie", emoji: "🌱", blurb: "Every bank starts somewhere. Next year is yours." };
  if (perDay >= 7) return { title: "The Grinder", emoji: "⛏️", blurb: `${perDay.toFixed(1)} hours a day at the table. The felt knows your name.` };
  if (stats.nightShare >= 0.6) return { title: "The Night Owl", emoji: "🦉", blurb: `${Math.round(stats.nightShare * 100)}% of sessions started after dark. The bank never sleeps.` };
  if (roomCount >= 5) return { title: "The Room Hopper", emoji: "🧭", blurb: `${roomCount} different cardrooms. Every felt is home.` };
  if ((stats.winRate ?? 0) >= 0.6) return { title: "The Closer", emoji: "🎯", blurb: `Up in ${Math.round((stats.winRate ?? 0) * 100)}% of sessions. You end nights on top.` };
  if (stats.best && stats.worst && stats.best.net - stats.worst.net >= 15000) return { title: "The Swing Rider", emoji: "🎢", blurb: "Big highs, big lows, steady hands. You ride the variance." };
  return { title: "The Steady Hand", emoji: "🧊", blurb: "Calm, consistent, patient. The edge does the rest." };
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Plain text of the summary card, for pasting into a chat. */
export function wrappedSummaryText(stats: WrappedStats): string {
  const money = (value: number) => `${value < 0 ? "-" : "+"}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;
  return [
    `${stats.who}'s ${stats.year} Banking Wrapped ${stats.personality.emoji}`,
    `${Math.round(stats.hours).toLocaleString("en-US")} hours · ${stats.sessions} sessions · ${stats.daysPlayed} days`,
    `Net ${money(stats.net)}${stats.hourly !== null ? ` (${money(stats.hourly)}/h)` : ""}`,
    stats.rooms[0] ? `Top room: ${stats.rooms[0].name}` : "",
    stats.best ? `Best night: ${money(stats.best.net)} (${stats.best.player})` : "",
    stats.streak.days > 1 ? `Longest streak: ${stats.streak.days} days in a row` : "",
    `Type: ${stats.personality.title}`,
  ]
    .filter(Boolean)
    .join("\n");
}

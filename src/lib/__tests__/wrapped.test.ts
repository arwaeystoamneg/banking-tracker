import { describe, expect, it } from "vitest";
import { computeWrapped, wrappedIsOpen, wrappedSummaryText } from "@/lib/wrapped";
import { sessionSchema, type Session } from "@/lib/validation/schemas";

const s = (id: string, date: string, casino: string, player: string, buyOut: number, timeIn = "20:00", timeOut = "02:00", extra: Partial<Session> = {}) =>
  sessionSchema.parse({
    session_id: id, date, casino, buy_in: 10000, buy_out: buyOut, time_in: timeIn, time_out: timeOut,
    logged_by: player, logged_at: "", player, _row_version: 1, ...extra,
  });

const sessions = [
  s("a", "2026-11-01", "M8trix", "Damon", 14000, "20:00", "04:00", { trip: "Internship" }),
  s("b", "2026-11-02", "M8trix", "Damon", 8000, "21:00", "03:00", { trip: "Internship" }),
  s("c", "2026-11-03", "Artichoke Joe's", "Damon", 11000),
  s("d", "2026-08-10", "Bicycle", "Ray", 9500, "14:00", "18:00", { trip: "LA" }),
  s("e", "2025-12-30", "Bicycle", "Ray", 20000), // last year: left out
  s("f", "2026-11-05", "M8trix", "Damon", 10000, "20:00", ""), // still open: left out
];

describe("Banking Wrapped", () => {
  it("rolls up the year: hours, net, top room and player, best and worst nights, streak, peak month", () => {
    const w = computeWrapped(sessions, 2026);
    expect(w.sessions).toBe(4);
    expect(w.hours).toBe(8 + 6 + 6 + 4);
    expect(w.net).toBe(4000 - 2000 + 1000 - 500);
    expect(w.rooms[0]).toMatchObject({ name: "M8trix", hours: 14, sessions: 2 });
    expect(w.players[0].name).toBe("Damon");
    expect(w.best).toMatchObject({ date: "2026-11-01", net: 4000, room: "M8trix" });
    expect(w.worst).toMatchObject({ date: "2026-11-02", net: -2000 });
    expect(w.longest).toMatchObject({ hours: 8 });
    expect(w.streak).toEqual({ days: 3, from: "2026-11-01", to: "2026-11-03" });
    expect(w.peakMonth).toBe(10);
    expect(w.trips.map((trip) => trip.name)).toEqual(["Internship", "LA"]);
    expect(w.personality.title).toBe("The Night Owl"); // 3 of 4 started at 8pm or later
    expect(wrappedSummaryText(w)).toContain("Net +$2,500");
  });

  it("can be one player's", () => {
    const w = computeWrapped(sessions, 2026, "damon");
    expect(w.who).toBe("Damon");
    expect(w.sessions).toBe(3);
  });

  it("is only open for the week of Dec 4–10, 2026 (Pacific)", () => {
    expect(wrappedIsOpen(new Date("2026-12-03T23:59:00-08:00"))).toBe(false);
    expect(wrappedIsOpen(new Date("2026-12-04T09:00:00-08:00"))).toBe(true);
    expect(wrappedIsOpen(new Date("2026-12-10T23:59:00-08:00"))).toBe(true);
    expect(wrappedIsOpen(new Date("2026-12-11T00:00:00-08:00"))).toBe(false);
  });
});

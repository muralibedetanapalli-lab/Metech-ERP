import { describe, expect, it } from "vitest";
import { afterLop, classifyDay, fmtHalfDays, isLate, leaveHalfDays, monthSummary, parseWeeklyOffs, statusForMinutes, fmtTime } from "@/lib/hr";

const rules = { weeklyOffs: [0], workStart: "09:30", lateGraceMinutes: 15, fullDayMinutes: 480 };
const none = new Set<string>();

describe("HR rules", () => {
  it("counts leave in working half days, skipping weekly offs and holidays", () => {
    // Fri 4 Dec 2026 → Tue 8 Dec: Sat, Mon, Tue + Fri = 4 working days (Sunday off)
    expect(leaveHalfDays("2026-12-04", "2026-12-08", false, rules, none)).toBe(8);
    expect(leaveHalfDays("2026-12-04", "2026-12-08", false, rules, new Set(["2026-12-07"]))).toBe(6);
    expect(leaveHalfDays("2026-12-04", "2026-12-04", true, rules, none)).toBe(1);
    expect(leaveHalfDays("2026-12-06", "2026-12-06", false, rules, none)).toBe(0);
    expect(fmtHalfDays(1)).toBe("½ day");
    expect(fmtHalfDays(5)).toBe("2.5 days");
    expect(fmtHalfDays(2)).toBe("1 day");
    expect(parseWeeklyOffs("6, 0,0,9")).toEqual([0, 6]);
  });

  it("works out late arrivals and full or half days in IST", () => {
    expect(isLate(new Date("2026-12-07T09:44:00+05:30"), rules)).toBe(false);
    expect(isLate(new Date("2026-12-07T09:46:00+05:30"), rules)).toBe(true);
    expect(fmtTime(new Date("2026-12-07T09:05:00+05:30"))).toBe("9:05 AM");
    expect(fmtTime(new Date("2026-12-07T18:30:00+05:30"))).toBe("6:30 PM");
    expect(statusForMinutes(480, rules)).toBe("PRESENT");
    expect(statusForMinutes(300, rules)).toBe("HALF_DAY");
  });

  it("classifies days: leave first, unrecorded days flagged but not deducted", () => {
    expect(classifyDay("2026-12-07", "2026-12-08", true, false, undefined, { paid: false, halfDay: false })).toMatchObject({ code: "U", lop: 2 });
    expect(classifyDay("2026-12-07", "2026-12-08", true, false, { status: "ABSENT" }, { paid: true, halfDay: true })).toMatchObject({ code: "HL", lop: 1 });
    expect(classifyDay("2026-12-07", "2026-12-08", true, false, { status: "HALF_DAY" })).toMatchObject({ code: "H", lop: 1 });
    expect(classifyDay("2026-12-07", "2026-12-08", true, false)).toMatchObject({ code: "MISS", lop: 0 });
    expect(classifyDay("2026-12-09", "2026-12-08", true, false)).toMatchObject({ code: "FUT", lop: 0 });
    expect(classifyDay("2026-12-06", "2026-12-08", false, false)).toMatchObject({ code: "OFF" });
  });

  it("summarises a month and charges days before joining as loss of pay", () => {
    const s = monthSummary({
      month: "2026-11",
      today: "2026-12-07",
      rules,
      holidays: new Set(["2026-11-09"]),
      attendance: new Map([
        ["2026-11-16", { status: "PRESENT" as const, late: true }],
        ["2026-11-17", { status: "HALF_DAY" as const }],
        ["2026-11-18", { status: "ABSENT" as const }],
      ]),
      leave: new Map([["2026-11-19", { paid: false, halfDay: false }], ["2026-11-20", { paid: true, halfDay: false }]]),
      joinDate: "2026-11-16",
    });
    // 1–15 Nov before joining: 15 days × 2 half days; then half day 1 + absent 2 + unpaid 2
    expect(s.lopHalfDays).toBe(30 + 1 + 2 + 2);
    expect(s).toMatchObject({ present: 3, paidLeave: 2, unpaidLeave: 2, absent: 3, late: 1 });
    expect(s.missing).toBe(15 - 4 - 2 - 1); // 16–30 Nov: 15 days, 2 Sundays, 4 recorded… minus the paid-leave day
    expect(afterLop(30_000_00, 4, 30)).toBe(28_000_00);
    expect(afterLop(30_000_00, 0, 30)).toBe(30_000_00);
  });
});
